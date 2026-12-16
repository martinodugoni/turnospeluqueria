import { describe, expect, it } from 'vitest';
import { normalizeWhatsAppNumber } from './whatsapp.provider.js';

describe('números de WhatsApp', () => {
  it('pasa números argentinos al formato internacional', () => {
    expect(normalizeWhatsAppNumber('351 123-4567')).toBe('5493511234567');
    expect(normalizeWhatsAppNumber('+54 351 1234567')).toBe('5493511234567');
    expect(normalizeWhatsAppNumber('+54 9 351 123 4567')).toBe('5493511234567');
    expect(normalizeWhatsAppNumber('0054 9 11 2345 6789')).toBe('5491123456789');
  });

  it('descarta lo que no parece un número', () => {
    expect(normalizeWhatsAppNumber('')).toBeNull();
    expect(normalizeWhatsAppNumber('12345')).toBeNull();
  });
});
