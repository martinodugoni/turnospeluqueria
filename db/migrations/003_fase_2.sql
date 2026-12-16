-- Fase 2: reservas sin cuenta, gestión por link, reprogramación,
-- recordatorios (email y WhatsApp), origen de la reserva y lista de espera.

-- Clientes que reservan sin crear cuenta: no tienen contraseña.
ALTER TABLE usuarios ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE usuarios ADD COLUMN invitado BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_password_o_invitado
  CHECK (password_hash IS NOT NULL OR (invitado AND rol = 'cliente'));

-- Horario para el que ya se encoló el recordatorio (si el turno se mueve, se vuelve a avisar).
ALTER TABLE turnos ADD COLUMN IF NOT EXISTS recordatorio_para TIMESTAMPTZ;

-- Cada turno tiene un link secreto para verlo, cancelarlo o reprogramarlo
-- sin iniciar sesión (va en los emails y recordatorios).
ALTER TABLE turnos
  ADD COLUMN token_gestion CHAR(64) NOT NULL
    DEFAULT replace(gen_random_uuid()::TEXT || gen_random_uuid()::TEXT, '-', ''),
  ADD COLUMN reprogramaciones INT NOT NULL DEFAULT 0,
  ADD COLUMN origen VARCHAR(30);
CREATE UNIQUE INDEX turnos_token_gestion_key ON turnos (token_gestion);

-- Notificaciones por WhatsApp además de email.
CREATE INDEX IF NOT EXISTS idx_notificaciones_pendientes_canales
  ON notificaciones (proximo_intento_en, created_at)
  WHERE tipo IN ('email', 'whatsapp') AND estado IN ('pendiente', 'error');

-- Valores por defecto de las reglas nuevas para los locales que ya existen.
INSERT INTO config (negocio_id, clave, valor)
SELECT n.id, v.clave, v.valor
FROM negocios n
CROSS JOIN (VALUES ('horas_recordatorio', '24'), ('max_reprogramaciones', '1')) AS v(clave, valor)
ON CONFLICT DO NOTHING;

-- Lista de espera para un día sin lugar.
CREATE TABLE lista_espera (
  id SERIAL PRIMARY KEY,
  negocio_id INT NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  servicio_id INT NOT NULL,
  profesional_id INT,
  fecha DATE NOT NULL,
  nombre VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL,
  telefono VARCHAR(40),
  avisado_en TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (negocio_id, servicio_id) REFERENCES servicios (negocio_id, id) ON DELETE CASCADE,
  FOREIGN KEY (profesional_id) REFERENCES profesionales (id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX lista_espera_unica
  ON lista_espera (negocio_id, servicio_id, fecha, email, COALESCE(profesional_id, 0));
CREATE INDEX idx_lista_espera_pendientes ON lista_espera (fecha) WHERE avisado_en IS NULL;

-- Mueve un turno confirmado a otro horario. Respeta los horarios, bloqueos
-- y turnos de los profesionales. p_profesional NULL: cualquiera libre
-- (prefiere al mismo profesional). Lanza 23P01 si el horario está tomado
-- y 22023 si no es válido.
CREATE OR REPLACE FUNCTION reprogramar_turno(
  p_turno INT,
  p_profesional INT,
  p_inicio TIMESTAMPTZ
)
RETURNS TABLE (id INT, profesional_id INT, inicio TIMESTAMPTZ, fin TIMESTAMPTZ)
LANGUAGE plpgsql AS $$
DECLARE
  v_turno turnos%ROWTYPE;
  v_tz TEXT;
  v_duracion INT;
  v_fecha DATE;
  v_fin TIMESTAMPTZ;
  v_candidato INT;
  v_hubo_candidatos BOOLEAN := FALSE;
BEGIN
  SELECT t.* INTO v_turno FROM turnos t WHERE t.id = p_turno FOR UPDATE;
  IF NOT FOUND OR v_turno.estado <> 'confirmado' THEN
    RAISE EXCEPTION 'Solo se puede reprogramar un turno confirmado' USING ERRCODE = '22023';
  END IF;

  SELECT n.zona_horaria INTO v_tz FROM negocios n WHERE n.id = v_turno.negocio_id;
  SELECT s.duracion_min INTO v_duracion FROM servicios s WHERE s.id = v_turno.servicio_id;
  v_fecha := (p_inicio AT TIME ZONE v_tz)::DATE;
  v_fin := p_inicio + make_interval(mins => v_duracion);

  FOR v_candidato IN
    SELECT v.profesional_id
    FROM slots_validos(v_turno.negocio_id, v_fecha, v_turno.servicio_id, p_profesional) v
    WHERE v.inicio = p_inicio
    ORDER BY (v.profesional_id = v_turno.profesional_id) DESC, v.profesional_id
  LOOP
    v_hubo_candidatos := TRUE;
    BEGIN
      UPDATE turnos t
      SET profesional_id = v_candidato,
          inicio = p_inicio,
          fin = v_fin,
          rango = tstzrange(p_inicio, v_fin, '[)'),
          reprogramaciones = t.reprogramaciones + 1,
          updated_at = NOW()
      WHERE t.id = p_turno;
      RETURN QUERY SELECT p_turno, v_candidato, p_inicio, v_fin;
      RETURN;
    EXCEPTION WHEN exclusion_violation THEN
      NULL;
    END;
  END LOOP;

  IF v_hubo_candidatos THEN
    RAISE EXCEPTION 'Ese turno ya no está disponible' USING ERRCODE = 'exclusion_violation';
  END IF;
  RAISE EXCEPTION 'Horario no disponible o no válido' USING ERRCODE = '22023';
END;
$$;
