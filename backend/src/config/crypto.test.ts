import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from './crypto.js';

describe('cifrado de tokens', () => {
  it('cifra y descifra sin dejar el texto a la vista', () => {
    const secret = 'APP_USR-1234567890-abcdef';
    const encrypted = encryptSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted)).toBe(secret);
  });

  it('rechaza un dato alterado', () => {
    const encrypted = encryptSecret('token');
    const parts = encrypted.split(':');
    parts[3] = Buffer.from('otro').toString('base64');
    expect(() => decryptSecret(parts.join(':'))).toThrow();
  });
});
