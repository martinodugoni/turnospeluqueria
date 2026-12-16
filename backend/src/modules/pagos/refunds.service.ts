import { getMercadoPagoForNegocio } from './mercadopago.client.js';

export async function refundPayment(negocioId: number, paymentId: string, amount?: number): Promise<void> {
  const { refund } = (await getMercadoPagoForNegocio(negocioId)).clients;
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
