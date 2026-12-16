-- Fase 3: suscripción de los locales, ficha de clientes y reportes.

-- Plan de cada local. Un local puede tomar reservas mientras esté en
-- prueba (prueba_hasta) o tenga la suscripción pagada (pagado_hasta).
ALTER TABLE negocios
  ADD COLUMN plan_estado VARCHAR(20) NOT NULL DEFAULT 'prueba'
    CHECK (plan_estado IN ('prueba', 'pendiente', 'activa', 'pausada', 'cancelada')),
  ADD COLUMN prueba_hasta TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '14 days',
  ADD COLUMN pagado_hasta TIMESTAMPTZ,
  ADD COLUMN suscripcion_mp_id VARCHAR(80),
  ADD COLUMN suscripcion_actualizada_en TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS negocios_suscripcion_mp_id_key
  ON negocios (suscripcion_mp_id) WHERE suscripcion_mp_id IS NOT NULL;

-- Los locales que ya existían arrancan con 30 días de prueba.
UPDATE negocios SET prueba_hasta = NOW() + INTERVAL '30 days';

-- Cobros de la suscripción ya registrados (para no sumar dos veces el mismo).
CREATE TABLE IF NOT EXISTS suscripcion_pagos (
  id SERIAL PRIMARY KEY,
  negocio_id INT NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  pago_mp_id VARCHAR(80) NOT NULL UNIQUE,
  monto NUMERIC(12, 2) NOT NULL,
  estado VARCHAR(30) NOT NULL,
  periodo_hasta TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Notas privadas del local sobre cada cliente.
CREATE TABLE IF NOT EXISTS cliente_notas (
  negocio_id INT NOT NULL REFERENCES negocios(id) ON DELETE CASCADE,
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  notas TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (negocio_id, usuario_id)
);

CREATE INDEX IF NOT EXISTS idx_turnos_negocio_usuario ON turnos (negocio_id, usuario_id);
CREATE INDEX IF NOT EXISTS idx_turnos_negocio_inicio ON turnos (negocio_id, inicio);
