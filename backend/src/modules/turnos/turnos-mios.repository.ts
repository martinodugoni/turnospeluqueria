import { query } from '../../config/db.js';

export interface CustomerTurn {
  id: number;
  inicio: Date;
  fin: Date;
  estado: 'esperandoConfirmacion' | 'confirmado' | 'expirado' | 'cancelado' | 'completado' | 'ausente';
  precio_total: string;
  monto_sena: string;
  saldo_local: string;
  servicio_id: number;
  servicio: string;
  profesional_id: number;
  profesional: string;
  negocio: string;
  negocio_slug: string;
  negocio_direccion: string | null;
  negocio_telefono: string | null;
  zona_horaria: string;
  pago_estado: string | null;
  horas_cancelacion: number;
  fecha_limite_cancelacion: Date;
  puede_cancelar: boolean;
  reprogramaciones: number;
  max_reprogramaciones: number;
  puede_reprogramar: boolean;
  token_gestion: string;
}

const customerTurnSelect = `
  SELECT t.id, t.inicio, t.fin, t.estado, t.precio_total, t.monto_sena, t.saldo_local,
         t.servicio_id, s.nombre AS servicio,
         t.profesional_id, p.nombre AS profesional,
         n.nombre AS negocio, n.slug AS negocio_slug, n.direccion AS negocio_direccion,
         n.telefono AS negocio_telefono, n.zona_horaria,
         latest_payment.estado AS pago_estado,
         cfg.horas AS horas_cancelacion,
         t.inicio - make_interval(hours => cfg.horas) AS fecha_limite_cancelacion,
         (
           t.estado = 'esperandoConfirmacion'
           OR (t.estado = 'confirmado' AND t.inicio > NOW() + make_interval(hours => cfg.horas))
         ) AS puede_cancelar,
         t.reprogramaciones,
         cfg.max_reprog AS max_reprogramaciones,
         (
           t.estado = 'confirmado'
           AND t.inicio > NOW() + make_interval(hours => cfg.horas)
           AND t.reprogramaciones < cfg.max_reprog
         ) AS puede_reprogramar,
         t.token_gestion
  FROM turnos t
  JOIN servicios s ON s.id = t.servicio_id
  JOIN profesionales p ON p.id = t.profesional_id
  JOIN negocios n ON n.id = t.negocio_id
  CROSS JOIN LATERAL (
    SELECT config_int(t.negocio_id, 'horas_cancelacion', 24) AS horas,
           config_int(t.negocio_id, 'max_reprogramaciones', 1) AS max_reprog
  ) cfg
  LEFT JOIN LATERAL (
    SELECT pg.estado
    FROM pagos pg
    WHERE pg.turno_id = t.id
    ORDER BY pg.created_at DESC, pg.id DESC
    LIMIT 1
  ) latest_payment ON TRUE`;

export async function listCustomerTurns(userId: number): Promise<CustomerTurn[]> {
  const result = await query<CustomerTurn>(
    `${customerTurnSelect}
     WHERE t.usuario_id = $1
     ORDER BY t.inicio DESC, t.id DESC`,
    [userId],
  );
  return result.rows;
}

/** El turno al que apunta un link de gestión (con el usuario dueño). */
export async function findTurnByManageToken(token: string): Promise<(CustomerTurn & { usuario_id: number }) | undefined> {
  const result = await query<CustomerTurn & { usuario_id: number }>(
    `SELECT turno.*, t2.usuario_id
     FROM (${customerTurnSelect} WHERE t.token_gestion = $1) turno
     JOIN turnos t2 ON t2.id = turno.id`,
    [token],
  );
  return result.rows[0];
}
