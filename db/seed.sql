INSERT INTO config (clave, valor) VALUES
  ('tiempo_espera_retencion', '7'),
  ('horas_cancelacion', '24'),
  ('intervalo_grilla', '30'),
  ('dias_max_anticipacion', '30')
ON CONFLICT (clave) DO NOTHING;

INSERT INTO usuarios (nombre, email, password_hash, rol, activo) VALUES
  ('Administrador', 'admin@turnos.test', '$2b$10$XXuBDWWWcjDTMhZGWLW.XeVyZb7NeUMFGZKJAzKJoazKMXdeMZTd.', 'admin', TRUE),
  ('Cliente Demo', 'cliente@turnos.test', '$2b$10$kO5AQbFcFTcn2Mmw0A9U8O06r/80I18pbTXP9hq2rJLZeH4qk1A8a', 'cliente', TRUE)
ON CONFLICT (email) DO NOTHING;

INSERT INTO servicios (nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena, activo)
SELECT seed.nombre, seed.descripcion, seed.duracion_min, seed.precio,
       seed.tipo_sena, seed.valor_sena, TRUE
FROM (VALUES
  ('Corte clásico', 'Corte y peinado básico', 60, 2500::NUMERIC, 'fija', 500::NUMERIC),
  ('Barba', 'Afeitado y perfilado', 30, 1800::NUMERIC, 'porcentaje', 20::NUMERIC)
) AS seed(nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena)
WHERE NOT EXISTS (
  SELECT 1 FROM servicios existing WHERE existing.nombre = seed.nombre
);

INSERT INTO horarios_atencion (dia_semana, inicio, fin, activo)
SELECT seed.dia_semana, seed.inicio, seed.fin, TRUE
FROM (VALUES
  (1, '09:00:00'::TIME, '13:00:00'::TIME),
  (1, '16:00:00'::TIME, '20:00:00'::TIME),
  (2, '09:00:00'::TIME, '13:00:00'::TIME),
  (2, '16:00:00'::TIME, '20:00:00'::TIME),
  (3, '09:00:00'::TIME, '13:00:00'::TIME),
  (3, '16:00:00'::TIME, '20:00:00'::TIME),
  (4, '09:00:00'::TIME, '13:00:00'::TIME),
  (4, '16:00:00'::TIME, '20:00:00'::TIME),
  (5, '09:00:00'::TIME, '13:00:00'::TIME),
  (5, '16:00:00'::TIME, '20:00:00'::TIME),
  (6, '09:00:00'::TIME, '15:00:00'::TIME)
) AS seed(dia_semana, inicio, fin)
WHERE NOT EXISTS (
  SELECT 1
  FROM horarios_atencion existing
  WHERE existing.dia_semana = seed.dia_semana
    AND existing.inicio = seed.inicio
    AND existing.fin = seed.fin
);
