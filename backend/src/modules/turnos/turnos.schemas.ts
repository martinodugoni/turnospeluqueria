import { z } from 'zod';

export const reserveTurnSchema = z.object({
  servicioId: z.number().int().positive(),
  profesionalId: z.number().int().positive().nullable().optional(),
  inicio: z.string().datetime({ offset: true }),
  datosExtra: z.object({
    telefono: z.string().trim().max(40).optional(),
    notas: z.string().trim().max(1000).optional(),
  }).strict().default({}),
}).strict();
