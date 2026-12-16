import { pool } from '../config/db.js';
import { enqueueTurnEvent } from '../modules/notificaciones/notificaciones.repository.js';

let isRunning = false;

/**
 * Encola el recordatorio (email y, si el cliente lo aceptó, WhatsApp) de los
 * turnos confirmados que empiezan dentro de las horas_recordatorio del local.
 * Los turnos reservados con menos de 3 horas de anticipación no lo necesitan.
 */
export async function enqueueDueReminders(limit = 100): Promise<number> {
  const client = await pool.connect();
  let count = 0;
  try {
    const due = await client.query<{ id: number; inicio: Date }>(
      `SELECT t.id, t.inicio
       FROM turnos t
       CROSS JOIN LATERAL (SELECT config_int(t.negocio_id, 'horas_recordatorio', 24) AS horas) cfg
       WHERE t.estado = 'confirmado'
         AND cfg.horas > 0
         AND t.inicio > NOW()
         AND t.inicio <= NOW() + make_interval(hours => cfg.horas)
         AND t.created_at < t.inicio - INTERVAL '3 hours'
         AND t.recordatorio_para IS DISTINCT FROM t.inicio
       ORDER BY t.inicio
       LIMIT $1`,
      [limit],
    );
    for (const turn of due.rows) {
      try {
        await client.query('BEGIN');
        const locked = await client.query(
          `SELECT 1 FROM turnos
           WHERE id = $1 AND estado = 'confirmado' AND inicio = $2
             AND recordatorio_para IS DISTINCT FROM inicio
           FOR UPDATE SKIP LOCKED`,
          [turn.id, turn.inicio],
        );
        if (locked.rowCount === 1) {
          await enqueueTurnEvent(client, turn.id, 'recordatorio');
          await client.query('UPDATE turnos SET recordatorio_para = inicio WHERE id = $1', [turn.id]);
          count += 1;
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        console.error(`No se pudo encolar el recordatorio del turno ${turn.id}:`, error);
      }
    }
  } finally {
    client.release();
  }
  return count;
}

export async function runRemindersJob(): Promise<void> {
  if (isRunning) return;
  isRunning = true;
  try {
    const count = await enqueueDueReminders();
    if (count > 0) console.info(`Se encolaron ${count} recordatorio(s).`);
  } catch (error) {
    console.error('Falló el job de recordatorios:', error);
  } finally {
    isRunning = false;
  }
}
