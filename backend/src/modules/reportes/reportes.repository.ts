import { query } from '../../config/db.js';

export interface ReportRow {
  nombre: string;
  turnos: number;
  ingresos: string;
}

export interface Report {
  resumen: {
    turnos: number;
    completados: number;
    ausentes: number;
    cancelados: number;
    pendientes: number;
    ingresos: string;
    senas: string;
    ticket_promedio: string;
    clientes: number;
    clientes_nuevos: number;
    tasa_ausencia: number;
  };
  porServicio: ReportRow[];
  porProfesional: ReportRow[];
  porOrigen: ReportRow[];
  porDiaSemana: ReportRow[];
  porHora: ReportRow[];
}

/**
 * Números del local entre dos fechas (inclusive, en la zona horaria del local).
 * Ingresos = precio de los turnos atendidos. Un turno "pendiente" está
 * confirmado y todavía no se marcó como atendido o ausente.
 */
export async function buildReport(negocioId: number, desde: string, hasta: string): Promise<Report> {
  const scope = `
    WITH n AS (SELECT zona_horaria AS tz FROM negocios WHERE id = $1),
    base AS (
      SELECT t.*
      FROM turnos t, n
      WHERE t.negocio_id = $1
        AND t.estado IN ('confirmado', 'completado', 'ausente', 'cancelado')
        AND (t.inicio AT TIME ZONE n.tz)::DATE BETWEEN $2::DATE AND $3::DATE
    )`;
  const params = [negocioId, desde, hasta];
  const group = (label: string, join: string, extra = '') => query<ReportRow>(
    `${scope}
     SELECT ${label} AS nombre,
            COUNT(*) FILTER (WHERE base.estado <> 'cancelado')::INT AS turnos,
            COALESCE(SUM(base.precio_total) FILTER (WHERE base.estado = 'completado'), 0)::TEXT AS ingresos
     FROM base ${join}
     GROUP BY 1 ${extra}
     HAVING COUNT(*) FILTER (WHERE base.estado <> 'cancelado') > 0
     ORDER BY ${extra ? '1' : '2 DESC, 1'}`,
    params,
  ).then((result) => result.rows);

  const [summary, porServicio, porProfesional, porOrigen, porDiaSemana, porHora] = await Promise.all([
    query<Report['resumen']>(
      `${scope},
       firsts AS (
         SELECT usuario_id, MIN(inicio) AS primero
         FROM turnos WHERE negocio_id = $1 AND estado IN ('confirmado', 'completado', 'ausente')
         GROUP BY usuario_id
       )
       SELECT COUNT(*) FILTER (WHERE estado <> 'cancelado')::INT AS turnos,
              COUNT(*) FILTER (WHERE estado = 'completado')::INT AS completados,
              COUNT(*) FILTER (WHERE estado = 'ausente')::INT AS ausentes,
              COUNT(*) FILTER (WHERE estado = 'cancelado')::INT AS cancelados,
              COUNT(*) FILTER (WHERE estado = 'confirmado')::INT AS pendientes,
              COALESCE(SUM(precio_total) FILTER (WHERE estado = 'completado'), 0)::TEXT AS ingresos,
              COALESCE((SELECT SUM(p.monto) FROM pagos p JOIN base b ON b.id = p.turno_id WHERE p.estado = 'approved'), 0)::TEXT AS senas,
              COALESCE(ROUND(AVG(precio_total) FILTER (WHERE estado = 'completado'), 2), 0)::TEXT AS ticket_promedio,
              COUNT(DISTINCT usuario_id) FILTER (WHERE estado <> 'cancelado')::INT AS clientes,
              COUNT(DISTINCT base.usuario_id) FILTER (
                WHERE estado <> 'cancelado' AND base.inicio = (SELECT primero FROM firsts f WHERE f.usuario_id = base.usuario_id)
              )::INT AS clientes_nuevos,
              COALESCE(ROUND(
                100.0 * COUNT(*) FILTER (WHERE estado = 'ausente')
                / NULLIF(COUNT(*) FILTER (WHERE estado IN ('completado', 'ausente')), 0), 1
              ), 0)::FLOAT AS tasa_ausencia
       FROM base`,
      params,
    ).then((result) => result.rows[0]),
    group('s.nombre', 'JOIN servicios s ON s.id = base.servicio_id'),
    group('p.nombre', 'JOIN profesionales p ON p.id = base.profesional_id'),
    group(`COALESCE(base.origen, 'directo')`, ''),
    group(`EXTRACT(ISODOW FROM base.inicio AT TIME ZONE n.tz)::INT::TEXT`, 'CROSS JOIN n', ', base.inicio IS NULL'),
    group(`LPAD(EXTRACT(HOUR FROM base.inicio AT TIME ZONE n.tz)::INT::TEXT, 2, '0')`, 'CROSS JOIN n', ', base.inicio IS NULL'),
  ]);
  return { resumen: summary, porServicio, porProfesional, porOrigen, porDiaSemana, porHora };
}
