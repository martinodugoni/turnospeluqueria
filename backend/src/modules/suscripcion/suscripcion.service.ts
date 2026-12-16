import type { PoolClient } from 'pg';
import { pool, query } from '../../config/db.js';
import { env } from '../../config/env.js';
import { HttpError } from '../../middlewares/http-error.js';

const MP_API = 'https://api.mercadopago.com';
/** Días extra después del vencimiento, por si el cobro se demora. */
const GRACE_DAYS = 3;

export type PlanState = 'prueba' | 'pendiente' | 'activa' | 'pausada' | 'cancelada';

export interface PlanStatus {
  habilitada: boolean;
  estado: PlanState;
  puedeReservar: boolean;
  pruebaHasta: Date;
  pagadoHasta: Date | null;
  diasRestantes: number;
  precio: number;
}

/** El cobro de suscripciones está activo solo si hay precio y cuenta configurados. */
export function subscriptionsEnabled(): boolean {
  return env.SUBSCRIPTION_PRICE_ARS > 0 && Boolean(env.SUBSCRIPTION_MP_ACCESS_TOKEN);
}

export async function getPlanStatus(negocioId: number): Promise<PlanStatus> {
  const result = await query<{ plan_estado: PlanState; prueba_hasta: Date; pagado_hasta: Date | null; hasta: Date }>(
    `SELECT plan_estado, prueba_hasta, pagado_hasta, GREATEST(prueba_hasta, COALESCE(pagado_hasta, prueba_hasta)) AS hasta
     FROM negocios WHERE id = $1`,
    [negocioId],
  );
  const row = result.rows[0];
  if (!row) throw new HttpError(404, 'No encontramos ese local');
  const enabled = subscriptionsEnabled();
  const msLeft = row.hasta.getTime() - Date.now();
  return {
    habilitada: enabled,
    estado: row.plan_estado,
    puedeReservar: !enabled || msLeft > 0,
    pruebaHasta: row.prueba_hasta,
    pagadoHasta: row.pagado_hasta,
    diasRestantes: Math.max(0, Math.ceil(msLeft / 86_400_000)),
    precio: env.SUBSCRIPTION_PRICE_ARS,
  };
}

/** Corta las reservas de un local con la prueba y la suscripción vencidas. */
export async function assertCanTakeBookings(negocioId: number): Promise<void> {
  const status = await getPlanStatus(negocioId);
  if (!status.puedeReservar) {
    throw new HttpError(403, 'Este local no está tomando reservas online por ahora. Comunicate directamente con el local.');
  }
}

async function mpFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${MP_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.SUBSCRIPTION_MP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = (body as { message?: string }).message ?? `HTTP ${response.status}`;
    throw new Error(`Mercado Pago (suscripción) respondió: ${message}`);
  }
  return body as T;
}

/** Para las acciones del panel: el error real va al log y el local ve un mensaje claro. */
async function mpFetchForAdmin<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await mpFetch<T>(path, init);
  } catch (error) {
    console.error('Error con la suscripción en Mercado Pago:', error);
    throw new HttpError(502, 'No pudimos conectar con Mercado Pago. Probá de nuevo en unos minutos.');
  }
}

interface Preapproval {
  id: string;
  status: 'pending' | 'authorized' | 'paused' | 'cancelled';
  init_point?: string;
  external_reference?: string;
  next_payment_date?: string;
}

const statusMap: Record<Preapproval['status'], PlanState> = {
  pending: 'pendiente',
  authorized: 'activa',
  paused: 'pausada',
  cancelled: 'cancelada',
};

/** Crea la suscripción en Mercado Pago y devuelve el link para que el local la autorice. */
export async function startSubscription(negocioId: number, payerEmail: string): Promise<string> {
  if (!subscriptionsEnabled()) throw new HttpError(503, 'El cobro de suscripciones no está configurado en el servidor');
  const negocio = await query<{ nombre: string; plan_estado: PlanState; suscripcion_mp_id: string | null }>(
    'SELECT nombre, plan_estado, suscripcion_mp_id FROM negocios WHERE id = $1',
    [negocioId],
  );
  const row = negocio.rows[0];
  if (!row) throw new HttpError(404, 'No encontramos ese local');
  if (row.plan_estado === 'activa') throw new HttpError(409, 'La suscripción ya está activa');

  const preapproval = await mpFetchForAdmin<Preapproval>('/preapproval', {
    method: 'POST',
    body: JSON.stringify({
      reason: `Turnos online - ${row.nombre}`.slice(0, 120),
      external_reference: `negocio:${negocioId}`,
      payer_email: payerEmail,
      back_url: `${env.FRONTEND_URL.replace(/\/$/, '')}/admin?tab=plan&suscripcion=volvio`,
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: env.SUBSCRIPTION_PRICE_ARS,
        currency_id: 'ARS',
      },
      ...(env.SUBSCRIPTION_NOTIFICATION_URL ? { notification_url: env.SUBSCRIPTION_NOTIFICATION_URL } : {}),
      status: 'pending',
    }),
  });
  if (!preapproval.init_point) throw new HttpError(502, 'Mercado Pago no devolvió el link para activar el plan. Probá de nuevo.');
  await query(
    `UPDATE negocios
     SET suscripcion_mp_id = $2,
         plan_estado = CASE WHEN plan_estado = 'prueba' THEN 'prueba' ELSE 'pendiente' END,
         suscripcion_actualizada_en = NOW()
     WHERE id = $1`,
    [negocioId, preapproval.id],
  );
  return preapproval.init_point;
}

export async function cancelSubscription(negocioId: number): Promise<void> {
  const result = await query<{ suscripcion_mp_id: string | null }>('SELECT suscripcion_mp_id FROM negocios WHERE id = $1', [negocioId]);
  const id = result.rows[0]?.suscripcion_mp_id;
  if (!id) throw new HttpError(409, 'Este local no tiene una suscripción para cancelar');
  if (subscriptionsEnabled()) {
    await mpFetchForAdmin(`/preapproval/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ status: 'cancelled' }) });
  }
  await query(
    `UPDATE negocios SET plan_estado = 'cancelada', suscripcion_actualizada_en = NOW() WHERE id = $1`,
    [negocioId],
  );
}

function negocioFromReference(reference: string | undefined): number | null {
  const match = /^negocio:(\d+)$/.exec(reference ?? '');
  return match ? Number(match[1]) : null;
}

/** Aplica el estado de una suscripción consultado a Mercado Pago. */
export async function applyPreapprovalState(input: {
  preapprovalId: string;
  status: Preapproval['status'];
  externalReference?: string;
}): Promise<void> {
  const negocioId = negocioFromReference(input.externalReference);
  if (!negocioId) return;
  await query(
    `UPDATE negocios
     SET plan_estado = $3, suscripcion_mp_id = $2, suscripcion_actualizada_en = NOW()
     WHERE id = $1 AND (suscripcion_mp_id IS NULL OR suscripcion_mp_id = $2)`,
    [negocioId, input.preapprovalId, statusMap[input.status]],
  );
}

/**
 * Registra un cobro de la suscripción. Cuando queda aprobado extiende el
 * período pagado un mes (más unos días de gracia), una sola vez por pago:
 * Mercado Pago avisa varias veces mientras el cobro cambia de estado.
 */
export async function applySubscriptionPayment(input: {
  paymentId: string;
  preapprovalId: string;
  amount: number;
  status: string;
}): Promise<'extended' | 'ignored' | 'duplicate'> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    const negocio = await client.query<{ id: number }>(
      'SELECT id FROM negocios WHERE suscripcion_mp_id = $1 FOR UPDATE',
      [input.preapprovalId],
    );
    const negocioId = negocio.rows[0]?.id;
    if (!negocioId) {
      await client.query('ROLLBACK');
      return 'ignored';
    }
    const inserted = await client.query(
      `INSERT INTO suscripcion_pagos (negocio_id, pago_mp_id, monto, estado)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (pago_mp_id) DO UPDATE SET estado = EXCLUDED.estado
       WHERE suscripcion_pagos.estado <> 'approved'
       RETURNING id`,
      [negocioId, input.paymentId, input.amount, input.status],
    );
    if (inserted.rowCount !== 1) {
      await client.query('ROLLBACK');
      return 'duplicate';
    }
    if (input.status !== 'approved') {
      await client.query('COMMIT');
      return 'ignored';
    }
    const updated = await client.query<{ pagado_hasta: Date }>(
      `UPDATE negocios
       SET pagado_hasta = GREATEST(NOW(), COALESCE(pagado_hasta, NOW()), prueba_hasta) + INTERVAL '1 month' + make_interval(days => $2),
           plan_estado = CASE WHEN plan_estado = 'cancelada' THEN plan_estado ELSE 'activa' END,
           suscripcion_actualizada_en = NOW()
       WHERE id = $1
       RETURNING pagado_hasta`,
      [negocioId, GRACE_DAYS],
    );
    await client.query(
      'UPDATE suscripcion_pagos SET periodo_hasta = $2 WHERE pago_mp_id = $1',
      [input.paymentId, updated.rows[0].pagado_hasta],
    );
    await client.query('COMMIT');
    return 'extended';
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Procesa una notificación de Mercado Pago consultando el dato real a la API. */
export async function processSubscriptionNotification(type: string, dataId: string): Promise<void> {
  if (!subscriptionsEnabled()) return;
  if (type === 'subscription_preapproval') {
    const preapproval = await mpFetch<Preapproval>(`/preapproval/${encodeURIComponent(dataId)}`);
    await applyPreapprovalState({
      preapprovalId: preapproval.id,
      status: preapproval.status,
      externalReference: preapproval.external_reference,
    });
    return;
  }
  if (type === 'subscription_authorized_payment') {
    const payment = await mpFetch<{
      id: number | string;
      preapproval_id: string;
      transaction_amount: number;
      payment?: { id?: number | string; status?: string };
      status?: string;
    }>(`/authorized_payments/${encodeURIComponent(dataId)}`);
    const status = payment.payment?.status ?? (payment.status === 'processed' ? 'approved' : payment.status ?? 'unknown');
    await applySubscriptionPayment({
      paymentId: String(payment.payment?.id ?? payment.id),
      preapprovalId: payment.preapproval_id,
      amount: Number(payment.transaction_amount),
      status,
    });
  }
}
