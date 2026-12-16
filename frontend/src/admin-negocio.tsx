import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, formatARS, formatDateTime } from './api.js';
import { EmptyBox, ErrorBox, Loading, SectionTitle, errorMessage } from './admin-ui.js';
import type { SetFeedback } from './admin-ui.js';

type PlanState = 'prueba' | 'pendiente' | 'activa' | 'pausada' | 'cancelada';
type Plan = {
  habilitada: boolean;
  estado: PlanState;
  puedeReservar: boolean;
  pruebaHasta: string;
  pagadoHasta: string | null;
  diasRestantes: number;
  precio: number;
};
type ClientSummary = {
  id: number;
  nombre: string;
  email: string;
  telefono: string | null;
  invitado: boolean;
  visitas: number;
  ausencias: number;
  cancelados: number;
  gastado: string;
  primer_turno: string;
  ultima_visita: string | null;
  proximo_turno: string | null;
  notas: string;
};
type ClientTurn = { id: number; inicio: string; estado: string; servicio: string; profesional: string; precio_total: string; origen: string | null };
type ReportRow = { nombre: string; turnos: number; ingresos: string };
type Report = {
  resumen: {
    turnos: number;
    completados: number;
    ausentes: number;
    cancelados: number;
    pendientes: number;
    ingresos: string;
    senas: string;
    ticket_promedio: string;
    clientes: number;
    clientes_nuevos: number;
    tasa_ausencia: number;
  };
  porServicio: ReportRow[];
  porProfesional: ReportRow[];
  porOrigen: ReportRow[];
  porDiaSemana: ReportRow[];
  porHora: ReportRow[];
};
type ExportTurn = {
  inicio: string;
  estado: string;
  cliente_nombre: string;
  cliente_email: string;
  cliente_telefono: string | null;
  servicio: string;
  profesional: string;
  precio_total: string;
  monto_sena: string;
  origen: string | null;
};

const planLabels: Record<PlanState, string> = {
  prueba: 'Prueba gratis',
  pendiente: 'Esperando el primer cobro',
  activa: 'Activa',
  pausada: 'Pausada',
  cancelada: 'Cancelada',
};
const stateLabels: Record<string, string> = {
  confirmado: 'Confirmado',
  completado: 'Atendido',
  ausente: 'No vino',
  cancelado: 'Cancelado',
  esperandoConfirmacion: 'Esperando seña',
};
const isoWeekdays = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

function usePlan() {
  return useQuery({
    queryKey: ['admin-plan'],
    queryFn: () => apiRequest<{ plan: Plan }>('/admin/suscripcion').then((data) => data.plan),
  });
}

function formatDay(value: string): string {
  return new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));
}

function daysText(days: number): string {
  return days === 1 ? '1 día' : `${days} días`;
}

// ---------- Plan ----------

/** Aviso arriba del panel cuando la prueba o el plan están por vencer o vencieron. */
export function PlanBanner({ onOpenPlan }: { onOpenPlan: () => void }) {
  const plan = usePlan().data;
  if (!plan?.habilitada || plan.estado === 'activa') return null;
  if (plan.puedeReservar && plan.diasRestantes > 5) return null;
  const message = plan.puedeReservar
    ? `Te quedan ${daysText(plan.diasRestantes)} de reservas online. Activá el plan para que tus clientes puedan seguir reservando.`
    : 'Tu local no está tomando reservas online. Activá el plan para volver a recibirlas.';
  return (
    <div className={`alert ${plan.puedeReservar ? 'alert-info' : 'alert-error'} plan-banner`} role="status">
      <span>{message}</span>
      <button type="button" onClick={onOpenPlan}>Ver plan</button>
    </div>
  );
}

export function PlanPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const planQuery = usePlan();
  const startMutation = useMutation({
    mutationFn: () => apiRequest<{ url: string }>('/admin/suscripcion/iniciar', { method: 'POST' }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
  });
  const cancelMutation = useMutation({
    mutationFn: () => apiRequest('/admin/suscripcion/cancelar', { method: 'POST' }),
    onSuccess: () => onFeedback({ message: 'Cancelaste el plan. Las reservas siguen abiertas hasta el último día pagado.', error: false }),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-plan'] }),
  });
  const plan = planQuery.data;

  return (
    <section className="admin-section">
      <div className="admin-section-heading">
        <SectionTitle title="Plan" description="El abono mensual para recibir reservas online. Se cobra con Mercado Pago y lo podés cancelar cuando quieras." />
      </div>
      {planQuery.isPending && <Loading label="Cargando tu plan..." />}
      {planQuery.isError && <ErrorBox message={errorMessage(planQuery.error)} onRetry={() => void planQuery.refetch()} />}
      {plan && !plan.habilitada && (
        <EmptyBox message="El cobro de abonos todavía no está activado en esta instalación, así que tu local recibe reservas sin límite." />
      )}
      {plan?.habilitada && (
        <div className="plan-card">
          <div className="plan-state">
            <span className={`status-badge ${plan.puedeReservar ? 'status-confirmado' : 'status-cancelado'}`}>{planLabels[plan.estado]}</span>
            <strong>{formatARS(plan.precio)} por mes</strong>
          </div>
          <p>
            {plan.puedeReservar
              ? `Reservas online abiertas por ${daysText(plan.diasRestantes)} más.`
              : 'Las reservas online están cortadas hasta que se acredite un pago.'}
          </p>
          <ul className="plan-dates">
            <li>Prueba gratis hasta el {formatDay(plan.pruebaHasta)}</li>
            {plan.pagadoHasta && <li>Pagado hasta el {formatDay(plan.pagadoHasta)}</li>}
          </ul>
          <div className="plan-actions">
            {plan.estado !== 'activa' && (
              <button className="button" type="button" disabled={startMutation.isPending} onClick={() => startMutation.mutate()}>
                {startMutation.isPending ? 'Abriendo Mercado Pago...' : plan.estado === 'pendiente' ? 'Volver a Mercado Pago' : 'Activar plan'}
              </button>
            )}
            {(plan.estado === 'activa' || plan.estado === 'pendiente' || plan.estado === 'pausada') && (
              <button
                className="button button-secondary"
                type="button"
                disabled={cancelMutation.isPending}
                onClick={() => {
                  if (window.confirm('¿Cancelar el abono? No se te va a cobrar más y las reservas siguen hasta el último día pagado.')) {
                    cancelMutation.mutate();
                  }
                }}
              >Cancelar abono</button>
            )}
          </div>
          {plan.estado !== 'activa' && <p className="plan-note">Te llevamos a Mercado Pago para autorizar el débito mensual. Cada cobro suma un mes de reservas.</p>}
        </div>
      )}
    </section>
  );
}

// ---------- Clientes ----------

export function ClientsPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const clientsQuery = useQuery({
    queryKey: ['admin-clients', debounced],
    queryFn: () => apiRequest<{ clientes: ClientSummary[] }>(`/admin/clientes?q=${encodeURIComponent(debounced)}`),
  });
  const clients = clientsQuery.data?.clientes ?? [];

  if (selected !== null) {
    return <ClientDetail id={selected} onBack={() => setSelected(null)} onFeedback={onFeedback} />;
  }
  return (
    <section className="admin-section">
      <div className="admin-section-heading">
        <SectionTitle title="Clientes" description="Todas las personas que reservaron en tu local, con sus visitas, faltas y lo que gastaron." />
      </div>
      <label className="field client-search">
        Buscar
        <input type="search" value={search} placeholder="Nombre, email o teléfono" onChange={(event) => setSearch(event.target.value)} />
      </label>
      {clientsQuery.isPending && <Loading label="Cargando clientes..." />}
      {clientsQuery.isError && <ErrorBox message={errorMessage(clientsQuery.error)} onRetry={() => void clientsQuery.refetch()} />}
      {!clientsQuery.isPending && !clientsQuery.isError && clients.length === 0 && (
        <EmptyBox message={debounced ? 'Nadie coincide con esa búsqueda.' : 'Todavía no hay clientes. Aparecen acá con su primera reserva.'} />
      )}
      <div className="client-list">
        {clients.map((client) => (
          <button className="client-row" type="button" key={client.id} onClick={() => setSelected(client.id)}>
            <span className="client-name">
              <strong>{client.nombre}</strong>
              <small>{client.telefono ?? client.email}</small>
            </span>
            <span className="client-stats">
              <span>{client.visitas} {client.visitas === 1 ? 'visita' : 'visitas'}</span>
              {client.ausencias > 0 && <span className="client-warning">{client.ausencias} {client.ausencias === 1 ? 'falta' : 'faltas'}</span>}
              <span>{formatARS(client.gastado)}</span>
            </span>
            <small className="client-next">
              {client.proximo_turno ? `Próximo: ${formatDateTime(client.proximo_turno)}` : client.ultima_visita ? `Última: ${formatDay(client.ultima_visita)}` : 'Sin visitas todavía'}
            </small>
          </button>
        ))}
      </div>
    </section>
  );
}

function ClientDetail({ id, onBack, onFeedback }: { id: number; onBack: () => void; onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const detailQuery = useQuery({
    queryKey: ['admin-client', id],
    queryFn: () => apiRequest<{ cliente: ClientSummary; turnos: ClientTurn[] }>(`/admin/clientes/${id}`),
  });
  const [notes, setNotes] = useState<string | null>(null);
  const saveMutation = useMutation({
    mutationFn: (notas: string) => apiRequest(`/admin/clientes/${id}/notas`, { method: 'PUT', body: JSON.stringify({ notas }) }),
    onSuccess: () => {
      onFeedback({ message: 'Notas guardadas.', error: false });
      void queryClient.invalidateQueries({ queryKey: ['admin-client', id] });
      void queryClient.invalidateQueries({ queryKey: ['admin-clients'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-turns'] });
    },
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
  });
  const client = detailQuery.data?.cliente;
  const draft = notes ?? client?.notas ?? '';
  const phone = client?.telefono?.replace(/\D/g, '');

  return (
    <section className="admin-section">
      <button className="link-button" type="button" onClick={onBack}>← Todos los clientes</button>
      {detailQuery.isPending && <Loading label="Cargando la ficha..." />}
      {detailQuery.isError && <ErrorBox message={errorMessage(detailQuery.error)} onRetry={() => void detailQuery.refetch()} />}
      {client && (
        <>
          <div className="admin-section-heading">
            <SectionTitle
              title={client.nombre}
              description={[client.email, client.telefono, client.invitado ? 'reservó sin cuenta' : null].filter(Boolean).join(' · ')}
            />
            {phone && <a className="button button-secondary" href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer">WhatsApp</a>}
          </div>
          <div className="stat-grid">
            <Stat label="Visitas" value={String(client.visitas)} />
            <Stat label="Faltas" value={String(client.ausencias)} warn={client.ausencias > 0} />
            <Stat label="Canceló" value={String(client.cancelados)} />
            <Stat label="Gastó" value={formatARS(client.gastado)} />
          </div>
          <label className="field">
            Notas privadas
            <textarea
              rows={4}
              maxLength={2000}
              value={draft}
              placeholder="Preferencias, tintura que usa, alergias, lo que te pidió la última vez..."
              onChange={(event) => setNotes(event.target.value)}
            />
            <small>Solo las ve tu equipo. Aparecen también en la agenda, junto a cada turno de este cliente.</small>
          </label>
          <div>
            <button className="button" type="button" disabled={saveMutation.isPending || draft === client.notas} onClick={() => saveMutation.mutate(draft)}>
              {saveMutation.isPending ? 'Guardando...' : 'Guardar notas'}
            </button>
          </div>
          <h3 className="client-history-title">Historial</h3>
          <div className="client-history">
            {(detailQuery.data?.turnos ?? []).map((turn) => (
              <div className="client-history-row" key={turn.id}>
                <span>{formatDateTime(turn.inicio)}</span>
                <span>{turn.servicio} · {turn.profesional}</span>
                <span className={`status-badge status-${turn.estado}`}>{stateLabels[turn.estado] ?? turn.estado}</span>
                <span>{formatARS(turn.precio_total)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, warn = false, hint }: { label: string; value: string; warn?: boolean; hint?: string }) {
  return (
    <div className={`stat ${warn ? 'stat-warn' : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

// ---------- Reportes ----------

function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function presetRange(preset: 'mes' | 'mes-anterior' | '30' | '90'): { desde: string; hasta: string } {
  const today = new Date();
  if (preset === 'mes') return { desde: localDate(new Date(today.getFullYear(), today.getMonth(), 1)), hasta: localDate(today) };
  if (preset === 'mes-anterior') {
    return {
      desde: localDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
      hasta: localDate(new Date(today.getFullYear(), today.getMonth(), 0)),
    };
  }
  const days = preset === '30' ? 29 : 89;
  return { desde: localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days)), hasta: localDate(today) };
}

export function ReportsPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const [range, setRange] = useState(() => presetRange('mes'));
  const [exporting, setExporting] = useState(false);
  const reportQuery = useQuery({
    queryKey: ['admin-report', range.desde, range.hasta],
    queryFn: () => apiRequest<{ reporte: Report }>(`/admin/reportes?desde=${range.desde}&hasta=${range.hasta}`).then((data) => data.reporte),
    enabled: Boolean(range.desde && range.hasta && range.desde <= range.hasta),
  });
  const report = reportQuery.data;

  async function exportCsv() {
    setExporting(true);
    try {
      const turns: ExportTurn[] = [];
      let from = range.desde;
      while (from <= range.hasta) {
        const start = new Date(`${from}T12:00:00`);
        const chunkEnd = localDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 89));
        const until = chunkEnd < range.hasta ? chunkEnd : range.hasta;
        const data = await apiRequest<{ turnos: ExportTurn[] }>(`/admin/turnos?desde=${from}&hasta=${until}`);
        turns.push(...data.turnos);
        from = localDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 90));
      }
      downloadCsv(`turnos-${range.desde}-a-${range.hasta}.csv`, turns);
    } catch (error) {
      onFeedback({ message: errorMessage(error), error: true });
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="admin-section">
      <div className="admin-section-heading">
        <SectionTitle title="Reportes" description="Cómo le fue al local en el período: plata que entró, faltas, servicios y de dónde llegan las reservas." />
        <button className="button button-secondary" type="button" disabled={exporting} onClick={() => void exportCsv()}>
          {exporting ? 'Preparando...' : 'Descargar turnos (CSV)'}
        </button>
      </div>
      <div className="report-filters">
        <div className="day-strip">
          {([['mes', 'Este mes'], ['mes-anterior', 'Mes pasado'], ['30', 'Últimos 30 días'], ['90', 'Últimos 90 días']] as const).map(([id, label]) => {
            const preset = presetRange(id);
            const active = preset.desde === range.desde && preset.hasta === range.hasta;
            return <button className={`chip ${active ? 'chip-on' : ''}`} type="button" key={id} onClick={() => setRange(preset)}>{label}</button>;
          })}
        </div>
        <label className="field">Desde<input type="date" value={range.desde} max={range.hasta} onChange={(event) => setRange({ ...range, desde: event.target.value })} /></label>
        <label className="field">Hasta<input type="date" value={range.hasta} min={range.desde} onChange={(event) => setRange({ ...range, hasta: event.target.value })} /></label>
      </div>
      {reportQuery.isPending && reportQuery.fetchStatus !== 'idle' && <Loading label="Armando el reporte..." />}
      {reportQuery.isError && <ErrorBox message={errorMessage(reportQuery.error)} onRetry={() => void reportQuery.refetch()} />}
      {report && report.resumen.turnos === 0 && report.resumen.cancelados === 0 && <EmptyBox message="No hubo turnos en este período." />}
      {report && (report.resumen.turnos > 0 || report.resumen.cancelados > 0) && (
        <>
          <div className="stat-grid">
            <Stat label="Ingresos" value={formatARS(report.resumen.ingresos)} hint={`${report.resumen.completados} turnos atendidos`} />
            <Stat label="Señas cobradas" value={formatARS(report.resumen.senas)} hint="por Mercado Pago" />
            <Stat label="Ticket promedio" value={formatARS(report.resumen.ticket_promedio)} />
            <Stat label="Turnos" value={String(report.resumen.turnos)} hint={report.resumen.pendientes > 0 ? `${report.resumen.pendientes} sin marcar` : undefined} />
            <Stat label="Faltas" value={`${report.resumen.tasa_ausencia}%`} warn={report.resumen.tasa_ausencia >= 10} hint={`${report.resumen.ausentes} no vinieron`} />
            <Stat label="Cancelados" value={String(report.resumen.cancelados)} />
            <Stat label="Clientes" value={String(report.resumen.clientes)} hint={`${report.resumen.clientes_nuevos} nuevos`} />
          </div>
          {report.resumen.pendientes > 0 && (
            <p className="report-note">Hay turnos pasados sin marcar como atendidos. Marcalos en la agenda para que los ingresos den bien.</p>
          )}
          <div className="report-grid">
            <BarList title="Servicios" rows={report.porServicio} />
            <BarList title="Profesionales" rows={report.porProfesional} />
            <BarList title="De dónde reservan" rows={report.porOrigen} label={originName} />
            <BarList title="Días de la semana" rows={report.porDiaSemana} label={(value) => isoWeekdays[Number(value)] ?? value} sorted={false} />
            <BarList title="Horarios" rows={report.porHora} label={(value) => `${value} h`} sorted={false} />
          </div>
        </>
      )}
    </section>
  );
}

function originName(origin: string): string {
  const names: Record<string, string> = { directo: 'Link directo', instagram: 'Instagram', whatsapp: 'WhatsApp', google: 'Google', qr: 'QR en el local', facebook: 'Facebook', tiktok: 'TikTok' };
  return names[origin] ?? origin;
}

function BarList({ title, rows, label = (value) => value, sorted = true }: {
  title: string;
  rows: ReportRow[];
  label?: (value: string) => string;
  sorted?: boolean;
}) {
  const max = Math.max(1, ...rows.map((row) => row.turnos));
  const list = sorted ? rows : [...rows].sort((a, b) => Number(a.nombre) - Number(b.nombre));
  return (
    <div className="bar-list">
      <h3>{title}</h3>
      {list.length === 0 && <EmptyBox message="Sin datos." />}
      {list.map((row) => (
        <div className="bar-row" key={row.nombre}>
          <span className="bar-label">{label(row.nombre)}</span>
          <span className="bar-track"><span className="bar-fill" style={{ width: `${(row.turnos / max) * 100}%` }} /></span>
          <span className="bar-value">{row.turnos}{Number(row.ingresos) > 0 ? ` · ${formatARS(row.ingresos)}` : ''}</span>
        </div>
      ))}
    </div>
  );
}

function downloadCsv(filename: string, turns: ExportTurn[]) {
  const header = ['Fecha', 'Estado', 'Cliente', 'Email', 'Teléfono', 'Servicio', 'Profesional', 'Precio', 'Seña', 'Origen'];
  const rows = turns.map((turn) => [
    formatDateTime(turn.inicio),
    stateLabels[turn.estado] ?? turn.estado,
    turn.cliente_nombre,
    turn.cliente_email,
    turn.cliente_telefono ?? '',
    turn.servicio,
    turn.profesional,
    turn.precio_total,
    turn.monto_sena,
    originName(turn.origen ?? 'directo'),
  ]);
  const escape = (value: string) => {
    // Evita que Excel interprete el contenido como fórmula.
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[";\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const csv = [header, ...rows].map((row) => row.map(escape).join(';')).join('\n');
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
