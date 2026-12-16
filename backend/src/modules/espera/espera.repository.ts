import { pool } from '../../config/db.js';
import { HttpError } from '../../middlewares/http-error.js';

export interface WaitlistEntry {
  id: number;
  servicio_id: number;
  servicio: string;
  profesional_id: number | null;
  profesional: string | null;
  fecha: string;
  nombre: string;
  email: string;
  telefono: string | null;
  avisado_en: Date | null;
  created_at: Date;
}

export async function addToWaitlist(input: {
  negocioId: number;
  servicioId: number;
  profesionalId: number | null;
  fecha: string;
  nombre: string;
  email: string;
  telefono: string | null;
}): Promise<'creado' | 'ya_estaba'> {
  const check = await pool.query(
    `SELECT 1
     FROM servicios s
     WHERE s.negocio_id = $1 AND s.id = $2 AND s.activo = TRUE
       AND ($3::INT IS NULL OR EXISTS (
         SELECT 1 FROM profesionales p WHERE p.id = $3 AND p.negocio_id = $1 AND p.activo = TRUE
       ))`,
    [input.negocioId, input.servicioId, input.profesionalId],
  );
  if (check.rowCount !== 1) throw new HttpError(400, 'El servicio o el profesional no están disponibles');
  const result = await pool.query(
    `INSERT INTO lista_espera (negocio_id, servicio_id, profesional_id, fecha, nombre, email, telefono)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [input.negocioId, input.servicioId, input.profesionalId, input.fecha, input.nombre, input.email, input.telefono],
  );
  if (result.rowCount === 1) return 'creado';
  // Si ya estaba anotado y ya lo avisamos, vuelve a quedar en espera.
  await pool.query(
    `UPDATE lista_espera SET avisado_en = NULL, nombre = $5, telefono = COALESCE($7, telefono)
     WHERE negocio_id = $1 AND servicio_id = $2 AND COALESCE(profesional_id, 0) = COALESCE($3::INT, 0)
       AND fecha = $4 AND email = $6`,
    [input.negocioId, input.servicioId, input.profesionalId, input.fecha, input.nombre, input.email, input.telefono],
  );
  return 'ya_estaba';
}

export async function listWaitlist(negocioId: number): Promise<WaitlistEntry[]> {
  const result = await pool.query<WaitlistEntry>(
    `SELECT le.id, le.servicio_id, s.nombre AS servicio, le.profesional_id, p.nombre AS profesional,
            to_char(le.fecha, 'YYYY-MM-DD') AS fecha, le.nombre, le.email, le.telefono,
            le.avisado_en, le.created_at
     FROM lista_espera le
     JOIN servicios s ON s.id = le.servicio_id
     LEFT JOIN profesionales p ON p.id = le.profesional_id
     JOIN negocios n ON n.id = le.negocio_id
     WHERE le.negocio_id = $1
       AND le.fecha >= (NOW() AT TIME ZONE n.zona_horaria)::DATE
     ORDER BY le.fecha, le.created_at`,
    [negocioId],
  );
  return result.rows;
}

export async function deleteWaitlistEntry(negocioId: number, id: number): Promise<boolean> {
  const result = await pool.query('DELETE FROM lista_espera WHERE id = $1 AND negocio_id = $2', [id, negocioId]);
  return result.rowCount === 1;
}
