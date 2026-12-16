CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  telefono VARCHAR(40),
  rol VARCHAR(20) NOT NULL DEFAULT 'cliente' CHECK (rol IN ('cliente', 'admin')),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS config (
  id SERIAL PRIMARY KEY,
  clave VARCHAR(100) NOT NULL UNIQUE,
  valor TEXT NOT NULL,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS servicios (
  id SERIAL PRIMARY KEY,
  nombre VARCHAR(120) NOT NULL,
  descripcion TEXT,
  duracion_min INT NOT NULL,
  precio NUMERIC(12,2) NOT NULL,
  tipo_sena VARCHAR(20) NOT NULL CHECK (tipo_sena IN ('fija', 'porcentaje')),
  valor_sena NUMERIC(12,2) NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS horarios_atencion (
  id SERIAL PRIMARY KEY,
  dia_semana SMALLINT NOT NULL CHECK (dia_semana BETWEEN 0 AND 6),
  inicio TIME NOT NULL,
  fin TIME NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bloqueos (
  id SERIAL PRIMARY KEY,
  tipo VARCHAR(30) NOT NULL CHECK (tipo IN ('feriado', 'vacaciones', 'descanso')),
  fecha DATE NOT NULL,
  descripcion TEXT,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS turnos (
  id SERIAL PRIMARY KEY,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE RESTRICT,
  servicio_id INT NOT NULL REFERENCES servicios(id) ON DELETE RESTRICT,
  inicio TIMESTAMPTZ NOT NULL,
  fin TIMESTAMPTZ NOT NULL,
  rango TSTZRANGE NOT NULL,
  estado VARCHAR(30) NOT NULL CHECK (estado IN ('esperandoConfirmacion', 'confirmado', 'expirado', 'cancelado', 'completado')),
  datos_extra JSONB,
  hold_expira_en TIMESTAMPTZ,
  precio_total NUMERIC(12,2) NOT NULL,
  monto_sena NUMERIC(12,2) NOT NULL,
  saldo_local NUMERIC(12,2) NOT NULL,
  mp_preference_id VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT turnos_rango_activo_excl
    EXCLUDE USING gist (rango WITH &&)
    WHERE (estado IN ('esperandoConfirmacion', 'confirmado'))
    DEFERRABLE INITIALLY IMMEDIATE
);

ALTER TABLE turnos DROP CONSTRAINT IF EXISTS turnos_usuario_id_rango_excl;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'turnos'::regclass
      AND conname = 'turnos_rango_activo_excl'
  ) THEN
    ALTER TABLE turnos
      ADD CONSTRAINT turnos_rango_activo_excl
      EXCLUDE USING gist (rango WITH &&)
      WHERE (estado IN ('esperandoConfirmacion', 'confirmado'))
      DEFERRABLE INITIALLY IMMEDIATE;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS pagos (
  id SERIAL PRIMARY KEY,
  turno_id INT NOT NULL REFERENCES turnos(id) ON DELETE CASCADE,
  mp_payment_id VARCHAR(120) NOT NULL UNIQUE,
  mp_preference_id VARCHAR(120),
  estado VARCHAR(30) NOT NULL,
  monto NUMERIC(12,2) NOT NULL,
  moneda VARCHAR(10) NOT NULL DEFAULT 'ARS',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notificaciones (
  id SERIAL PRIMARY KEY,
  tipo VARCHAR(50) NOT NULL,
  destino VARCHAR(120) NOT NULL,
  asunto VARCHAR(220),
  cuerpo TEXT NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'enviado', 'error')),
  intentos INT NOT NULL DEFAULT 0,
  max_intentos INT NOT NULL DEFAULT 5,
  proximo_intento_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  procesando_hasta TIMESTAMPTZ,
  dedupe_key VARCHAR(220) UNIQUE,
  leida_en TIMESTAMPTZ,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE notificaciones
  ADD COLUMN IF NOT EXISTS proximo_intento_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS procesando_hasta TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(220),
  ADD COLUMN IF NOT EXISTS leida_en TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notificaciones_dedupe_key
  ON notificaciones (dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notificaciones_pendientes
  ON notificaciones (proximo_intento_en, created_at)
  WHERE tipo = 'email' AND estado IN ('pendiente', 'error');

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.actualizado_en = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE turnos ADD COLUMN IF NOT EXISTS mp_preference_id VARCHAR(120);

CREATE OR REPLACE FUNCTION trigger_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_usuarios_updated_at ON usuarios;
CREATE TRIGGER trg_usuarios_updated_at
BEFORE UPDATE ON usuarios
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_config_updated_at ON config;
CREATE TRIGGER trg_config_updated_at
BEFORE UPDATE ON config
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_servicios_updated_at ON servicios;
CREATE TRIGGER trg_servicios_updated_at
BEFORE UPDATE ON servicios
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_turnos_updated_at ON turnos;
CREATE TRIGGER trg_turnos_updated_at
BEFORE UPDATE ON turnos
FOR EACH ROW EXECUTE FUNCTION trigger_updated_at();

DROP TRIGGER IF EXISTS trg_pagos_updated_at ON pagos;
CREATE TRIGGER trg_pagos_updated_at
BEFORE UPDATE ON pagos
FOR EACH ROW EXECUTE FUNCTION trigger_updated_at();

DROP TRIGGER IF EXISTS trg_notificaciones_updated_at ON notificaciones;
CREATE TRIGGER trg_notificaciones_updated_at
BEFORE UPDATE ON notificaciones
FOR EACH ROW EXECUTE FUNCTION trigger_updated_at();

CREATE OR REPLACE FUNCTION slots_disponibles(p_fecha DATE, p_servicio INT)
RETURNS TABLE (inicio TIMESTAMPTZ, fin TIMESTAMPTZ) AS $$
BEGIN
  RETURN QUERY
  SELECT
    starts.slot_inicio AS inicio,
    starts.slot_inicio + make_interval(mins => s.duracion_min) AS fin
  FROM horarios_atencion h
  JOIN servicios s ON s.id = p_servicio AND s.activo = TRUE
  CROSS JOIN LATERAL (
    SELECT COALESCE(
      (SELECT valor::INT FROM config WHERE clave = 'intervalo_grilla'),
      30
    ) AS intervalo
  ) AS cfg
  CROSS JOIN LATERAL generate_series(
    0,
    FLOOR(
      (
        EXTRACT(EPOCH FROM (h.fin - h.inicio)) / 60 - s.duracion_min
      ) / cfg.intervalo
    )::INT
  ) AS slot(n)
  CROSS JOIN LATERAL (
    SELECT (
      (p_fecha + h.inicio + make_interval(mins => slot.n * cfg.intervalo))
      AT TIME ZONE 'America/Argentina/Cordoba'
    ) AS slot_inicio
  ) AS starts
  WHERE h.activo = TRUE
    AND h.dia_semana = EXTRACT(DOW FROM p_fecha)::int
    AND p_fecha BETWEEN
      (NOW() AT TIME ZONE 'America/Argentina/Cordoba')::DATE
      AND
      (NOW() AT TIME ZONE 'America/Argentina/Cordoba')::DATE
        + COALESCE((SELECT valor::INT FROM config WHERE clave = 'dias_max_anticipacion'), 30)
    AND NOT EXISTS (
      SELECT 1 FROM bloqueos b
      WHERE b.fecha = p_fecha AND b.activo = TRUE
    )
    AND starts.slot_inicio > NOW()
    AND NOT EXISTS (
      SELECT 1
      FROM turnos t
      WHERE t.rango && tstzrange(
        starts.slot_inicio,
        starts.slot_inicio + make_interval(mins => s.duracion_min),
        '[)'
      )
        AND (
          t.estado = 'confirmado'
          OR (t.estado = 'esperandoConfirmacion' AND t.hold_expira_en > NOW())
        )
    )
  ORDER BY starts.slot_inicio;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION reservar_turno(p_usuario INT, p_servicio INT, p_inicio TIMESTAMPTZ, p_extra JSONB)
RETURNS TABLE (
  id INT,
  usuario_id INT,
  servicio_id INT,
  inicio TIMESTAMPTZ,
  fin TIMESTAMPTZ,
  estado VARCHAR,
  hold_expira_en TIMESTAMPTZ
) AS $$
DECLARE
  v_servicio RECORD;
  v_fin TIMESTAMPTZ;
  v_hold_minutes INT;
  v_grid_minutes INT;
  v_turno turnos%ROWTYPE;
  v_fecha_local DATE;
  v_inicio_local TIMESTAMP;
BEGIN
  SELECT service.* INTO v_servicio
  FROM servicios AS service
  WHERE service.id = p_servicio AND service.activo = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Servicio no disponible';
  END IF;

  SELECT COALESCE(
    (SELECT valor::INT FROM config WHERE clave = 'tiempo_espera_retencion'),
    7
  ) INTO v_hold_minutes;

  SELECT COALESCE(
    (SELECT valor::INT FROM config WHERE clave = 'intervalo_grilla'),
    30
  ) INTO v_grid_minutes;

  v_fecha_local := (p_inicio AT TIME ZONE 'America/Argentina/Cordoba')::DATE;
  v_inicio_local := p_inicio AT TIME ZONE 'America/Argentina/Cordoba';
  v_fin := p_inicio + make_interval(mins => v_servicio.duracion_min);

  UPDATE turnos AS turn
  SET estado = 'expirado',
      hold_expira_en = NULL,
      updated_at = NOW()
  WHERE turn.estado = 'esperandoConfirmacion'
    AND turn.hold_expira_en <= NOW();

  IF p_inicio <= NOW()
    OR v_fecha_local > (NOW() AT TIME ZONE 'America/Argentina/Cordoba')::DATE
      + COALESCE((SELECT valor::INT FROM config WHERE clave = 'dias_max_anticipacion'), 30)
    OR EXISTS (
      SELECT 1 FROM bloqueos b
      WHERE b.fecha = v_fecha_local AND b.activo = TRUE
    )
    OR NOT EXISTS (
      SELECT 1
      FROM horarios_atencion h
      WHERE h.activo = TRUE
        AND h.dia_semana = EXTRACT(DOW FROM v_fecha_local)::INT
        AND v_inicio_local >= v_fecha_local + h.inicio
        AND (v_inicio_local + make_interval(mins => v_servicio.duracion_min))
          <= v_fecha_local + h.fin
        AND MOD(
          FLOOR(EXTRACT(EPOCH FROM (v_inicio_local - (v_fecha_local + h.inicio))) / 60)::INT,
          v_grid_minutes
        ) = 0
    ) THEN
    RAISE EXCEPTION 'Horario no disponible o no válido'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO turnos (
    usuario_id, servicio_id, inicio, fin, rango, estado, datos_extra,
    hold_expira_en, precio_total, monto_sena, saldo_local
  ) VALUES (
    p_usuario,
    p_servicio,
    p_inicio,
    v_fin,
    tstzrange(p_inicio, v_fin, '[)'),
    'esperandoConfirmacion',
    p_extra,
    NOW() + make_interval(mins => v_hold_minutes),
    v_servicio.precio,
    CASE
      WHEN v_servicio.tipo_sena = 'fija' THEN v_servicio.valor_sena
      ELSE (v_servicio.precio * v_servicio.valor_sena / 100)
    END,
    v_servicio.precio - CASE
      WHEN v_servicio.tipo_sena = 'fija' THEN v_servicio.valor_sena
      ELSE (v_servicio.precio * v_servicio.valor_sena / 100)
    END
  ) RETURNING * INTO v_turno;

  RETURN QUERY
  SELECT v_turno.id, v_turno.usuario_id, v_turno.servicio_id, v_turno.inicio,
         v_turno.fin, v_turno.estado, v_turno.hold_expira_en;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION confirmar_turno(p_turno INT, p_mp_payment_id TEXT)
RETURNS TABLE (
  id INT,
  usuario_id INT,
  servicio_id INT,
  inicio TIMESTAMPTZ,
  fin TIMESTAMPTZ,
  estado VARCHAR,
  hold_expira_en TIMESTAMPTZ
) AS $$
DECLARE
  v_turno turnos%ROWTYPE;
BEGIN
  UPDATE turnos AS turn
  SET estado = 'confirmado',
      hold_expira_en = NULL,
      updated_at = NOW()
  WHERE turn.id = p_turno
    AND turn.estado = 'esperandoConfirmacion'
    AND turn.hold_expira_en > NOW()
  RETURNING * INTO v_turno;

  IF FOUND THEN
    RETURN QUERY
    SELECT v_turno.id, v_turno.usuario_id, v_turno.servicio_id, v_turno.inicio,
           v_turno.fin, v_turno.estado, v_turno.hold_expira_en;
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cancelar_turno(p_turno INT, p_usuario INT)
RETURNS TABLE (
  id INT,
  estado VARCHAR,
  usuario_id INT
) AS $$
DECLARE
  v_turno RECORD;
  v_limite_horas INT;
BEGIN
  SELECT turn.* INTO v_turno
  FROM turnos AS turn
  WHERE turn.id = p_turno AND turn.usuario_id = p_usuario;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Turno no encontrado';
  END IF;

  SELECT CAST(valor AS INT) INTO v_limite_horas
  FROM config
  WHERE clave = 'horas_cancelacion';

  IF v_turno.inicio <= NOW() + (v_limite_horas || ' hours')::interval THEN
    RAISE EXCEPTION 'Fuera de plazo para cancelar';
  END IF;

  UPDATE turnos AS turn
  SET estado = 'cancelado',
      updated_at = NOW()
  WHERE turn.id = p_turno;

  RETURN QUERY
  SELECT t.id, t.estado, t.usuario_id
  FROM turnos t
  WHERE t.id = p_turno;
END;
$$ LANGUAGE plpgsql;
