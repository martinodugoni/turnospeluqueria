import { formatInTimeZone } from 'date-fns-tz';
import { es } from 'date-fns/locale';
import { pool } from '../config/db.js';
import { env } from '../config/env.js';
import { enqueueEmail } from '../modules/notificaciones/notificaciones.repository.js';

let isRunning = false;

interface PendingEntry {
  id: number;
  negocio_id: number;
  negocio: string;
  slug: string;
  zona_horaria: string;
  servicio_id: number;
  servicio: string;
  profesional_id: number | null;
  fecha: string;
  nombre: string;
  email: string;
  libres: number;
}

/**
 * Avisa por email a quienes esperan un lugar cuando se libera un horario
 * (por una cancelación, un cambio de horario o un horario nuevo). Avisa a
 * todos los anotados para ese día: reserva quien llega primero.
 */
export async function notifyWaitlist(): Promise<number> {
  const result = await pool.query<PendingEntry>(
    `SELECT le.id, le.negocio_id, n.nombre AS negocio, n.slug, n.zona_horaria,
            le.servicio_id, s.nombre AS servicio, le.profesional_id,
            to_char(le.fecha, 'YYYY-MM-DD') AS fecha, le.nombre, le.email,
            (SELECT COUNT(*)::INT FROM slots_disponibles(le.negocio_id, le.fecha, le.servicio_id, le.profesional_id) sd
             WHERE sd.inicio > NOW()) AS libres
     FROM lista_espera le
     JOIN negocios n ON n.id = le.negocio_id AND n.activo = TRUE
     JOIN servicios s ON s.id = le.servicio_id
     WHERE le.avisado_en IS NULL
       AND le.fecha >= (NOW() AT TIME ZONE n.zona_horaria)::DATE
     ORDER BY le.fecha, le.created_at
     LIMIT 200`,
  );
  let count = 0;
  for (const entry of result.rows) {
    if (entry.libres <= 0) continue;
    const params = new URLSearchParams({ servicio: String(entry.servicio_id), fecha: entry.fecha });
    if (entry.profesional_id) params.set('profesional', String(entry.profesional_id));
    params.set('origen', 'lista-espera');
    const link = `${env.FRONTEND_URL.replace(/\/$/, '')}/${entry.slug}?${params.toString()}`;
    const dia = formatInTimeZone(new Date(`${entry.fecha}T12:00:00Z`), 'UTC', "EEEE d 'de' MMMM", { locale: es });
    const marked = await pool.query(
      'UPDATE lista_espera SET avisado_en = NOW() WHERE id = $1 AND avisado_en IS NULL',
      [entry.id],
    );
    if (marked.rowCount !== 1) continue;
    await enqueueEmail({
      negocioId: entry.negocio_id,
      dedupeKey: `espera:${entry.id}:${Date.now()}`,
      to: entry.email,
      subject: `Se liberó un lugar - ${entry.negocio}`,
      body: [
        `Hola ${entry.nombre},`,
        `Se liberó un horario para ${entry.servicio} el ${dia}. Le avisamos a todos los que estaban esperando, así que reserva quien llega primero.`,
        `Reservá acá: ${link}`,
      ].join('\n\n'),
      metadata: { template: 'lista_espera', waitlistId: entry.id },
    });
    count += 1;
  }
  return count;
}

export async function runWaitlistJob(): Promise<void> {
  if (isRunning) return;
  isRunning = true;
  try {
    const count = await notifyWaitlist();
    if (count > 0) console.info(`Se avisó a ${count} persona(s) de la lista de espera.`);
  } catch (error) {
    console.error('Falló el job de lista de espera:', error);
  } finally {
    isRunning = false;
  }
}
