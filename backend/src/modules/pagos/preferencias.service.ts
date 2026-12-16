import { env } from '../../config/env.js';
import { HttpError } from '../../middlewares/http-error.js';
import type { ReservedTurn } from '../turnos/turnos.repository.js';
import { expirePendingTurn, savePreferenceId } from '../turnos/turnos.repository.js';
import { getMercadoPagoForNegocio } from './mercadopago.client.js';

export function assertCheckoutConfiguration(): void {
  if (!env.MP_NOTIFICATION_URL) {
    throw new HttpError(503, 'Configurá MP_NOTIFICATION_URL con la URL pública del webhook');
  }
}

/** URL del webhook con el local, para saber con qué cuenta consultar el pago. */
export function notificationUrlFor(negocioId: number): string {
  const url = new URL(env.MP_NOTIFICATION_URL);
  url.searchParams.set('negocio', String(negocioId));
  return url.toString();
}

export async function createTurnPreference(turn: ReservedTurn): Promise<string> {
  try {
    const { clients, viaOAuth } = await getMercadoPagoForNegocio(turn.negocio_id);
    const deposit = Number(turn.monto_sena);
    const fee = viaOAuth && env.MP_MARKETPLACE_FEE_PERCENT > 0
      ? Math.round(deposit * env.MP_MARKETPLACE_FEE_PERCENT) / 100
      : undefined;

    const result = await clients.preference.create({
      body: {
        items: [{
          id: String(turn.servicio_id),
          title: `Seña de turno - ${turn.servicio_nombre} - ${turn.negocio_nombre}`,
          quantity: 1,
          unit_price: deposit,
          currency_id: 'ARS',
        }],
        external_reference: String(turn.id),
        notification_url: notificationUrlFor(turn.negocio_id),
        back_urls: {
          success: env.MP_SUCCESS_URL,
          failure: env.MP_FAILURE_URL,
          pending: env.MP_PENDING_URL,
        },
        auto_return: 'approved',
        expires: true,
        expiration_date_to: new Date(turn.hold_expira_en).toISOString(),
        payment_methods: {
          excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }],
        },
        payer: { email: turn.cliente_email },
        ...(fee ? { marketplace_fee: fee } : {}),
      },
    });

    if (!result.id || !result.init_point) {
      throw new Error('Mercado Pago no devolvió el identificador o la URL de pago');
    }

    const preferenceSaved = await savePreferenceId(turn.id, result.id);
    if (!preferenceSaved) {
      throw new HttpError(409, 'La reserva venció antes de iniciar el pago');
    }
    return env.NODE_ENV === 'production'
      ? result.init_point
      : result.sandbox_init_point ?? result.init_point;
  } catch (error) {
    await releaseTurnAfterPreferenceFailure(turn.id);
    throw error;
  }
}

async function releaseTurnAfterPreferenceFailure(turnId: number): Promise<void> {
  try {
    await expirePendingTurn(turnId);
  } catch (error) {
    console.error(`No se pudo liberar el turno ${turnId} después de fallar la preferencia:`, error);
  }
}
