import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../config/db.js';
import { recordApprovedPayment, updateRefundStatus } from '../pagos/pagos.repository.js';
import { cancelTurn } from './cancelaciones.repository.js';
import { reserveTurn } from './turnos.repository.js';

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === 'true';

describe.skipIf(!enabled)('reservas PostgreSQL (requiere una base de pruebas dedicada)', () => {
  const suffix = randomUUID();
  let service60Id: number;
  let service30Id: number;
  let userIds: number[] = [];
  let adminId: number;
  let scheduleId: number;
  let startsAt: string;

  beforeAll(async () => {
    const now = new Date();
    const targetDate = new Date(now);
    targetDate.setDate(targetDate.getDate() + 3);
    while (targetDate.getDay() === 0) {
      targetDate.setDate(targetDate.getDate() + 1);
    }
    const date = targetDate.toISOString().slice(0, 10);
    startsAt = new Date(`${date}T22:00:00-03:00`).toISOString();

    await pool.query(
      `INSERT INTO config (clave, valor)
       VALUES ('intervalo_grilla', '30'), ('dias_max_anticipacion', '30'),
              ('tiempo_espera_retencion', '7')
       ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
    );

    const user1 = await pool.query<{ id: number }>(
      `INSERT INTO usuarios (nombre, email, password_hash)
       VALUES ($1, $2, 'integration-test')
       RETURNING id`,
      ['Test reserva', `reserva-${suffix}@test.invalid`],
    );
    const user2 = await pool.query<{ id: number }>(
      `INSERT INTO usuarios (nombre, email, password_hash)
       VALUES ($1, $2, 'integration-test')
       RETURNING id`,
      ['Test reserva 2', `reserva-2-${suffix}@test.invalid`],
    );
    userIds = [user1.rows[0].id, user2.rows[0].id];

    const admin = await pool.query<{ id: number }>(
      `INSERT INTO usuarios (nombre, email, password_hash, rol)
       VALUES ('Admin integración', $1, 'integration-test', 'admin')
       RETURNING id`,
      [`admin-${suffix}@test.invalid`],
    );
    adminId = admin.rows[0].id;

    const service60 = await pool.query<{ id: number }>(
      `INSERT INTO servicios (nombre, duracion_min, precio, tipo_sena, valor_sena)
       VALUES ($1, 60, 2000, 'fija', 500) RETURNING id`,
      [`Servicio integración 60 ${suffix}`],
    );
    const service30 = await pool.query<{ id: number }>(
      `INSERT INTO servicios (nombre, duracion_min, precio, tipo_sena, valor_sena)
       VALUES ($1, 30, 1000, 'fija', 250) RETURNING id`,
      [`Servicio integración 30 ${suffix}`],
    );
    service60Id = service60.rows[0].id;
    service30Id = service30.rows[0].id;

    const schedule = await pool.query<{ id: number }>(
      `INSERT INTO horarios_atencion (dia_semana, inicio, fin, activo)
       VALUES (EXTRACT(DOW FROM $1::DATE)::SMALLINT, '22:00', '23:59', TRUE)
       RETURNING id`,
      [date],
    );
    scheduleId = schedule.rows[0].id;
  });

  afterAll(async () => {
    if (userIds.length > 0) {
      await pool.query(
        `DELETE FROM notificaciones
         WHERE metadata->>'turnId' IN (
           SELECT id::text FROM turnos WHERE usuario_id = ANY($1::INT[])
         )`,
        [userIds],
      );
      await pool.query('DELETE FROM turnos WHERE usuario_id = ANY($1::INT[])', [userIds]);
      await pool.query('DELETE FROM usuarios WHERE id = ANY($1::INT[])', [userIds]);
    }
    if (adminId) await pool.query('DELETE FROM usuarios WHERE id = $1', [adminId]);
    if (service60Id && service30Id) {
      await pool.query('DELETE FROM servicios WHERE id = ANY($1::INT[])', [[service60Id, service30Id]]);
    }
    if (scheduleId) {
      await pool.query('DELETE FROM horarios_atencion WHERE id = $1', [scheduleId]);
    }
    await pool.end();
  });

  it('permite solo una de 20 reservas concurrentes del mismo horario', async () => {
    const attempts = await Promise.allSettled(
      Array.from({ length: 20 }, (_, index) =>
        reserveTurn({
          userId: userIds[index % userIds.length],
          serviceId: service60Id,
          startsAt,
          extra: {},
        }),
      ),
    );

    const succeeded = attempts.filter((attempt) => attempt.status === 'fulfilled');
    const failed = attempts.filter((attempt) => attempt.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(19);
    expect(failed.every((attempt) => attempt.status === 'rejected' && isConflict(attempt.reason))).toBe(true);
  });

  it('rechaza un servicio de 30 minutos que se superpone con uno de 60 minutos', async () => {
    await pool.query(
      'DELETE FROM turnos WHERE inicio = $1::TIMESTAMPTZ AND servicio_id = ANY($2::INT[])',
      [startsAt, [service60Id, service30Id]],
    );
    await reserveTurn({ userId: userIds[0], serviceId: service60Id, startsAt, extra: {} });

    const overlappingStart = new Date(new Date(startsAt).getTime() + 30 * 60 * 1000).toISOString();
    await expect(
      reserveTurn({ userId: userIds[1], serviceId: service30Id, startsAt: overlappingStart, extra: {} }),
    ).rejects.toMatchObject({ code: '23P01' });
  });

  it('expira una retención vencida y permite tomar nuevamente el horario', async () => {
    await pool.query(
      'DELETE FROM turnos WHERE inicio = $1::TIMESTAMPTZ AND servicio_id = ANY($2::INT[])',
      [startsAt, [service60Id, service30Id]],
    );
    const previous = await reserveTurn({ userId: userIds[0], serviceId: service60Id, startsAt, extra: {} });
    await pool.query(
      `UPDATE turnos
       SET hold_expira_en = NOW() - INTERVAL '1 minute'
       WHERE id = $1`,
      [previous.id],
    );

    await reserveTurn({ userId: userIds[1], serviceId: service60Id, startsAt, extra: {} });
    const expired = await pool.query<{ estado: string }>(
      'SELECT estado FROM turnos WHERE id = $1',
      [previous.id],
    );
    expect(expired.rows[0].estado).toBe('expirado');
  });

  it('procesa un mismo pago aprobado una sola vez', async () => {
    await pool.query(
      'DELETE FROM turnos WHERE servicio_id = ANY($1::INT[]) AND usuario_id = ANY($2::INT[])',
      [[service60Id, service30Id], userIds],
    );
    const turn = await reserveTurn({ userId: userIds[0], serviceId: service60Id, startsAt, extra: {} });
    const payment = {
      paymentId: `test-payment-${suffix}`,
      turnId: turn.id,
      preferenceId: null,
      amount: Number(turn.monto_sena),
      currency: 'ARS',
    };

    await expect(recordApprovedPayment(payment)).resolves.toEqual({ action: 'confirmed' });
    const queuedBeforeRetry = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM notificaciones
       WHERE metadata->>'turnId' = $1 AND metadata->>'event' = 'confirmado'`,
      [String(turn.id)],
    );
    const clientEmail = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM notificaciones
       WHERE metadata->>'turnId' = $1
         AND metadata->>'event' = 'confirmado'
         AND metadata->>'recipientRole' = 'cliente'
         AND tipo = 'email'`,
      [String(turn.id)],
    );
    const adminPanel = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM notificaciones
       WHERE metadata->>'turnId' = $1
         AND metadata->>'event' = 'confirmado'
         AND metadata->>'adminId' = $2
         AND tipo = 'admin_panel'`,
      [String(turn.id), String(adminId)],
    );
    expect(clientEmail.rows[0].count).toBe('1');
    expect(adminPanel.rows[0].count).toBe('1');
    await expect(recordApprovedPayment(payment)).resolves.toEqual({ action: 'already_processed' });
    const queuedAfterRetry = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM notificaciones
       WHERE metadata->>'turnId' = $1 AND metadata->>'event' = 'confirmado'`,
      [String(turn.id)],
    );
    expect(queuedAfterRetry.rows[0].count).toBe(queuedBeforeRetry.rows[0].count);
  });

  it('rechaza la cancelación fuera de plazo y permite cancelar dentro del plazo con avisos idempotentes', async () => {
    await pool.query(
      'DELETE FROM turnos WHERE servicio_id = ANY($1::INT[]) AND usuario_id = ANY($2::INT[])',
      [[service60Id, service30Id], userIds],
    );
    const turn = await reserveTurn({ userId: userIds[0], serviceId: service60Id, startsAt, extra: {} });
    const paymentId = `test-cancel-payment-${suffix}`;
    await expect(recordApprovedPayment({
      paymentId,
      turnId: turn.id,
      preferenceId: null,
      amount: Number(turn.monto_sena),
      currency: 'ARS',
    })).resolves.toEqual({ action: 'confirmed' });

    await pool.query(
      `INSERT INTO config (clave, valor)
       VALUES ('horas_cancelacion', '240')
       ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
    );
    await expect(cancelTurn({ turnId: turn.id, userId: userIds[0], isAdmin: false }))
      .resolves.toEqual({ action: 'outside_cancellation_window' });
    const stillConfirmed = await pool.query<{ estado: string }>(
      'SELECT estado FROM turnos WHERE id = $1',
      [turn.id],
    );
    expect(stillConfirmed.rows[0].estado).toBe('confirmado');
    await pool.query(
      `INSERT INTO config (clave, valor)
       VALUES ('horas_cancelacion', '24')
       ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
    );

    await expect(cancelTurn({ turnId: turn.id, userId: userIds[0], isAdmin: false }))
      .resolves.toMatchObject({ action: 'cancelled', turnId: turn.id, paymentId });
    const payment = await pool.query<{ estado: string }>(
      'SELECT estado FROM pagos WHERE mp_payment_id = $1',
      [paymentId],
    );
    expect(payment.rows[0].estado).toBe('refund_pending');

    await expect(cancelTurn({ turnId: turn.id, userId: userIds[0], isAdmin: false }))
      .resolves.toMatchObject({ action: 'already_cancelled', paymentId });
    const cancellationNotifications = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM notificaciones
       WHERE metadata->>'turnId' = $1 AND metadata->>'event' = 'cancelado'`,
      [String(turn.id)],
    );
    expect(cancellationNotifications.rows[0].count).toBe('3');
  });

  it('reembolsará un pago tardío y no repetirá el reembolso tras marcarlo completado', async () => {
    await pool.query(
      'DELETE FROM turnos WHERE servicio_id = ANY($1::INT[]) AND usuario_id = ANY($2::INT[])',
      [[service60Id, service30Id], userIds],
    );
    const turn = await reserveTurn({ userId: userIds[0], serviceId: service60Id, startsAt, extra: {} });
    await pool.query(
      `UPDATE turnos
       SET estado = 'cancelado', hold_expira_en = NULL
       WHERE id = $1`,
      [turn.id],
    );
    const paymentId = `test-late-payment-${suffix}`;
    const payment = {
      paymentId,
      turnId: turn.id,
      preferenceId: null,
      amount: Number(turn.monto_sena),
      currency: 'ARS',
    };

    await expect(recordApprovedPayment(payment)).resolves.toEqual({ action: 'refund', turnId: turn.id });
    await updateRefundStatus(paymentId, 'refunded');
    await expect(recordApprovedPayment(payment)).resolves.toEqual({ action: 'already_processed' });
  });
});

function isConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23P01';
}
