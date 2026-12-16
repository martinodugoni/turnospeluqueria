import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { HttpError } from '../../middlewares/http-error.js';
import { enqueueEmail } from '../notificaciones/notificaciones.repository.js';
import {
  consumePasswordReset,
  createPasswordReset,
  createUser,
  findNegocioSummary,
  findUserByEmail,
  findUserById,
  type UserRecord,
} from './auth.repository.js';

export interface PublicUser {
  id: number;
  nombre: string;
  email: string;
  telefono: string | null;
  rol: 'cliente' | 'admin';
  negocio: { id: number; slug: string; nombre: string } | null;
}

const RESET_MINUTES = 60;

export async function toPublicUser(user: UserRecord): Promise<PublicUser> {
  const negocio = user.negocio_id ? (await findNegocioSummary(user.negocio_id)) ?? null : null;
  return {
    id: user.id,
    nombre: user.nombre,
    email: user.email,
    telefono: user.telefono,
    rol: user.rol,
    negocio,
  };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

export async function register(input: {
  nombre: string;
  email: string;
  password: string;
  telefono?: string;
}): Promise<{ user: PublicUser; token: string }> {
  const existingUser = await findUserByEmail(input.email);
  if (existingUser?.invitado) {
    // Ya reservó sin cuenta con este correo. Para no dejar que otra persona
    // se quede con sus turnos, la contraseña se crea con el link por email.
    throw new HttpError(409, 'Ya reservaste con este correo. Para crear tu contraseña usá "¿Olvidaste tu contraseña?" y te mandamos un link.');
  }
  if (existingUser) {
    throw new HttpError(409, 'Ya existe una cuenta con ese correo');
  }

  let user: UserRecord;
  try {
    user = await createUser({
      nombre: input.nombre,
      email: input.email,
      passwordHash: await hashPassword(input.password),
      telefono: input.telefono,
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new HttpError(409, 'Ya existe una cuenta con ese correo');
    throw error;
  }

  return { user: await toPublicUser(user), token: createToken(user) };
}

export async function login(email: string, password: string): Promise<{ user: PublicUser; token: string }> {
  const user = await findUserByEmail(email);
  if (!user || !user.activo || !user.password_hash || !(await bcrypt.compare(password, user.password_hash))) {
    throw new HttpError(401, 'Correo o contraseña incorrectos');
  }

  return { user: await toPublicUser(user), token: createToken(user) };
}

export async function getCurrentUser(id: number): Promise<PublicUser> {
  const user = await findUserById(id);
  if (!user || !user.activo) {
    throw new HttpError(401, 'La cuenta no está disponible');
  }
  return toPublicUser(user);
}

/**
 * Siempre termina sin error, exista o no la cuenta, para no revelar
 * qué correos están registrados.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const user = await findUserByEmail(email);
  if (!user || !user.activo) return;

  const token = randomBytes(32).toString('base64url');
  await createPasswordReset(user.id, hashToken(token), RESET_MINUTES);

  const link = new URL('/restablecer', env.FRONTEND_URL);
  link.searchParams.set('token', token);
  await enqueueEmail({
    negocioId: user.negocio_id,
    dedupeKey: `password-reset:${hashToken(token)}`,
    to: user.email,
    subject: 'Cambiá tu contraseña',
    body: [
      `Hola ${user.nombre},`,
      user.invitado
        ? 'Recibimos un pedido para crear la contraseña de tu cuenta de turnos. Así vas a ver todas tus reservas en un solo lugar.'
        : 'Recibimos un pedido para cambiar la contraseña de tu cuenta de turnos.',
      `Para elegir una nueva, entrá a este enlace (vale por ${RESET_MINUTES} minutos):\n${link.toString()}`,
      'Si no lo pediste vos, ignorá este correo y tu contraseña sigue igual.',
    ].join('\n\n'),
    metadata: { template: 'password_reset', userId: user.id },
  });
}

export async function resetPassword(token: string, password: string): Promise<void> {
  const ok = await consumePasswordReset(hashToken(token), await hashPassword(password));
  if (!ok) throw new HttpError(400, 'El enlace venció o ya se usó. Pedí uno nuevo.');
}

export function createToken(user: Pick<UserRecord, 'id' | 'rol'>): string {
  return jwt.sign(
    { rol: user.rol },
    env.JWT_SECRET,
    { subject: String(user.id), expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] },
  );
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
