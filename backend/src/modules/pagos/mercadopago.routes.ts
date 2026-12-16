import { Router } from 'express';
import { env } from '../../config/env.js';
import { query } from '../../config/db.js';
import { connectWithCode, verifyOAuthState } from './mercadopago.oauth.js';

// Mercado Pago devuelve acá al dueño del local después de autorizar su cuenta.
export const mercadoPagoRouter = Router();

mercadoPagoRouter.get('/oauth/callback', async (req, res) => {
  const back = new URL('/admin', env.FRONTEND_URL);
  back.searchParams.set('tab', 'local');
  try {
    const { code, state, error } = req.query;
    if (typeof error === 'string' || typeof code !== 'string' || typeof state !== 'string') {
      throw new Error('La autorización fue cancelada o vino incompleta');
    }
    const { negocioId, userId } = verifyOAuthState(state);

    // Quien inició la conexión tiene que seguir siendo admin activo de ese local.
    const admin = await query(
      `SELECT 1 FROM usuarios WHERE id = $1 AND negocio_id = $2 AND rol = 'admin' AND activo = TRUE`,
      [userId, negocioId],
    );
    if (admin.rowCount !== 1) throw new Error('El usuario ya no administra ese local');

    await connectWithCode(negocioId, code);
    back.searchParams.set('mp', 'conectado');
  } catch (error) {
    console.error('No se pudo conectar la cuenta de Mercado Pago:', error);
    back.searchParams.set('mp', 'error');
  }
  res.redirect(302, back.toString());
});
