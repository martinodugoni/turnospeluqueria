import { pool } from '../../config/db.js';
import { enqueueTurnEvent } from '../notificaciones/notificaciones.repository.js';

export interface ApprovedPayment {
  paymentId: string;
  turnId: number;
  negocioId: number;
  preferenceId: string | null;
  amount: number;
  currency: string;
}

export type PaymentProcessingResult =
  | { action: 'confirmed' }
  | { action: 'refund'; turnId: number }
  | { action: 'already_processed' }
  | { action: 'unknown_turn' };

export async function recordApprovedPayment(payment: ApprovedPayment): Promise<PaymentProcessingResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query<{ estado: string }>(
      'SELECT estado FROM pagos WHERE mp_payment_id = $1 FOR UPDATE',
      [payment.paymentId],
    );
    if (existing.rows[0]) {
      const status = existing.rows[0].estado;
      await client.query('COMMIT');
      return status === 'refund_pending' || status === 'refund_error'
        ? { action: 'refund', turnId: payment.turnId }
        : { action: 'already_processed' };
    }

    const turnResult = await client.query<{
      id: number;
      estado: string;
      hold_expira_en: Date | null;
      hold_active: boolean;
      monto_sena: string;
      mp_preference_id: string | null;
    }>(
      `SELECT id, estado, hold_expira_en, hold_expira_en > NOW() AS hold_active,
              monto_sena, mp_preference_id
       FROM turnos WHERE id = $1 AND negocio_id = $2 FOR UPDATE`,
      [payment.turnId, payment.negocioId],
    );
    const turn = turnResult.rows[0];
    if (!turn) {
      await client.query('ROLLBACK');
      return { action: 'unknown_turn' };
    }

    const amountMatches = payment.currency === 'ARS'
      && Math.round(payment.amount * 100) === Math.round(Number(turn.monto_sena) * 100);
    const canConfirm = amountMatches
      && turn.estado === 'esperandoConfirmacion'
      && turn.hold_expira_en !== null
      && turn.hold_active;

    let status: 'approved' | 'refund_pending' = 'refund_pending';
    if (canConfirm) {
      const confirmed = await client.query(
        'SELECT * FROM confirmar_turno($1, $2)',
        [payment.turnId, payment.paymentId],
      );
      if (confirmed.rowCount === 1) {
        status = 'approved';
        await enqueueTurnEvent(client, payment.turnId, 'confirmado');
      } else {
        await client.query(
          `UPDATE turnos
           SET estado = 'expirado',
               hold_expira_en = NULL,
               updated_at = NOW()
           WHERE id = $1 AND estado = 'esperandoConfirmacion'`,
          [payment.turnId],
        );
      }
    } else {
      await client.query(
        `UPDATE turnos
         SET estado = 'expirado',
             hold_expira_en = NULL,
             updated_at = NOW()
         WHERE id = $1 AND estado = 'esperandoConfirmacion'`,
        [payment.turnId],
      );
    }

    await client.query(
      `INSERT INTO pagos (turno_id, mp_payment_id, mp_preference_id, estado, monto, moneda)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        payment.turnId,
        payment.paymentId,
        payment.preferenceId ?? turn.mp_preference_id,
        status,
        payment.amount,
        payment.currency,
      ],
    );
    await client.query('COMMIT');

    return status === 'approved'
      ? { action: 'confirmed' }
      : { action: 'refund', turnId: payment.turnId };
  } catch (error) {
    await client.query('ROLLBACK');
    if (isUniqueViolation(error)) {
      const existing = await pool.query<{ estado: string }>(
        'SELECT estado FROM pagos WHERE mp_payment_id = $1',
        [payment.paymentId],
      );
      if (existing.rows[0]?.estado === 'refund_pending' || existing.rows[0]?.estado === 'refund_error') {
        return { action: 'refund', turnId: payment.turnId };
      }
      if (existing.rows[0]) return { action: 'already_processed' };
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function updateRefundStatus(paymentId: string, status: 'refunded' | 'refund_error'): Promise<void> {
  await pool.query(
    `UPDATE pagos
     SET estado = $2,
         updated_at = NOW()
     WHERE mp_payment_id = $1 AND estado IN ('refund_pending', 'refund_error', 'refund_processing')`,
    [paymentId, status],
  );
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}
