import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  apiRequest,
  dateInputValue,
  DEFAULT_TIME_ZONE,
  formatARS,
  formatClock,
  formatDateTime,
} from './api.js';
import type { ApiUser, AvailableSlot, CustomerTurn } from './api.js';

export const LAST_MANAGE_TOKEN_KEY = 'turnos_ultimo_token';

/**
 * De dónde vino la reserva (?origen=instagram, google, qr...). Se guarda por
 * local en la sesión para no perderlo si la persona inicia sesión a mitad.
 */
export function readBookingOrigin(slug: string, search: string): string | null {
  const key = `turnos_origen_${slug}`;
  const raw = new URLSearchParams(search).get('origen')?.trim().toLowerCase() ?? '';
  if (/^[a-z0-9_-]{1,30}$/.test(raw)) {
    sessionStorage.setItem(key, raw);
    return raw;
  }
  return sessionStorage.getItem(key);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Ocurrió un error inesperado';
}

function nextDays(count: number): string[] {
  const today = new Date();
  return Array.from({ length: count }, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index);
    return dateInputValue(day);
  });
}

function shortDay(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('es-AR', { weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(year, month - 1, day));
}

/**
 * Elige un nuevo día y horario para un turno. Muestra los horarios libres del
 * mismo profesional, o de cualquiera si el local lo permite.
 */
export function ReschedulePicker({
  slug,
  serviceId,
  professionalId,
  currentStart,
  timeZone,
  busy,
  onConfirm,
  onCancel,
}: {
  slug: string;
  serviceId: number;
  professionalId: number;
  currentStart: string;
  timeZone: string;
  busy: boolean;
  onConfirm: (slot: { inicio: string; profesionalId: number | null }) => void;
  onCancel: () => void;
}) {
  const [samePro, setSamePro] = useState(true);
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState<AvailableSlot | null>(null);
  const days = useMemo(() => nextDays(21), []);
  const base = `/negocios/${encodeURIComponent(slug)}`;
  const proParam = samePro ? `&profesional=${professionalId}` : '';
  const slotsQuery = useQuery({
    queryKey: ['reschedule-slots', slug, serviceId, samePro ? professionalId : null, date],
    queryFn: () => apiRequest<{ horarios: AvailableSlot[] }>(`${base}/agenda/horarios?servicio=${serviceId}&fecha=${date}${proParam}`),
    enabled: date.length > 0,
  });
  const slots = (slotsQuery.data?.horarios ?? [])
    .filter((item) => new Date(item.inicio).getTime() !== new Date(currentStart).getTime());

  return (
    <div className="reschedule-box">
      <label className="check-field">
        <input type="checkbox" checked={samePro} onChange={(event) => {
          setSamePro(event.target.checked);
          setSlot(null);
        }} />
        <span>Con la misma persona</span>
      </label>
      <div className="day-strip" role="list">
        {days.map((day) => (
          <button key={day} type="button" className={`chip ${date === day ? 'chip-on' : ''}`} onClick={() => {
            setDate(day);
            setSlot(null);
          }}>{shortDay(day)}</button>
        ))}
      </div>
      {date && slotsQuery.isPending && <p className="muted small">Buscando horarios...</p>}
      {date && slotsQuery.isError && <p className="alert alert-error">{errorText(slotsQuery.error)}</p>}
      {date && slotsQuery.isSuccess && slots.length === 0 && <p className="muted small">No hay horarios libres ese día. Probá con otro.</p>}
      {slots.length > 0 && (
        <div className="slot-grid">
          {slots.map((item) => (
            <button key={item.inicio} type="button"
              className={`slot-button ${slot?.inicio === item.inicio ? 'selected' : ''}`}
              onClick={() => setSlot(item)}>{formatClock(item.inicio, timeZone)}</button>
          ))}
        </div>
      )}
      <div className="result-actions">
        <button type="button" className="button button-primary" disabled={!slot || busy}
          onClick={() => slot && onConfirm({ inicio: slot.inicio, profesionalId: samePro ? professionalId : null })}>
          {busy ? 'Guardando...' : slot ? `Pasar al ${formatDateTime(slot.inicio, timeZone)}` : 'Elegí un horario'}
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel} disabled={busy}>Volver</button>
      </div>
    </div>
  );
}

/** Página del link que llega por email: ver, cancelar o cambiar el horario sin iniciar sesión. */
export function ManageTurnPage() {
  const location = useLocation();
  const queryClient = useQueryClient();
  const token = new URLSearchParams(location.search).get('token') ?? '';
  const validToken = /^[a-f0-9]{64}$/.test(token);
  const [picking, setPicking] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const path = `/turnos/gestion/${token}`;
  const turnQuery = useQuery({
    queryKey: ['manage-turn', token],
    queryFn: () => apiRequest<{ turno: CustomerTurn }>(path),
    enabled: validToken,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['manage-turn', token] });
  const cancelMutation = useMutation({
    mutationFn: () => apiRequest<{ refundStatus: string }>(`${path}/cancelar`, { method: 'POST' }),
    onSuccess: (result) => setFeedback(result.refundStatus === 'pending' || result.refundStatus === 'refunded'
      ? 'Listo, cancelamos el turno y pedimos el reembolso de la seña.'
      : 'Listo, cancelamos el turno.'),
    onError: (error) => setFeedback(errorText(error)),
    onSettled: () => void refresh(),
  });
  const rescheduleMutation = useMutation({
    mutationFn: (input: { inicio: string; profesionalId: number | null }) => apiRequest(`${path}/reprogramar`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
    onSuccess: () => {
      setPicking(false);
      setFeedback('Listo, cambiamos el horario. Te mandamos la confirmación por email.');
    },
    onError: (error) => setFeedback(errorText(error)),
    onSettled: () => void refresh(),
  });

  if (!validToken) {
    return <ManageShell><p>Este link no es válido. Revisá que lo hayas copiado completo desde el email.</p></ManageShell>;
  }
  if (turnQuery.isPending) return <ManageShell><p className="muted">Cargando tu turno...</p></ManageShell>;
  if (turnQuery.isError) return <ManageShell><p>{errorText(turnQuery.error)}</p></ManageShell>;
  const turn = turnQuery.data.turno;
  const tz = turn.zona_horaria || DEFAULT_TIME_ZONE;
  const active = turn.estado === 'confirmado' || turn.estado === 'esperandoConfirmacion';

  return (
    <ManageShell>
      <span className="eyebrow">{turn.negocio.toUpperCase()}</span>
      <h1>{turn.servicio}</h1>
      <p className="turn-date">{formatDateTime(turn.inicio, tz)}</p>
      <p className="muted small">
        {turn.profesional ? `Con ${turn.profesional}` : ''}{turn.negocio_direccion ? ` · ${turn.negocio_direccion}` : ''}
      </p>
      <p className="muted small">Estado: {STATUS_LABELS[turn.estado]} · Saldo en el local {formatARS(turn.saldo_local)}</p>
      {feedback && <div className="alert alert-info" role="status">{feedback}</div>}
      {picking && (
        <ReschedulePicker
          slug={turn.negocio_slug}
          serviceId={turn.servicio_id}
          professionalId={turn.profesional_id}
          currentStart={turn.inicio}
          timeZone={tz}
          busy={rescheduleMutation.isPending}
          onConfirm={(slot) => rescheduleMutation.mutate(slot)}
          onCancel={() => setPicking(false)}
        />
      )}
      {active && !picking && (
        <div className="result-actions">
          {turn.estado === 'confirmado' && (
            <button className="button button-primary" disabled={!turn.puede_reprogramar} onClick={() => {
              setFeedback(null);
              setPicking(true);
            }}>Cambiar horario</button>
          )}
          <button className="button button-secondary" disabled={!turn.puede_cancelar || cancelMutation.isPending} onClick={() => {
            if (window.confirm('¿Querés cancelar este turno? Si pagaste seña, pedimos el reembolso.')) cancelMutation.mutate();
          }}>{cancelMutation.isPending ? 'Cancelando...' : 'Cancelar turno'}</button>
        </div>
      )}
      {active && <ManageRules turn={turn} />}
      {!active && <Link className="button button-secondary" to={`/${turn.negocio_slug}`}>Reservar otro turno</Link>}
    </ManageShell>
  );
}

export function ManageRules({ turn }: { turn: CustomerTurn }) {
  const tz = turn.zona_horaria || DEFAULT_TIME_ZONE;
  const deadline = formatDateTime(turn.fecha_limite_cancelacion, tz);
  const contact = turn.negocio_telefono ? ` Si necesitás otra cosa, llamá al local al ${turn.negocio_telefono}.` : '';
  if (turn.estado !== 'confirmado') return null;
  if (!turn.puede_cancelar) {
    return <p className="fine-print">El plazo para cancelar o cambiar online venció el {deadline}.{contact}</p>;
  }
  if (!turn.puede_reprogramar) {
    return <p className="fine-print">Podés cancelar hasta el {deadline}. El cambio de horario online ya no está disponible para este turno.{contact}</p>;
  }
  return <p className="fine-print">Podés cancelar o cambiar el horario hasta el {deadline}.</p>;
}

function ManageShell({ children }: { children: React.ReactNode }) {
  return (
    <section className="hold-layout">
      <div className="panel result-card manage-card">{children}</div>
    </section>
  );
}

const STATUS_LABELS: Record<CustomerTurn['estado'], string> = {
  esperandoConfirmacion: 'esperando el pago',
  confirmado: 'confirmado',
  expirado: 'vencido',
  cancelado: 'cancelado',
  completado: 'atendido',
  ausente: 'no asististe',
};

/** "Avisame si se libera un lugar" para un día sin horarios. */
export function WaitlistBox({
  base,
  serviceId,
  professionalId,
  defaultDate,
  user,
}: {
  base: string;
  serviceId: number;
  professionalId: number | null;
  defaultDate: string;
  user: ApiUser | null;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ fecha: '', nombre: user?.nombre ?? '', email: user?.email ?? '' });
  const [done, setDone] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => apiRequest(`${base}/lista-espera`, {
      method: 'POST',
      body: JSON.stringify({
        servicioId: serviceId,
        profesionalId: professionalId,
        fecha: form.fecha || defaultDate,
        nombre: form.nombre,
        email: form.email,
      }),
    }),
    onSuccess: () => setDone('Listo. Si se libera un horario ese día, te avisamos por email.'),
  });
  if (user?.rol === 'admin') return null;
  if (done) return <p className="alert alert-info">{done}</p>;
  if (!open) {
    return (
      <button type="button" className="link-button" onClick={() => setOpen(true)}>
        ¿No encontrás lugar el día que querés? Te avisamos si se libera uno
      </button>
    );
  }
  return (
    <form className="waitlist-form" onSubmit={(event) => {
      event.preventDefault();
      mutation.mutate();
    }}>
      <label className="field">
        <span>Día</span>
        <input type="date" required min={dateInputValue(new Date())} value={form.fecha || defaultDate}
          onChange={(event) => setForm({ ...form, fecha: event.target.value })} />
      </label>
      {!user && (
        <>
          <label className="field">
            <span>Nombre</span>
            <input required minLength={2} maxLength={120} value={form.nombre} onChange={(event) => setForm({ ...form, nombre: event.target.value })} />
          </label>
          <label className="field">
            <span>Email</span>
            <input required type="email" maxLength={160} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
          </label>
        </>
      )}
      {mutation.isError && <p className="alert alert-error">{errorText(mutation.error)}</p>}
      <div className="result-actions">
        <button className="button button-primary" disabled={mutation.isPending}>{mutation.isPending ? 'Guardando...' : 'Avisame'}</button>
        <button type="button" className="button button-secondary" onClick={() => setOpen(false)}>Cerrar</button>
      </div>
    </form>
  );
}
