import { pool } from '../config/db.js';

let isRunning = false;

export async function expireHolds(): Promise<number> {
  const result = await pool.query(
    `UPDATE turnos
     SET estado = 'expirado',
         hold_expira_en = NULL,
         updated_at = NOW()
     WHERE estado = 'esperandoConfirmacion'
       AND hold_expira_en <= NOW()`,
  );
  return result.rowCount ?? 0;
}

export async function runExpireHoldsJob(): Promise<void> {
  if (isRunning) return;
  isRunning = true;
  try {
    const expiredCount = await expireHolds();
    if (expiredCount > 0) {
      console.info(`Se liberaron ${expiredCount} retención(es) vencida(s).`);
    }
  } catch (error) {
    console.error('No se pudieron expirar las retenciones vencidas:', error);
  } finally {
    isRunning = false;
  }
}
