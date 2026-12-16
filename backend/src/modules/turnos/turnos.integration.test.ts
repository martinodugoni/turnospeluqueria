import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../config/db.js';
import { recordApprovedPayment, updateRefundStatus } from '../pagos/pagos.repository.js';
import { cancelTurn } from './cancelaciones.repository.js';
import { markTurnOutcome } from '../admin/admin.repository.js';
import { reserveTurn } from './turnos.repository.js';
import { rescheduleTurn } from './reprogramar.service.js';
import { findOrCreateGuest } from '../auth/auth.repository.js';
import { enqueueDueReminders } from '../../jobs/recordatorios.js';
import { notifyWaitlist } from '../../jobs/lista-espera.js';
import { addToWaitlist } from '../espera/espera.repository.js';
import { env } from '../../config/env.js';
import { applySubscriptionPayment, assertCanTakeBookings, getPlanStatus } from '../suscripcion/suscripcion.service.js';
import { getClient, listClients, saveClientNotes } from '../clientes/clientes.repository.js';
import { buildReport } from '../reportes/reportes.repository.js';

const enabled = process.env.RUN_DB_INTEGRATION_TESTS === 'true';

describe.skipIf(!enabled)('reservas PostgreSQL (requiere una base de pruebas dedicada)', () => {
  const suffix = randomUUID();
  const slug = `test-${suffix.slice(0, 8)}`;
  let negocioId: number;
  let otherNegocioId: number;
  let professionalId: number;
  let service60Id: number;
  let service30Id: number;
  let userIds: number[] = [];
  let adminId: number;
  let otherAdminId: number;
  let date: string;
  let startsAt: string;

  function reserve(userId: number, serviceId: number, start: string, professional: number | null = professionalId) {
    return reserveTurn({ userId, negocioId, serviceId, professionalId: professional, startsAt: start, extra: {} });
  }

  async function setCancellationHours(hours: number) {
    await pool.query(
      `INSERT INTO config (negocio_id, clave, valor) VALUES ($1, 'horas_cancelacion', $2)
       ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = EXCLUDED.valor`,
      [negocioId, String(hours)],
    );
  }

  async function clearTurns() {
    await pool.query('DELETE FROM turnos WHERE negocio_id = $1', [negocioId]);
  }

  beforeAll(async () => {
    const now = new Date();
    const targetDate = new Date(now);
    targetDate.setDate(targetDate.getDate() + 3);
    while (targetDate.getDay() === 0) {
      targetDate.setDate(targetDate.getDate() + 1);
    }
    date = targetDate.toISOString().slice(0, 10);
    startsAt = new Date(`${date}T22:00:00-03:00`).toISOString();

    const negocio = await pool.query<{ id: number }>(
      `INSERT INTO negocios (slug, nombre) VALUES ($1, 'Local de prueba') RETURNING id`,
      [slug],
    );
    negocioId = negocio.rows[0].id;
    const other = await pool.query<{ id: number }>(
      `INSERT INTO negocios (slug, nombre) VALUES ($1, 'Otro local de prueba') RETURNING id`,
      [`${slug}-otro`],
    );
    otherNegocioId = other.rows[0].id;

    await pool.query(
      `INSERT INTO config (negocio_id, clave, valor)
       VALUES ($1, 'intervalo_grilla', '30'), ($1, 'dias_max_anticipacion', '30'),
              ($1, 'tiempo_espera_retencion', '7'), ($1, 'horas_cancelacion', '24')`,
      [negocioId],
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
      `INSERT INTO usuarios (nombre, email, password_hash, rol, negocio_id)
       VALUES ('Admin integración', $1, 'integration-test', 'admin', $2)
       RETURNING id`,
      [`admin-${suffix}@test.invalid`, negocioId],
    );
    adminId = admin.rows[0].id;
    const otherAdmin = await pool.query<{ id: number }>(
      `INSERT INTO usuarios (nombre, email, password_hash, rol, negocio_id)
       VALUES ('Admin de otro local', $1, 'integration-test', 'admin', $2)
       RETURNING id`,
      [`admin-otro-${suffix}@test.invalid`, otherNegocioId],
    );
    otherAdminId = otherAdmin.rows[0].id;

    const professional = await pool.query<{ id: number }>(
      `INSERT INTO profesionales (negocio_id, nombre) VALUES ($1, 'Profesional A') RETURNING id`,
      [negocioId],
    );
    professionalId = professional.rows[0].id;

    const service60 = await pool.query<{ id: number }>(
      `INSERT INTO servicios (negocio_id, nombre, duracion_min, precio, tipo_sena, valor_sena)
       VALUES ($1, $2, 60, 2000, 'fija', 500) RETURNING id`,
      [negocioId, `Servicio integración 60 ${suffix}`],
    );
    const service30 = await pool.query<{ id: number }>(
      `INSERT INTO servicios (negocio_id, nombre, duracion_min, precio, tipo_sena, valor_sena)
       VALUES ($1, $2, 30, 1000, 'fija', 250) RETURNING id`,
      [negocioId, `Servicio integración 30 ${suffix}`],
    );
    service60Id = service60.rows[0].id;
    service30Id = service30.rows[0].id;

    await pool.query(
      `INSERT INTO profesional_servicios (negocio_id, profesional_id, servicio_id)
       VALUES ($1, $2, $3), ($1, $2, $4)`,
      [negocioId, professionalId, service60Id, service30Id],
    );
    await pool.query(
      `INSERT INTO horarios_atencion (negocio_id, profesional_id, dia_semana, inicio, fin, activo)
       VALUES ($1, $2, EXTRACT(DOW FROM $3::DATE)::SMALLINT, '22:00', '23:59', TRUE)`,
      [negocioId, professionalId, date],
    );
  });

  afterAll(async () => {
    if (negocioId) {
      await pool.query('DELETE FROM notificaciones WHERE negocio_id = ANY($1::INT[])', [[negocioId, otherNegocioId]]);
      await pool.query('DELETE FROM turnos WHERE negocio_id = $1', [negocioId]);
      await pool.query('DELETE FROM usuarios WHERE id = ANY($1::INT[])', [[...userIds, adminId, otherAdminId]]);
      await pool.query('DELETE FROM negocios WHERE id = ANY($1::INT[])', [[negocioId, otherNegocioId]]);
    }
    await pool.end();
  });

  it('permite solo una de 20 reservas concurrentes del mismo horario', async () => {
    const attempts = await Promise.allSettled(
      Array.from({ length: 20 }, (_, index) =>
        reserve(userIds[index % userIds.length], service60Id, startsAt),
      ),
    );

    const succeeded = attempts.filter((attempt) => attempt.status === 'fulfilled');
    const failed = attempts.filter((attempt) => attempt.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(19);
    expect(failed.every((attempt) => attempt.status === 'rejected' && isConflict(attempt.reason))).toBe(true);
  });

  it('rechaza un servicio de 30 minutos que se superpone con uno de 60 minutos', async () => {
    await clearTurns();
    await reserve(userIds[0], service60Id, startsAt);

    const overlappingStart = new Date(new Date(startsAt).getTime() + 30 * 60 * 1000).toISOString();
    await expect(
      reserve(userIds[1], service30Id, overlappingStart),
    ).rejects.toMatchObject({ code: '23P01' });
  });

  it('expira una retención vencida y permite tomar nuevamente el horario', async () => {
    await clearTurns();
    const previous = await reserve(userIds[0], service60Id, startsAt);
    await pool.query(
      `UPDATE turnos
       SET hold_expira_en = NOW() - INTERVAL '1 minute'
       WHERE id = $1`,
      [previous.id],
    );

    await reserve(userIds[1], service60Id, startsAt);
    const expired = await pool.query<{ estado: string }>(
      'SELECT estado FROM turnos WHERE id = $1',
      [previous.id],
    );
    expect(expired.rows[0].estado).toBe('expirado');
  });

  it('procesa un mismo pago aprobado una sola vez', async () => {
    await clearTurns();
    const turn = await reserve(userIds[0], service60Id, startsAt);
    const payment = {
      paymentId: `test-payment-${suffix}`,
      turnId: turn.id,
      negocioId,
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
    await clearTurns();
    const turn = await reserve(userIds[0], service60Id, startsAt);
    const paymentId = `test-cancel-payment-${suffix}`;
    await expect(recordApprovedPayment({
      paymentId,
      turnId: turn.id,
      negocioId,
      preferenceId: null,
      amount: Number(turn.monto_sena),
      currency: 'ARS',
    })).resolves.toEqual({ action: 'confirmed' });

    await setCancellationHours(240);
    await expect(cancelTurn({ turnId: turn.id, userId: userIds[0], isAdmin: false }))
      .resolves.toEqual({ action: 'outside_cancellation_window' });
    const stillConfirmed = await pool.query<{ estado: string }>(
      'SELECT estado FROM turnos WHERE id = $1',
      [turn.id],
    );
    expect(stillConfirmed.rows[0].estado).toBe('confirmado');
    await setCancellationHours(24);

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
    await clearTurns();
    const turn = await reserve(userIds[0], service60Id, startsAt);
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
      negocioId,
      preferenceId: null,
      amount: Number(turn.monto_sena),
      currency: 'ARS',
    };

    await expect(recordApprovedPayment(payment)).resolves.toEqual({ action: 'refund', turnId: turn.id });
    await updateRefundStatus(paymentId, 'refunded');
    await expect(recordApprovedPayment(payment)).resolves.toEqual({ action: 'already_processed' });
  });

  it('con "cualquier profesional" reparte el mismo horario entre los libres', async () => {
    await clearTurns();
    const second = await pool.query<{ id: number }>(
      `INSERT INTO profesionales (negocio_id, nombre) VALUES ($1, 'Profesional B') RETURNING id`,
      [negocioId],
    );
    const secondId = second.rows[0].id;
    await pool.query(
      `INSERT INTO profesional_servicios (negocio_id, profesional_id, servicio_id) VALUES ($1, $2, $3)`,
      [negocioId, secondId, service60Id],
    );
    await pool.query(
      `INSERT INTO horarios_atencion (negocio_id, profesional_id, dia_semana, inicio, fin, activo)
       VALUES ($1, $2, EXTRACT(DOW FROM $3::DATE)::SMALLINT, '22:00', '23:59', TRUE)`,
      [negocioId, secondId, date],
    );

    try {
      const first = await reserve(userIds[0], service60Id, startsAt, null);
      const secondTurn = await reserve(userIds[1], service60Id, startsAt, null);
      expect(new Set([first.profesional_id, secondTurn.profesional_id])).toEqual(new Set([professionalId, secondId]));
      await expect(reserve(userIds[0], service60Id, startsAt, null)).rejects.toMatchObject({ code: '23P01' });
    } finally {
      await clearTurns();
      await pool.query('DELETE FROM profesionales WHERE id = $1', [secondId]);
    }
  });

  it('un bloqueo por horas saca solo esos horarios de la agenda', async () => {
    await clearTurns();
    const blockEnd = new Date(new Date(startsAt).getTime() + 30 * 60 * 1000).toISOString();
    const block = await pool.query<{ id: number }>(
      `INSERT INTO bloqueos (negocio_id, tipo, profesional_id, desde, hasta)
       VALUES ($1, 'descanso', $2, $3, $4) RETURNING id`,
      [negocioId, professionalId, startsAt, blockEnd],
    );
    try {
      const slots = await pool.query<{ inicio: Date }>(
        'SELECT inicio FROM slots_disponibles($1, $2::DATE, $3, $4)',
        [negocioId, date, service30Id, professionalId],
      );
      const starts = slots.rows.map((slot) => slot.inicio.toISOString());
      expect(starts).not.toContain(startsAt);
      expect(starts).toContain(blockEnd);
      await expect(reserve(userIds[0], service30Id, startsAt)).rejects.toMatchObject({ code: '22023' });
    } finally {
      await pool.query('DELETE FROM bloqueos WHERE id = $1', [block.rows[0].id]);
    }
  });

  it('otro local no puede cancelar ni cobrar un turno ajeno', async () => {
    await clearTurns();
    const turn = await reserve(userIds[0], service60Id, startsAt);
    await expect(cancelTurn({ turnId: turn.id, negocioId: otherNegocioId, isAdmin: true }))
      .resolves.toEqual({ action: 'not_found' });
    await expect(recordApprovedPayment({
      paymentId: `test-foreign-payment-${suffix}`,
      turnId: turn.id,
      negocioId: otherNegocioId,
      preferenceId: null,
      amount: Number(turn.monto_sena),
      currency: 'ARS',
    })).resolves.toEqual({ action: 'unknown_turn' });
    const state = await pool.query<{ estado: string }>('SELECT estado FROM turnos WHERE id = $1', [turn.id]);
    expect(state.rows[0].estado).toBe('esperandoConfirmacion');
  });

  it('marca como atendido o ausente solo un turno confirmado que ya empezó', async () => {
    await clearTurns();
    const turn = await reserve(userIds[0], service60Id, startsAt);
    await recordApprovedPayment({
      paymentId: `test-outcome-payment-${suffix}`,
      turnId: turn.id,
      negocioId,
      preferenceId: null,
      amount: Number(turn.monto_sena),
      currency: 'ARS',
    });
    await expect(markTurnOutcome(negocioId, turn.id, 'completado')).rejects.toMatchObject({ statusCode: 409 });

    await pool.query(
      `UPDATE turnos
       SET inicio = NOW() - INTERVAL '2 hours', fin = NOW() - INTERVAL '1 hour',
           rango = tstzrange(NOW() - INTERVAL '2 hours', NOW() - INTERVAL '1 hour', '[)')
       WHERE id = $1`,
      [turn.id],
    );
    await expect(markTurnOutcome(otherNegocioId, turn.id, 'ausente')).rejects.toMatchObject({ statusCode: 409 });
    await expect(markTurnOutcome(negocioId, turn.id, 'ausente')).resolves.toEqual({ id: turn.id, estado: 'ausente' });
  });

  async function confirm(turn: { id: number; monto_sena: string }, tag: string) {
    await recordApprovedPayment({
      paymentId: `test-${tag}-${suffix}`,
      turnId: turn.id,
      negocioId,
      preferenceId: null,
      amount: Number(turn.monto_sena),
      currency: 'ARS',
    });
  }

  it('crea una sola cuenta de invitado por email y no pisa una cuenta registrada', async () => {
    const email = `invitado-${suffix}@test.invalid`;
    const first = await findOrCreateGuest({ nombre: 'Invitada', email, telefono: '3511234567' });
    const again = await findOrCreateGuest({ nombre: 'Otro nombre', email });
    expect(first?.id).toBeDefined();
    expect(again?.id).toBe(first?.id);
    userIds.push(first!.id);
    const stored = await pool.query<{ invitado: boolean; password_hash: string | null }>(
      'SELECT invitado, password_hash FROM usuarios WHERE id = $1',
      [first!.id],
    );
    expect(stored.rows[0]).toEqual({ invitado: true, password_hash: null });
    const registered = await findOrCreateGuest({ nombre: 'X', email: `reserva-${suffix}@test.invalid` });
    expect(registered?.id).toBe(userIds[0]);
  });

  it('el cliente cambia el horario una vez, el local siempre, y nunca sobre un turno ocupado', async () => {
    await clearTurns();
    await setCancellationHours(24);
    const turn = await reserve(userIds[0], service60Id, startsAt);
    await confirm(turn, 'reprog');
    const later = new Date(new Date(startsAt).getTime() + 30 * 60 * 1000).toISOString();

    const moved = await rescheduleTurn({
      turnId: turn.id, newStart: later, professionalId: null, by: { kind: 'cliente', userId: userIds[0] },
    });
    expect(new Date(moved.inicio).toISOString()).toBe(later);
    const notified = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM notificaciones
       WHERE metadata->>'turnId' = $1 AND metadata->>'event' = 'reprogramado' AND tipo = 'email'
         AND metadata->>'recipientRole' = 'cliente'`,
      [String(turn.id)],
    );
    expect(notified.rows[0].count).toBe('1');

    await expect(rescheduleTurn({
      turnId: turn.id, newStart: startsAt, professionalId: null, by: { kind: 'cliente', userId: userIds[0] },
    })).rejects.toMatchObject({ statusCode: 409 });
    await expect(rescheduleTurn({
      turnId: turn.id, newStart: startsAt, professionalId: null, by: { kind: 'cliente', userId: userIds[1] },
    })).rejects.toMatchObject({ statusCode: 404 });
    await expect(rescheduleTurn({
      turnId: turn.id, newStart: startsAt, professionalId: null, by: { kind: 'admin', negocioId: otherNegocioId },
    })).rejects.toMatchObject({ statusCode: 404 });

    await rescheduleTurn({
      turnId: turn.id, newStart: startsAt, professionalId: professionalId, by: { kind: 'admin', negocioId },
    });
    const at2300 = new Date(new Date(startsAt).getTime() + 60 * 60 * 1000).toISOString();
    await reserve(userIds[1], service30Id, at2300);
    await expect(rescheduleTurn({
      turnId: turn.id, newStart: later, professionalId: null, by: { kind: 'admin', negocioId },
    })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('encola un solo recordatorio por horario y vuelve a avisar si el turno se mueve', async () => {
    await clearTurns();
    await pool.query(
      `INSERT INTO config (negocio_id, clave, valor) VALUES ($1, 'horas_recordatorio', '120')
       ON CONFLICT (negocio_id, clave) DO UPDATE SET valor = EXCLUDED.valor`,
      [negocioId],
    );
    const turn = await reserveTurn({
      userId: userIds[0], negocioId, serviceId: service60Id, professionalId, startsAt,
      extra: { telefono: '351 123-4567', whatsapp: true },
    });
    await confirm(turn, 'recordatorio');
    const count = () => pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM notificaciones
       WHERE metadata->>'turnId' = $1 AND metadata->>'event' = 'recordatorio'`,
      [String(turn.id)],
    ).then((result) => result.rows[0].count);

    await enqueueDueReminders(1000);
    expect(await count()).toBe('1');
    await enqueueDueReminders(1000);
    expect(await count()).toBe('1');

    const later = new Date(new Date(startsAt).getTime() + 30 * 60 * 1000).toISOString();
    await rescheduleTurn({ turnId: turn.id, newStart: later, professionalId: null, by: { kind: 'admin', negocioId } });
    await enqueueDueReminders(1000);
    expect(await count()).toBe('2');
  });

  it('avisa a la lista de espera solo cuando se libera un horario', async () => {
    await clearTurns();
    const turn = await reserve(userIds[0], service60Id, startsAt);
    await confirm(turn, 'espera');
    await addToWaitlist({
      negocioId, servicioId: service60Id, profesionalId: null, fecha: date,
      nombre: 'Esperando', email: `espera-${suffix}@test.invalid`, telefono: null,
    });
    const notifiedAt = () => pool.query<{ avisado_en: Date | null }>(
      'SELECT avisado_en FROM lista_espera WHERE negocio_id = $1',
      [negocioId],
    ).then((result) => result.rows[0].avisado_en);

    await notifyWaitlist();
    expect(await notifiedAt()).toBeNull();

    await cancelTurn({ turnId: turn.id, negocioId, isAdmin: true });
    await notifyWaitlist();
    expect(await notifiedAt()).not.toBeNull();
    const email = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM notificaciones
       WHERE negocio_id = $1 AND metadata->>'template' = 'lista_espera'`,
      [negocioId],
    );
    expect(email.rows[0].count).toBe('1');
  });

  it('corta las reservas con la prueba vencida solo si el cobro está activo, y un pago aprobado suma un mes una vez', async () => {
    const original = { price: env.SUBSCRIPTION_PRICE_ARS, token: env.SUBSCRIPTION_MP_ACCESS_TOKEN };
    const preapprovalId = `test-preapproval-${suffix}`;
    await pool.query(
      `UPDATE negocios SET prueba_hasta = NOW() - INTERVAL '1 day', pagado_hasta = NULL, suscripcion_mp_id = $2
       WHERE id = $1`,
      [negocioId, preapprovalId],
    );
    try {
      await expect(assertCanTakeBookings(negocioId)).resolves.toBeUndefined();

      env.SUBSCRIPTION_PRICE_ARS = 15000;
      env.SUBSCRIPTION_MP_ACCESS_TOKEN = 'test-token';
      await expect(assertCanTakeBookings(negocioId)).rejects.toMatchObject({ statusCode: 403 });

      const payment = { paymentId: `test-sub-payment-${suffix}`, preapprovalId, amount: 15000 };
      await expect(applySubscriptionPayment({ ...payment, status: 'pending' })).resolves.toBe('ignored');
      await expect(assertCanTakeBookings(negocioId)).rejects.toMatchObject({ statusCode: 403 });
      await expect(applySubscriptionPayment({ ...payment, status: 'approved' })).resolves.toBe('extended');
      await expect(applySubscriptionPayment({ ...payment, status: 'approved' })).resolves.toBe('duplicate');

      const plan = await getPlanStatus(negocioId);
      expect(plan.estado).toBe('activa');
      expect(plan.puedeReservar).toBe(true);
      expect(plan.diasRestantes).toBeGreaterThanOrEqual(31);
      expect(plan.diasRestantes).toBeLessThanOrEqual(35);
      await expect(applySubscriptionPayment({ ...payment, paymentId: 'otro', preapprovalId: 'desconocido', status: 'approved' }))
        .resolves.toBe('ignored');
    } finally {
      env.SUBSCRIPTION_PRICE_ARS = original.price;
      env.SUBSCRIPTION_MP_ACCESS_TOKEN = original.token;
    }
  });

  it('arma la ficha de clientes y los reportes solo con los turnos del local', async () => {
    await clearTurns();
    const done = await reserve(userIds[0], service60Id, startsAt);
    await confirm(done, 'ficha-1');
    await pool.query(
      `UPDATE turnos
       SET inicio = NOW() - INTERVAL '2 hours', fin = NOW() - INTERVAL '1 hour',
           rango = tstzrange(NOW() - INTERVAL '2 hours', NOW() - INTERVAL '1 hour', '[)'), origen = 'instagram'
       WHERE id = $1`,
      [done.id],
    );
    await markTurnOutcome(negocioId, done.id, 'completado');
    const upcoming = await reserve(userIds[1], service30Id, startsAt);
    await confirm(upcoming, 'ficha-2');

    const clients = await listClients(negocioId, '');
    expect(clients.map((client) => client.id).sort()).toEqual([userIds[0], userIds[1]].sort());
    expect(await listClients(negocioId, 'reserva 2')).toHaveLength(1);
    expect(await listClients(negocioId, '%')).toHaveLength(0);
    expect(await listClients(otherNegocioId, '')).toHaveLength(0);

    await saveClientNotes(negocioId, userIds[0], 'Prefiere tijera, nada de máquina');
    await expect(saveClientNotes(otherNegocioId, userIds[0], 'x')).rejects.toMatchObject({ statusCode: 404 });
    const detail = await getClient(negocioId, userIds[0]);
    expect(detail.cliente).toMatchObject({ visitas: 1, gastado: '2000.00', notas: 'Prefiere tijera, nada de máquina' });
    expect(detail.turnos).toHaveLength(1);
    await expect(getClient(otherNegocioId, userIds[0])).rejects.toMatchObject({ statusCode: 404 });

    const today = new Date();
    const from = new Date(today.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
    const report = await buildReport(negocioId, from, date);
    expect(report.resumen).toMatchObject({
      turnos: 2, completados: 1, pendientes: 1, ingresos: '2000.00', senas: '750.00', clientes: 2, clientes_nuevos: 2,
    });
    expect(report.porOrigen.find((row) => row.nombre === 'instagram')).toMatchObject({ turnos: 1, ingresos: '2000.00' });
    const empty = await buildReport(otherNegocioId, from, date);
    expect(empty.resumen.turnos).toBe(0);
  });
});

function isConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23P01';
}
