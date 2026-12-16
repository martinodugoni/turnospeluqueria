import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { query } from '../../config/db.js';
import { decryptSecret, encryptSecret } from '../../config/crypto.js';
import { HttpError } from '../../middlewares/http-error.js';

const TOKEN_URL = 'https://api.mercadopago.com/oauth/token';
const STATE_PURPOSE = 'mp_oauth';

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  public_key?: string;
  user_id?: number | string;
  expires_in?: number;
}

export function isOAuthConfigured(): boolean {
  return Boolean(env.MP_CLIENT_ID && env.MP_CLIENT_SECRET && env.MP_OAUTH_REDIRECT_URL);
}

function assertOAuthConfigured(): void {
  if (!isOAuthConfigured()) {
    throw new HttpError(503, 'La conexión con Mercado Pago no está configurada en el servidor');
  }
}

/** URL a la que se manda al dueño del local para que autorice su cuenta. */
export function buildAuthorizationUrl(negocioId: number, userId: number): string {
  assertOAuthConfigured();
  const state = jwt.sign({ purpose: STATE_PURPOSE, negocioId, userId }, env.JWT_SECRET, { expiresIn: '15m' });
  const url = new URL(env.MP_AUTH_URL);
  url.searchParams.set('client_id', env.MP_CLIENT_ID);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('platform_id', 'mp');
  url.searchParams.set('state', state);
  url.searchParams.set('redirect_uri', env.MP_OAUTH_REDIRECT_URL);
  return url.toString();
}

export function verifyOAuthState(state: string): { negocioId: number; userId: number } {
  try {
    const decoded = jwt.verify(state, env.JWT_SECRET);
    if (
      typeof decoded === 'string'
      || decoded.purpose !== STATE_PURPOSE
      || !Number.isSafeInteger(decoded.negocioId)
      || !Number.isSafeInteger(decoded.userId)
    ) {
      throw new Error('state inválido');
    }
    return { negocioId: decoded.negocioId as number, userId: decoded.userId as number };
  } catch {
    throw new HttpError(400, 'El pedido de conexión venció. Probá conectar de nuevo.');
  }
}

async function requestToken(body: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: env.MP_CLIENT_ID,
      client_secret: env.MP_CLIENT_SECRET,
      ...body,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await response.json().catch(() => ({}))) as Partial<TokenResponse> & { message?: string };
  if (!response.ok || typeof data.access_token !== 'string') {
    throw new Error(`Mercado Pago rechazó el pedido de token (${response.status}): ${data.message ?? 'sin detalle'}`);
  }
  return data as TokenResponse;
}

async function saveTokens(negocioId: number, tokens: TokenResponse, isNewConnection: boolean): Promise<void> {
  const expiresInSeconds = typeof tokens.expires_in === 'number' ? tokens.expires_in : 180 * 24 * 3600;
  await query(
    `UPDATE negocios
     SET mp_access_token_enc = $2,
         mp_refresh_token_enc = COALESCE($3, mp_refresh_token_enc),
         mp_public_key = COALESCE($4, mp_public_key),
         mp_user_id = COALESCE($5, mp_user_id),
         mp_token_expira_en = NOW() + make_interval(secs => $6),
         mp_conectado_en = CASE WHEN $7 THEN NOW() ELSE mp_conectado_en END
     WHERE id = $1`,
    [
      negocioId,
      encryptSecret(tokens.access_token),
      tokens.refresh_token ? encryptSecret(tokens.refresh_token) : null,
      tokens.public_key ?? null,
      tokens.user_id !== undefined ? String(tokens.user_id) : null,
      expiresInSeconds,
      isNewConnection,
    ],
  );
}

export async function connectWithCode(negocioId: number, code: string): Promise<void> {
  assertOAuthConfigured();
  const tokens = await requestToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: env.MP_OAUTH_REDIRECT_URL,
  });
  await saveTokens(negocioId, tokens, true);
}

export async function disconnectNegocio(negocioId: number): Promise<void> {
  await query(
    `UPDATE negocios
     SET mp_access_token_enc = NULL, mp_refresh_token_enc = NULL, mp_public_key = NULL,
         mp_user_id = NULL, mp_token_expira_en = NULL, mp_conectado_en = NULL
     WHERE id = $1`,
    [negocioId],
  );
}

export async function getMercadoPagoStatus(negocioId: number): Promise<{
  conectado: boolean;
  conectadoEn: Date | null;
  cuenta: string | null;
  disponible: boolean;
  modoPrueba: boolean;
}> {
  const result = await query<{ mp_conectado_en: Date | null; mp_user_id: string | null; conectado: boolean }>(
    `SELECT mp_conectado_en, mp_user_id, mp_access_token_enc IS NOT NULL AS conectado
     FROM negocios WHERE id = $1`,
    [negocioId],
  );
  const row = result.rows[0];
  return {
    conectado: row?.conectado ?? false,
    conectadoEn: row?.mp_conectado_en ?? null,
    cuenta: row?.mp_user_id ?? null,
    disponible: isOAuthConfigured(),
    modoPrueba: env.NODE_ENV !== 'production' && Boolean(env.MP_ACCESS_TOKEN),
  };
}

/** Token del local, renovado si vence en menos de un día. null si no conectó. */
export async function getNegocioAccessToken(negocioId: number): Promise<string | null> {
  const result = await query<{
    mp_access_token_enc: string | null;
    mp_refresh_token_enc: string | null;
    vence_pronto: boolean;
  }>(
    `SELECT mp_access_token_enc, mp_refresh_token_enc,
            COALESCE(mp_token_expira_en < NOW() + INTERVAL '1 day', FALSE) AS vence_pronto
     FROM negocios WHERE id = $1`,
    [negocioId],
  );
  const row = result.rows[0];
  if (!row?.mp_access_token_enc) return null;

  if (row.vence_pronto && row.mp_refresh_token_enc && isOAuthConfigured()) {
    try {
      return await refreshNegocioToken(negocioId, decryptSecret(row.mp_refresh_token_enc));
    } catch (error) {
      console.error(`No se pudo renovar el token de Mercado Pago del local ${negocioId}:`, error);
    }
  }
  return decryptSecret(row.mp_access_token_enc);
}

async function refreshNegocioToken(negocioId: number, refreshToken: string): Promise<string> {
  const tokens = await requestToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
  await saveTokens(negocioId, tokens, false);
  return tokens.access_token;
}

/** Tarea diaria: renueva los tokens que vencen en la próxima semana. */
export async function refreshExpiringTokens(): Promise<void> {
  if (!isOAuthConfigured()) return;
  const result = await query<{ id: number; mp_refresh_token_enc: string }>(
    `SELECT id, mp_refresh_token_enc FROM negocios
     WHERE mp_refresh_token_enc IS NOT NULL
       AND mp_token_expira_en < NOW() + INTERVAL '7 days'`,
  );
  for (const row of result.rows) {
    try {
      await refreshNegocioToken(row.id, decryptSecret(row.mp_refresh_token_enc));
    } catch (error) {
      console.error(`No se pudo renovar el token de Mercado Pago del local ${row.id}:`, error);
    }
  }
}
