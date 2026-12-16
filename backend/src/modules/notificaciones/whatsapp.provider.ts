import { env } from '../../config/env.js';

export interface WhatsAppMessage {
  to: string;
  /** Parámetros del cuerpo de la plantilla, en orden ({{1}}, {{2}}, ...). */
  params: string[];
}

export function isWhatsAppConfigured(): boolean {
  return Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_TEMPLATE_RECORDATORIO);
}

/**
 * Deja solo dígitos en formato internacional. Un número argentino de 10
 * dígitos (código de área + número, sin 0 ni 15) pasa a 549XXXXXXXXXX.
 */
export function normalizeWhatsAppNumber(raw: string): string | null {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 10) digits = `549${digits}`;
  if (digits.length === 12 && digits.startsWith('54') && !digits.startsWith('549')) digits = `549${digits.slice(2)}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

/** Envía la plantilla de recordatorio por WhatsApp Cloud API (Meta). */
export class WhatsAppCloudProvider {
  async send(message: WhatsAppMessage): Promise<void> {
    if (!isWhatsAppConfigured()) throw new Error('WhatsApp no está configurado');
    const response = await fetch(
      `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.WHATSAPP_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: message.to,
          type: 'template',
          template: {
            name: env.WHATSAPP_TEMPLATE_RECORDATORIO,
            language: { code: env.WHATSAPP_TEMPLATE_LANG },
            components: [{
              type: 'body',
              parameters: message.params.map((text) => ({ type: 'text', text: text.slice(0, 900) })),
            }],
          },
        }),
      },
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`WhatsApp respondió ${response.status}: ${detail.slice(0, 300)}`);
    }
  }
}
