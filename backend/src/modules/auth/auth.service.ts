import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { HttpError } from '../../middlewares/http-error.js';
import { createUser, findUserByEmail, findUserById, type UserRecord } from './auth.repository.js';

export type PublicUser = Omit<UserRecord, 'password_hash' | 'activo'>;

function toPublicUser(user: UserRecord): PublicUser {
  const { password_hash: _passwordHash, activo: _active, ...publicUser } = user;
  return publicUser;
}

export async function register(input: {
  nombre: string;
  email: string;
  password: string;
  telefono?: string;
}): Promise<{ user: PublicUser; token: string }> {
  const existingUser = await findUserByEmail(input.email);
  if (existingUser) {
    throw new HttpError(409, 'Ya existe una cuenta con ese correo');
  }

  let user: UserRecord;
  try {
    const passwordHash = await bcrypt.hash(input.password, 12);
    user = await createUser({
      nombre: input.nombre,
      email: input.email,
      passwordHash,
      telefono: input.telefono,
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      throw new HttpError(409, 'Ya existe una cuenta con ese correo');
    }
    throw error;
  }

  return { user: toPublicUser(user), token: createToken(user) };
}

export async function login(email: string, password: string): Promise<{ user: PublicUser; token: string }> {
  const user = await findUserByEmail(email);
  if (!user || !user.activo || !(await bcrypt.compare(password, user.password_hash))) {
    throw new HttpError(401, 'Correo o contraseña incorrectos');
  }

  return { user: toPublicUser(user), token: createToken(user) };
}

export async function getCurrentUser(id: number): Promise<PublicUser> {
  const user = await findUserById(id);
  if (!user || !user.activo) {
    throw new HttpError(401, 'La cuenta no está disponible');
  }
  return toPublicUser(user);
}

function createToken(user: UserRecord): string {
  return jwt.sign(
    { rol: user.rol },
    env.JWT_SECRET,
    { subject: String(user.id), expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] },
  );
}
