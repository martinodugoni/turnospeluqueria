import { z } from 'zod';

const serviceIdSchema = z.coerce.number().int().positive();

export const slotsQuerySchema = z.object({
  servicio: serviceIdSchema,
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidDate, 'Fecha inválida'),
});

export const daysQuerySchema = z.object({
  servicio: serviceIdSchema,
  mes: z.string().regex(/^\d{4}-\d{2}$/).refine(isValidMonth, 'Mes inválido'),
});

function isValidDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidMonth(value: string): boolean {
  const month = Number(value.slice(5, 7));
  return month >= 1 && month <= 12;
}
