import { query } from '../../config/db.js';
import { HttpError } from '../../middlewares/http-error.js';

export interface ClientSummary {
  id: number;
  nombre: string;
  email: string;
  telefono: string | null;
  invitado: boolean;
  visitas: number;
  ausencias: number;
  cancelados: number;
  gastado: string;
  primer_turno: Date;
  ultima_visita: Date | null;
  proximo_turno: Date | null;
  notas: string;
}

const summarySelect = `
  SELECT u.id, u.nombre, u.email, COALESCE(u.telefono, last_phone.telefono) AS telefono, u.invitado,
         COUNT(*) FILTER (WHERE t.estado = 'completado')::INT AS visitas,
         COUNT(*) FILTER (WHERE t.estado = 'ausente')::INT AS ausencias,
         COUNT(*) FILTER (WHERE t.estado = 'cancelado')::INT AS cancelados,
         COALESCE(SUM(t.precio_total) FILTER (WHERE t.estado = 'completado'), 0)::TEXT AS gastado,
         MIN(t.inicio) AS primer_turno,
         MAX(t.inicio) FILTER (WHERE t.estado = 'completado') AS ultima_visita,
         MIN(t.inicio) FILTER (WHERE t.estado = 'confirmado' AND t.inicio > NOW()) AS proximo_turno,
         COALESCE(cn.notas, '') AS notas
  FROM turnos t
  JOIN usuarios u ON u.id = t.usuario_id
  LEFT JOIN cliente_notas cn ON cn.negocio_id = t.negocio_id AND cn.usuario_id = u.id
  LEFT JOIN LATERAL (
    SELECT t2.datos_extra->>'telefono' AS telefono
    FROM turnos t2
    WHERE t2.negocio_id = t.negocio_id AND t2.usuario_id = u.id AND t2.datos_extra ? 'telefono'
    ORDER BY t2.inicio DESC LIMIT 1
  ) last_phone ON TRUE
  WHERE t.negocio_id = $1 AND t.estado <> 'expirado'`;

const summaryGroup = `GROUP BY u.id, u.nombre, u.email, u.telefono, last_phone.telefono, u.invitado, cn.notas`;

/** Clientes que reservaron alguna vez en el local, con su historial resumido. */
export async function listClients(negocioId: number, search: string): Promise<ClientSummary[]> {
  const term = search.trim();
  const result = await query<ClientSummary>(
    `${summarySelect}
       AND ($2 = '' OR u.nombre ILIKE '%' || $2 || '%' OR u.email ILIKE '%' || $2 || '%'
            OR COALESCE(u.telefono, '') ILIKE '%' || $2 || '%')
     ${summaryGroup}
     ORDER BY MAX(t.inicio) DESC
     LIMIT 300`,
    [negocioId, term.replace(/[%_\\]/g, (char) => `\\${char}`)],
  );
  return result.rows;
}

export async function getClient(negocioId: number, userId: number): Promise<{
  cliente: ClientSummary;
  turnos: Array<{ id: number; inicio: Date; estado: string; servicio: string; profesional: string; precio_total: string; origen: string | null }>;
}> {
  const summary = await query<ClientSummary>(`${summarySelect} AND u.id = $2 ${summaryGroup}`, [negocioId, userId]);
  const cliente = summary.rows[0];
  if (!cliente) throw new HttpError(404, 'No encontramos ese cliente en tu local');
  const turns = await query<{ id: number; inicio: Date; estado: string; servicio: string; profesional: string; precio_total: string; origen: string | null }>(
    `SELECT t.id, t.inicio, t.estado, s.nombre AS servicio, p.nombre AS profesional, t.precio_total, t.origen
     FROM turnos t
     JOIN servicios s ON s.id = t.servicio_id
     JOIN profesionales p ON p.id = t.profesional_id
     WHERE t.negocio_id = $1 AND t.usuario_id = $2 AND t.estado <> 'expirado'
     ORDER BY t.inicio DESC
     LIMIT 200`,
    [negocioId, userId],
  );
  return { cliente, turnos: turns.rows };
}

/** Guarda las notas privadas del local sobre un cliente que reservó ahí. */
export async function saveClientNotes(negocioId: number, userId: number, notas: string): Promise<void> {
  const result = await query(
    `INSERT INTO cliente_notas (negocio_id, usuario_id, notas)
     SELECT $1, $2, $3
     WHERE EXISTS (SELECT 1 FROM turnos WHERE negocio_id = $1 AND usuario_id = $2)
     ON CONFLICT (negocio_id, usuario_id) DO UPDATE SET notas = EXCLUDED.notas, updated_at = NOW()`,
    [negocioId, userId, notas],
  );
  if (result.rowCount !== 1) throw new HttpError(404, 'No encontramos ese cliente en tu local');
}
