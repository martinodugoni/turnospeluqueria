import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { requireAuth } from '../../middlewares/auth.js';
import { HttpError } from '../../middlewares/http-error.js';
import { cancelCustomerTurn } from './cancelaciones.service.js';
import { listCustomerTurns } from './turnos-mios.repository.js';

// Rutas del cliente que no dependen de un local. Las reservas se hacen
// desde /api/negocios/:slug/turnos.
export const turnsRouter = Router();

turnsRouter.post('/:id/cancelar', requireAuth, asyncHandler(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Tenés que iniciar sesión');
  const turnId = z.coerce.number().int().positive().parse(req.params.id);
  const result = await cancelCustomerTurn(turnId, req.user.id);
  res.json({ success: true, data: result });
}));

turnsRouter.get('/mios', requireAuth, asyncHandler(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Tenés que iniciar sesión');
  const turnos = await listCustomerTurns(req.user.id);
  res.json({ success: true, data: { turnos } });
}));
