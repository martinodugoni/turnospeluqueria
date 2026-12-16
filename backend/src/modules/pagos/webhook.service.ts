import { HttpError } from '../../middlewares/http-error.js';
import { getMercadoPagoForNegocio } from './mercadopago.client.js';
import { recordApprovedPayment, updateRefundStatus } from './pagos.repository.js';
import { refundPayment } from './refunds.service.js';

export async function processPaymentNotification(paymentId: string, negocioId: number): Promise<void> {
  const { payment } = (await getMercadoPagoForNegocio(negocioId)).clients;
  const details = await payment.get({ id: paymentId });

  if (String(details.id) !== paymentId) {
    throw new HttpError(400, 'El identificador del pago no coincide');
  }
  if (details.status !== 'approved') return;

  const turnId = Number(details.external_reference);
  if (!Number.isSafeInteger(turnId) || turnId < 1) {
    console.error(`Pago aprobado ${paymentId} no tiene una referencia de turno válida.`);
    await refundPayment(negocioId, paymentId);
    return;
  }
  if (typeof details.transaction_amount !== 'number' || !details.currency_id) {
    await refundPayment(negocioId, paymentId);
    return;
  }

  const result = await recordApprovedPayment({
    paymentId,
    turnId,
    negocioId,
    preferenceId: null,
    amount: details.transaction_amount,
    currency: details.currency_id,
  });

  if (result.action === 'unknown_turn') {
    console.error(`Pago aprobado ${paymentId} del local ${negocioId} referencia un turno inexistente ${turnId}.`);
    await refundPayment(negocioId, paymentId);
    return;
  }
  if (result.action !== 'refund') return;

  try {
    await refundPayment(negocioId, paymentId);
    await updateRefundStatus(paymentId, 'refunded');
  } catch (error) {
    await updateRefundStatus(paymentId, 'refund_error');
    throw error;
  }
}
