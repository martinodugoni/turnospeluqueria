-- Fase 1: varios locales (negocios), varios profesionales por local,
-- Mercado Pago por local, bloqueos por rango horario, estado "ausente"
-- y recuperación de contraseña.
--
-- Si la base ya tenía datos de la versión de un solo local, se crea el
-- local "mi-peluqueria" con un "Profesional principal" y se le asignan
-- todos los datos existentes.

CREATE TABLE negocios (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(60) NOT NULL UNIQUE
    CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$'),
  nombre VARCHAR(120) NOT NULL,
  direccion VARCHAR(200),
  telefono VARCHAR(40),
  zona_horaria VARCHAR(60) NOT NULL DEFAULT 'America/Argentina/Cordoba',
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  mp_user_id VARCHAR(40),
  mp_access_token_enc TEXT,
  mp_refresh_token_enc TEXT,
  mp_public_key VARCHAR(120),
  mp_token_expira_en TIMESTAMPTZ,
  mp_conectado_en TIMESTAMPTZ,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_negocios_updated_at
BEFORE UPDATE ON negocios
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE profesionales (
  id SERIAL PRIMARY KEY,
  negocio_id INT NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  nombre VARCHAR(120) NOT NULL,
  descripcion TEXT,
  orden INT NOT NULL DEFAULT 0,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (negocio_id, id)
);

CREATE TRIGGER trg_profesionales_updated_at
BEFORE UPDATE ON profesionales
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Columnas nuevas (nulas hasta completar los datos existentes).
ALTER TABLE usuarios ADD COLUMN negocio_id INT REFERENCES negocios(id) ON DELETE RESTRICT;
ALTER TABLE config ADD COLUMN negocio_id INT REFERENCES negocios(id) ON DELETE CASCADE;
ALTER TABLE servicios ADD COLUMN negocio_id INT REFERENCES negocios(id) ON DELETE CASCADE;
ALTER TABLE horarios_atencion
  ADD COLUMN negocio_id INT REFERENCES negocios(id) ON DELETE CASCADE,
  ADD COLUMN profesional_id INT;
ALTER TABLE bloqueos
  ADD COLUMN negocio_id INT REFERENCES negocios(id) ON DELETE CASCADE,
  ADD COLUMN profesional_id INT,
  ADD COLUMN desde TIMESTAMPTZ,
  ADD COLUMN hasta TIMESTAMPTZ;
ALTER TABLE turnos
  ADD COLUMN negocio_id INT REFERENCES negocios(id) ON DELETE RESTRICT,
  ADD COLUMN profesional_id INT;
ALTER TABLE notificaciones ADD COLUMN negocio_id INT REFERENCES negocios(id) ON DELETE CASCADE;

ALTER TABLE servicios ADD CONSTRAINT servicios_negocio_id_id_key UNIQUE (negocio_id, id);

CREATE TABLE profesional_servicios (
  negocio_id INT NOT NULL,
  profesional_id INT NOT NULL,
  servicio_id INT NOT NULL,
  PRIMARY KEY (profesional_id, servicio_id),
  FOREIGN KEY (negocio_id, profesional_id) REFERENCES profesionales(negocio_id, id) ON DELETE CASCADE,
  FOREIGN KEY (negocio_id, servicio_id) REFERENCES servicios(negocio_id, id) ON DELETE CASCADE
);

-- Migración de datos de la versión de un solo local.
DO $$
DECLARE
  v_negocio INT;
  v_profesional INT;
BEGIN
  IF EXISTS (SELECT 1 FROM servicios)
    OR EXISTS (SELECT 1 FROM horarios_atencion)
    OR EXISTS (SELECT 1 FROM bloqueos)
    OR EXISTS (SELECT 1 FROM turnos)
    OR EXISTS (SELECT 1 FROM config)
    OR EXISTS (SELECT 1 FROM usuarios WHERE rol = 'admin')
  THEN
    INSERT INTO negocios (slug, nombre)
    VALUES ('mi-peluqueria', 'Mi peluquería')
    RETURNING id INTO v_negocio;

    INSERT INTO profesionales (negocio_id, nombre)
    VALUES (v_negocio, 'Profesional principal')
    RETURNING id INTO v_profesional;

    UPDATE usuarios SET negocio_id = v_negocio WHERE rol = 'admin';
    UPDATE config SET negocio_id = v_negocio;
    UPDATE servicios SET negocio_id = v_negocio;
    UPDATE horarios_atencion SET negocio_id = v_negocio, profesional_id = v_profesional;
    UPDATE bloqueos
    SET negocio_id = v_negocio,
        desde = fecha::TIMESTAMP AT TIME ZONE 'America/Argentina/Cordoba',
        hasta = (fecha + 1)::TIMESTAMP AT TIME ZONE 'America/Argentina/Cordoba';
    UPDATE turnos SET negocio_id = v_negocio, profesional_id = v_profesional;
    UPDATE notificaciones SET negocio_id = v_negocio;

    INSERT INTO profesional_servicios (negocio_id, profesional_id, servicio_id)
    SELECT v_negocio, v_profesional, id FROM servicios;
  END IF;
END;
$$;

-- Usuarios: un administrador siempre pertenece a un local.
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check;
ALTER TABLE usuarios
  ADD CONSTRAINT usuarios_rol_check CHECK (rol IN ('cliente', 'admin')),
  ADD CONSTRAINT usuarios_admin_negocio_check CHECK (rol <> 'admin' OR negocio_id IS NOT NULL);

-- Configuración por local.
ALTER TABLE config DROP CONSTRAINT IF EXISTS config_clave_key;
ALTER TABLE config ALTER COLUMN negocio_id SET NOT NULL;
ALTER TABLE config ADD CONSTRAINT config_negocio_clave_key UNIQUE (negocio_id, clave);

ALTER TABLE servicios ALTER COLUMN negocio_id SET NOT NULL;

-- Horarios por profesional.
ALTER TABLE horarios_atencion
  ALTER COLUMN negocio_id SET NOT NULL,
  ALTER COLUMN profesional_id SET NOT NULL,
  ADD CONSTRAINT horarios_profesional_fk
    FOREIGN KEY (negocio_id, profesional_id) REFERENCES profesionales(negocio_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT horarios_fin_posterior_check CHECK (fin > inicio);

-- Bloqueos por rango de fecha y hora, de todo el local o de un profesional.
ALTER TABLE bloqueos DROP COLUMN fecha;
ALTER TABLE bloqueos
  ALTER COLUMN negocio_id SET NOT NULL,
  ALTER COLUMN desde SET NOT NULL,
  ALTER COLUMN hasta SET NOT NULL,
  ADD CONSTRAINT bloqueos_rango_check CHECK (hasta > desde),
  ADD CONSTRAINT bloqueos_profesional_fk
    FOREIGN KEY (negocio_id, profesional_id) REFERENCES profesionales(negocio_id, id) ON DELETE CASCADE;
CREATE INDEX idx_bloqueos_negocio_rango ON bloqueos USING gist (negocio_id, tstzrange(desde, hasta, '[)'))
  WHERE activo = TRUE;

-- Turnos: la superposición se controla por profesional.
ALTER TABLE turnos DROP CONSTRAINT IF EXISTS turnos_rango_activo_excl;
ALTER TABLE turnos DROP CONSTRAINT IF EXISTS turnos_estado_check;
ALTER TABLE turnos
  ALTER COLUMN negocio_id SET NOT NULL,
  ALTER COLUMN profesional_id SET NOT NULL,
  ADD CONSTRAINT turnos_estado_check CHECK (
    estado IN ('esperandoConfirmacion', 'confirmado', 'expirado', 'cancelado', 'completado', 'ausente')
  ),
  ADD CONSTRAINT turnos_profesional_fk
    FOREIGN KEY (negocio_id, profesional_id) REFERENCES profesionales(negocio_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT turnos_servicio_negocio_fk
    FOREIGN KEY (negocio_id, servicio_id) REFERENCES servicios(negocio_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT turnos_profesional_rango_excl
    EXCLUDE USING gist (profesional_id WITH =, rango WITH &&)
    WHERE (estado IN ('esperandoConfirmacion', 'confirmado'))
    DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX idx_turnos_negocio_inicio ON turnos (negocio_id, inicio);

-- Recuperación de contraseña.
CREATE TABLE password_resets (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expira_en TIMESTAMPTZ NOT NULL,
  usado_en TIMESTAMPTZ,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Funciones -----------------------------------------------------------------

DROP FUNCTION IF EXISTS slots_disponibles(DATE, INT);
DROP FUNCTION IF EXISTS reservar_turno(INT, INT, TIMESTAMPTZ, JSONB);
DROP FUNCTION IF EXISTS cancelar_turno(INT, INT);

CREATE OR REPLACE FUNCTION config_int(p_negocio INT, p_clave TEXT, p_default INT)
RETURNS INT
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT valor::INT FROM config WHERE negocio_id = p_negocio AND clave = p_clave),
    p_default
  );
$$;

-- Horarios que respetan la grilla, los horarios de cada profesional,
-- la anticipación máxima y los bloqueos. No mira los turnos existentes.
CREATE OR REPLACE FUNCTION slots_validos(
  p_negocio INT,
  p_fecha DATE,
  p_servicio INT,
  p_profesional INT DEFAULT NULL
)
RETURNS TABLE (inicio TIMESTAMPTZ, fin TIMESTAMPTZ, profesional_id INT)
LANGUAGE sql STABLE AS $$
  WITH neg AS (
    SELECT n.id, n.zona_horaria
    FROM negocios n
    WHERE n.id = p_negocio AND n.activo = TRUE
  ),
  srv AS (
    SELECT s.id, s.duracion_min
    FROM servicios s
    WHERE s.id = p_servicio AND s.negocio_id = p_negocio AND s.activo = TRUE
  ),
  cfg AS (
    SELECT config_int(p_negocio, 'intervalo_grilla', 30) AS intervalo,
           config_int(p_negocio, 'dias_max_anticipacion', 30) AS dias_max
  ),
  candidatos AS (
    SELECT p.id AS profesional_id,
           ((p_fecha + h.inicio + make_interval(mins => slot.n * cfg.intervalo)) AT TIME ZONE neg.zona_horaria)
             AS slot_inicio,
           srv.duracion_min
    FROM neg
    CROSS JOIN srv
    CROSS JOIN cfg
    JOIN profesionales p ON p.negocio_id = neg.id AND p.activo = TRUE
    JOIN profesional_servicios ps ON ps.profesional_id = p.id AND ps.servicio_id = srv.id
    JOIN horarios_atencion h
      ON h.profesional_id = p.id
     AND h.activo = TRUE
     AND h.dia_semana = EXTRACT(DOW FROM p_fecha)::INT
    CROSS JOIN LATERAL generate_series(
      0,
      FLOOR((EXTRACT(EPOCH FROM (h.fin - h.inicio)) / 60 - srv.duracion_min) / cfg.intervalo)::INT
    ) AS slot(n)
    WHERE (p_profesional IS NULL OR p.id = p_profesional)
      AND p_fecha BETWEEN (NOW() AT TIME ZONE neg.zona_horaria)::DATE
                      AND (NOW() AT TIME ZONE neg.zona_horaria)::DATE + cfg.dias_max
  )
  SELECT c.slot_inicio,
         c.slot_inicio + make_interval(mins => c.duracion_min),
         c.profesional_id
  FROM candidatos c
  WHERE c.slot_inicio > NOW()
    AND NOT EXISTS (
      SELECT 1
      FROM bloqueos b
      WHERE b.negocio_id = p_negocio
        AND b.activo = TRUE
        AND (b.profesional_id IS NULL OR b.profesional_id = c.profesional_id)
        AND tstzrange(b.desde, b.hasta, '[)')
          && tstzrange(c.slot_inicio, c.slot_inicio + make_interval(mins => c.duracion_min), '[)')
    );
$$;

-- Horarios libres: los válidos que no se superponen con turnos activos.
CREATE OR REPLACE FUNCTION slots_disponibles(
  p_negocio INT,
  p_fecha DATE,
  p_servicio INT,
  p_profesional INT DEFAULT NULL
)
RETURNS TABLE (inicio TIMESTAMPTZ, fin TIMESTAMPTZ, profesional_id INT)
LANGUAGE sql STABLE AS $$
  SELECT v.inicio, v.fin, v.profesional_id
  FROM slots_validos(p_negocio, p_fecha, p_servicio, p_profesional) v
  WHERE NOT EXISTS (
    SELECT 1
    FROM turnos t
    WHERE t.profesional_id = v.profesional_id
      AND t.rango && tstzrange(v.inicio, v.fin, '[)')
      AND (
        t.estado = 'confirmado'
        OR (t.estado = 'esperandoConfirmacion' AND t.hold_expira_en > NOW())
      )
  )
  ORDER BY v.inicio, v.profesional_id;
$$;

-- Retiene un turno. Con p_profesional NULL asigna al profesional libre
-- con menos turnos ese día. Si el horario es válido pero ya está tomado,
-- lanza exclusion_violation (23P01).
CREATE OR REPLACE FUNCTION reservar_turno(
  p_usuario INT,
  p_negocio INT,
  p_servicio INT,
  p_profesional INT,
  p_inicio TIMESTAMPTZ,
  p_extra JSONB
)
RETURNS TABLE (
  id INT,
  usuario_id INT,
  servicio_id INT,
  profesional_id INT,
  inicio TIMESTAMPTZ,
  fin TIMESTAMPTZ,
  estado VARCHAR,
  hold_expira_en TIMESTAMPTZ
)
LANGUAGE plpgsql AS $$
DECLARE
  v_tz TEXT;
  v_servicio RECORD;
  v_fecha DATE;
  v_fin TIMESTAMPTZ;
  v_sena NUMERIC(12,2);
  v_hold INT;
  v_candidato INT;
  v_hubo_candidatos BOOLEAN := FALSE;
  v_turno turnos%ROWTYPE;
BEGIN
  SELECT n.zona_horaria INTO v_tz
  FROM negocios n
  WHERE n.id = p_negocio AND n.activo = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Local no disponible';
  END IF;

  SELECT s.* INTO v_servicio
  FROM servicios s
  WHERE s.id = p_servicio AND s.negocio_id = p_negocio AND s.activo = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Servicio no disponible';
  END IF;

  UPDATE turnos AS t
  SET estado = 'expirado', hold_expira_en = NULL, updated_at = NOW()
  WHERE t.estado = 'esperandoConfirmacion' AND t.hold_expira_en <= NOW();

  v_fecha := (p_inicio AT TIME ZONE v_tz)::DATE;
  v_fin := p_inicio + make_interval(mins => v_servicio.duracion_min);
  v_hold := config_int(p_negocio, 'tiempo_espera_retencion', 7);
  v_sena := CASE
    WHEN v_servicio.tipo_sena = 'fija' THEN v_servicio.valor_sena
    ELSE ROUND(v_servicio.precio * v_servicio.valor_sena / 100, 2)
  END;

  FOR v_candidato IN
    SELECT v.profesional_id
    FROM slots_validos(p_negocio, v_fecha, p_servicio, p_profesional) v
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*) FILTER (WHERE t.rango && tstzrange(p_inicio, v_fin, '[)')) AS ocupado,
        COUNT(*) AS carga
      FROM turnos t
      WHERE t.profesional_id = v.profesional_id
        AND t.estado IN ('esperandoConfirmacion', 'confirmado')
        AND (t.inicio AT TIME ZONE v_tz)::DATE = v_fecha
    ) AS carga ON TRUE
    WHERE v.inicio = p_inicio
    ORDER BY carga.ocupado, carga.carga, v.profesional_id
  LOOP
    v_hubo_candidatos := TRUE;
    BEGIN
      INSERT INTO turnos (
        negocio_id, usuario_id, servicio_id, profesional_id, inicio, fin, rango, estado,
        datos_extra, hold_expira_en, precio_total, monto_sena, saldo_local
      ) VALUES (
        p_negocio, p_usuario, p_servicio, v_candidato, p_inicio, v_fin,
        tstzrange(p_inicio, v_fin, '[)'), 'esperandoConfirmacion', p_extra,
        NOW() + make_interval(mins => v_hold),
        v_servicio.precio, v_sena, v_servicio.precio - v_sena
      )
      RETURNING * INTO v_turno;

      RETURN QUERY
      SELECT v_turno.id, v_turno.usuario_id, v_turno.servicio_id, v_turno.profesional_id,
             v_turno.inicio, v_turno.fin, v_turno.estado, v_turno.hold_expira_en;
      RETURN;
    EXCEPTION WHEN exclusion_violation THEN
      -- Ese profesional ya está ocupado: probamos con el siguiente.
      NULL;
    END;
  END LOOP;

  IF v_hubo_candidatos THEN
    RAISE EXCEPTION 'Ese turno ya no está disponible' USING ERRCODE = 'exclusion_violation';
  END IF;
  RAISE EXCEPTION 'Horario no disponible o no válido' USING ERRCODE = '22023';
END;
$$;
