import { pool } from '../../config/db.js';
import { enqueueTurnEvent } from '../notificaciones/notificaciones.repository.js';

export type CancellationResult =
  | { action: 'cancelled'; turnId: number; negocioId: number; paymentId: string | null }
  | { action: 'already_cancelled'; turnId: number; negocioId: number; paymentId: string | null }
  | { action: 'not_found' }
  | { action: 'not_cancellable'; state: string }
  | { action: 'outside_cancellation_window' };

export async function cancelTurn(input: {
  turnId: number;
  userId?: number;
  /** Local del administrador que cancela. */
  negocioId?: number;
  isAdmin: boolean;
}): Promise<CancellationResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const turnResult = await client.query<{
      id: number;
      usuario_id: number;
      negocio_id: number;
      inicio: Date;
      estado: string;
    }>(
      `SELECT id, usuario_id, negocio_id, inicio, estado
       FROM turnos
       WHERE id = $1
       FOR UPDATE`,
      [input.turnId],
    );
    const turn = turnResult.rows[0];
    const allowed = turn && (input.isAdmin
      ? turn.negocio_id === input.negocioId
      : turn.usuario_id === input.userId);
    if (!turn || !allowed) {
      await client.query('ROLLBACK');
      return { action: 'not_found' };
    }

    const paymentResult = await client.query<{ mp_payment_id: string; estado: string }>(
      `SELECT mp_payment_id, estado
       FROM pagos
       WHERE turno_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 1
       FOR UPDATE`,
      [input.turnId],
    );
    const payment = paymentResult.rows[0];

    if (turn.estado === 'cancelado') {
      if (payment?.estado === 'approved') {
        await client.query(
          `UPDATE pagos
           SET estado = 'refund_pending', updated_at = NOW()
           WHERE mp_payment_id = $1`,
          [payment.mp_payment_id],
        );
      }
      await client.query('COMMIT');
      return {
        action: 'already_cancelled',
        turnId: turn.id,
        negocioId: turn.negocio_id,
        paymentId: payment && ['approved', 'refund_pending', 'refund_error', 'refund_processing'].includes(payment.estado)
          ? payment.mp_payment_id
          : null,
      };
    }
    if (turn.estado !== 'confirmado' && turn.estado !== 'esperandoConfirmacion') {
      await client.query('ROLLBACK');
      return { action: 'not_cancellable', state: turn.estado };
    }

    if (!input.isAdmin && turn.estado === 'confirmado') {
      const configResult = await client.query<{ valor: string; ahora: Date }>(
        `SELECT config_int($1, 'horas_cancelacion', 24)::TEXT AS valor, NOW() AS ahora`,
        [turn.negocio_id],
      );
      const cancellationHours = Number(configResult.rows[0]?.valor ?? 24);
      if (!Number.isSafeInteger(cancellationHours) || cancellationHours < 0 || cancellationHours > 720) {
        throw new Error('La configuración horas_cancelacion debe ser un entero entre 0 y 720');
      }
      const now = configResult.rows[0]?.ahora ?? new Date();
      const deadline = now.getTime() + cancellationHours * 60 * 60 * 1000;
      if (turn.inicio.getTime() <= deadline) {
        await client.query('ROLLBACK');
        return { action: 'outside_cancellation_window' };
      }
    }

    await client.query(
      `UPDATE turnos
       SET estado = 'cancelado',
           hold_expira_en = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [turn.id],
    );

    let paymentId: string | null = null;
    if (payment && ['approved', 'refund_pending', 'refund_error', 'refund_processing'].includes(payment.estado)) {
      paymentId = payment.mp_payment_id;
      if (payment.estado === 'approved' || payment.estado === 'refund_error') {
        await client.query(
          `UPDATE pagos
           SET estado = 'refund_pending', updated_at = NOW()
           WHERE mp_payment_id = $1`,
          [paymentId],
        );
      }
    }

    await enqueueTurnEvent(client, turn.id, 'cancelado');
    await client.query('COMMIT');
    return { action: 'cancelled', turnId: turn.id, negocioId: turn.negocio_id, paymentId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function claimRefund(paymentId: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE pagos
     SET estado = 'refund_processing', updated_at = NOW()
     WHERE mp_payment_id = $1
       AND (
         estado = 'refund_pending'
         OR estado = 'refund_error'
         OR (estado = 'refund_processing' AND updated_at < NOW() - INTERVAL '5 minutes')
       )`,
    [paymentId],
  );
  return result.rowCount === 1;
}
