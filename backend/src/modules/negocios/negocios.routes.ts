import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { requireAuth } from '../../middlewares/auth.js';
import { HttpError } from '../../middlewares/http-error.js';
import { setSessionCookie } from '../auth/auth.controller.js';
import { createUser, findUserByEmail, findUserById } from '../auth/auth.repository.js';
import { createToken, hashPassword, isUniqueViolation, toPublicUser } from '../auth/auth.service.js';
import { assertCheckoutConfiguration, createTurnPreference } from '../pagos/preferencias.service.js';
import { reserveTurnSchema } from '../turnos/turnos.schemas.js';
import { reserveTurn } from '../turnos/turnos.service.js';
import {
  createNegocioWithAdmin,
  ensureBookable,
  findActiveNegocioBySlug,
  listAvailableDays,
  listAvailableSlots,
  listPublicProfessionals,
  listPublicServices,
} from './negocios.repository.js';
import { createNegocioSchema, daysQuerySchema, slotsQuerySchema, slugSchema } from './negocios.schemas.js';

export const negociosRouter = Router();

function limiter(limit: number, message: string) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { success: false, error: { message } },
  });
}

const reservationLimiter = limiter(10, 'Demasiadas solicitudes de reserva. Probá de nuevo en unos minutos.');
const signupLimiter = limiter(5, 'Demasiados intentos. Probá de nuevo en unos minutos.');

async function negocioFromParam(rawSlug: unknown) {
  const parsed = slugSchema.safeParse(rawSlug);
  if (!parsed.success) throw new HttpError(404, 'No encontramos ese local');
  return findActiveNegocioBySlug(parsed.data);
}

// Alta de un local nuevo junto con la cuenta de quien lo administra.
negociosRouter.post('/', signupLimiter, asyncHandler(async (req, res) => {
  const input = createNegocioSchema.parse(req.body);
  if (await findUserByEmail(input.admin.email)) {
    throw new HttpError(409, 'Ya existe una cuenta con ese correo. Usá otro o iniciá sesión.');
  }
  const passwordHash = await hashPassword(input.admin.password);

  let adminId: number;
  try {
    const created = await createNegocioWithAdmin({
      negocio: input.negocio,
      adminNombre: input.admin.nombre,
      createAdmin: (client, negocioId) => createUser({
        nombre: input.admin.nombre,
        email: input.admin.email,
        passwordHash,
        telefono: input.admin.telefono,
        rol: 'admin',
        negocioId,
      }, client),
    });
    adminId = created.adminId;
  } catch (error) {
    if (isUniqueViolation(error)) {
      const constraint = (error as { constraint?: string }).constraint ?? '';
      throw new HttpError(409, constraint.includes('slug')
        ? 'Ese link ya lo usa otro local, elegí otro'
        : 'Ya existe una cuenta con ese correo. Usá otro o iniciá sesión.');
    }
    throw error;
  }

  const admin = await findUserById(adminId);
  if (!admin) throw new Error('No se encontró el administrador recién creado');
  setSessionCookie(res, createToken(admin));
  res.status(201).json({ success: true, data: { user: await toPublicUser(admin) } });
}));

negociosRouter.get('/:slug', asyncHandler(async (req, res) => {
  const negocio = await negocioFromParam(req.params.slug);
  const [servicios, profesionales] = await Promise.all([
    listPublicServices(negocio.id),
    listPublicProfessionals(negocio.id),
  ]);
  const { id: _id, ...publicNegocio } = negocio;
  res.json({ success: true, data: { negocio: publicNegocio, servicios, profesionales } });
}));

negociosRouter.get('/:slug/agenda/dias', asyncHandler(async (req, res) => {
  const negocio = await negocioFromParam(req.params.slug);
  const { mes, servicio, profesional } = daysQuerySchema.parse(req.query);
  await ensureBookable(negocio.id, servicio, profesional);
  const dias = await listAvailableDays(negocio.id, mes, servicio, profesional);
  res.json({ success: true, data: { dias } });
}));

negociosRouter.get('/:slug/agenda/horarios', asyncHandler(async (req, res) => {
  const negocio = await negocioFromParam(req.params.slug);
  const { fecha, servicio, profesional } = slotsQuerySchema.parse(req.query);
  await ensureBookable(negocio.id, servicio, profesional);
  const horarios = await listAvailableSlots(negocio.id, fecha, servicio, profesional);
  res.json({ success: true, data: { horarios } });
}));

negociosRouter.post('/:slug/turnos', requireAuth, reservationLimiter, asyncHandler(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Tenés que iniciar sesión');
  const negocio = await negocioFromParam(req.params.slug);
  assertCheckoutConfiguration();
  const input = reserveTurnSchema.parse(req.body);
  const turno = await reserveTurn(req.user.id, negocio.id, input);
  const initPoint = await createTurnPreference(turno);
  res.status(201).json({
    success: true,
    data: {
      turno: {
        id: turno.id,
        servicioId: turno.servicio_id,
        profesionalId: turno.profesional_id,
        profesional: turno.profesional_nombre,
        inicio: turno.inicio,
        fin: turno.fin,
        estado: turno.estado,
        holdExpiraEn: turno.hold_expira_en,
        precio: turno.precio_total,
        montoSena: turno.monto_sena,
        saldoLocal: turno.saldo_local,
        servicio: turno.servicio_nombre,
      },
      initPoint,
    },
  });
}));
