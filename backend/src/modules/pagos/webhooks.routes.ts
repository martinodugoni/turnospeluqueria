import { Router } from 'express';
import { WebhookSignatureValidator } from 'mercadopago';
import { env } from '../../config/env.js';
import { z } from 'zod';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { HttpError } from '../../middlewares/http-error.js';
import { requireWebhookConfiguration } from './mercadopago.client.js';
import { processPaymentNotification } from './webhook.service.js';
import { processSubscriptionNotification } from '../suscripcion/suscripcion.service.js';

export const webhooksRouter = Router();

webhooksRouter.post('/mercadopago', asyncHandler(async (req, res) => {
  requireWebhookConfiguration();

  const rawDataId = req.query['data.id'];
  const dataId = Array.isArray(rawDataId) ? rawDataId[0] : rawDataId;
  const eventType = req.query.type ?? req.body?.type;
  if (eventType !== 'payment' && eventType !== 'payment.updated') {
    res.sendStatus(200);
    return;
  }
  if (typeof dataId !== 'string' || !/^\d+$/.test(dataId)) {
    throw new HttpError(400, 'La notificación no contiene un identificador de pago válido');
  }

  try {
    WebhookSignatureValidator.validate({
      xSignature: req.header('x-signature'),
      xRequestId: req.header('x-request-id'),
      dataId,
      secret: env.MP_WEBHOOK_SECRET,
      toleranceSeconds: 300,
    });
  } catch {
    throw new HttpError(401, 'Firma de webhook inválida');
  }

  const negocio = z.coerce.number().int().positive().safeParse(req.query.negocio);
  if (!negocio.success) {
    throw new HttpError(400, 'La notificación no indica a qué local pertenece');
  }

  await processPaymentNotification(dataId, negocio.data);
  res.sendStatus(200);
}));

// Suscripciones de los locales a la plataforma (cuenta de Mercado Pago de la plataforma).
webhooksRouter.post('/suscripciones', asyncHandler(async (req, res) => {
  const rawDataId = req.query['data.id'] ?? req.body?.data?.id;
  const dataId = String(Array.isArray(rawDataId) ? rawDataId[0] : rawDataId ?? '');
  const eventType = String(req.query.type ?? req.body?.type ?? '');
  if (!['subscription_preapproval', 'subscription_authorized_payment'].includes(eventType)) {
    res.sendStatus(200);
    return;
  }
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(dataId)) throw new HttpError(400, 'Identificador inválido');
  const secret = env.SUBSCRIPTION_WEBHOOK_SECRET || env.MP_WEBHOOK_SECRET;
  if (!secret) throw new HttpError(503, 'El webhook de suscripciones no está configurado');
  try {
    WebhookSignatureValidator.validate({
      xSignature: req.header('x-signature'),
      xRequestId: req.header('x-request-id'),
      dataId,
      secret,
      toleranceSeconds: 300,
    });
  } catch {
    throw new HttpError(401, 'Firma de webhook inválida');
  }
  await processSubscriptionNotification(eventType, dataId);
  res.sendStatus(200);
}));
