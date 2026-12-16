import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DB_HOST: z.string().default('localhost'),
  DB_PORT: z.coerce.number().default(5432),
  DB_NAME: z.string().default('turnos_db'),
  DB_USER: z.string().default('turnos_user'),
  DB_PASSWORD: z.string().default('turnos_pass'),
  JWT_SECRET: z.string().default('development-only-change-this-secret-32'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  // Token de una cuenta propia: solo se usa en desarrollo para locales
  // que todavía no conectaron su cuenta de Mercado Pago.
  MP_ACCESS_TOKEN: z.string().default(''),
  MP_WEBHOOK_SECRET: z.string().default(''),
  // Aplicación de Mercado Pago de la plataforma, para que cada local
  // conecte su propia cuenta (OAuth).
  MP_CLIENT_ID: z.string().default(''),
  MP_CLIENT_SECRET: z.string().default(''),
  MP_OAUTH_REDIRECT_URL: z.string().url().or(z.literal('')).default(''),
  MP_AUTH_URL: z.string().url().default('https://auth.mercadopago.com.ar/authorization'),
  // Comisión opcional de la plataforma sobre cada seña (porcentaje).
  MP_MARKETPLACE_FEE_PERCENT: z.coerce.number().min(0).max(50).default(0),
  // Clave para cifrar los tokens de Mercado Pago de cada local (32 bytes en base64 o hex).
  TOKEN_ENCRYPTION_KEY: z.string().default(''),
  MP_NOTIFICATION_URL: z.string().url().or(z.literal('')).default(''),
  MP_SUCCESS_URL: z.string().default('http://localhost:5173/turno/ok'),
  MP_FAILURE_URL: z.string().default('http://localhost:5173/turno/error'),
  MP_PENDING_URL: z.string().default('http://localhost:5173/turno/pendiente'),
  RESEND_API_KEY: z.string().default(''),
  EMAIL_FROM: z.string().default('no-reply@ejemplo.com'),
  // WhatsApp Cloud API (Meta) para los recordatorios. Sin estas variables
  // los recordatorios salen solo por email.
  WHATSAPP_TOKEN: z.string().default(''),
  WHATSAPP_PHONE_NUMBER_ID: z.string().default(''),
  WHATSAPP_TEMPLATE_RECORDATORIO: z.string().default(''),
  WHATSAPP_TEMPLATE_LANG: z.string().default('es_AR'),
  WHATSAPP_API_VERSION: z.string().default('v21.0'),
  // Suscripción mensual de los locales a la plataforma (Mercado Pago, cuenta
  // de la plataforma). Con precio 0 o sin token no se cobra ni se limita.
  SUBSCRIPTION_MP_ACCESS_TOKEN: z.string().default(''),
  SUBSCRIPTION_WEBHOOK_SECRET: z.string().default(''),
  SUBSCRIPTION_PRICE_ARS: z.coerce.number().min(0).default(0),
  SUBSCRIPTION_TRIAL_DAYS: z.coerce.number().int().min(0).max(365).default(14),
  SUBSCRIPTION_NOTIFICATION_URL: z.string().url().or(z.literal('')).default(''),
  TZ: z.string().default('America/Argentina/Cordoba'),
  // Cantidad de proxies delante del backend (por ejemplo 1 detrás de un balanceador).
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  // Poné false en las copias extra del backend para que las tareas programadas corran en una sola.
  RUN_JOBS: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
}).superRefine((values, context) => {
  if (values.NODE_ENV === 'production') {
    if (values.JWT_SECRET.length < 32 || values.JWT_SECRET === 'development-only-change-this-secret-32') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'En producción configura JWT_SECRET con un secreto propio de al menos 32 caracteres',
      });
    }
    for (const key of ['MP_CLIENT_ID', 'MP_CLIENT_SECRET', 'MP_OAUTH_REDIRECT_URL', 'TOKEN_ENCRYPTION_KEY'] as const) {
      if (!values[key]) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `En producción ${key} es obligatorio`,
        });
      }
    }
    if (!values.MP_WEBHOOK_SECRET) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MP_WEBHOOK_SECRET'],
        message: 'En producción MP_WEBHOOK_SECRET es obligatorio',
      });
    }
    if (!values.MP_NOTIFICATION_URL.startsWith('https://')) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MP_NOTIFICATION_URL'],
        message: 'En producción MP_NOTIFICATION_URL debe ser una URL HTTPS pública',
      });
    }
    if (!values.FRONTEND_URL.startsWith('https://')) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FRONTEND_URL'],
        message: 'En producción FRONTEND_URL debe usar HTTPS',
      });
    }
    if (values.DB_PASSWORD === 'turnos_pass') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DB_PASSWORD'],
        message: 'En producción configura una contraseña de base de datos propia',
      });
    }
  }
});

export const env = envSchema.parse(process.env);
