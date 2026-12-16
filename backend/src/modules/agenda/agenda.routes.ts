import { Router } from 'express';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { daysQuerySchema, slotsQuerySchema } from './agenda.schemas.js';
import { ensureActiveService, listAvailableDays, listAvailableSlots } from './agenda.repository.js';

export const agendaRouter = Router();

agendaRouter.get('/dias', asyncHandler(async (req, res) => {
  const { mes, servicio } = daysQuerySchema.parse(req.query);
  await ensureActiveService(servicio);
  const dias = await listAvailableDays(mes, servicio);
  res.json({ success: true, data: { dias } });
}));

agendaRouter.get('/horarios', asyncHandler(async (req, res) => {
  const { fecha, servicio } = slotsQuerySchema.parse(req.query);
  await ensureActiveService(servicio);
  const horarios = await listAvailableSlots(fecha, servicio);
  res.json({ success: true, data: { horarios } });
}));
