import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { requireAuth } from '../../middlewares/auth.js';
import { HttpError } from '../../middlewares/http-error.js';
import { cancelCustomerTurn } from './cancelaciones.service.js';
import { rescheduleTurn } from './reprogramar.service.js';
import { findTurnByManageToken, listCustomerTurns } from './turnos-mios.repository.js';
import { manageTokenSchema, rescheduleSchema } from './turnos.schemas.js';

// Rutas del cliente que no dependen de un local. Las reservas se hacen
// desde /api/negocios/:slug/turnos.
export const turnsRouter = Router();
const idSchema = z.coerce.number().int().positive();

const manageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: { message: 'Demasiadas solicitudes. Probá de nuevo en unos minutos.' } },
});

turnsRouter.post('/:id/cancelar', requireAuth, asyncHandler(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Tenés que iniciar sesión');
  const result = await cancelCustomerTurn(idSchema.parse(req.params.id), req.user.id);
  res.json({ success: true, data: result });
}));

turnsRouter.post('/:id/reprogramar', requireAuth, asyncHandler(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Tenés que iniciar sesión');
  const input = rescheduleSchema.parse(req.body);
  const turno = await rescheduleTurn({
    turnId: idSchema.parse(req.params.id),
    newStart: input.inicio,
    professionalId: input.profesionalId ?? null,
    by: { kind: 'cliente', userId: req.user.id },
  });
  res.json({ success: true, data: { turno } });
}));

turnsRouter.get('/mios', requireAuth, asyncHandler(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Tenés que iniciar sesión');
  const turnos = await listCustomerTurns(req.user.id);
  res.json({ success: true, data: { turnos } });
}));

// ---------- Gestión con el link que llega por email (sin iniciar sesión) ----------

async function turnFromToken(rawToken: unknown) {
  const parsed = manageTokenSchema.safeParse(rawToken);
  const turn = parsed.success ? await findTurnByManageToken(parsed.data) : undefined;
  if (!turn) throw new HttpError(404, 'El link no es válido o el turno ya no existe');
  return turn;
}

turnsRouter.get('/gestion/:token', manageLimiter, asyncHandler(async (req, res) => {
  const { usuario_id: _owner, ...turno } = await turnFromToken(req.params.token);
  res.json({ success: true, data: { turno } });
}));

turnsRouter.post('/gestion/:token/cancelar', manageLimiter, asyncHandler(async (req, res) => {
  const turn = await turnFromToken(req.params.token);
  const result = await cancelCustomerTurn(turn.id, turn.usuario_id);
  res.json({ success: true, data: result });
}));

turnsRouter.post('/gestion/:token/reprogramar', manageLimiter, asyncHandler(async (req, res) => {
  const turn = await turnFromToken(req.params.token);
  const input = rescheduleSchema.parse(req.body);
  const turno = await rescheduleTurn({
    turnId: turn.id,
    newStart: input.inicio,
    professionalId: input.profesionalId ?? null,
    by: { kind: 'cliente', userId: turn.usuario_id },
  });
  res.json({ success: true, data: { turno } });
}));
