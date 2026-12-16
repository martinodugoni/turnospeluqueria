import { ResendEmailProvider } from './email.provider.js';
import { renderEmailHtml } from './email.templates.js';
import { WhatsAppCloudProvider } from './whatsapp.provider.js';
import {
  claimPendingNotifications,
  markExhaustedNotificationsFailed,
  markNotificationFailed,
  markNotificationSent,
} from './notificaciones.repository.js';

const emailProvider = new ResendEmailProvider();
const whatsappProvider = new WhatsAppCloudProvider();
let isRunning = false;

export async function runNotificationsWorker(): Promise<void> {
  if (isRunning) return;
  isRunning = true;
  try {
    await markExhaustedNotificationsFailed();
    const notifications = await claimPendingNotifications();
    for (const notification of notifications) {
      try {
        if (notification.tipo === 'whatsapp') {
          const params = notification.metadata?.params;
          await whatsappProvider.send({
            to: notification.destino,
            params: Array.isArray(params) ? params.map(String) : [],
          });
        } else {
          await emailProvider.send({
            to: notification.destino,
            subject: notification.asunto,
            text: notification.cuerpo,
            html: renderEmailHtml(notification.asunto, notification.cuerpo),
          });
        }
        await markNotificationSent(notification.id, notification.intentos);
      } catch (error) {
        console.error(`Falló el envío de la notificación ${notification.id}:`, error);
        await markNotificationFailed(notification.id, notification.intentos, notification.max_intentos);
      }
    }
  } catch (error) {
    console.error('No se pudo ejecutar el worker de notificaciones:', error);
  } finally {
    isRunning = false;
  }
}
