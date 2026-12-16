import { HttpError } from '../../middlewares/http-error.js';
import { reserveTurn as reserveTurnRepository } from './turnos.repository.js';
import type { reserveTurnSchema } from './turnos.schemas.js';
import type { z } from 'zod';

type ReserveTurnInput = z.infer<typeof reserveTurnSchema>;

export async function reserveTurn(userId: number, negocioId: number, input: ReserveTurnInput) {
  try {
    return await reserveTurnRepository({
      userId,
      negocioId,
      serviceId: input.servicioId,
      professionalId: input.profesionalId ?? null,
      startsAt: input.inicio,
      extra: input.datosExtra,
      origin: input.origen ?? null,
    });
  } catch (error) {
    if (hasDatabaseCode(error, '23P01')) {
      throw new HttpError(409, 'Ese turno ya no está disponible');
    }
    if (hasDatabaseCode(error, '22023')) {
      throw new HttpError(400, 'El horario no es válido o ya no está disponible');
    }
    if (hasDatabaseCode(error, 'P0001')) {
      throw new HttpError(404, 'El servicio no está disponible');
    }
    throw error;
  }
}

function hasDatabaseCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}
