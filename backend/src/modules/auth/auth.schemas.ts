import { z } from 'zod';

const emailSchema = z.string().trim().email().max(160).transform((value) => value.toLowerCase());

export const registerSchema = z.object({
  nombre: z.string().trim().min(2).max(120),
  email: emailSchema,
  password: z.string().min(8).max(72),
  telefono: z.string().trim().max(40).optional(),
}).strict();

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(72),
}).strict();

export const recoverSchema = z.object({
  email: emailSchema,
}).strict();

export const resetSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
  password: z.string().min(8).max(72),
}).strict();
