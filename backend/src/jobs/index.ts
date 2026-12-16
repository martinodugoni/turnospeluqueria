import cron from 'node-cron';
import { env } from '../config/env.js';
import { runExpireHoldsJob } from './expire-holds.js';
import { runWaitlistJob } from './lista-espera.js';
import { runRemindersJob } from './recordatorios.js';
import { runNotificationsWorker } from '../modules/notificaciones/notificaciones.worker.js';
import { refreshExpiringTokens } from '../modules/pagos/mercadopago.oauth.js';

export function startJobs(): void {
  cron.schedule('* * * * *', runExpireHoldsJob, { timezone: env.TZ });
  cron.schedule('*/30 * * * * *', runNotificationsWorker, { timezone: env.TZ });
  cron.schedule('*/5 * * * *', runRemindersJob, { timezone: env.TZ });
  cron.schedule('*/2 * * * *', runWaitlistJob, { timezone: env.TZ });
  // Renueva cada madrugada los tokens de Mercado Pago que están por vencer.
  cron.schedule('15 4 * * *', () => {
    refreshExpiringTokens().catch((error) => console.error('Falló la renovación de tokens de Mercado Pago:', error));
  }, { timezone: env.TZ });
}
