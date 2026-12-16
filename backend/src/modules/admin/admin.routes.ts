import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { adminNegocioId, requireAdmin, requireAuth } from '../../middlewares/auth.js';
import { HttpError } from '../../middlewares/http-error.js';
import { getAdminNotifications, markAdminNotificationRead } from '../notificaciones/notificaciones.repository.js';
import { slugSchema } from '../negocios/negocios.schemas.js';
import {
  buildAuthorizationUrl,
  disconnectNegocio,
  getMercadoPagoStatus,
} from '../pagos/mercadopago.oauth.js';
import { cancelAdminTurn } from '../turnos/cancelaciones.service.js';
import { deleteWaitlistEntry, listWaitlist } from '../espera/espera.repository.js';
import { rescheduleTurn } from '../turnos/reprogramar.service.js';
import { rescheduleSchema } from '../turnos/turnos.schemas.js';
import { getClient, listClients, saveClientNotes } from '../clientes/clientes.repository.js';
import { buildReport } from '../reportes/reportes.repository.js';
import { cancelSubscription, getPlanStatus, startSubscription } from '../suscripcion/suscripcion.service.js';
import { query } from '../../config/db.js';
import {
  createAdminBlock,
  createAdminProfessional,
  createAdminSchedule,
  createAdminService,
  deactivateAdminProfessional,
  deactivateAdminService,
  deleteAdminBlock,
  deleteAdminSchedule,
  getConfig,
  getNegocio,
  listAdminBlocks,
  listAdminProfessionals,
  listAdminSchedules,
  listAdminServices,
  listAdminTurns,
  markTurnOutcome,
  updateAdminBlock,
  updateAdminProfessional,
  updateAdminSchedule,
  updateAdminService,
  updateConfig,
  updateNegocio,
} from './admin.repository.js';

export const adminRouter = Router();
const idSchema = z.coerce.number().int().positive();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((date) => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}, 'Fecha inválida');
const timeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const optionalText = (max: number) => z.string().trim().max(max).nullable()
  .transform((value) => (value ? value : null));

const negocioSchema = z.object({
  nombre: z.string().trim().min(2).max(120),
  slug: slugSchema,
  direccion: optionalText(200),
  telefono: optionalText(40),
}).strict();

const serviceSchema = z.object({
  nombre: z.string().trim().min(2).max(120),
  descripcion: optionalText(2000),
  duracion_min: z.number().int().min(5).max(480),
  precio: z.number().positive().max(10_000_000),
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

const professionalSchema = z.object({
  nombre: z.string().trim().min(2).max(120),
  descripcion: optionalText(500),
  orden: z.number().int().min(0).max(1000).default(0),
  activo: z.boolean(),
  servicios: z.array(z.number().int().positive()).max(200),
}).strict();

const scheduleSchema = z.object({
  profesional_id: z.number().int().positive(),
  dia_semana: z.number().int().min(0).max(6),
  inicio: timeSchema,
  fin: timeSchema,
  activo: z.boolean(),
}).strict().refine((schedule) => schedule.fin > schedule.inicio, {
  message: 'La hora de cierre tiene que ser posterior a la de inicio',
  path: ['fin'],
});

const blockSchema = z.object({
  tipo: z.enum(['feriado', 'vacaciones', 'descanso']),
  profesional_id: z.number().int().positive().nullable(),
  desde: z.string().datetime({ offset: true }),
  hasta: z.string().datetime({ offset: true }),
  descripcion: optionalText(500),
  activo: z.boolean(),
}).strict().refine((block) => Date.parse(block.hasta) > Date.parse(block.desde), {
  message: 'El fin del bloqueo tiene que ser posterior al inicio',
  path: ['hasta'],
});

const turnStates = ['esperandoConfirmacion', 'confirmado', 'expirado', 'cancelado', 'completado', 'ausente'] as const;
const turnFiltersSchema = z.object({
  desde: dateSchema.optional(),
  hasta: dateSchema.optional(),
  estado: z.enum(turnStates).optional(),
  profesional: idSchema.optional(),
}).strict();

const turnOutcomeSchema = z.object({
  estado: z.enum(['completado', 'ausente']),
}).strict();

const configBodySchema = z.object({
  tiempo_espera_retencion: z.number().int().min(1).max(60).optional(),
  horas_cancelacion: z.number().int().min(0).max(720).optional(),
  intervalo_grilla: z.number().int().min(5).max(240).optional(),
  dias_max_anticipacion: z.number().int().min(1).max(365).optional(),
  horas_recordatorio: z.number().int().min(0).max(168).optional(),
  max_reprogramaciones: z.number().int().min(0).max(10).optional(),
}).strict().refine((values) => Object.keys(values).length > 0, {
  message: 'Mandá al menos un valor para actualizar',
});

adminRouter.use(requireAuth, requireAdmin);

// ---------- Local ----------

adminRouter.get('/negocio', asyncHandler(async (req, res) => {
  const negocioId = adminNegocioId(req);
  const [negocio, mercadoPago] = await Promise.all([getNegocio(negocioId), getMercadoPagoStatus(negocioId)]);
  res.json({ success: true, data: { negocio, mercadoPago } });
}));

adminRouter.put('/negocio', asyncHandler(async (req, res) => {
  const negocio = await updateNegocio(adminNegocioId(req), negocioSchema.parse(req.body));
  res.json({ success: true, data: { negocio } });
}));

adminRouter.post('/mercadopago/conectar', asyncHandler(async (req, res) => {
  const url = buildAuthorizationUrl(adminNegocioId(req), req.user!.id);
  res.json({ success: true, data: { url } });
}));

adminRouter.post('/mercadopago/desconectar', asyncHandler(async (req, res) => {
  await disconnectNegocio(adminNegocioId(req));
  res.json({ success: true });
}));

// ---------- Configuración ----------

adminRouter.get('/config', asyncHandler(async (req, res) => {
  const config = await getConfig(adminNegocioId(req));
  res.json({ success: true, data: { config } });
}));

adminRouter.put('/config', asyncHandler(async (req, res) => {
  const config = await updateConfig(adminNegocioId(req), configBodySchema.parse(req.body));
  res.json({ success: true, data: { config } });
}));

// ---------- Servicios ----------

adminRouter.get('/servicios', asyncHandler(async (req, res) => {
  const servicios = await listAdminServices(adminNegocioId(req));
  res.json({ success: true, data: { servicios } });
}));

adminRouter.post('/servicios', asyncHandler(async (req, res) => {
  const servicio = await createAdminService(adminNegocioId(req), serviceSchema.parse(req.body));
  res.status(201).json({ success: true, data: { servicio } });
}));

adminRouter.put('/servicios/:id', asyncHandler(async (req, res) => {
  const servicio = await updateAdminService(adminNegocioId(req), idSchema.parse(req.params.id), serviceSchema.parse(req.body));
  res.json({ success: true, data: { servicio } });
}));

adminRouter.delete('/servicios/:id', asyncHandler(async (req, res) => {
  await deactivateAdminService(adminNegocioId(req), idSchema.parse(req.params.id));
  res.json({ success: true });
}));

// ---------- Profesionales ----------

adminRouter.get('/profesionales', asyncHandler(async (req, res) => {
  const profesionales = await listAdminProfessionals(adminNegocioId(req));
  res.json({ success: true, data: { profesionales } });
}));

adminRouter.post('/profesionales', asyncHandler(async (req, res) => {
  const profesional = await createAdminProfessional(adminNegocioId(req), professionalSchema.parse(req.body));
  res.status(201).json({ success: true, data: { profesional } });
}));

adminRouter.put('/profesionales/:id', asyncHandler(async (req, res) => {
  const profesional = await updateAdminProfessional(
    adminNegocioId(req),
    idSchema.parse(req.params.id),
    professionalSchema.parse(req.body),
  );
  res.json({ success: true, data: { profesional } });
}));

adminRouter.delete('/profesionales/:id', asyncHandler(async (req, res) => {
  await deactivateAdminProfessional(adminNegocioId(req), idSchema.parse(req.params.id));
  res.json({ success: true });
}));

// ---------- Horarios ----------

adminRouter.get('/horarios', asyncHandler(async (req, res) => {
  const horarios = await listAdminSchedules(adminNegocioId(req));
  res.json({ success: true, data: { horarios } });
}));

adminRouter.post('/horarios', asyncHandler(async (req, res) => {
  const horario = await createAdminSchedule(adminNegocioId(req), scheduleSchema.parse(req.body));
  res.status(201).json({ success: true, data: { horario } });
}));

adminRouter.put('/horarios/:id', asyncHandler(async (req, res) => {
  const horario = await updateAdminSchedule(adminNegocioId(req), idSchema.parse(req.params.id), scheduleSchema.parse(req.body));
  res.json({ success: true, data: { horario } });
}));

adminRouter.delete('/horarios/:id', asyncHandler(async (req, res) => {
  await deleteAdminSchedule(adminNegocioId(req), idSchema.parse(req.params.id));
  res.json({ success: true });
}));

// ---------- Bloqueos ----------

adminRouter.get('/bloqueos', asyncHandler(async (req, res) => {
  const bloqueos = await listAdminBlocks(adminNegocioId(req));
  res.json({ success: true, data: { bloqueos } });
}));

adminRouter.post('/bloqueos', asyncHandler(async (req, res) => {
  const bloqueo = await createAdminBlock(adminNegocioId(req), blockSchema.parse(req.body));
  res.status(201).json({ success: true, data: { bloqueo } });
}));

adminRouter.put('/bloqueos/:id', asyncHandler(async (req, res) => {
  const bloqueo = await updateAdminBlock(adminNegocioId(req), idSchema.parse(req.params.id), blockSchema.parse(req.body));
  res.json({ success: true, data: { bloqueo } });
}));

adminRouter.delete('/bloqueos/:id', asyncHandler(async (req, res) => {
  await deleteAdminBlock(adminNegocioId(req), idSchema.parse(req.params.id));
  res.json({ success: true });
}));

// ---------- Turnos ----------

adminRouter.get('/turnos', asyncHandler(async (req, res) => {
  const filters = turnFiltersSchema.parse(req.query);
  const fromDate = filters.desde ?? new Date().toISOString().slice(0, 10);
  const untilDate = filters.hasta ?? fromDate;
  if (untilDate < fromDate) {
    throw new HttpError(400, 'La fecha "hasta" tiene que ser igual o posterior a "desde"');
  }
  const rangeLength = (Date.parse(`${untilDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000;
  if (rangeLength > 90) {
    throw new HttpError(400, 'El rango de consulta no puede superar 90 días');
  }
  const turnos = await listAdminTurns(adminNegocioId(req), {
    desde: fromDate,
    hasta: untilDate,
    estado: filters.estado,
    profesional: filters.profesional,
  });
  res.json({ success: true, data: { turnos } });
}));

adminRouter.post('/turnos/:id/cancelar', asyncHandler(async (req, res) => {
  const result = await cancelAdminTurn(idSchema.parse(req.params.id), adminNegocioId(req));
  res.json({ success: true, data: result });
}));

adminRouter.post('/turnos/:id/reprogramar', asyncHandler(async (req, res) => {
  const input = rescheduleSchema.parse(req.body);
  const turno = await rescheduleTurn({
    turnId: idSchema.parse(req.params.id),
    newStart: input.inicio,
    professionalId: input.profesionalId ?? null,
    by: { kind: 'admin', negocioId: adminNegocioId(req) },
  });
  res.json({ success: true, data: { turno } });
}));

adminRouter.get('/lista-espera', asyncHandler(async (req, res) => {
  const espera = await listWaitlist(adminNegocioId(req));
  res.json({ success: true, data: { espera } });
}));

adminRouter.delete('/lista-espera/:id', asyncHandler(async (req, res) => {
  const deleted = await deleteWaitlistEntry(adminNegocioId(req), idSchema.parse(req.params.id));
  if (!deleted) throw new HttpError(404, 'No encontramos ese pedido');
  res.json({ success: true, data: { deleted: true } });
}));

adminRouter.patch('/turnos/:id/estado', asyncHandler(async (req, res) => {
  const { estado } = turnOutcomeSchema.parse(req.body);
  const turno = await markTurnOutcome(adminNegocioId(req), idSchema.parse(req.params.id), estado);
  res.json({ success: true, data: { turno } });
}));

// ---------- Plan del local ----------

adminRouter.get('/suscripcion', asyncHandler(async (req, res) => {
  res.json({ success: true, data: { plan: await getPlanStatus(adminNegocioId(req)) } });
}));

adminRouter.post('/suscripcion/iniciar', asyncHandler(async (req, res) => {
  const result = await query<{ email: string }>('SELECT email FROM usuarios WHERE id = $1', [req.user!.id]);
  const email = result.rows[0]?.email;
  if (!email) throw new HttpError(400, 'Tu cuenta no tiene email');
  const url = await startSubscription(adminNegocioId(req), email);
  res.json({ success: true, data: { url } });
}));

adminRouter.post('/suscripcion/cancelar', asyncHandler(async (req, res) => {
  await cancelSubscription(adminNegocioId(req));
  res.json({ success: true, data: { plan: await getPlanStatus(adminNegocioId(req)) } });
}));

// ---------- Clientes ----------

const notesSchema = z.object({ notas: z.string().max(2000) }).strict();

adminRouter.get('/clientes', asyncHandler(async (req, res) => {
  const q = z.string().max(80).optional().parse(req.query.q) ?? '';
  res.json({ success: true, data: { clientes: await listClients(adminNegocioId(req), q) } });
}));

adminRouter.get('/clientes/:id', asyncHandler(async (req, res) => {
  const data = await getClient(adminNegocioId(req), idSchema.parse(req.params.id));
  res.json({ success: true, data });
}));

adminRouter.put('/clientes/:id/notas', asyncHandler(async (req, res) => {
  const { notas } = notesSchema.parse(req.body);
  await saveClientNotes(adminNegocioId(req), idSchema.parse(req.params.id), notas.trim());
  res.json({ success: true, data: { notas: notas.trim() } });
}));

// ---------- Reportes ----------

adminRouter.get('/reportes', asyncHandler(async (req, res) => {
  const { desde, hasta } = z.object({ desde: dateSchema, hasta: dateSchema }).parse(req.query);
  if (desde > hasta) throw new HttpError(400, 'La fecha de inicio tiene que ser anterior al fin');
  const days = (Date.parse(hasta) - Date.parse(desde)) / 86_400_000;
  if (days > 366) throw new HttpError(400, 'Elegí un período de hasta un año');
  res.json({ success: true, data: { reporte: await buildReport(adminNegocioId(req), desde, hasta) } });
}));

// ---------- Avisos del panel ----------

adminRouter.get('/notificaciones', asyncHandler(async (req, res) => {
  const result = await getAdminNotifications(req.user!.id);
  res.json({ success: true, data: result });
}));

adminRouter.patch('/notificaciones/:id/leida', asyncHandler(async (req, res) => {
  const updated = await markAdminNotificationRead(idSchema.parse(req.params.id), req.user!.id);
  if (!updated) throw new HttpError(404, 'Aviso no encontrado');
  res.json({ success: true });
}));
