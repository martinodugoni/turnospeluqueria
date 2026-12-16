import { query } from '../../config/db.js';
import { HttpError } from '../../middlewares/http-error.js';

export interface AvailableSlot {
  inicio: Date;
  fin: Date;
}

export async function ensureActiveService(serviceId: number): Promise<void> {
  const result = await query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM servicios WHERE id = $1 AND activo = TRUE) AS exists',
    [serviceId],
  );
  if (!result.rows[0]?.exists) {
    throw new HttpError(404, 'El servicio no existe o está inactivo');
  }
}

export async function listAvailableSlots(fecha: string, servicioId: number): Promise<AvailableSlot[]> {
  const result = await query<AvailableSlot>(
    'SELECT inicio, fin FROM slots_disponibles($1::DATE, $2)',
    [fecha, servicioId],
  );
  return result.rows;
}

export async function listAvailableDays(mes: string, servicioId: number): Promise<string[]> {
  const result = await query<{ fecha: string }>(
    `WITH dias AS (
       SELECT ($1::DATE + offset_day)::DATE AS fecha
       FROM generate_series(
         0,
         EXTRACT(DAY FROM ($1::DATE + INTERVAL '1 month - 1 day'))::INT - 1
       ) AS days(offset_day)
     )
     SELECT DISTINCT TO_CHAR(dias.fecha, 'YYYY-MM-DD') AS fecha
     FROM dias
     CROSS JOIN LATERAL slots_disponibles(dias.fecha, $2) AS slot
     ORDER BY fecha`,
    [`${mes}-01`, servicioId],
  );
  return result.rows.map(({ fecha }) => fecha);
}
