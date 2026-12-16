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
});
