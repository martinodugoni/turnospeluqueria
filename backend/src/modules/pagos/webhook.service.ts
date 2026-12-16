import { HttpError } from '../../middlewares/http-error.js';
import { getMercadoPagoClients } from './mercadopago.client.js';
import { recordApprovedPayment, updateRefundStatus } from './pagos.repository.js';
import { refundPayment } from './refunds.service.js';

export async function processPaymentNotification(paymentId: string): Promise<void> {
  const { payment } = getMercadoPagoClients();
  const details = await payment.get({ id: paymentId });

  if (String(details.id) !== paymentId) {
    throw new HttpError(400, 'El identificador del pago no coincide');
  }
  if (details.status !== 'approved') return;

  const turnId = Number(details.external_reference);
  if (!Number.isSafeInteger(turnId) || turnId < 1) {
    console.error(`Pago aprobado ${paymentId} no tiene una referencia de turno válida.`);
    await refundPayment(paymentId);
    return;
  }
  if (typeof details.transaction_amount !== 'number' || !details.currency_id) {
    await refundPayment(paymentId);
    return;
  }

  const result = await recordApprovedPayment({
    paymentId,
    turnId,
    preferenceId: null,
    amount: details.transaction_amount,
    currency: details.currency_id,
  });

  if (result.action === 'unknown_turn') {
    console.error(`Pago aprobado ${paymentId} referencia un turno inexistente ${turnId}.`);
    await refundPayment(paymentId);
    return;
  }
  if (result.action !== 'refund') return;

  try {
    await refundPayment(paymentId);
    await updateRefundStatus(paymentId, 'refunded');
  } catch (error) {
    await updateRefundStatus(paymentId, 'refund_error');
    throw error;
  }
}
