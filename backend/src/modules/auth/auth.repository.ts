import type { PoolClient } from 'pg';
import { query } from '../../config/db.js';

export interface UserRecord {
  id: number;
  nombre: string;
  email: string;
  password_hash: string;
  telefono: string | null;
  rol: 'cliente' | 'admin';
  activo: boolean;
  negocio_id: number | null;
}

const userColumns = 'id, nombre, email, password_hash, telefono, rol, activo, negocio_id';

export async function findUserByEmail(email: string): Promise<UserRecord | undefined> {
  const result = await query<UserRecord>(`SELECT ${userColumns} FROM usuarios WHERE email = $1`, [email]);
  return result.rows[0];
}

export async function findUserById(id: number): Promise<UserRecord | undefined> {
  const result = await query<UserRecord>(`SELECT ${userColumns} FROM usuarios WHERE id = $1`, [id]);
  return result.rows[0];
}

export async function findNegocioSummary(id: number): Promise<{ id: number; slug: string; nombre: string } | undefined> {
  const result = await query<{ id: number; slug: string; nombre: string }>(
    'SELECT id, slug, nombre FROM negocios WHERE id = $1',
    [id],
  );
  return result.rows[0];
}

export async function createUser(
  input: {
    nombre: string;
    email: string;
    passwordHash: string;
    telefono?: string;
    rol?: 'cliente' | 'admin';
    negocioId?: number;
  },
  client?: PoolClient,
): Promise<UserRecord> {
  const run = client ? client.query.bind(client) : query;
  const result = await run<UserRecord>(
    `INSERT INTO usuarios (nombre, email, password_hash, telefono, rol, negocio_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${userColumns}`,
    [
      input.nombre,
      input.email,
      input.passwordHash,
      input.telefono ?? null,
      input.rol ?? 'cliente',
      input.negocioId ?? null,
    ],
  );
  return result.rows[0];
}

export async function createPasswordReset(userId: number, tokenHash: string, minutes: number): Promise<void> {
  await query(
    `UPDATE password_resets SET usado_en = NOW() WHERE usuario_id = $1 AND usado_en IS NULL`,
    [userId],
  );
  await query(
    `INSERT INTO password_resets (usuario_id, token_hash, expira_en)
     VALUES ($1, $2, NOW() + make_interval(mins => $3))`,
    [userId, tokenHash, minutes],
  );
}

/** Usa el token una sola vez y cambia la contraseña. Devuelve false si no sirve. */
export async function consumePasswordReset(tokenHash: string, passwordHash: string): Promise<boolean> {
  const result = await query(
    `WITH reset AS (
       UPDATE password_resets
       SET usado_en = NOW()
       WHERE token_hash = $1 AND usado_en IS NULL AND expira_en > NOW()
       RETURNING usuario_id
     )
     UPDATE usuarios u
     SET password_hash = $2, actualizado_en = NOW()
     FROM reset
     WHERE u.id = reset.usuario_id AND u.activo = TRUE`,
    [tokenHash, passwordHash],
  );
  return result.rowCount === 1;
}
