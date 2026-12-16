import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../../middlewares/auth.js';
import {
  loginController,
  logoutController,
  meController,
  registerController,
} from './auth.controller.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: { message: 'Demasiados intentos. Intenta nuevamente en unos minutos.' },
  },
});

authRouter.post('/registro', registerController);
authRouter.post('/login', loginLimiter, loginController);
authRouter.post('/logout', logoutController);
authRouter.get('/me', requireAuth, meController);
