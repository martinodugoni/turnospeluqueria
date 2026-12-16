import { pool } from '../../config/db.js';
import { HttpError } from '../../middlewares/http-error.js';

export const editableConfigKeys = [
  'tiempo_espera_retencion',
  'horas_cancelacion',
  'intervalo_grilla',
  'dias_max_anticipacion',
] as const;

export type EditableConfigKey = (typeof editableConfigKeys)[number];

export interface AdminServiceInput {
  nombre: string;
  descripcion: string | null;
  duracion_min: number;
  precio: number;
  tipo_sena: 'fija' | 'porcentaje';
  valor_sena: number;
  activo: boolean;
}

export interface AdminService extends Omit<AdminServiceInput, 'precio' | 'valor_sena'> {
  precio: string;
  valor_sena: string;
  id: number;
  monto_sena: string;
}

export interface AdminScheduleInput {
  dia_semana: number;
  inicio: string;
  fin: string;
  activo: boolean;
}

export interface AdminSchedule extends AdminScheduleInput {
  id: number;
}

export interface AdminBlockInput {
  tipo: 'feriado' | 'vacaciones' | 'descanso';
  fecha: string;
  descripcion: string | null;
  activo: boolean;
}

export interface AdminBlock extends AdminBlockInput {
  id: number;
}

export interface AdminTurn {
  id: number;
  inicio: Date;
  fin: Date;
  estado: string;
  precio_total: string;
  monto_sena: string;
  saldo_local: string;
  datos_extra: Record<string, unknown> | null;
  cliente_nombre: string;
  cliente_email: string;
  cliente_telefono: string | null;
  servicio: string;
  pago_estado: string | null;
}

export async function getConfig(): Promise<Record<EditableConfigKey, string>> {
  const result = await pool.query<{ clave: EditableConfigKey; valor: string }>(
    'SELECT clave, valor FROM config WHERE clave = ANY($1::text[]) ORDER BY clave',
    [editableConfigKeys],
  );
  return Object.fromEntries(result.rows.map(({ clave, valor }) => [clave, valor])) as Record<EditableConfigKey, string>;
}

export async function listAdminServices(): Promise<AdminService[]> {
  const result = await pool.query<AdminService>(
    `SELECT id, nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena, activo,
            CASE WHEN tipo_sena = 'fija' THEN valor_sena
                 ELSE ROUND(precio * valor_sena / 100, 2) END AS monto_sena
     FROM servicios
     ORDER BY activo DESC, nombre`,
  );
  return result.rows;
}

export async function createAdminService(input: AdminServiceInput): Promise<AdminService> {
  const result = await pool.query<AdminService>(
    `INSERT INTO servicios (nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena, activo)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena, activo,
       CASE WHEN tipo_sena = 'fija' THEN valor_sena
            ELSE ROUND(precio * valor_sena / 100, 2) END AS monto_sena`,
    [input.nombre, input.descripcion, input.duracion_min, input.precio, input.tipo_sena, input.valor_sena, input.activo],
  );
  return result.rows[0];
}

export async function updateAdminService(id: number, input: AdminServiceInput): Promise<AdminService> {
  const result = await pool.query<AdminService>(
    `UPDATE servicios
     SET nombre = $2, descripcion = $3, duracion_min = $4, precio = $5,
         tipo_sena = $6, valor_sena = $7, activo = $8, actualizado_en = NOW()
     WHERE id = $1
     RETURNING id, nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena, activo,
       CASE WHEN tipo_sena = 'fija' THEN valor_sena
            ELSE ROUND(precio * valor_sena / 100, 2) END AS monto_sena`,
    [id, input.nombre, input.descripcion, input.duracion_min, input.precio, input.tipo_sena, input.valor_sena, input.activo],
  );
  if (!result.rows[0]) throw new HttpError(404, 'Servicio no encontrado');
  return result.rows[0];
}

export async function deactivateAdminService(id: number): Promise<void> {
  const result = await pool.query(
    `UPDATE servicios SET activo = FALSE, actualizado_en = NOW() WHERE id = $1`,
    [id],
  );
  if (result.rowCount !== 1) throw new HttpError(404, 'Servicio no encontrado');
}

export async function listAdminSchedules(): Promise<AdminSchedule[]> {
  const result = await pool.query<AdminSchedule>(
    `SELECT id, dia_semana, TO_CHAR(inicio, 'HH24:MI') AS inicio,
            TO_CHAR(fin, 'HH24:MI') AS fin, activo
     FROM horarios_atencion
     ORDER BY dia_semana, inicio, id`,
  );
  return result.rows;
}

export async function createAdminSchedule(input: AdminScheduleInput): Promise<AdminSchedule> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockScheduleChanges(client);
    await assertScheduleDoesNotOverlap(client, input);
    const result = await client.query<AdminSchedule>(
      `INSERT INTO horarios_atencion (dia_semana, inicio, fin, activo)
       VALUES ($1, $2::TIME, $3::TIME, $4)
       RETURNING id, dia_semana, TO_CHAR(inicio, 'HH24:MI') AS inicio,
                 TO_CHAR(fin, 'HH24:MI') AS fin, activo`,
      [input.dia_semana, input.inicio, input.fin, input.activo],
    );
    await client.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function updateAdminSchedule(id: number, input: AdminScheduleInput): Promise<AdminSchedule> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockScheduleChanges(client);
    await assertScheduleDoesNotOverlap(client, input, id);
    const result = await client.query<AdminSchedule>(
      `UPDATE horarios_atencion
       SET dia_semana = $2, inicio = $3::TIME, fin = $4::TIME, activo = $5
       WHERE id = $1
       RETURNING id, dia_semana, TO_CHAR(inicio, 'HH24:MI') AS inicio,
                 TO_CHAR(fin, 'HH24:MI') AS fin, activo`,
      [id, input.dia_semana, input.inicio, input.fin, input.activo],
    );
    if (!result.rows[0]) throw new HttpError(404, 'Horario no encontrado');
    await client.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function lockScheduleChanges(client: import('pg').PoolClient): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock($1)', [2147483000]);
}

async function assertScheduleDoesNotOverlap(
  client: import('pg').PoolClient,
  input: AdminScheduleInput,
  excludeId?: number,
): Promise<void> {
  if (!input.activo) return;
  const result = await client.query<{ id: number }>(
    `SELECT id
     FROM horarios_atencion
     WHERE activo = TRUE
       AND dia_semana = $1
       AND inicio < $3::TIME
       AND fin > $2::TIME
       AND ($4::INT IS NULL OR id <> $4)
     LIMIT 1`,
    [input.dia_semana, input.inicio, input.fin, excludeId ?? null],
  );
  if (result.rows[0]) throw new HttpError(409, 'Este tramo se superpone con otro horario activo');
}

export async function deleteAdminSchedule(id: number): Promise<void> {
  const result = await pool.query('DELETE FROM horarios_atencion WHERE id = $1', [id]);
  if (result.rowCount !== 1) throw new HttpError(404, 'Horario no encontrado');
}

export async function listAdminBlocks(): Promise<AdminBlock[]> {
  const result = await pool.query<AdminBlock>(
    `SELECT id, tipo, TO_CHAR(fecha, 'YYYY-MM-DD') AS fecha, descripcion, activo
     FROM bloqueos
     ORDER BY fecha DESC, id DESC`,
  );
  return result.rows;
}

export async function createAdminBlock(input: AdminBlockInput): Promise<AdminBlock> {
  const result = await pool.query<AdminBlock>(
    `INSERT INTO bloqueos (tipo, fecha, descripcion, activo)
     VALUES ($1, $2::DATE, $3, $4)
     RETURNING id, tipo, TO_CHAR(fecha, 'YYYY-MM-DD') AS fecha, descripcion, activo`,
    [input.tipo, input.fecha, input.descripcion, input.activo],
  );
  return result.rows[0];
}

export async function updateAdminBlock(id: number, input: AdminBlockInput): Promise<AdminBlock> {
  const result = await pool.query<AdminBlock>(
    `UPDATE bloqueos
     SET tipo = $2, fecha = $3::DATE, descripcion = $4, activo = $5
     WHERE id = $1
     RETURNING id, tipo, TO_CHAR(fecha, 'YYYY-MM-DD') AS fecha, descripcion, activo`,
    [id, input.tipo, input.fecha, input.descripcion, input.activo],
  );
  if (!result.rows[0]) throw new HttpError(404, 'Bloqueo no encontrado');
  return result.rows[0];
}

export async function deleteAdminBlock(id: number): Promise<void> {
  const result = await pool.query('DELETE FROM bloqueos WHERE id = $1', [id]);
  if (result.rowCount !== 1) throw new HttpError(404, 'Bloqueo no encontrado');
}

export async function listAdminTurns(filters: {
  desde: string;
  hasta: string;
  estado?: string;
}): Promise<AdminTurn[]> {
  const result = await pool.query<AdminTurn>(
    `SELECT t.id, t.inicio, t.fin, t.estado, t.precio_total, t.monto_sena, t.saldo_local, t.datos_extra,
            u.nombre AS cliente_nombre, u.email AS cliente_email, u.telefono AS cliente_telefono,
            s.nombre AS servicio, payment.estado AS pago_estado
     FROM turnos t
     JOIN usuarios u ON u.id = t.usuario_id
     JOIN servicios s ON s.id = t.servicio_id
     LEFT JOIN LATERAL (
       SELECT p.estado FROM pagos p
       WHERE p.turno_id = t.id
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 1
     ) payment ON TRUE
     WHERE (t.inicio AT TIME ZONE 'America/Argentina/Cordoba') >= $1::DATE
       AND (t.inicio AT TIME ZONE 'America/Argentina/Cordoba') < ($2::DATE + INTERVAL '1 day')
       AND ($3::TEXT IS NULL OR t.estado = $3)
     ORDER BY t.inicio, t.id`,
    [filters.desde, filters.hasta, filters.estado ?? null],
  );
  return result.rows;
}

export async function updateConfig(values: Partial<Record<EditableConfigKey, number>>): Promise<Record<EditableConfigKey, string>> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [clave, valor] of Object.entries(values)) {
      await client.query(
        `INSERT INTO config (clave, valor)
         VALUES ($1, $2)
         ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
        [clave, String(valor)],
      );
    }
    await client.query('COMMIT');
    return await getConfig();
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
