import type { PoolClient } from 'pg';
import { formatInTimeZone } from 'date-fns-tz';
import { es } from 'date-fns/locale';
import { pool } from '../../config/db.js';

type TurnEvent = 'confirmado' | 'cancelado';

interface TurnNotificationData {
  id: number;
  cliente_id: number;
  cliente_nombre: string;
  cliente_email: string;
  servicio: string;
  inicio: Date;
  precio_total: string;
  monto_sena: string;
  saldo_local: string;
  horas_cancelacion: string | null;
  negocio_id: number;
  negocio_nombre: string;
  zona_horaria: string;
}

export async function markExhaustedNotificationsFailed(): Promise<void> {
  await pool.query(
    `UPDATE notificaciones
     SET estado = 'error', procesando_hasta = NULL, updated_at = NOW()
     WHERE tipo = 'email'
       AND estado = 'pendiente'
       AND intentos >= max_intentos
       AND (procesando_hasta IS NULL OR procesando_hasta <= NOW())`,
  );
}

interface AdminRecipient {
  id: number;
  nombre: string;
  email: string;
}

export interface ClaimedNotification {
  id: number;
  destino: string;
  asunto: string;
  cuerpo: string;
  intentos: number;
  max_intentos: number;
  metadata: Record<string, unknown> | null;
}

export async function enqueueTurnEvent(
  client: PoolClient,
  turnId: number,
  event: TurnEvent,
): Promise<void> {
  const result = await client.query<TurnNotificationData>(
    `SELECT t.id, u.id AS cliente_id, u.nombre AS cliente_nombre, u.email AS cliente_email,
            s.nombre AS servicio, t.inicio, t.precio_total, t.monto_sena, t.saldo_local,
            (SELECT valor FROM config c WHERE c.negocio_id = t.negocio_id AND c.clave = 'horas_cancelacion') AS horas_cancelacion,
            n.id AS negocio_id, n.nombre AS negocio_nombre, n.zona_horaria
     FROM turnos t
     JOIN usuarios u ON u.id = t.usuario_id
     JOIN servicios s ON s.id = t.servicio_id
     JOIN negocios n ON n.id = t.negocio_id
     WHERE t.id = $1`,
    [turnId],
  );
  const turn = result.rows[0];
  if (!turn) throw new Error(`No se encontraron los datos del turno ${turnId} para notificar`);

  const adminsResult = await client.query<AdminRecipient>(
    `SELECT id, nombre, email
     FROM usuarios
     WHERE rol = 'admin' AND activo = TRUE AND negocio_id = $1
     ORDER BY id`,
    [turn.negocio_id],
  );
  if (adminsResult.rows.length === 0) {
    console.warn(`El local ${turn.negocio_id} no tiene administradores activos para avisarles del turno ${turn.id}`);
  }

  const fecha = formatInTimeZone(turn.inicio, turn.zona_horaria, "EEEE d 'de' MMMM 'a las' HH:mm", { locale: es });
  const dia = formatInTimeZone(turn.inicio, turn.zona_horaria, 'EEEE dd/MM', { locale: es });
  const hora = formatInTimeZone(turn.inicio, turn.zona_horaria, 'HH:mm');
  const montoTotal = formatCurrency(turn.precio_total);
  const montoSena = formatCurrency(turn.monto_sena);
  const saldo = formatCurrency(turn.saldo_local);
  const action = event === 'confirmado' ? 'confirmó' : 'canceló';
  const subject = event === 'confirmado'
    ? `Turno confirmado - ${turn.negocio_nombre}`
    : `Turno cancelado - ${turn.negocio_nombre}`;
  const clientBody = event === 'confirmado'
    ? [
      `Hola ${turn.cliente_nombre},`,
      `Tu turno para ${turn.servicio} quedó confirmado para el ${fecha}.`,
      `Precio total: ${montoTotal}. Seña abonada: ${montoSena}. Saldo a pagar en el local: ${saldo}.`,
      `Podés cancelar el turno hasta ${turn.horas_cancelacion ?? '24'} horas antes.`,
    ].join('\n\n')
    : [
      `Hola ${turn.cliente_nombre},`,
      `Tu turno para ${turn.servicio}, previsto para el ${fecha}, fue cancelado.`,
      'Si necesitás otro horario, podés reservarlo desde nuestra página.',
    ].join('\n\n');
  const clientMetadata = {
    template: 'turno',
    event,
    recipientRole: 'cliente',
    turnId: turn.id,
    clientName: turn.cliente_nombre,
    serviceName: turn.servicio,
    startsAt: turn.inicio.toISOString(),
    total: turn.precio_total,
    deposit: turn.monto_sena,
    balance: turn.saldo_local,
    cancellationHours: turn.horas_cancelacion ?? '24',
  };

  await enqueue(
    client,
    turn.negocio_id,
    `turno:${turn.id}:${event}:cliente:${turn.cliente_id}:email`,
    'email',
    turn.cliente_email,
    subject,
    clientBody,
    clientMetadata,
  );

  const adminSummary = `${turn.cliente_nombre} ${action} turno para ${dia} y ${hora}.`;
  for (const admin of adminsResult.rows) {
    await enqueue(
      client,
      turn.negocio_id,
      `turno:${turn.id}:${event}:admin:${admin.id}:email`,
      'email',
      admin.email,
      subject,
      adminSummary,
      {
        template: 'turno',
        event,
        recipientRole: 'admin',
        turnId: turn.id,
        adminName: admin.nombre,
        clientName: turn.cliente_nombre,
        serviceName: turn.servicio,
        startsAt: turn.inicio.toISOString(),
      },
    );
    await enqueue(
      client,
      turn.negocio_id,
      `turno:${turn.id}:${event}:admin:${admin.id}:panel`,
      'admin_panel',
      admin.email,
      event === 'confirmado' ? 'Nuevo turno confirmado' : 'Turno cancelado',
      adminSummary,
      { turnId: turn.id, adminId: admin.id, event },
      'enviado',
    );
  }
}

export async function claimPendingNotifications(limit = 20): Promise<ClaimedNotification[]> {
  const result = await pool.query<ClaimedNotification>(
    `WITH candidates AS (
       SELECT id
       FROM notificaciones
       WHERE tipo = 'email'
         AND estado IN ('pendiente', 'error')
         AND intentos < max_intentos
         AND proximo_intento_en <= NOW()
         AND (procesando_hasta IS NULL OR procesando_hasta <= NOW())
       ORDER BY created_at, id
         LIMIT $1
         FOR UPDATE SKIP LOCKED
     )
     UPDATE notificaciones n
     SET intentos = n.intentos + 1,
         estado = 'pendiente',
         procesando_hasta = NOW() + INTERVAL '5 minutes',
         updated_at = NOW()
     FROM candidates
     WHERE n.id = candidates.id
     RETURNING n.id, n.destino, n.asunto, n.cuerpo, n.intentos, n.max_intentos, n.metadata`,
    [limit],
  );
  return result.rows;
}

export async function markNotificationSent(id: number, attempts: number): Promise<void> {
  const result = await pool.query(
    `UPDATE notificaciones
     SET estado = 'enviado', procesando_hasta = NULL, updated_at = NOW()
     WHERE id = $1 AND tipo = 'email' AND intentos = $2 AND procesando_hasta IS NOT NULL`,
    [id, attempts],
  );
  if (result.rowCount !== 1) throw new Error(`No se pudo marcar como enviado el email ${id}`);
}

export async function markNotificationFailed(
  id: number,
  attempts: number,
  maxAttempts: number,
): Promise<void> {
  const retryDelayMinutes = Math.min(30, 2 ** Math.max(0, attempts - 1));
  const result = await pool.query(
    `UPDATE notificaciones
     SET estado = 'error',
         procesando_hasta = NULL,
         proximo_intento_en = CASE
           WHEN intentos < max_intentos THEN NOW() + ($2 * INTERVAL '1 minute')
           ELSE NOW()
         END,
         updated_at = NOW()
     WHERE id = $1 AND tipo = 'email' AND intentos = $3`,
    [id, retryDelayMinutes, attempts],
  );
  if (result.rowCount !== 1) {
    throw new Error(`No se pudo registrar el error del email ${id} (máximo ${maxAttempts})`);
  }
}

export async function getAdminNotifications(adminId: number): Promise<{
  notifications: Array<{
    id: number;
    asunto: string;
    cuerpo: string;
    created_at: Date;
    leida_en: Date | null;
  }>;
  unreadCount: number;
}> {
  const [notificationsResult, unreadResult] = await Promise.all([
    pool.query(
      `SELECT id, asunto, cuerpo, created_at, leida_en
       FROM notificaciones
       WHERE tipo = 'admin_panel' AND metadata->>'adminId' = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 100`,
      [String(adminId)],
    ),
    pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM notificaciones
       WHERE tipo = 'admin_panel'
         AND metadata->>'adminId' = $1
         AND leida_en IS NULL`,
      [String(adminId)],
    ),
  ]);
  return {
    notifications: notificationsResult.rows,
    unreadCount: Number(unreadResult.rows[0]?.count ?? 0),
  };
}

export async function markAdminNotificationRead(id: number, adminId: number): Promise<boolean> {
  const result = await pool.query(
    `UPDATE notificaciones
     SET leida_en = COALESCE(leida_en, NOW()), updated_at = NOW()
     WHERE id = $1
       AND tipo = 'admin_panel'
       AND metadata->>'adminId' = $2`,
    [id, String(adminId)],
  );
  return result.rowCount === 1;
}

/** Encola un email suelto (por ejemplo, el de recuperar la contraseña). */
export async function enqueueEmail(input: {
  negocioId?: number | null;
  dedupeKey: string;
  to: string;
  subject: string;
  body: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const client = await pool.connect();
  try {
    await enqueue(
      client,
      input.negocioId ?? null,
      input.dedupeKey,
      'email',
      input.to,
      input.subject,
      input.body,
      input.metadata ?? {},
    );
  } finally {
    client.release();
  }
}

async function enqueue(
  client: PoolClient,
  negocioId: number | null,
  dedupeKey: string,
  type: 'email' | 'admin_panel',
  destination: string,
  subject: string,
  body: string,
  metadata: Record<string, unknown>,
  state: 'pendiente' | 'enviado' = 'pendiente',
): Promise<void> {
  await client.query(
    `INSERT INTO notificaciones
       (negocio_id, tipo, destino, asunto, cuerpo, estado, dedupe_key, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
    [negocioId, type, destination, subject, body, state, dedupeKey, JSON.stringify(metadata)],
  );
}

function formatCurrency(value: string): string {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(Number(value));
}
