import { MercadoPagoConfig, Payment, PaymentRefund, Preference } from 'mercadopago';
import { env } from '../../config/env.js';
import { HttpError } from '../../middlewares/http-error.js';

export function getMercadoPagoClients() {
  if (!env.MP_ACCESS_TOKEN) {
    throw new HttpError(503, 'La integración con Mercado Pago no está configurada');
  }

  const config = new MercadoPagoConfig({
    accessToken: env.MP_ACCESS_TOKEN,
    options: { timeout: 5000 },
  });
  return {
    preference: new Preference(config),
    payment: new Payment(config),
    refund: new PaymentRefund(config),
  };
}

export function requireWebhookConfiguration(): void {
  if (!env.MP_WEBHOOK_SECRET) {
    throw new HttpError(503, 'El webhook de Mercado Pago no está configurado');
  }
}
