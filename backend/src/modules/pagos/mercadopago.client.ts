import { MercadoPagoConfig, Payment, PaymentRefund, Preference } from 'mercadopago';
import { env } from '../../config/env.js';
import { HttpError } from '../../middlewares/http-error.js';
import { getNegocioAccessToken } from './mercadopago.oauth.js';

function buildClients(accessToken: string) {
  const config = new MercadoPagoConfig({
    accessToken,
    options: { timeout: 5000 },
  });
  return {
    preference: new Preference(config),
    payment: new Payment(config),
    refund: new PaymentRefund(config),
  };
}

export interface NegocioMercadoPago {
  clients: ReturnType<typeof buildClients>;
  /** true si usa la cuenta propia del local (conectada por OAuth). */
  viaOAuth: boolean;
}

/**
 * Devuelve los clientes de Mercado Pago con la cuenta del local.
 * Solo fuera de producción, si el local no conectó su cuenta, se usa
 * MP_ACCESS_TOKEN para poder probar.
 */
export async function getMercadoPagoForNegocio(negocioId: number): Promise<NegocioMercadoPago> {
  const token = await getNegocioAccessToken(negocioId);
  if (token) return { clients: buildClients(token), viaOAuth: true };

  if (env.NODE_ENV !== 'production' && env.MP_ACCESS_TOKEN) {
    return { clients: buildClients(env.MP_ACCESS_TOKEN), viaOAuth: false };
  }
  throw new HttpError(503, 'Este local todavía no conectó su cuenta de Mercado Pago');
}

export function requireWebhookConfiguration(): void {
  if (!env.MP_WEBHOOK_SECRET) {
    throw new HttpError(503, 'El webhook de Mercado Pago no está configurado');
  }
}
