import cron from 'node-cron';
import { env } from '../config/env.js';
import { runExpireHoldsJob } from './expire-holds.js';
import { runNotificationsWorker } from '../modules/notificaciones/notificaciones.worker.js';

export function startJobs(): void {
  cron.schedule('* * * * *', runExpireHoldsJob, { timezone: env.TZ });
  cron.schedule('*/30 * * * * *', runNotificationsWorker, { timezone: env.TZ });
}
