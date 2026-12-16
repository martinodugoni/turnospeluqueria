import { pool } from '../../config/db.js';
import { HttpError } from '../../middlewares/http-error.js';
import { enqueueTurnEvent } from '../notificaciones/notificaciones.repository.js';

export interface RescheduledTurn {
  id: number;
  profesionalId: number;
  inicio: Date;
  fin: Date;
}

/**
 * Mueve un turno confirmado a otro horario conservando la seña.
 * El cliente puede hacerlo antes del plazo de cancelación y hasta
 * max_reprogramaciones veces; el administrador del local, siempre.
 */
export async function rescheduleTurn(input: {
  turnId: number;
  newStart: string;
  professionalId: number | null;
  by: { kind: 'cliente'; userId: number } | { kind: 'admin'; negocioId: number };
}): Promise<RescheduledTurn> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const turnResult = await client.query<{
      usuario_id: number;
      negocio_id: number;
      estado: string;
      reprogramaciones: number;
      puede_por_plazo: boolean;
      max_reprog: number;
    }>(
      `SELECT t.usuario_id, t.negocio_id, t.estado, t.reprogramaciones,
              t.inicio > NOW() + make_interval(hours => config_int(t.negocio_id, 'horas_cancelacion', 24)) AS puede_por_plazo,
              config_int(t.negocio_id, 'max_reprogramaciones', 1) AS max_reprog
       FROM turnos t
       WHERE t.id = $1
       FOR UPDATE`,
      [input.turnId],
    );
    const turn = turnResult.rows[0];
    const owns = turn && (input.by.kind === 'admin'
      ? turn.negocio_id === input.by.negocioId
      : turn.usuario_id === input.by.userId);
    if (!turn || !owns) throw new HttpError(404, 'Turno no encontrado');
    if (turn.estado !== 'confirmado') {
      throw new HttpError(409, 'Solo se puede cambiar el horario de un turno confirmado');
    }
    if (input.by.kind === 'cliente') {
      if (!turn.puede_por_plazo) throw new HttpError(409, 'Ya pasó el plazo para cambiar el horario de este turno');
      if (turn.reprogramaciones >= turn.max_reprog) {
        throw new HttpError(409, turn.max_reprog === 0
          ? 'Este local no permite cambiar el horario online. Comunicate con el local.'
          : 'Ya cambiaste el horario de este turno la cantidad de veces permitida');
      }
    }
    if (Date.parse(input.newStart) <= Date.now()) throw new HttpError(400, 'Elegí un horario futuro');

    let moved;
    try {
      moved = await client.query<{ id: number; profesional_id: number; inicio: Date; fin: Date }>(
        'SELECT * FROM reprogramar_turno($1, $2, $3::TIMESTAMPTZ)',
        [input.turnId, input.professionalId, input.newStart],
      );
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === '23P01') throw new HttpError(409, 'Ese horario ya no está disponible');
      if (code === '22023') throw new HttpError(400, 'El horario no es válido o ya no está disponible');
      throw error;
    }
    const row = moved.rows[0];
    if (!row) throw new Error('reprogramar_turno no devolvió el turno');
    await enqueueTurnEvent(client, input.turnId, 'reprogramado');
    await client.query('COMMIT');
    return { id: row.id, profesionalId: row.profesional_id, inicio: row.inicio, fin: row.fin };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
