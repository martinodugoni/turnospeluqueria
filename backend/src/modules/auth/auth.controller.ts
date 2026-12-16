import type { RequestHandler, Response } from 'express';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../middlewares/async-handler.js';
import { HttpError } from '../../middlewares/http-error.js';
import { loginSchema, recoverSchema, registerSchema, resetSchema } from './auth.schemas.js';
import { getCurrentUser, login, register, requestPasswordReset, resetPassword } from './auth.service.js';

const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
};

export function setSessionCookie(res: Response, token: string): void {
  res.cookie('turnos_token', token, cookieOptions);
}

export const registerController: RequestHandler = asyncHandler(async (req, res) => {
  const input = registerSchema.parse(req.body);
  const result = await register(input);
  setSessionCookie(res, result.token);
  res.status(201).json({ success: true, data: { user: result.user } });
});

export const loginController: RequestHandler = asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body);
  const result = await login(input.email, input.password);
  setSessionCookie(res, result.token);
  res.json({ success: true, data: { user: result.user } });
});

export const logoutController: RequestHandler = (_req, res) => {
  res.clearCookie('turnos_token', cookieOptions);
  res.json({ success: true, data: { message: 'Sesión cerrada' } });
};

export const meController: RequestHandler = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw new HttpError(401, 'Tenés que iniciar sesión');
  }
  const user = await getCurrentUser(req.user.id);
  res.json({ success: true, data: { user } });
});

export const recoverController: RequestHandler = asyncHandler(async (req, res) => {
  const { email } = recoverSchema.parse(req.body);
  await requestPasswordReset(email);
  res.json({
    success: true,
    data: { message: 'Si el correo tiene una cuenta, te mandamos un enlace para cambiar la contraseña.' },
  });
});

export const resetController: RequestHandler = asyncHandler(async (req, res) => {
  const { token, password } = resetSchema.parse(req.body);
  await resetPassword(token, password);
  res.json({ success: true, data: { message: 'Listo, ya podés entrar con tu nueva contraseña.' } });
});
