import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../../middlewares/auth.js';
import {
  loginController,
  logoutController,
  meController,
  recoverController,
  registerController,
  resetController,
} from './auth.controller.js';

export const authRouter = Router();

function limiter(limit: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      success: false,
      error: { message: 'Demasiados intentos. Probá de nuevo en unos minutos.' },
    },
  });
}

authRouter.post('/registro', limiter(20), registerController);
authRouter.post('/login', limiter(10), loginController);
authRouter.post('/logout', logoutController);
authRouter.get('/me', requireAuth, meController);
authRouter.post('/recuperar', limiter(5), recoverController);
authRouter.post('/restablecer', limiter(10), resetController);
