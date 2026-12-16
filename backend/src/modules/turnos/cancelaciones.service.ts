import { HttpError } from '../../middlewares/http-error.js';
import { refundPayment } from '../pagos/refunds.service.js';
import { updateRefundStatus } from '../pagos/pagos.repository.js';
import { cancelTurn, claimRefund } from './cancelaciones.repository.js';

export interface TurnCancellationResponse {
  turnId: number;
  state: 'cancelado';
  refundStatus: 'refunded' | 'pending' | 'not_required';
  alreadyCancelled: boolean;
}

export async function cancelCustomerTurn(turnId: number, userId: number): Promise<TurnCancellationResponse> {
  return cancel(turnId, { userId, isAdmin: false });
}

export async function cancelAdminTurn(turnId: number, negocioId: number): Promise<TurnCancellationResponse> {
  return cancel(turnId, { isAdmin: true, negocioId });
}

async function cancel(
  turnId: number,
  input: { userId?: number; negocioId?: number; isAdmin: boolean },
): Promise<TurnCancellationResponse> {
  const result = await cancelTurn({ turnId, ...input });
  if (result.action === 'not_found') throw new HttpError(404, 'Turno no encontrado');
  if (result.action === 'not_cancellable') {
    throw new HttpError(409, `No se puede cancelar un turno en estado ${result.state}`);
  }
  if (result.action === 'outside_cancellation_window') {
    throw new HttpError(409, 'Ya pasó el plazo para cancelar este turno');
  }
  if (!result.paymentId) {
    return {
      turnId: result.turnId,
      state: 'cancelado',
      refundStatus: 'not_required',
      alreadyCancelled: result.action === 'already_cancelled',
    };
  }

  const claimed = await claimRefund(result.paymentId);
  if (!claimed) {
    return {
      turnId: result.turnId,
      state: 'cancelado',
      refundStatus: 'pending',
      alreadyCancelled: result.action === 'already_cancelled',
    };
  }

  try {
    await refundPayment(result.negocioId, result.paymentId);
    await updateRefundStatus(result.paymentId, 'refunded');
    return {
      turnId: result.turnId,
      state: 'cancelado',
      refundStatus: 'refunded',
      alreadyCancelled: result.action === 'already_cancelled',
    };
  } catch (error) {
    try {
      await updateRefundStatus(result.paymentId, 'refund_error');
    } catch (statusError) {
      console.error(`No se pudo guardar el error del reembolso ${result.paymentId}:`, statusError);
    }
    console.error(`No se pudo reembolsar el pago ${result.paymentId} del turno ${turnId}:`, error);
    throw new HttpError(502, 'El turno se canceló, pero el reembolso no pudo confirmarse. Reintenta la solicitud.');
  }
}
