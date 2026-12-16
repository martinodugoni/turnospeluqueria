import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { HttpError } from './http-error.js';

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        message: 'Los datos enviados no son válidos',
        details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
      },
    });
    return;
  }

  if (error instanceof HttpError) {
    res.status(error.statusCode).json({
      success: false,
      error: { message: error.message },
    });
    return;
  }

  // JSON mal formado o cuerpo demasiado grande (errores de express.json).
  const bodyError = error as { type?: string; status?: number };
  if (typeof bodyError?.type === 'string' && bodyError.type.startsWith('entity.') && bodyError.status && bodyError.status < 500) {
    res.status(bodyError.status).json({
      success: false,
      error: { message: 'Los datos enviados no son válidos' },
    });
    return;
  }

  console.error('Error no controlado en la API:', error);
  res.status(500).json({
    success: false,
    error: { message: 'Ocurrió un error interno' },
  });
};
