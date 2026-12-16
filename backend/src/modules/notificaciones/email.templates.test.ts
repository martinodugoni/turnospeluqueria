import { describe, expect, it } from 'vitest';
import { renderEmailHtml } from './email.templates.js';

describe('plantilla HTML de notificaciones', () => {
  it('escapa contenido dinámico y crea un documento en español', () => {
    const html = renderEmailHtml('Turno confirmado', 'Hola <script>alert(1)</script>\n\nTe esperamos.');
    expect(html).toContain('<html lang="es">');
    expect(html).toContain('Hola &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Te esperamos.');
  });

  it('convierte en link las direcciones https sin dejar pasar HTML', () => {
    const html = renderEmailHtml('Turno', 'Gestioná tu turno: https://ejemplo.com/turno/gestionar?token=abc&x=1');
    expect(html).toContain('<a href="https://ejemplo.com/turno/gestionar?token=abc&amp;x=1"');
  });
});
