import { pool, query } from '../../config/db.js';

export interface ReservedTurn {
  id: number;
  usuario_id: number;
  servicio_id: number;
  inicio: Date;
  fin: Date;
  estado: 'esperandoConfirmacion';
  hold_expira_en: Date;
  precio_total: string;
  monto_sena: string;
  saldo_local: string;
  servicio_nombre: string;
  cliente_email: string;
  negocio_id: number;
  negocio_nombre: string;
  profesional_id: number;
  profesional_nombre: string;
  token_gestion: string;
}

export async function reserveTurn(input: {
  userId: number;
  negocioId: number;
  serviceId: number;
  /** null: cualquier profesional libre. */
  professionalId: number | null;
  startsAt: string;
  extra: { telefono?: string; notas?: string; whatsapp?: boolean };
  origin?: string | null;
}): Promise<ReservedTurn> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reservation = await client.query<
      Pick<ReservedTurn, 'id' | 'usuario_id' | 'servicio_id' | 'inicio' | 'fin' | 'estado' | 'hold_expira_en'>
    >(
      'SELECT * FROM reservar_turno($1, $2, $3, $4, $5::TIMESTAMPTZ, $6::JSONB)',
      [
        input.userId,
        input.negocioId,
        input.serviceId,
        input.professionalId,
        input.startsAt,
        JSON.stringify(input.extra),
      ],
    );
    const reservedTurn = reservation.rows[0];
    if (!reservedTurn) {
      throw new Error('La función reservar_turno no devolvió una reserva');
    }
    if (input.origin) {
      await client.query('UPDATE turnos SET origen = $2 WHERE id = $1', [reservedTurn.id, input.origin]);
    }

    const details = await client.query<ReservedTurn>(
      `SELECT turn.id,
              turn.usuario_id,
              turn.servicio_id,
              turn.inicio,
              turn.fin,
              turn.estado,
              turn.hold_expira_en,
              turn.precio_total,
              turn.monto_sena,
              turn.saldo_local,
              service.nombre AS servicio_nombre,
              customer.email AS cliente_email,
              turn.negocio_id,
              negocio.nombre AS negocio_nombre,
              turn.profesional_id,
              pro.nombre AS profesional_nombre,
              turn.token_gestion
       FROM turnos AS turn
       JOIN servicios AS service ON service.id = turn.servicio_id
       JOIN usuarios AS customer ON customer.id = turn.usuario_id
       JOIN negocios AS negocio ON negocio.id = turn.negocio_id
       JOIN profesionales AS pro ON pro.id = turn.profesional_id
       WHERE turn.id = $1`,
      [reservedTurn.id],
    );
    const turn = details.rows[0];
    if (!turn) {
      throw new Error(`No se pudieron cargar los datos del turno ${reservedTurn.id}`);
    }

    await client.query('COMMIT');
    return turn;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function savePreferenceId(turnId: number, preferenceId: string): Promise<boolean> {
  const result = await query(
    `UPDATE turnos
     SET mp_preference_id = $2,
         updated_at = NOW()
     WHERE id = $1
       AND estado = 'esperandoConfirmacion'
       AND hold_expira_en > NOW()`,
    [turnId, preferenceId],
  );
  return result.rowCount === 1;
}

export async function expirePendingTurn(turnId: number): Promise<void> {
  await query(
    `UPDATE turnos
     SET estado = 'expirado',
         hold_expira_en = NULL,
         updated_at = NOW()
     WHERE id = $1 AND estado = 'esperandoConfirmacion'`,
    [turnId],
  );
}
