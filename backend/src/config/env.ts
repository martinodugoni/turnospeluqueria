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
  MP_ACCESS_TOKEN: z.string().default(''),
  MP_WEBHOOK_SECRET: z.string().default(''),
  MP_NOTIFICATION_URL: z.string().url().or(z.literal('')).default(''),
  MP_SUCCESS_URL: z.string().default('http://localhost:5173/turno/ok'),
  MP_FAILURE_URL: z.string().default('http://localhost:5173/turno/error'),
  MP_PENDING_URL: z.string().default('http://localhost:5173/turno/pendiente'),
  RESEND_API_KEY: z.string().default(''),
  EMAIL_FROM: z.string().default('no-reply@ejemplo.com'),
  TZ: z.string().default('America/Argentina/Cordoba'),
}).superRefine((values, context) => {
  if (values.NODE_ENV === 'production') {
    if (values.JWT_SECRET.length < 32 || values.JWT_SECRET === 'development-only-change-this-secret-32') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'En producción configura JWT_SECRET con un secreto propio de al menos 32 caracteres',
      });
    }
    if (!values.MP_ACCESS_TOKEN) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MP_ACCESS_TOKEN'],
        message: 'En producción MP_ACCESS_TOKEN es obligatorio',
      });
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
