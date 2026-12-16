import { query } from '../../config/db.js';

export interface CustomerTurn {
  id: number;
  inicio: Date;
  fin: Date;
  estado: 'esperandoConfirmacion' | 'confirmado' | 'expirado' | 'cancelado' | 'completado';
  precio_total: string;
  monto_sena: string;
  saldo_local: string;
  servicio: string;
  pago_estado: string | null;
  horas_cancelacion: number;
  fecha_limite_cancelacion: Date;
  puede_cancelar: boolean;
}

export async function listCustomerTurns(userId: number): Promise<CustomerTurn[]> {
  const result = await query<CustomerTurn>(
    `SELECT t.id, t.inicio, t.fin, t.estado, t.precio_total, t.monto_sena, t.saldo_local,
            s.nombre AS servicio,
            latest_payment.estado AS pago_estado,
            COALESCE(config.valor::INT, 24) AS horas_cancelacion,
            t.inicio - make_interval(hours => COALESCE(config.valor::INT, 24)) AS fecha_limite_cancelacion,
            (
              t.estado = 'esperandoConfirmacion'
              OR (
                t.estado = 'confirmado'
                AND t.inicio > NOW() + make_interval(hours => COALESCE(config.valor::INT, 24))
              )
            ) AS puede_cancelar
     FROM turnos t
     JOIN servicios s ON s.id = t.servicio_id
     LEFT JOIN config ON config.clave = 'horas_cancelacion'
     LEFT JOIN LATERAL (
       SELECT p.estado
       FROM pagos p
       WHERE p.turno_id = t.id
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 1
     ) latest_payment ON TRUE
     WHERE t.usuario_id = $1
     ORDER BY t.inicio DESC, t.id DESC`,
    [userId],
  );
  return result.rows;
}
