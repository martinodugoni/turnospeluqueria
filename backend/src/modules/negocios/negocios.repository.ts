import { env } from '../../config/env.js';
import { pool, query } from '../../config/db.js';
import { HttpError } from '../../middlewares/http-error.js';

export interface PublicNegocio {
  id: number;
  slug: string;
  nombre: string;
  direccion: string | null;
  telefono: string | null;
  zona_horaria: string;
  horas_cancelacion: number;
  acepta_pagos: boolean;
}

export interface PublicService {
  id: number;
  nombre: string;
  descripcion: string | null;
  duracion_min: number;
  precio: string;
  tipo_sena: 'fija' | 'porcentaje';
  valor_sena: string;
  monto_sena: string;
  profesionales: number[];
}

export interface PublicProfessional {
  id: number;
  nombre: string;
  descripcion: string | null;
  servicios: number[];
}

export async function findActiveNegocioBySlug(slug: string): Promise<PublicNegocio> {
  const result = await query<PublicNegocio>(
    `SELECT id, slug, nombre, direccion, telefono, zona_horaria,
            config_int(id, 'horas_cancelacion', 24) AS horas_cancelacion,
            mp_access_token_enc IS NOT NULL AS acepta_pagos
     FROM negocios
     WHERE slug = $1 AND activo = TRUE`,
    [slug],
  );
  const negocio = result.rows[0];
  if (!negocio) throw new HttpError(404, 'No encontramos ese local');
  return negocio;
}

export async function listPublicServices(negocioId: number): Promise<PublicService[]> {
  const result = await query<PublicService>(
    `SELECT s.id, s.nombre, s.descripcion, s.duracion_min, s.precio, s.tipo_sena, s.valor_sena,
            CASE WHEN s.tipo_sena = 'fija' THEN s.valor_sena
                 ELSE ROUND(s.precio * s.valor_sena / 100, 2) END AS monto_sena,
            COALESCE(ARRAY_AGG(p.id ORDER BY p.orden, p.id) FILTER (WHERE p.id IS NOT NULL), '{}') AS profesionales
     FROM servicios s
     LEFT JOIN profesional_servicios ps ON ps.servicio_id = s.id
     LEFT JOIN profesionales p ON p.id = ps.profesional_id AND p.activo = TRUE
     WHERE s.negocio_id = $1 AND s.activo = TRUE
     GROUP BY s.id
     HAVING COUNT(p.id) > 0
     ORDER BY s.nombre`,
    [negocioId],
  );
  return result.rows;
}

export async function listPublicProfessionals(negocioId: number): Promise<PublicProfessional[]> {
  const result = await query<PublicProfessional>(
    `SELECT p.id, p.nombre, p.descripcion,
            COALESCE(ARRAY_AGG(s.id ORDER BY s.nombre) FILTER (WHERE s.id IS NOT NULL), '{}') AS servicios
     FROM profesionales p
     LEFT JOIN profesional_servicios ps ON ps.profesional_id = p.id
     LEFT JOIN servicios s ON s.id = ps.servicio_id AND s.activo = TRUE
     WHERE p.negocio_id = $1 AND p.activo = TRUE
     GROUP BY p.id
     ORDER BY p.orden, p.id`,
    [negocioId],
  );
  return result.rows;
}

export async function ensureBookable(negocioId: number, serviceId: number, professionalId?: number): Promise<void> {
  const result = await query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM servicios s
       JOIN profesional_servicios ps ON ps.servicio_id = s.id
       JOIN profesionales p ON p.id = ps.profesional_id AND p.activo = TRUE
       WHERE s.id = $2 AND s.negocio_id = $1 AND s.activo = TRUE
         AND ($3::INT IS NULL OR p.id = $3)
     ) AS ok`,
    [negocioId, serviceId, professionalId ?? null],
  );
  if (!result.rows[0]?.ok) {
    throw new HttpError(404, 'Ese servicio no está disponible con ese profesional');
  }
}

export interface AvailableSlot {
  inicio: Date;
  fin: Date;
  profesionales: number[];
}

export async function listAvailableSlots(
  negocioId: number,
  fecha: string,
  serviceId: number,
  professionalId?: number,
): Promise<AvailableSlot[]> {
  const result = await query<AvailableSlot>(
    `SELECT inicio, fin, ARRAY_AGG(profesional_id ORDER BY profesional_id) AS profesionales
     FROM slots_disponibles($1, $2::DATE, $3, $4)
     GROUP BY inicio, fin
     ORDER BY inicio`,
    [negocioId, fecha, serviceId, professionalId ?? null],
  );
  return result.rows;
}

export async function listAvailableDays(
  negocioId: number,
  mes: string,
  serviceId: number,
  professionalId?: number,
): Promise<string[]> {
  const result = await query<{ fecha: string }>(
    `WITH dias AS (
       SELECT ($2::DATE + offset_day)::DATE AS fecha
       FROM generate_series(
         0,
         EXTRACT(DAY FROM ($2::DATE + INTERVAL '1 month - 1 day'))::INT - 1
       ) AS days(offset_day)
     )
     SELECT TO_CHAR(dias.fecha, 'YYYY-MM-DD') AS fecha
     FROM dias
     WHERE EXISTS (SELECT 1 FROM slots_disponibles($1, dias.fecha, $3, $4))
     ORDER BY dias.fecha`,
    [negocioId, `${mes}-01`, serviceId, professionalId ?? null],
  );
  return result.rows.map(({ fecha }) => fecha);
}

export const DEFAULT_CONFIG: Record<string, string> = {
  tiempo_espera_retencion: '7',
  horas_cancelacion: '24',
  intervalo_grilla: '30',
  dias_max_anticipacion: '30',
  horas_recordatorio: '24',
  max_reprogramaciones: '1',
};

/** Crea un local con su configuración inicial y su primer profesional. */
export async function createNegocioWithAdmin(input: {
  negocio: { nombre: string; slug: string; telefono?: string; direccion?: string };
  adminNombre: string;
  createAdmin: (client: import('pg').PoolClient, negocioId: number) => Promise<{ id: number }>;
}): Promise<{ negocioId: number; adminId: number }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const negocio = await client.query<{ id: number }>(
      `INSERT INTO negocios (slug, nombre, telefono, direccion, prueba_hasta)
       VALUES ($1, $2, $3, $4, NOW() + make_interval(days => $5))
       RETURNING id`,
      [input.negocio.slug, input.negocio.nombre, input.negocio.telefono ?? null, input.negocio.direccion ?? null, env.SUBSCRIPTION_TRIAL_DAYS],
    );
    const negocioId = negocio.rows[0].id;

    for (const [clave, valor] of Object.entries(DEFAULT_CONFIG)) {
      await client.query('INSERT INTO config (negocio_id, clave, valor) VALUES ($1, $2, $3)', [negocioId, clave, valor]);
    }
    await client.query(
      'INSERT INTO profesionales (negocio_id, nombre) VALUES ($1, $2)',
      [negocioId, input.adminNombre],
    );

    const admin = await input.createAdmin(client, negocioId);
    await client.query('COMMIT');
    return { negocioId, adminId: admin.id };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
