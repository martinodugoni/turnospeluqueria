import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../config/db.js';
import { HttpError } from './http-error.js';

export interface AuthUser {
  id: number;
  rol: 'cliente' | 'admin';
  negocioId: number | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/**
 * Verifica la cookie de sesión y además consulta la base en cada pedido:
 * así una cuenta desactivada o un cambio de rol se aplica al instante,
 * sin esperar a que venza el token.
 */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const token = req.cookies?.turnos_token;
  if (typeof token !== 'string') {
    next(new HttpError(401, 'Tenés que iniciar sesión'));
    return;
  }

  let id: number;
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (typeof decoded === 'string' || typeof decoded.sub !== 'string') {
      throw new HttpError(401, 'Sesión inválida');
    }
    id = Number(decoded.sub);
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new HttpError(401, 'Sesión inválida');
    }
  } catch (error) {
    next(error instanceof HttpError ? error : new HttpError(401, 'Sesión inválida o vencida'));
    return;
  }

  query<{ rol: 'cliente' | 'admin'; negocio_id: number | null; activo: boolean }>(
    'SELECT rol, negocio_id, activo FROM usuarios WHERE id = $1',
    [id],
  )
    .then((result) => {
      const user = result.rows[0];
      if (!user || !user.activo) {
        next(new HttpError(401, 'La cuenta no está disponible'));
        return;
      }
      req.user = { id, rol: user.rol, negocioId: user.negocio_id };
      next();
    })
    .catch(next);
};

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (!req.user) {
    next(new HttpError(401, 'Tenés que iniciar sesión'));
    return;
  }
  if (req.user.rol !== 'admin' || !req.user.negocioId) {
    next(new HttpError(403, 'No tenés permisos para realizar esta acción'));
    return;
  }
  next();
};

/** Devuelve el local del administrador logueado. Usar después de requireAdmin. */
export function adminNegocioId(req: Express.Request): number {
  const negocioId = req.user?.negocioId;
  if (!negocioId) throw new HttpError(403, 'No tenés permisos para realizar esta acción');
  return negocioId;
}

/**
 * Como requireAuth, pero deja pasar sin sesión. Si hay una cookie
 * inválida o de una cuenta no disponible, sigue como invitado.
 */
export const optionalAuth: RequestHandler = (req, res, next) => {
  if (typeof req.cookies?.turnos_token !== 'string') {
    next();
    return;
  }
  requireAuth(req, res, (error?: unknown) => {
    if (error) req.user = undefined;
    next();
  });
};
