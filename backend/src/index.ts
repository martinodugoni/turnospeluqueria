import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { servicesRouter } from './modules/servicios/servicios.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { agendaRouter } from './modules/agenda/agenda.routes.js';
import { turnsRouter } from './modules/turnos/turnos.routes.js';
import { webhooksRouter } from './modules/pagos/webhooks.routes.js';
import { errorHandler } from './middlewares/error-handler.js';
import { startJobs } from './jobs/index.js';

const app = express();

app.use(helmet());
app.use(cors({
  origin: env.FRONTEND_URL,
  credentials: true,
}));
app.use(compression());
app.use(express.json());
app.use(cookieParser());

app.use('/api/auth', authRouter);
app.use('/api/servicios', servicesRouter);
app.use('/api/agenda', agendaRouter);
app.use('/api/turnos', turnsRouter);
app.use('/api/webhooks', webhooksRouter);
app.use('/api/admin', adminRouter);

app.get(['/turno/ok', '/turno/error', '/turno/pendiente'], (req, res) => {
  res.redirect(302, new URL(req.path, env.FRONTEND_URL).toString());
});

app.get('/health', (_req, res) => {
  res.json({ ok: true, status: 'backend-ready' });
});

app.use(errorHandler);

startJobs();

app.listen(env.PORT, () => {
  console.log(`Backend running on http://localhost:${env.PORT}`);
});

