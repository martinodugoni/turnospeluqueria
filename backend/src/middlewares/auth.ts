import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { HttpError } from './http-error.js';

export interface AuthUser {
  id: number;
  rol: 'cliente' | 'admin';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  const token = req.cookies?.turnos_token;
  if (typeof token !== 'string') {
    next(new HttpError(401, 'Debes iniciar sesión'));
    return;
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (
      typeof decoded === 'string' ||
      typeof decoded.sub !== 'string' ||
      (decoded.rol !== 'cliente' && decoded.rol !== 'admin')
    ) {
      throw new HttpError(401, 'Sesión inválida');
    }

    const id = Number(decoded.sub);
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new HttpError(401, 'Sesión inválida');
    }

    req.user = { id, rol: decoded.rol };
    next();
  } catch (error) {
    next(error instanceof HttpError ? error : new HttpError(401, 'Sesión inválida o vencida'));
  }
};

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (!req.user) {
    next(new HttpError(401, 'Debes iniciar sesión'));
    return;
  }
  if (req.user.rol !== 'admin') {
    next(new HttpError(403, 'No tienes permisos para realizar esta acción'));
    return;
  }
  next();
};
