import { z } from 'zod';

/** Rutas del frontend que no pueden usarse como link de un local. */
export const RESERVED_SLUGS = new Set([
  'admin', 'api', 'login', 'registro', 'mis-turnos', 'turno', 'recuperar', 'restablecer',
  'registrar-negocio', 'health', 'assets', 'static', 'ayuda', 'precios', 'terminos', 'privacidad',
]);

export const slugSchema = z.string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/, 'Usá entre 3 y 60 letras minúsculas, números o guiones')
  .refine((slug) => !slug.includes('--'), 'No uses dos guiones seguidos')
  .refine((slug) => !RESERVED_SLUGS.has(slug), 'Ese link está reservado, elegí otro');

const idSchema = z.coerce.number().int().positive();

function isValidDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidDate, 'Fecha inválida');

export const slotsQuerySchema = z.object({
  servicio: idSchema,
  profesional: idSchema.optional(),
  fecha: dateSchema,
});

export const daysQuerySchema = z.object({
  servicio: idSchema,
  profesional: idSchema.optional(),
  mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mes inválido'),
});

export const createNegocioSchema = z.object({
  negocio: z.object({
    nombre: z.string().trim().min(2).max(120),
    slug: slugSchema,
    telefono: z.string().trim().max(40).optional(),
    direccion: z.string().trim().max(200).optional(),
  }).strict(),
  admin: z.object({
    nombre: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(160).transform((value) => value.toLowerCase()),
    password: z.string().min(8).max(72),
    telefono: z.string().trim().max(40).optional(),
  }).strict(),
}).strict();

export const waitlistSchema = z.object({
  servicioId: idSchema,
  profesionalId: idSchema.nullable().optional(),
  fecha: dateSchema,
  nombre: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160).transform((value) => value.toLowerCase()),
  telefono: z.string().trim().max(40).optional(),
}).strict();
