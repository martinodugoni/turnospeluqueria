-- Datos de desarrollo. Solo se cargan con NODE_ENV=development o test.
-- Es idempotente: se puede ejecutar varias veces.
DO $$
DECLARE
  v_negocio INT;
  v_ana INT;
  v_bruno INT;
  v_corte INT;
  v_color INT;
  v_brushing INT;
  v_dia INT;
BEGIN
  INSERT INTO negocios (slug, nombre, direccion, telefono)
  VALUES ('peluqueria-demo', 'Peluquería Demo', 'Av. Colón 1234, Córdoba', '+54 9 351 000-0000')
  ON CONFLICT (slug) DO NOTHING;
  SELECT id INTO v_negocio FROM negocios WHERE slug = 'peluqueria-demo';

  INSERT INTO config (negocio_id, clave, valor) VALUES
    (v_negocio, 'tiempo_espera_retencion', '7'),
    (v_negocio, 'horas_cancelacion', '24'),
    (v_negocio, 'intervalo_grilla', '30'),
    (v_negocio, 'dias_max_anticipacion', '30'),
    (v_negocio, 'horas_recordatorio', '24'),
    (v_negocio, 'max_reprogramaciones', '1')
  ON CONFLICT (negocio_id, clave) DO NOTHING;

  INSERT INTO usuarios (nombre, email, password_hash, rol, activo, negocio_id) VALUES
    ('Administrador', 'admin@turnos.test', '$2b$10$XXuBDWWWcjDTMhZGWLW.XeVyZb7NeUMFGZKJAzKJoazKMXdeMZTd.', 'admin', TRUE, v_negocio),
    ('Cliente Demo', 'cliente@turnos.test', '$2b$10$kO5AQbFcFTcn2Mmw0A9U8O06r/80I18pbTXP9hq2rJLZeH4qk1A8a', 'cliente', TRUE, NULL)
  ON CONFLICT (email) DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM profesionales WHERE negocio_id = v_negocio) THEN
    INSERT INTO profesionales (negocio_id, nombre, descripcion, orden)
    VALUES (v_negocio, 'Ana', 'Color y cortes de autor', 1) RETURNING id INTO v_ana;
    INSERT INTO profesionales (negocio_id, nombre, descripcion, orden)
    VALUES (v_negocio, 'Bruno', 'Cortes y barba', 2) RETURNING id INTO v_bruno;

    INSERT INTO servicios (negocio_id, nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena)
    VALUES (v_negocio, 'Corte', 'Corte, lavado y peinado', 45, 12000, 'fija', 3000) RETURNING id INTO v_corte;
    INSERT INTO servicios (negocio_id, nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena)
    VALUES (v_negocio, 'Color', 'Coloración completa', 120, 35000, 'porcentaje', 30) RETURNING id INTO v_color;
    INSERT INTO servicios (negocio_id, nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena)
    VALUES (v_negocio, 'Brushing', 'Lavado y brushing', 30, 8000, 'fija', 2000) RETURNING id INTO v_brushing;

    INSERT INTO profesional_servicios (negocio_id, profesional_id, servicio_id) VALUES
      (v_negocio, v_ana, v_corte), (v_negocio, v_ana, v_color), (v_negocio, v_ana, v_brushing),
      (v_negocio, v_bruno, v_corte), (v_negocio, v_bruno, v_brushing);

    -- Ana: lunes a viernes 9 a 13 y 16 a 20. Bruno: martes a sábado 10 a 18.
    FOR v_dia IN 1..5 LOOP
      INSERT INTO horarios_atencion (negocio_id, profesional_id, dia_semana, inicio, fin)
      VALUES (v_negocio, v_ana, v_dia, '09:00', '13:00'), (v_negocio, v_ana, v_dia, '16:00', '20:00');
    END LOOP;
    FOR v_dia IN 2..6 LOOP
      INSERT INTO horarios_atencion (negocio_id, profesional_id, dia_semana, inicio, fin)
      VALUES (v_negocio, v_bruno, v_dia, '10:00', '18:00');
    END LOOP;
  END IF;
END;
$$;
