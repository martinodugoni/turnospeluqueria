import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { requireAdmin, requireAuth } from '../../middlewares/auth.js';
import { HttpError } from '../../middlewares/http-error.js';
import { getConfig, updateConfig } from './admin.repository.js';
import { getAdminNotifications, markAdminNotificationRead } from '../notificaciones/notificaciones.repository.js';
import { cancelAdminTurn } from '../turnos/cancelaciones.service.js';
import {
  createAdminBlock,
  createAdminSchedule,
  createAdminService,
  deactivateAdminService,
  deleteAdminBlock,
  deleteAdminSchedule,
  listAdminBlocks,
  listAdminSchedules,
  listAdminServices,
  listAdminTurns,
  updateAdminBlock,
  updateAdminSchedule,
  updateAdminService,
} from './admin.repository.js';

export const adminRouter = Router();
const idSchema = z.coerce.number().int().positive();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((date) => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}, 'Fecha inválida');
const serviceSchema = z.object({
  nombre: z.string().trim().min(2).max(120),
  descripcion: z.string().trim().max(2000).nullable(),
  duracion_min: z.number().int().min(5).max(480),
  precio: z.number().positive().max(1_000_000),
  tipo_sena: z.enum(['fija', 'porcentaje']),
  valor_sena: z.number().positive(),
  activo: z.boolean(),
}).strict().refine((service) => (
  service.tipo_sena === 'porcentaje'
    ? service.valor_sena <= 100
    : service.valor_sena <= service.precio
), {
  message: 'La seña no puede superar el precio del servicio',
  path: ['valor_sena'],
});
const scheduleSchema = z.object({
  dia_semana: z.number().int().min(0).max(6),
  inicio: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  fin: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  activo: z.boolean(),
}).strict().refine((schedule) => schedule.fin > schedule.inicio, {
  message: 'La hora de cierre debe ser posterior al inicio',
  path: ['fin'],
});
const blockSchema = z.object({
  tipo: z.enum(['feriado', 'vacaciones', 'descanso']),
  fecha: dateSchema,
  descripcion: z.string().trim().max(500).nullable(),
  activo: z.boolean(),
}).strict();
const turnFiltersSchema = z.object({
  desde: dateSchema.optional(),
  hasta: dateSchema.optional(),
  estado: z.enum(['esperandoConfirmacion', 'confirmado', 'expirado', 'cancelado', 'completado']).optional(),
}).strict();

const configBodySchema = z.object({
  tiempo_espera_retencion: z.number().int().min(1).max(60).optional(),
  horas_cancelacion: z.number().int().min(0).max(720).optional(),
  intervalo_grilla: z.number().int().min(5).max(240).optional(),
  dias_max_anticipacion: z.number().int().min(1).max(365).optional(),
}).strict().refine((values) => Object.keys(values).length > 0, {
  message: 'Debes enviar al menos una configuración para actualizar',
});

adminRouter.use(requireAuth, requireAdmin);

adminRouter.get('/config', asyncHandler(async (_req, res) => {
  const config = await getConfig();
  res.json({ success: true, data: { config } });
}));

adminRouter.put('/config', asyncHandler(async (req, res) => {
  const values = configBodySchema.parse(req.body);
  const config = await updateConfig(values);
  res.json({ success: true, data: { config } });
}));

adminRouter.get('/servicios', asyncHandler(async (_req, res) => {
  const servicios = await listAdminServices();
  res.json({ success: true, data: { servicios } });
}));

adminRouter.post('/servicios', asyncHandler(async (req, res) => {
  const service = serviceSchema.parse(req.body);
  const servicio = await createAdminService(service);
  res.status(201).json({ success: true, data: { servicio } });
}));

adminRouter.put('/servicios/:id', asyncHandler(async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const service = serviceSchema.parse(req.body);
  const servicio = await updateAdminService(id, service);
  res.json({ success: true, data: { servicio } });
}));

adminRouter.delete('/servicios/:id', asyncHandler(async (req, res) => {
  await deactivateAdminService(idSchema.parse(req.params.id));
  res.json({ success: true });
}));

adminRouter.get('/horarios', asyncHandler(async (_req, res) => {
  const horarios = await listAdminSchedules();
  res.json({ success: true, data: { horarios } });
}));

adminRouter.post('/horarios', asyncHandler(async (req, res) => {
  const schedule = scheduleSchema.parse(req.body);
  const horario = await createAdminSchedule(schedule);
  res.status(201).json({ success: true, data: { horario } });
}));

adminRouter.put('/horarios/:id', asyncHandler(async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const schedule = scheduleSchema.parse(req.body);
  const horario = await updateAdminSchedule(id, schedule);
  res.json({ success: true, data: { horario } });
}));

adminRouter.delete('/horarios/:id', asyncHandler(async (req, res) => {
  await deleteAdminSchedule(idSchema.parse(req.params.id));
  res.json({ success: true });
}));

adminRouter.get('/bloqueos', asyncHandler(async (_req, res) => {
  const bloqueos = await listAdminBlocks();
  res.json({ success: true, data: { bloqueos } });
}));

adminRouter.post('/bloqueos', asyncHandler(async (req, res) => {
  const block = blockSchema.parse(req.body);
  const bloqueo = await createAdminBlock(block);
  res.status(201).json({ success: true, data: { bloqueo } });
}));

adminRouter.put('/bloqueos/:id', asyncHandler(async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const block = blockSchema.parse(req.body);
  const bloqueo = await updateAdminBlock(id, block);
  res.json({ success: true, data: { bloqueo } });
}));

adminRouter.delete('/bloqueos/:id', asyncHandler(async (req, res) => {
  await deleteAdminBlock(idSchema.parse(req.params.id));
  res.json({ success: true });
}));

adminRouter.get('/turnos', asyncHandler(async (req, res) => {
  const filters = turnFiltersSchema.parse(req.query);
  const fromDate = filters.desde ?? new Date().toISOString().slice(0, 10);
  const untilDate = filters.hasta ?? fromDate;
  if (untilDate < fromDate) {
    throw new HttpError(400, 'La fecha hasta debe ser igual o posterior a desde');
  }
  const rangeLength = (Date.parse(`${untilDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000;
  if (rangeLength > 90) {
    throw new HttpError(400, 'El rango de consulta no puede superar 90 días');
  }
  const turnos = await listAdminTurns({ desde: fromDate, hasta: untilDate, estado: filters.estado });
  res.json({ success: true, data: { turnos } });
}));

adminRouter.get('/notificaciones', asyncHandler(async (req, res) => {
  const result = await getAdminNotifications(req.user!.id);
  res.json({ success: true, data: result });
}));

adminRouter.patch('/notificaciones/:id/leida', asyncHandler(async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const updated = await markAdminNotificationRead(id, req.user!.id);
  if (!updated) {
    res.status(404).json({ success: false, error: 'Notificación no encontrada' });
    return;
  }
  res.json({ success: true });
}));

adminRouter.post('/turnos/:id/cancelar', asyncHandler(async (req, res) => {
  const turnId = z.coerce.number().int().positive().parse(req.params.id);
  const result = await cancelAdminTurn(turnId);
  res.json({ success: true, data: result });
}));
