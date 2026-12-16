export function renderEmailHtml(subject: string, body: string): string {
  const paragraphs = body
    .split(/\n{2,}/)
    .map((paragraph) => `<p style="margin:0 0 16px;line-height:1.6">${linkify(escapeHtml(paragraph)).replace(/\n/g, '<br>')}</p>`)
    .join('');

  return `<!doctype html>
<html lang="es">
  <body style="margin:0;background:#f4f4f5;color:#18181b;font-family:Arial,sans-serif">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 12px">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:12px;padding:32px">
          <tr><td>
            <h1 style="margin:0 0 24px;font-size:22px">${escapeHtml(subject)}</h1>
            ${paragraphs}
            <p style="margin:24px 0 0;color:#71717a;font-size:13px">Gestión de turnos</p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Convierte en link las direcciones https que ya pasaron por escapeHtml. */
function linkify(escaped: string): string {
  return escaped.replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}" style="color:#7c3aed">${url}</a>`);
}
