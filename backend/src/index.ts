import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { negociosRouter } from './modules/negocios/negocios.routes.js';
import { mercadoPagoRouter } from './modules/pagos/mercadopago.routes.js';
import { turnsRouter } from './modules/turnos/turnos.routes.js';
import { webhooksRouter } from './modules/pagos/webhooks.routes.js';
import { errorHandler } from './middlewares/error-handler.js';
import { startJobs } from './jobs/index.js';

const app = express();

// Necesario detrás de un proxy o balanceador para que el límite de intentos
// use la IP real de cada visitante y no la del proxy.
app.set('trust proxy', env.TRUST_PROXY);

app.use(helmet());
app.use(cors({
  origin: env.FRONTEND_URL,
  credentials: true,
}));
app.use(compression());
app.use(express.json());
app.use(cookieParser());

app.use('/api/auth', authRouter);
app.use('/api/negocios', negociosRouter);
app.use('/api/turnos', turnsRouter);
app.use('/api/mercadopago', mercadoPagoRouter);
app.use('/api/webhooks', webhooksRouter);
app.use('/api/admin', adminRouter);

app.get(['/turno/ok', '/turno/error', '/turno/pendiente'], (req, res) => {
  res.redirect(302, new URL(req.path, env.FRONTEND_URL).toString());
});

app.get('/health', (_req, res) => {
  res.json({ ok: true, status: 'backend-ready' });
});

app.use(errorHandler);

if (env.RUN_JOBS) {
  startJobs();
} else {
  console.info('RUN_JOBS=false: las tareas programadas corren en otra copia del backend.');
}

app.listen(env.PORT, () => {
  console.log(`Backend running on http://localhost:${env.PORT}`);
});

