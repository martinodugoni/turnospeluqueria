import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from './env.js';

/**
 * Cifra datos sensibles (como los tokens de Mercado Pago de cada local)
 * antes de guardarlos en la base, con AES-256-GCM.
 *
 * En desarrollo, si falta TOKEN_ENCRYPTION_KEY se deriva una clave de
 * JWT_SECRET; en producción la clave es obligatoria (lo controla env.ts).
 */
function getKey(): Buffer {
  const raw = env.TOKEN_ENCRYPTION_KEY;
  if (raw) {
    const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (key.length !== 32) {
      throw new Error('TOKEN_ENCRYPTION_KEY debe tener 32 bytes (64 caracteres hex o base64)');
    }
    return key;
  }
  return createHash('sha256').update(`turnos-dev:${env.JWT_SECRET}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
}

export function decryptSecret(value: string): string {
  const [version, iv, tag, data] = value.split(':');
  if (version !== 'v1' || !iv || !tag || !data) {
    throw new Error('Formato de dato cifrado desconocido');
  }
  const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}
