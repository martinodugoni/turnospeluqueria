import type { PoolClient } from 'pg';
import { pool } from '../../config/db.js';
import { HttpError } from '../../middlewares/http-error.js';

export const editableConfigKeys = [
  'tiempo_espera_retencion',
  'horas_cancelacion',
  'intervalo_grilla',
  'dias_max_anticipacion',
  'horas_recordatorio',
  'max_reprogramaciones',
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
  id: number;
  precio: string;
  valor_sena: string;
  monto_sena: string;
  profesionales: number[];
}

export interface AdminProfessionalInput {
  nombre: string;
  descripcion: string | null;
  orden: number;
  activo: boolean;
  servicios: number[];
}

export interface AdminProfessional extends AdminProfessionalInput {
  id: number;
}

export interface AdminScheduleInput {
  profesional_id: number;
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
  profesional_id: number | null;
  desde: string;
  hasta: string;
  descripcion: string | null;
  activo: boolean;
}

export interface AdminBlock extends Omit<AdminBlockInput, 'desde' | 'hasta'> {
  id: number;
  desde: Date;
  hasta: Date;
  profesional: string | null;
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
  profesional_id: number;
  profesional: string;
  pago_estado: string | null;
  servicio_id: number;
  origen: string | null;
  reprogramaciones: number;
  cliente_id: number;
  cliente_notas: string;
  cliente_ausencias: number;
}

export interface AdminNegocio {
  id: number;
  slug: string;
  nombre: string;
  direccion: string | null;
  telefono: string | null;
  zona_horaria: string;
}

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ---------- Local ----------

export async function getNegocio(negocioId: number): Promise<AdminNegocio> {
  const result = await pool.query<AdminNegocio>(
    'SELECT id, slug, nombre, direccion, telefono, zona_horaria FROM negocios WHERE id = $1',
    [negocioId],
  );
  if (!result.rows[0]) throw new HttpError(404, 'Local no encontrado');
  return result.rows[0];
}

export async function updateNegocio(
  negocioId: number,
  input: { nombre: string; slug: string; direccion: string | null; telefono: string | null },
): Promise<AdminNegocio> {
  try {
    const result = await pool.query<AdminNegocio>(
      `UPDATE negocios
       SET nombre = $2, slug = $3, direccion = $4, telefono = $5
       WHERE id = $1
       RETURNING id, slug, nombre, direccion, telefono, zona_horaria`,
      [negocioId, input.nombre, input.slug, input.direccion, input.telefono],
    );
    return result.rows[0];
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
      throw new HttpError(409, 'Ese link ya lo usa otro local, elegí otro');
    }
    throw error;
  }
}

// ---------- Configuración ----------

export async function getConfig(negocioId: number): Promise<Record<EditableConfigKey, string>> {
  const result = await pool.query<{ clave: EditableConfigKey; valor: string }>(
    'SELECT clave, valor FROM config WHERE negocio_id = $1 AND clave = ANY($2::text[]) ORDER BY clave',
    [negocioId, editableConfigKeys],
  );
  return Object.fromEntries(result.rows.map(({ clave, valor }) => [clave, valor])) as Record<EditableConfigKey, string>;
}

export async function updateConfig(
  negocioId: number,
  values: Partial<Record<EditableConfigKey, number>>,
): Promise<Record<EditableConfigKey, string>> {
  await inTransaction(async (client) => {
    for (const [clave, valor] of Object.entries(values)) {
      await client.query(
        `INSERT INTO config (negocio_id, clave, valor)
         VALUES ($1, $2, $3)
         ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_en = NOW()`,
        [negocioId, clave, String(valor)],
      );
    }
  });
  return getConfig(negocioId);
}

// ---------- Servicios ----------

const serviceColumns = `s.id, s.nombre, s.descripcion, s.duracion_min, s.precio, s.tipo_sena, s.valor_sena, s.activo,
  CASE WHEN s.tipo_sena = 'fija' THEN s.valor_sena ELSE ROUND(s.precio * s.valor_sena / 100, 2) END AS monto_sena,
  COALESCE((SELECT ARRAY_AGG(ps.profesional_id ORDER BY ps.profesional_id)
            FROM profesional_servicios ps WHERE ps.servicio_id = s.id), '{}') AS profesionales`;

export async function listAdminServices(negocioId: number): Promise<AdminService[]> {
  const result = await pool.query<AdminService>(
    `SELECT ${serviceColumns} FROM servicios s WHERE s.negocio_id = $1 ORDER BY s.activo DESC, s.nombre`,
    [negocioId],
  );
  return result.rows;
}

async function getAdminService(client: PoolClient, negocioId: number, id: number): Promise<AdminService> {
  const result = await client.query<AdminService>(
    `SELECT ${serviceColumns} FROM servicios s WHERE s.negocio_id = $1 AND s.id = $2`,
    [negocioId, id],
  );
  if (!result.rows[0]) throw new HttpError(404, 'Servicio no encontrado');
  return result.rows[0];
}

export async function createAdminService(negocioId: number, input: AdminServiceInput): Promise<AdminService> {
  return inTransaction(async (client) => {
    const result = await client.query<{ id: number }>(
      `INSERT INTO servicios (negocio_id, nombre, descripcion, duracion_min, precio, tipo_sena, valor_sena, activo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [negocioId, input.nombre, input.descripcion, input.duracion_min, input.precio, input.tipo_sena, input.valor_sena, input.activo],
    );
    const id = result.rows[0].id;
    // Un servicio nuevo lo hacen todos los profesionales activos; después se puede ajustar.
    await client.query(
      `INSERT INTO profesional_servicios (negocio_id, profesional_id, servicio_id)
       SELECT $1, id, $2 FROM profesionales WHERE negocio_id = $1 AND activo = TRUE`,
      [negocioId, id],
    );
    return getAdminService(client, negocioId, id);
  });
}

export async function updateAdminService(negocioId: number, id: number, input: AdminServiceInput): Promise<AdminService> {
  return inTransaction(async (client) => {
    const result = await client.query(
      `UPDATE servicios
       SET nombre = $3, descripcion = $4, duracion_min = $5, precio = $6,
           tipo_sena = $7, valor_sena = $8, activo = $9, actualizado_en = NOW()
       WHERE negocio_id = $1 AND id = $2`,
      [negocioId, id, input.nombre, input.descripcion, input.duracion_min, input.precio, input.tipo_sena, input.valor_sena, input.activo],
    );
    if (result.rowCount !== 1) throw new HttpError(404, 'Servicio no encontrado');
    return getAdminService(client, negocioId, id);
  });
}

export async function deactivateAdminService(negocioId: number, id: number): Promise<void> {
  const result = await pool.query(
    'UPDATE servicios SET activo = FALSE, actualizado_en = NOW() WHERE negocio_id = $1 AND id = $2',
    [negocioId, id],
  );
  if (result.rowCount !== 1) throw new HttpError(404, 'Servicio no encontrado');
}

// ---------- Profesionales ----------

const professionalColumns = `p.id, p.nombre, p.descripcion, p.orden, p.activo,
  COALESCE((SELECT ARRAY_AGG(ps.servicio_id ORDER BY ps.servicio_id)
            FROM profesional_servicios ps WHERE ps.profesional_id = p.id), '{}') AS servicios`;

export async function listAdminProfessionals(negocioId: number): Promise<AdminProfessional[]> {
  const result = await pool.query<AdminProfessional>(
    `SELECT ${professionalColumns} FROM profesionales p
     WHERE p.negocio_id = $1 ORDER BY p.activo DESC, p.orden, p.id`,
    [negocioId],
  );
  return result.rows;
}

async function setProfessionalServices(
  client: PoolClient,
  negocioId: number,
  professionalId: number,
  serviceIds: number[],
): Promise<void> {
  if (serviceIds.length > 0) {
    const valid = await client.query<{ count: string }>(
      'SELECT COUNT(*)::TEXT AS count FROM servicios WHERE negocio_id = $1 AND id = ANY($2::INT[])',
      [negocioId, serviceIds],
    );
    if (Number(valid.rows[0].count) !== new Set(serviceIds).size) {
      throw new HttpError(400, 'Alguno de los servicios no existe en este local');
    }
  }
  await client.query('DELETE FROM profesional_servicios WHERE profesional_id = $1', [professionalId]);
  await client.query(
    `INSERT INTO profesional_servicios (negocio_id, profesional_id, servicio_id)
     SELECT $1, $2, UNNEST($3::INT[])
     ON CONFLICT DO NOTHING`,
    [negocioId, professionalId, serviceIds],
  );
}

async function getAdminProfessional(client: PoolClient, negocioId: number, id: number): Promise<AdminProfessional> {
  const result = await client.query<AdminProfessional>(
    `SELECT ${professionalColumns} FROM profesionales p WHERE p.negocio_id = $1 AND p.id = $2`,
    [negocioId, id],
  );
  if (!result.rows[0]) throw new HttpError(404, 'Profesional no encontrado');
  return result.rows[0];
}

export async function createAdminProfessional(negocioId: number, input: AdminProfessionalInput): Promise<AdminProfessional> {
  return inTransaction(async (client) => {
    const result = await client.query<{ id: number }>(
      `INSERT INTO profesionales (negocio_id, nombre, descripcion, orden, activo)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [negocioId, input.nombre, input.descripcion, input.orden, input.activo],
    );
    const id = result.rows[0].id;
    await setProfessionalServices(client, negocioId, id, input.servicios);
    return getAdminProfessional(client, negocioId, id);
  });
}

export async function updateAdminProfessional(
  negocioId: number,
  id: number,
  input: AdminProfessionalInput,
): Promise<AdminProfessional> {
  return inTransaction(async (client) => {
    const result = await client.query(
      `UPDATE profesionales SET nombre = $3, descripcion = $4, orden = $5, activo = $6
       WHERE negocio_id = $1 AND id = $2`,
      [negocioId, id, input.nombre, input.descripcion, input.orden, input.activo],
    );
    if (result.rowCount !== 1) throw new HttpError(404, 'Profesional no encontrado');
    await setProfessionalServices(client, negocioId, id, input.servicios);
    return getAdminProfessional(client, negocioId, id);
  });
}

/** Se desactiva en vez de borrarse para conservar el historial de turnos. */
export async function deactivateAdminProfessional(negocioId: number, id: number): Promise<void> {
  const result = await pool.query(
    'UPDATE profesionales SET activo = FALSE WHERE negocio_id = $1 AND id = $2',
    [negocioId, id],
  );
  if (result.rowCount !== 1) throw new HttpError(404, 'Profesional no encontrado');
}

// ---------- Horarios (por profesional) ----------

const scheduleColumns = `id, profesional_id, dia_semana, TO_CHAR(inicio, 'HH24:MI') AS inicio,
  TO_CHAR(fin, 'HH24:MI') AS fin, activo`;

export async function listAdminSchedules(negocioId: number): Promise<AdminSchedule[]> {
  const result = await pool.query<AdminSchedule>(
    `SELECT ${scheduleColumns} FROM horarios_atencion
     WHERE negocio_id = $1
     ORDER BY profesional_id, dia_semana, inicio, id`,
    [negocioId],
  );
  return result.rows;
}

async function lockScheduleChanges(client: PoolClient, negocioId: number): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock($1, $2)', [812734002, negocioId]);
}

async function assertProfessionalBelongs(client: PoolClient, negocioId: number, professionalId: number): Promise<void> {
  const result = await client.query('SELECT 1 FROM profesionales WHERE negocio_id = $1 AND id = $2', [negocioId, professionalId]);
  if (result.rowCount !== 1) throw new HttpError(400, 'Ese profesional no existe en este local');
}

async function assertScheduleDoesNotOverlap(
  client: PoolClient,
  negocioId: number,
  input: AdminScheduleInput,
  excludeId?: number,
): Promise<void> {
  if (!input.activo) return;
  const result = await client.query<{ id: number }>(
    `SELECT id FROM horarios_atencion
     WHERE negocio_id = $1
       AND profesional_id = $2
       AND activo = TRUE
       AND dia_semana = $3
       AND inicio < $5::TIME
       AND fin > $4::TIME
       AND ($6::INT IS NULL OR id <> $6)
     LIMIT 1`,
    [negocioId, input.profesional_id, input.dia_semana, input.inicio, input.fin, excludeId ?? null],
  );
  if (result.rows[0]) throw new HttpError(409, 'Este tramo se superpone con otro horario del mismo profesional');
}

export async function createAdminSchedule(negocioId: number, input: AdminScheduleInput): Promise<AdminSchedule> {
  return inTransaction(async (client) => {
    await lockScheduleChanges(client, negocioId);
    await assertProfessionalBelongs(client, negocioId, input.profesional_id);
    await assertScheduleDoesNotOverlap(client, negocioId, input);
    const result = await client.query<AdminSchedule>(
      `INSERT INTO horarios_atencion (negocio_id, profesional_id, dia_semana, inicio, fin, activo)
       VALUES ($1, $2, $3, $4::TIME, $5::TIME, $6)
       RETURNING ${scheduleColumns}`,
      [negocioId, input.profesional_id, input.dia_semana, input.inicio, input.fin, input.activo],
    );
    return result.rows[0];
  });
}

export async function updateAdminSchedule(negocioId: number, id: number, input: AdminScheduleInput): Promise<AdminSchedule> {
  return inTransaction(async (client) => {
    await lockScheduleChanges(client, negocioId);
    await assertProfessionalBelongs(client, negocioId, input.profesional_id);
    await assertScheduleDoesNotOverlap(client, negocioId, input, id);
    const result = await client.query<AdminSchedule>(
      `UPDATE horarios_atencion
       SET profesional_id = $3, dia_semana = $4, inicio = $5::TIME, fin = $6::TIME, activo = $7
       WHERE negocio_id = $1 AND id = $2
       RETURNING ${scheduleColumns}`,
      [negocioId, id, input.profesional_id, input.dia_semana, input.inicio, input.fin, input.activo],
    );
    if (!result.rows[0]) throw new HttpError(404, 'Horario no encontrado');
    return result.rows[0];
  });
}

export async function deleteAdminSchedule(negocioId: number, id: number): Promise<void> {
  const result = await pool.query('DELETE FROM horarios_atencion WHERE negocio_id = $1 AND id = $2', [negocioId, id]);
  if (result.rowCount !== 1) throw new HttpError(404, 'Horario no encontrado');
}

// ---------- Bloqueos (rango de fecha y hora) ----------

const blockSelect = `SELECT b.id, b.tipo, b.profesional_id, p.nombre AS profesional, b.desde, b.hasta, b.descripcion, b.activo
  FROM bloqueos b LEFT JOIN profesionales p ON p.id = b.profesional_id`;

export async function listAdminBlocks(negocioId: number): Promise<AdminBlock[]> {
  const result = await pool.query<AdminBlock>(
    `${blockSelect} WHERE b.negocio_id = $1 ORDER BY b.desde DESC, b.id DESC`,
    [negocioId],
  );
  return result.rows;
}

async function getAdminBlock(client: PoolClient, negocioId: number, id: number): Promise<AdminBlock> {
  const result = await client.query<AdminBlock>(`${blockSelect} WHERE b.negocio_id = $1 AND b.id = $2`, [negocioId, id]);
  if (!result.rows[0]) throw new HttpError(404, 'Bloqueo no encontrado');
  return result.rows[0];
}

export async function createAdminBlock(negocioId: number, input: AdminBlockInput): Promise<AdminBlock> {
  return inTransaction(async (client) => {
    if (input.profesional_id) await assertProfessionalBelongs(client, negocioId, input.profesional_id);
    const result = await client.query<{ id: number }>(
      `INSERT INTO bloqueos (negocio_id, tipo, profesional_id, desde, hasta, descripcion, activo)
       VALUES ($1, $2, $3, $4::TIMESTAMPTZ, $5::TIMESTAMPTZ, $6, $7)
       RETURNING id`,
      [negocioId, input.tipo, input.profesional_id, input.desde, input.hasta, input.descripcion, input.activo],
    );
    return getAdminBlock(client, negocioId, result.rows[0].id);
  });
}

export async function updateAdminBlock(negocioId: number, id: number, input: AdminBlockInput): Promise<AdminBlock> {
  return inTransaction(async (client) => {
    if (input.profesional_id) await assertProfessionalBelongs(client, negocioId, input.profesional_id);
    const result = await client.query(
      `UPDATE bloqueos
       SET tipo = $3, profesional_id = $4, desde = $5::TIMESTAMPTZ, hasta = $6::TIMESTAMPTZ,
           descripcion = $7, activo = $8
       WHERE negocio_id = $1 AND id = $2`,
      [negocioId, id, input.tipo, input.profesional_id, input.desde, input.hasta, input.descripcion, input.activo],
    );
    if (result.rowCount !== 1) throw new HttpError(404, 'Bloqueo no encontrado');
    return getAdminBlock(client, negocioId, id);
  });
}

export async function deleteAdminBlock(negocioId: number, id: number): Promise<void> {
  const result = await pool.query('DELETE FROM bloqueos WHERE negocio_id = $1 AND id = $2', [negocioId, id]);
  if (result.rowCount !== 1) throw new HttpError(404, 'Bloqueo no encontrado');
}

// ---------- Turnos ----------

export async function listAdminTurns(negocioId: number, filters: {
  desde: string;
  hasta: string;
  estado?: string;
  profesional?: number;
}): Promise<AdminTurn[]> {
  const result = await pool.query<AdminTurn>(
    `SELECT t.id, t.inicio, t.fin, t.estado, t.precio_total, t.monto_sena, t.saldo_local, t.datos_extra,
            u.nombre AS cliente_nombre, u.email AS cliente_email, u.telefono AS cliente_telefono,
            s.nombre AS servicio, t.profesional_id, p.nombre AS profesional,
            payment.estado AS pago_estado, t.servicio_id, t.origen, t.reprogramaciones,
            t.usuario_id AS cliente_id, COALESCE(cn.notas, '') AS cliente_notas,
            (SELECT COUNT(*)::INT FROM turnos ta
             WHERE ta.negocio_id = t.negocio_id AND ta.usuario_id = t.usuario_id AND ta.estado = 'ausente') AS cliente_ausencias
     FROM turnos t
     LEFT JOIN cliente_notas cn ON cn.negocio_id = t.negocio_id AND cn.usuario_id = t.usuario_id
     JOIN negocios n ON n.id = t.negocio_id
     JOIN usuarios u ON u.id = t.usuario_id
     JOIN servicios s ON s.id = t.servicio_id
     JOIN profesionales p ON p.id = t.profesional_id
     LEFT JOIN LATERAL (
       SELECT pg.estado FROM pagos pg
       WHERE pg.turno_id = t.id
       ORDER BY pg.created_at DESC, pg.id DESC
       LIMIT 1
     ) payment ON TRUE
     WHERE t.negocio_id = $1
       AND (t.inicio AT TIME ZONE n.zona_horaria) >= $2::DATE
       AND (t.inicio AT TIME ZONE n.zona_horaria) < ($3::DATE + INTERVAL '1 day')
       AND ($4::TEXT IS NULL OR t.estado = $4)
       AND ($5::INT IS NULL OR t.profesional_id = $5)
     ORDER BY t.inicio, t.id`,
    [negocioId, filters.desde, filters.hasta, filters.estado ?? null, filters.profesional ?? null],
  );
  return result.rows;
}

/** Marca un turno confirmado que ya empezó como atendido o como ausente. */
export async function markTurnOutcome(
  negocioId: number,
  id: number,
  estado: 'completado' | 'ausente',
): Promise<{ id: number; estado: string }> {
  const result = await pool.query<{ id: number; estado: string }>(
    `UPDATE turnos
     SET estado = $3, updated_at = NOW()
     WHERE negocio_id = $1 AND id = $2
       AND estado IN ('confirmado', 'completado', 'ausente')
       AND inicio <= NOW()
     RETURNING id, estado`,
    [negocioId, id, estado],
  );
  if (!result.rows[0]) {
    throw new HttpError(409, 'Solo se puede marcar un turno confirmado que ya empezó');
  }
  return result.rows[0];
}
