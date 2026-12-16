import { getMercadoPagoClients } from './mercadopago.client.js';

export async function refundPayment(paymentId: string, amount?: number): Promise<void> {
  const { refund } = getMercadoPagoClients();
  const requestOptions = { idempotencyKey: `turno-refund-${paymentId}` };

  let result;
  if (amount === undefined) {
    result = await refund.total({ payment_id: paymentId, requestOptions });
  } else {
    result = await refund.create({
      payment_id: paymentId,
      body: { amount },
      requestOptions,
    });
  }

  if (result.status !== 'approved') {
    throw new Error(`Mercado Pago no confirmó el reembolso (${result.status ?? 'estado desconocido'})`);
  }
}
