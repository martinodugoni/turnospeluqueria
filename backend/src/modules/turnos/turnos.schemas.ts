import { z } from 'zod';

export const reserveTurnSchema = z.object({
  servicioId: z.number().int().positive(),
  profesionalId: z.number().int().positive().nullable().optional(),
  inicio: z.string().datetime({ offset: true }),
  datosExtra: z.object({
    telefono: z.string().trim().max(40).optional(),
    notas: z.string().trim().max(1000).optional(),
    // El cliente aceptó recibir el recordatorio por WhatsApp.
    whatsapp: z.boolean().optional(),
  }).strict().default({}),
  // Para reservar sin cuenta.
  cliente: z.object({
    nombre: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(160).transform((value) => value.toLowerCase()),
    telefono: z.string().trim().max(40).optional(),
  }).strict().optional(),
  // De dónde vino la reserva (instagram, google, qr...).
  origen: z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{1,30}$/).optional(),
}).strict();

export const rescheduleSchema = z.object({
  profesionalId: z.number().int().positive().nullable().optional(),
  inicio: z.string().datetime({ offset: true }),
}).strict();

export const manageTokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
