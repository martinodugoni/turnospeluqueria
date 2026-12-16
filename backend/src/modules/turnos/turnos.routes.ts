import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { requireAuth } from '../../middlewares/auth.js';
import { HttpError } from '../../middlewares/http-error.js';
import { assertCheckoutConfiguration, createTurnPreference } from '../pagos/preferencias.service.js';
import { cancelCustomerTurn } from './cancelaciones.service.js';
import { listCustomerTurns } from './turnos-mios.repository.js';
import { reserveTurnSchema } from './turnos.schemas.js';
import { reserveTurn } from './turnos.service.js';

export const turnsRouter = Router();

const reservationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: { message: 'Demasiadas solicitudes de reserva. Intenta nuevamente en unos minutos.' },
  },
});

turnsRouter.post('/', requireAuth, reservationLimiter, asyncHandler(async (req, res) => {
  if (!req.user) {
    throw new HttpError(401, 'Debes iniciar sesión');
  }
  assertCheckoutConfiguration();
  const input = reserveTurnSchema.parse(req.body);
  const turno = await reserveTurn(req.user.id, input);
  const initPoint = await createTurnPreference(turno);
  const turnoResponse = {
    id: turno.id,
    servicioId: turno.servicio_id,
    inicio: turno.inicio,
    fin: turno.fin,
    estado: turno.estado,
    holdExpiraEn: turno.hold_expira_en,
    precio: turno.precio_total,
    montoSena: turno.monto_sena,
    saldoLocal: turno.saldo_local,
    servicio: turno.servicio_nombre,
  };
  res.status(201).json({ success: true, data: { turno: turnoResponse, initPoint } });
}));

turnsRouter.post('/:id/cancelar', requireAuth, asyncHandler(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Debes iniciar sesión');
  const turnId = z.coerce.number().int().positive().parse(req.params.id);
  const result = await cancelCustomerTurn(turnId, req.user.id);
  res.json({ success: true, data: result });
}));

turnsRouter.get('/mios', requireAuth, asyncHandler(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Debes iniciar sesión');
  const turnos = await listCustomerTurns(req.user.id);
  res.json({ success: true, data: { turnos } });
}));
