import { env } from '../../config/env.js';
import { HttpError } from '../../middlewares/http-error.js';
import type { ReservedTurn } from '../turnos/turnos.repository.js';
import { expirePendingTurn, savePreferenceId } from '../turnos/turnos.repository.js';
import { getMercadoPagoClients } from './mercadopago.client.js';

export function assertCheckoutConfiguration(): void {
  if (!env.MP_NOTIFICATION_URL) {
    throw new HttpError(503, 'Configura MP_NOTIFICATION_URL con la URL pública del webhook');
  }
  if (!env.MP_ACCESS_TOKEN) {
    throw new HttpError(503, 'La integración con Mercado Pago no está configurada');
  }
}

export async function createTurnPreference(turn: ReservedTurn): Promise<string> {
  const { preference } = getMercadoPagoClients();
  try {
    const result = await preference.create({
      body: {
        items: [{
          id: String(turn.servicio_id),
          title: `Seña de turno - ${turn.servicio_nombre}`,
          quantity: 1,
          unit_price: Number(turn.monto_sena),
          currency_id: 'ARS',
        }],
        external_reference: String(turn.id),
        notification_url: env.MP_NOTIFICATION_URL,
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
      },
    });

    if (!result.id || !result.init_point) {
      throw new Error('Mercado Pago no devolvió el identificador o la URL de pago');
    }

    const preferenceSaved = await savePreferenceId(turn.id, result.id);
    if (!preferenceSaved) {
      throw new HttpError(409, 'La retención venció antes de iniciar el pago');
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
