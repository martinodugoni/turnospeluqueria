import { query } from '../../config/db.js';

export interface UserRecord {
  id: number;
  nombre: string;
  email: string;
  password_hash: string;
  telefono: string | null;
  rol: 'cliente' | 'admin';
  activo: boolean;
}

export async function findUserByEmail(email: string): Promise<UserRecord | undefined> {
  const result = await query<UserRecord>(
    `SELECT id, nombre, email, password_hash, telefono, rol, activo
     FROM usuarios
     WHERE email = $1`,
    [email],
  );
  return result.rows[0];
}

export async function findUserById(id: number): Promise<UserRecord | undefined> {
  const result = await query<UserRecord>(
    `SELECT id, nombre, email, password_hash, telefono, rol, activo
     FROM usuarios
     WHERE id = $1`,
    [id],
  );
  return result.rows[0];
}

export async function createUser(input: {
  nombre: string;
  email: string;
  passwordHash: string;
  telefono?: string;
}): Promise<UserRecord> {
  const result = await query<UserRecord>(
    `INSERT INTO usuarios (nombre, email, password_hash, telefono, rol)
     VALUES ($1, $2, $3, $4, 'cliente')
     RETURNING id, nombre, email, password_hash, telefono, rol, activo`,
    [input.nombre, input.email, input.passwordHash, input.telefono ?? null],
  );
  return result.rows[0];
}
