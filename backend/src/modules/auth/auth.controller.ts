import type { RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { HttpError } from '../../middlewares/http-error.js';
import { loginSchema, registerSchema } from './auth.schemas.js';
import { getCurrentUser, login, register } from './auth.service.js';

const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
};

export const registerController: RequestHandler = asyncHandler(async (req, res) => {
  const input = registerSchema.parse(req.body);
  const result = await register(input);
  res.cookie('turnos_token', result.token, cookieOptions);
  res.status(201).json({ success: true, data: { user: result.user } });
});

export const loginController: RequestHandler = asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body);
  const result = await login(input.email, input.password);
  res.cookie('turnos_token', result.token, cookieOptions);
  res.json({ success: true, data: { user: result.user } });
});

export const logoutController: RequestHandler = (_req, res) => {
  res.clearCookie('turnos_token', cookieOptions);
  res.json({ success: true, data: { message: 'Sesión cerrada' } });
};

export const meController: RequestHandler = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw new HttpError(401, 'Debes iniciar sesión');
  }
  const user = await getCurrentUser(req.user.id);
  res.json({ success: true, data: { user } });
});
