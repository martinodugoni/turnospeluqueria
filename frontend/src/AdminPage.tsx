import { useEffect, useMemo, useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { ReschedulePicker } from './turnos-extra.js';
import { EmptyBox, ErrorBox, Loading, SectionTitle, errorMessage } from './admin-ui.js';
import type { SetFeedback } from './admin-ui.js';
import { ClientsPanel, PlanBanner, PlanPanel, ReportsPanel } from './admin-negocio.js';
import { apiRequest, dateInputValue, formatARS, formatDateTime } from './api.js';

type AdminTab = 'agenda' | 'clientes' | 'reportes' | 'profesionales' | 'servicios' | 'horarios' | 'bloqueos' | 'local' | 'config' | 'espera' | 'plan' | 'notificaciones';
type TurnState = 'esperandoConfirmacion' | 'confirmado' | 'expirado' | 'cancelado' | 'completado' | 'ausente';
type ServiceDraft = {
  nombre: string;
  descripcion: string;
  duracion_min: string;
  precio: string;
  tipo_sena: 'fija' | 'porcentaje';
  valor_sena: string;
  activo: boolean;
};
type Service = ServiceDraft & { id: number; monto_sena: string };
type Professional = { id: number; nombre: string; descripcion: string | null; orden: number; activo: boolean; servicios: number[] };
type Schedule = { id: number; profesional_id: number; dia_semana: number; inicio: string; fin: string; activo: boolean };
type Block = {
  id: number;
  tipo: 'feriado' | 'vacaciones' | 'descanso';
  profesional_id: number | null;
  profesional: string | null;
  desde: string;
  hasta: string;
  descripcion: string | null;
  activo: boolean;
};
type Negocio = { id: number; slug: string; nombre: string; direccion: string | null; telefono: string | null; zona_horaria: string };
type MercadoPagoStatus = { conectado: boolean; conectadoEn: string | null; cuenta: string | null; disponible: boolean; modoPrueba: boolean };
type AdminTurn = {
  id: number;
  inicio: string;
  fin: string;
  estado: TurnState;
  precio_total: string;
  monto_sena: string;
  saldo_local: string;
  datos_extra: Record<string, unknown> | null;
  cliente_nombre: string;
  cliente_email: string;
  cliente_telefono: string | null;
  servicio: string;
  profesional_id: number;
  profesional: string;
  pago_estado: string | null;
  servicio_id: number;
  origen: string | null;
  reprogramaciones: number;
  cliente_id: number;
  cliente_notas: string;
  cliente_ausencias: number;
};
type WaitlistEntry = {
  id: number;
  servicio: string;
  profesional: string | null;
  fecha: string;
  nombre: string;
  email: string;
  telefono: string | null;
  avisado_en: string | null;
};
type Notification = { id: number; asunto: string; cuerpo: string; created_at: string; leida_en: string | null };
type Config = Record<'tiempo_espera_retencion' | 'horas_cancelacion' | 'intervalo_grilla' | 'dias_max_anticipacion' | 'horas_recordatorio' | 'max_reprogramaciones', string>;

const tabs: Array<{ id: AdminTab; label: string }> = [
  { id: 'agenda', label: 'Agenda' },
  { id: 'clientes', label: 'Clientes' },
  { id: 'reportes', label: 'Reportes' },
  { id: 'profesionales', label: 'Profesionales' },
  { id: 'servicios', label: 'Servicios' },
  { id: 'horarios', label: 'Horarios' },
  { id: 'bloqueos', label: 'Bloqueos' },
  { id: 'local', label: 'Mi local' },
  { id: 'config', label: 'Reglas' },
  { id: 'espera', label: 'Lista de espera' },
  { id: 'plan', label: 'Plan' },
  { id: 'notificaciones', label: 'Avisos' },
];
const weekdays = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const EMPTY_ADMIN_TURNS: AdminTurn[] = [];
const blankService: ServiceDraft = {
  nombre: '',
  descripcion: '',
  duracion_min: '60',
  precio: '',
  tipo_sena: 'fija',
  valor_sena: '',
  activo: true,
};

export function AdminPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = tabs.some((item) => item.id === searchParams.get('tab')) ? searchParams.get('tab') as AdminTab : 'agenda';
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const queryClient = useQueryClient();
  const negocioQuery = useQuery({
    queryKey: ['admin-negocio'],
    queryFn: () => apiRequest<{ negocio: Negocio; mercadoPago: MercadoPagoStatus }>('/admin/negocio'),
  });
  const negocio = negocioQuery.data?.negocio;

  useEffect(() => {
    const mp = searchParams.get('mp');
    const welcome = searchParams.get('bienvenida');
    const subscription = searchParams.get('suscripcion');
    if (!mp && !welcome && !subscription && !searchParams.get('tab')) return;
    if (subscription === 'volvio') {
      setFeedback({ message: 'Volviste de Mercado Pago. En cuanto se acredite el primer cobro, tu plan queda activo.', error: false });
      void queryClient.invalidateQueries({ queryKey: ['admin-plan'] });
    }
    if (mp === 'conectado') setFeedback({ message: 'Listo, tu cuenta de Mercado Pago quedó conectada. Las señas van a ir directo ahí.', error: false });
    else if (mp === 'error') setFeedback({ message: 'No se pudo conectar Mercado Pago. Probá de nuevo.', error: true });
    else if (welcome) setFeedback({ message: '¡Tu local está creado! Cargá servicios y horarios, y conectá Mercado Pago para empezar a recibir reservas.', error: false });
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const notificationsQuery = useQuery({
    queryKey: ['admin-notifications'],
    queryFn: () => apiRequest<{ notifications: Notification[]; unreadCount: number }>('/admin/notificaciones'),
  });
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const content = {
    agenda: <AgendaPanel onFeedback={setFeedback} />,
    clientes: <ClientsPanel onFeedback={setFeedback} />,
    reportes: <ReportsPanel onFeedback={setFeedback} />,
    profesionales: <ProfessionalsPanel onFeedback={setFeedback} />,
    servicios: <ServicesPanel onFeedback={setFeedback} />,
    horarios: <SchedulesPanel onFeedback={setFeedback} />,
    bloqueos: <BlocksPanel onFeedback={setFeedback} />,
    local: <LocalPanel onFeedback={setFeedback} />,
    config: <ConfigPanel onFeedback={setFeedback} />,
    espera: <WaitlistPanel onFeedback={setFeedback} />,
    plan: <PlanPanel onFeedback={setFeedback} />,
    notificaciones: <NotificationsPanel onFeedback={setFeedback} />,
  }[tab];

  return (
    <section className="admin-page">
      <div className="admin-welcome">
        <div>
          <span className="eyebrow">PANEL DE GESTIÓN</span>
          <h1>{negocio?.nombre ?? 'Administración'}</h1>
          {negocio
            ? <p>Link de reservas: <a href={`/${negocio.slug}`} target="_blank" rel="noreferrer">{publicLink(negocio.slug)}</a></p>
            : <p>Controlá la agenda y la operación del local.</p>}
        </div>
        <button className="button button-secondary" type="button" onClick={() => {
          void queryClient.invalidateQueries();
          setFeedback({ message: 'Datos actualizados.', error: false });
        }}>Actualizar</button>
      </div>
      <PlanBanner onOpenPlan={() => setTab('plan')} />
      {feedback && <div className={`alert ${feedback.error ? 'alert-error' : 'alert-info'}`} role="status">{feedback.message}</div>}
      <nav className="admin-tabs" aria-label="Secciones administrativas">
        {tabs.map((item) => (
          <button
            className={`admin-tab ${tab === item.id ? 'active' : ''}`}
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setFeedback(null);
            }}
          >
            {item.label}
            {item.id === 'notificaciones' && unreadCount > 0 && <span className="tab-count">{unreadCount}</span>}
          </button>
        ))}
      </nav>
      <div className="admin-content">{content}</div>
    </section>
  );
}

function localDateValue(value: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Cordoba',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function AgendaPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const [rangeStart, setRangeStart] = useState(() => mondayOf(new Date()));
  const [status, setStatus] = useState('');
  const [professionalFilter, setProfessionalFilter] = useState('');
  const professionals = useProfessionals().data?.profesionales ?? [];
  const rangeEnd = useMemo(() => addDays(rangeStart, 6), [rangeStart]);
  const turnsQuery = useQuery({
    queryKey: ['admin-turns', rangeStart, rangeEnd, status, professionalFilter],
    queryFn: () => apiRequest<{ turnos: AdminTurn[] }>(
      `/admin/turnos?desde=${rangeStart}&hasta=${rangeEnd}${status ? `&estado=${status}` : ''}${professionalFilter ? `&profesional=${professionalFilter}` : ''}`,
    ),
  });
  const outcomeMutation = useMutation({
    mutationFn: ({ id, estado }: { id: number; estado: 'completado' | 'ausente' }) => apiRequest(`/admin/turnos/${id}/estado`, {
      method: 'PATCH',
      body: JSON.stringify({ estado }),
    }),
    onSuccess: (_result, { estado }) => onFeedback({ message: estado === 'completado' ? 'Turno marcado como atendido.' : 'Turno marcado como ausente.', error: false }),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-turns'] }),
  });
  const cancelMutation = useMutation({
    mutationFn: (turnId: number) => apiRequest<{ refundStatus: string }>(`/admin/turnos/${turnId}/cancelar`, { method: 'POST' }),
    onSuccess: (result) => {
      onFeedback({ message: result.refundStatus === 'pending' ? 'Turno cancelado; el reembolso está pendiente.' : 'Turno cancelado y operación de reembolso completada.', error: false });
    },
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-turns'] }),
  });
  const [moving, setMoving] = useState<number | null>(null);
  const ownNegocio = useQuery({
    queryKey: ['admin-negocio'],
    queryFn: () => apiRequest<{ negocio: Negocio; mercadoPago: MercadoPagoStatus }>('/admin/negocio'),
  }).data?.negocio;
  const slug = ownNegocio?.slug;
  const moveMutation = useMutation({
    mutationFn: (input: { id: number; inicio: string; profesionalId: number | null }) => apiRequest(`/admin/turnos/${input.id}/reprogramar`, {
      method: 'POST',
      body: JSON.stringify({ inicio: input.inicio, profesionalId: input.profesionalId }),
    }),
    onSuccess: () => {
      setMoving(null);
      onFeedback({ message: 'Turno movido. Le avisamos al cliente por email.', error: false });
    },
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-turns'] }),
  });
  const turns = turnsQuery.data?.turnos ?? EMPTY_ADMIN_TURNS;
  const groupedTurns = useMemo(() => {
    const groups = new Map<string, AdminTurn[]>();
    for (const turn of turns) {
      const key = localDateValue(turn.inicio);
      groups.set(key, [...(groups.get(key) ?? []), turn]);
    }
    return Array.from(groups.entries());
  }, [turns]);

  return (
    <section className="admin-section">
      <div className="admin-section-heading">
        <div><h2>Agenda</h2><p>Turnos reservados por día, para una semana completa.</p></div>
        <div className="agenda-controls">
          <button className="icon-button" type="button" aria-label="Semana anterior" onClick={() => setRangeStart(addDays(rangeStart, -7))}>‹</button>
          <input aria-label="Elegir fecha de inicio" type="date" value={rangeStart} onChange={(event) => setRangeStart(mondayOf(new Date(`${event.target.value}T12:00:00`)))} />
          <button className="icon-button" type="button" aria-label="Semana siguiente" onClick={() => setRangeStart(addDays(rangeStart, 7))}>›</button>
          <button className="button button-secondary" type="button" onClick={() => setRangeStart(mondayOf(new Date()))}>Hoy</button>
        </div>
      </div>
      <div className="filter-row">
        <label className="field inline-field"><span>Estado</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">Todos</option>
            <option value="esperandoConfirmacion">Esperando pago</option>
            <option value="confirmado">Confirmado</option>
            <option value="expirado">Vencido</option>
            <option value="cancelado">Cancelado</option>
            <option value="completado">Atendido</option>
            <option value="ausente">Ausente</option>
          </select>
        </label>
        {professionals.length > 1 && (
          <label className="field inline-field"><span>Profesional</span>
            <select value={professionalFilter} onChange={(event) => setProfessionalFilter(event.target.value)}>
              <option value="">Todos</option>
              {professionals.map((pro) => <option key={pro.id} value={pro.id}>{pro.nombre}</option>)}
            </select>
          </label>
        )}
        <span className="muted small">{formatShortDate(rangeStart)} — {formatShortDate(rangeEnd)}</span>
      </div>
      {turnsQuery.isPending && <Loading label="Cargando agenda..." />}
      {turnsQuery.isError && <ErrorBox message={errorMessage(turnsQuery.error)} onRetry={() => void turnsQuery.refetch()} />}
      {!turnsQuery.isPending && !turnsQuery.isError && turns.length === 0 && <EmptyBox message="No hay turnos en este rango." />}
      {groupedTurns.map(([day, dayTurns]) => (
        <div className="agenda-day" key={day}>
          <h3>{formatLongDate(day)} <span>{dayTurns.length} {dayTurns.length === 1 ? 'turno' : 'turnos'}</span></h3>
          <div className="admin-turn-list">
            {dayTurns.map((turn) => (
              <article className="admin-turn-card" key={turn.id}>
                <div className="admin-turn-time">{formatClock(turn.inicio)}<small>{formatClock(turn.fin)}</small></div>
                <div className="admin-turn-main">
                  <div className="admin-turn-title"><h4>{turn.cliente_nombre}</h4><StatusTag state={turn.estado} /></div>
                  <p>{turn.servicio} · con {turn.profesional} · {turn.cliente_email}{turn.cliente_telefono ? ` · ${turn.cliente_telefono}` : ''}</p>
                  {turn.cliente_ausencias > 0 && <p className="client-warning">Faltó {turn.cliente_ausencias === 1 ? '1 vez' : `${turn.cliente_ausencias} veces`} antes</p>}
                  {turn.cliente_notas && <p className="client-note">{turn.cliente_notas}</p>}
                  {turn.datos_extra?.notas != null && <p className="admin-note">Nota: {String(turn.datos_extra.notas)}</p>}
                  {(turn.origen || turn.reprogramaciones > 0) && (
                    <p className="muted small">
                      {turn.origen ? `Llegó por ${originLabel(turn.origen)}` : ''}
                      {turn.origen && turn.reprogramaciones > 0 ? ' · ' : ''}
                      {turn.reprogramaciones > 0 ? `Cambió de horario ${turn.reprogramaciones} ${turn.reprogramaciones === 1 ? 'vez' : 'veces'}` : ''}
                    </p>
                  )}
                  {moving === turn.id && slug && (
                    <ReschedulePicker
                      slug={slug}
                      serviceId={turn.servicio_id}
                      professionalId={turn.profesional_id}
                      currentStart={turn.inicio}
                      timeZone={ownNegocio?.zona_horaria ?? 'America/Argentina/Cordoba'}
                      busy={moveMutation.isPending}
                      onConfirm={(slot) => moveMutation.mutate({ id: turn.id, ...slot })}
                      onCancel={() => setMoving(null)}
                    />
                  )}
                  <div className="admin-turn-meta">
                    <span>Total <strong>{formatARS(turn.precio_total)}</strong></span>
                    <span>Seña <strong>{formatARS(turn.monto_sena)}</strong></span>
                    {turn.pago_estado && <span>Pago <strong>{humanize(turn.pago_estado)}</strong></span>}
                  </div>
                </div>
                {turn.estado === 'confirmado' && new Date(turn.inicio).getTime() <= Date.now() && (
                  <div className="admin-outcome">
                    <button className="button button-secondary" type="button" disabled={outcomeMutation.isPending} onClick={() => outcomeMutation.mutate({ id: turn.id, estado: 'completado' })}>Atendido</button>
                    <button className="button button-secondary" type="button" disabled={outcomeMutation.isPending} onClick={() => outcomeMutation.mutate({ id: turn.id, estado: 'ausente' })}>No vino</button>
                  </div>
                )}
                {turn.estado === 'confirmado' && new Date(turn.inicio).getTime() > Date.now() && moving !== turn.id && (
                  <button className="button button-secondary admin-cancel" type="button" onClick={() => setMoving(turn.id)}>Mover</button>
                )}
                {['confirmado', 'esperandoConfirmacion'].includes(turn.estado) && new Date(turn.inicio).getTime() > Date.now() && (
                  <button
                    className="button button-secondary admin-cancel"
                    type="button"
                    disabled={cancelMutation.isPending}
                    onClick={() => {
                      if (window.confirm(`¿Cancelar el turno de ${turn.cliente_nombre}? Se intentará reembolsar la seña pagada.`)) {
                        cancelMutation.mutate(turn.id);
                      }
                    }}
                  >Cancelar</button>
                )}
              </article>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function ServicesPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<ServiceDraft>(blankService);
  const servicesQuery = useQuery({
    queryKey: ['admin-services'],
    queryFn: () => apiRequest<{ servicios: Service[] }>('/admin/servicios'),
  });
  const saveMutation = useMutation({
    mutationFn: () => apiRequest<{ servicio: Service }>(
      editing ? `/admin/servicios/${editing}` : '/admin/servicios',
      {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify({
          ...draft,
          descripcion: draft.descripcion.trim() || null,
          duracion_min: Number(draft.duracion_min),
          precio: Number(draft.precio),
          valor_sena: Number(draft.valor_sena),
        }),
      },
    ),
    onSuccess: () => {
      setEditing(null);
      setDraft(blankService);
      onFeedback({ message: 'Servicio guardado.', error: false });
    },
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-services'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-professionals'] });
    },
  });
  const deactivateMutation = useMutation({
    mutationFn: (id: number) => apiRequest(`/admin/servicios/${id}`, { method: 'DELETE' }),
    onSuccess: () => onFeedback({ message: 'Servicio desactivado.', error: false }),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-services'] }),
  });
  const services = servicesQuery.data?.servicios ?? [];

  function startEdit(service: Service) {
    setEditing(service.id);
    setDraft({
      nombre: service.nombre,
      descripcion: service.descripcion ?? '',
      duracion_min: String(service.duracion_min),
      precio: String(service.precio),
      tipo_sena: service.tipo_sena,
      valor_sena: String(service.valor_sena),
      activo: service.activo,
    });
  }

  return (
    <section className="admin-section admin-manage-grid">
      <div>
        <SectionTitle title="Servicios" description="Administrá los servicios, duración, precio y seña." />
        {servicesQuery.isPending && <Loading label="Cargando servicios..." />}
        {servicesQuery.isError && <ErrorBox message={errorMessage(servicesQuery.error)} onRetry={() => void servicesQuery.refetch()} />}
        <div className="manage-list">
          {services.map((service) => (
            <article className={`manage-card ${!service.activo ? 'inactive' : ''}`} key={service.id}>
              <div className="manage-card-main">
                <div><strong>{service.nombre}</strong><small>{service.duracion_min} min · {formatARS(service.precio)} · seña {formatARS(service.monto_sena)}</small></div>
                <span className={`status-tag ${service.activo ? 'tag-active' : 'tag-muted'}`}>{service.activo ? 'Activo' : 'Inactivo'}</span>
              </div>
              {service.descripcion && <p>{service.descripcion}</p>}
              <div className="manage-actions">
                <button className="text-button" type="button" onClick={() => startEdit(service)}>Editar</button>
                {service.activo && <button className="text-button danger-text" type="button" onClick={() => {
                  if (window.confirm(`¿Desactivar el servicio “${service.nombre}”?`)) deactivateMutation.mutate(service.id);
                }}>Desactivar</button>}
              </div>
            </article>
          ))}
        </div>
      </div>
      <form className="panel admin-form" onSubmit={(event) => {
        event.preventDefault();
        saveMutation.mutate();
      }}>
        <SectionTitle title={editing ? 'Editar servicio' : 'Nuevo servicio'} description="La seña fija no puede ser mayor al precio. Un servicio nuevo queda asignado a todos los profesionales." />
        <TextInput label="Nombre" value={draft.nombre} onChange={(value) => setDraft({ ...draft, nombre: value })} required />
        <label className="field"><span>Descripción</span><textarea rows={2} maxLength={2000} value={draft.descripcion} onChange={(event) => setDraft({ ...draft, descripcion: event.target.value })} /></label>
        <div className="two-fields">
          <TextInput label="Duración (minutos)" type="number" min="5" max="480" value={draft.duracion_min} onChange={(value) => setDraft({ ...draft, duracion_min: value })} required />
          <TextInput label="Precio (ARS)" type="number" min="0.01" step="0.01" value={draft.precio} onChange={(value) => setDraft({ ...draft, precio: value })} required />
        </div>
        <div className="two-fields">
          <label className="field"><span>Tipo de seña</span><select value={draft.tipo_sena} onChange={(event) => setDraft({ ...draft, tipo_sena: event.target.value as ServiceDraft['tipo_sena'] })}><option value="fija">Monto fijo</option><option value="porcentaje">Porcentaje</option></select></label>
          <TextInput label={draft.tipo_sena === 'fija' ? 'Seña (ARS)' : 'Seña (%)'} type="number" min="0.01" step="0.01" value={draft.valor_sena} onChange={(value) => setDraft({ ...draft, valor_sena: value })} required />
        </div>
        {editing !== null && <label className="check-field"><input type="checkbox" checked={draft.activo} onChange={(event) => setDraft({ ...draft, activo: event.target.checked })} /> Servicio activo</label>}
        <button className="button button-primary button-full" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear servicio'}</button>
        {editing !== null && <button className="button button-secondary button-full" type="button" onClick={() => { setEditing(null); setDraft(blankService); }}>Cancelar edición</button>}
      </form>
    </section>
  );
}

function SchedulesPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<number | null>(null);
  const professionals = useProfessionals().data?.profesionales ?? [];
  const [professionalId, setProfessionalId] = useState('');
  const selectedProfessional = professionalId || String(professionals[0]?.id ?? '');
  const [day, setDay] = useState('1');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('13:00');
  const [active, setActive] = useState(true);
  const schedulesQuery = useQuery({
    queryKey: ['admin-schedules'],
    queryFn: () => apiRequest<{ horarios: Schedule[] }>('/admin/horarios'),
  });
  const saveMutation = useMutation({
    mutationFn: () => apiRequest<{ horario: Schedule }>(editing ? `/admin/horarios/${editing}` : '/admin/horarios', {
      method: editing ? 'PUT' : 'POST',
      body: JSON.stringify({ profesional_id: Number(selectedProfessional), dia_semana: Number(day), inicio: start, fin: end, activo: active }),
    }),
    onSuccess: () => {
      reset();
      onFeedback({ message: 'Horario guardado.', error: false });
    },
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-schedules'] }),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiRequest(`/admin/horarios/${id}`, { method: 'DELETE' }),
    onSuccess: () => onFeedback({ message: 'Tramo horario eliminado.', error: false }),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-schedules'] }),
  });
  const schedules = (schedulesQuery.data?.horarios ?? []).filter((schedule) => String(schedule.profesional_id) === selectedProfessional);
  function reset() {
    setEditing(null);
    setDay('1');
    setStart('09:00');
    setEnd('13:00');
    setActive(true);
  }
  function edit(schedule: Schedule) {
    setEditing(schedule.id);
    setProfessionalId(String(schedule.profesional_id));
    setDay(String(schedule.dia_semana));
    setStart(schedule.inicio);
    setEnd(schedule.fin);
    setActive(schedule.activo);
  }

  return (
    <section className="admin-section admin-manage-grid">
      <div>
        <SectionTitle title="Horarios de atención" description="Cada profesional tiene sus horarios. Podés cargar varios tramos en un día, por ejemplo mañana y tarde." />
        {professionals.length === 0 && <EmptyBox message="Primero cargá un profesional en la pestaña Profesionales." />}
        {professionals.length > 0 && (
          <div className="chip-row" role="tablist" aria-label="Profesional">
            {professionals.map((pro) => (
              <button
                key={pro.id}
                type="button"
                className={`chip ${String(pro.id) === selectedProfessional ? 'active' : ''}`}
                onClick={() => { setProfessionalId(String(pro.id)); setEditing(null); }}
              >{pro.nombre}{!pro.activo ? ' (inactivo)' : ''}</button>
            ))}
          </div>
        )}
        {schedulesQuery.isPending && <Loading label="Cargando horarios..." />}
        {schedulesQuery.isError && <ErrorBox message={errorMessage(schedulesQuery.error)} onRetry={() => void schedulesQuery.refetch()} />}
        <div className="manage-list">
          {schedules.map((schedule) => (
            <article className={`manage-card ${!schedule.activo ? 'inactive' : ''}`} key={schedule.id}>
              <div className="manage-card-main">
                <div><strong>{weekdays[schedule.dia_semana]}</strong><small>{schedule.inicio} — {schedule.fin}</small></div>
                <span className={`status-tag ${schedule.activo ? 'tag-active' : 'tag-muted'}`}>{schedule.activo ? 'Activo' : 'Inactivo'}</span>
              </div>
              <div className="manage-actions">
                <button className="text-button" type="button" onClick={() => edit(schedule)}>Editar</button>
                <button className="text-button danger-text" type="button" onClick={() => {
                  if (window.confirm('¿Eliminar este tramo horario?')) deleteMutation.mutate(schedule.id);
                }}>Eliminar</button>
              </div>
            </article>
          ))}
          {!schedulesQuery.isPending && professionals.length > 0 && schedules.length === 0 && <EmptyBox message="Este profesional todavía no tiene horarios, así que no aparece para reservar." />}
        </div>
      </div>
      <form className="panel admin-form" onSubmit={(event) => { event.preventDefault(); saveMutation.mutate(); }}>
        <SectionTitle title={editing ? 'Editar tramo' : 'Agregar tramo'} description={`Para ${professionals.find((pro) => String(pro.id) === selectedProfessional)?.nombre ?? 'el profesional elegido'}.`} />
        <label className="field"><span>Día</span><select value={day} onChange={(event) => setDay(event.target.value)}>{weekdays.map((name, index) => <option value={index} key={name}>{name}</option>)}</select></label>
        <div className="two-fields">
          <TextInput label="Desde" type="time" value={start} onChange={setStart} required />
          <TextInput label="Hasta" type="time" value={end} onChange={setEnd} required />
        </div>
        <label className="check-field"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> Horario activo</label>
        <button className="button button-primary button-full" disabled={saveMutation.isPending || !selectedProfessional}>{saveMutation.isPending ? 'Guardando...' : editing ? 'Guardar cambios' : 'Agregar horario'}</button>
        {editing !== null && <button className="button button-secondary button-full" type="button" onClick={reset}>Cancelar edición</button>}
      </form>
    </section>
  );
}

function BlocksPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const professionals = useProfessionals().data?.profesionales ?? [];
  const [editing, setEditing] = useState<number | null>(null);
  const [type, setType] = useState<Block['tipo']>('feriado');
  const [professionalId, setProfessionalId] = useState('');
  const [fullDay, setFullDay] = useState(true);
  const [fromDate, setFromDate] = useState(dateInputValue(new Date()));
  const [toDate, setToDate] = useState(dateInputValue(new Date()));
  const [fromTime, setFromTime] = useState('13:00');
  const [toTime, setToTime] = useState('14:00');
  const [description, setDescription] = useState('');
  const [active, setActive] = useState(true);
  const blocksQuery = useQuery({
    queryKey: ['admin-blocks'],
    queryFn: () => apiRequest<{ bloqueos: Block[] }>('/admin/bloqueos'),
  });
  const saveMutation = useMutation({
    mutationFn: () => {
      const desde = new Date(`${fromDate}T${fullDay ? '00:00' : fromTime}:00`);
      const hasta = fullDay ? new Date(`${addDays(toDate, 1)}T00:00:00`) : new Date(`${toDate}T${toTime}:00`);
      return apiRequest<{ bloqueo: Block }>(editing ? `/admin/bloqueos/${editing}` : '/admin/bloqueos', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify({
          tipo: type,
          profesional_id: professionalId ? Number(professionalId) : null,
          desde: desde.toISOString(),
          hasta: hasta.toISOString(),
          descripcion: description.trim() || null,
          activo: active,
        }),
      });
    },
    onSuccess: () => {
      reset();
      onFeedback({ message: 'Bloqueo guardado.', error: false });
    },
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-blocks'] }),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiRequest(`/admin/bloqueos/${id}`, { method: 'DELETE' }),
    onSuccess: () => onFeedback({ message: 'Bloqueo eliminado.', error: false }),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-blocks'] }),
  });
  const blocks = blocksQuery.data?.bloqueos ?? [];
  function reset() {
    setEditing(null);
    setType('feriado');
    setProfessionalId('');
    setFullDay(true);
    setFromDate(dateInputValue(new Date()));
    setToDate(dateInputValue(new Date()));
    setFromTime('13:00');
    setToTime('14:00');
    setDescription('');
    setActive(true);
  }
  function edit(block: Block) {
    const from = new Date(block.desde);
    const until = new Date(block.hasta);
    const isFullDay = from.getHours() === 0 && from.getMinutes() === 0 && until.getHours() === 0 && until.getMinutes() === 0;
    setEditing(block.id);
    setType(block.tipo);
    setProfessionalId(block.profesional_id ? String(block.profesional_id) : '');
    setFullDay(isFullDay);
    setFromDate(dateInputValue(from));
    setToDate(dateInputValue(isFullDay ? new Date(until.getTime() - 86_400_000) : until));
    setFromTime(timeValue(from));
    setToTime(timeValue(until));
    setDescription(block.descripcion ?? '');
    setActive(block.activo);
  }
  return (
    <section className="admin-section admin-manage-grid">
      <div>
        <SectionTitle title="Bloqueos de agenda" description="Cortá días enteros o solo un rango de horas, para todo el local o para un profesional." />
        {blocksQuery.isPending && <Loading label="Cargando bloqueos..." />}
        {blocksQuery.isError && <ErrorBox message={errorMessage(blocksQuery.error)} onRetry={() => void blocksQuery.refetch()} />}
        <div className="manage-list">
          {blocks.map((block) => (
            <article className={`manage-card ${!block.activo ? 'inactive' : ''}`} key={block.id}>
              <div className="manage-card-main">
                <div>
                  <strong>{blockTypeLabel(block.tipo)} · {block.profesional ?? 'Todo el local'}</strong>
                  <small>{formatRange(block.desde, block.hasta)}{block.descripcion ? ` · ${block.descripcion}` : ''}</small>
                </div>
                <span className={`status-tag ${block.activo ? 'tag-active' : 'tag-muted'}`}>{block.activo ? 'Activo' : 'Inactivo'}</span>
              </div>
              <div className="manage-actions">
                <button className="text-button" type="button" onClick={() => edit(block)}>Editar</button>
                <button className="text-button danger-text" type="button" onClick={() => {
                  if (window.confirm('¿Eliminar este bloqueo?')) deleteMutation.mutate(block.id);
                }}>Eliminar</button>
              </div>
            </article>
          ))}
          {!blocksQuery.isPending && blocks.length === 0 && <EmptyBox message="No hay bloqueos cargados." />}
        </div>
      </div>
      <form className="panel admin-form" onSubmit={(event) => { event.preventDefault(); saveMutation.mutate(); }}>
        <SectionTitle title={editing ? 'Editar bloqueo' : 'Agregar bloqueo'} description="Los turnos que ya están reservados no se tocan." />
        <div className="two-fields">
          <label className="field"><span>Tipo</span><select value={type} onChange={(event) => setType(event.target.value as Block['tipo'])}><option value="feriado">Feriado</option><option value="vacaciones">Vacaciones</option><option value="descanso">Descanso</option></select></label>
          <label className="field"><span>¿A quién afecta?</span>
            <select value={professionalId} onChange={(event) => setProfessionalId(event.target.value)}>
              <option value="">Todo el local</option>
              {professionals.map((pro) => <option key={pro.id} value={pro.id}>{pro.nombre}</option>)}
            </select>
          </label>
        </div>
        <label className="check-field"><input type="checkbox" checked={fullDay} onChange={(event) => setFullDay(event.target.checked)} /> Días completos</label>
        <div className="two-fields">
          <TextInput label="Desde el día" type="date" value={fromDate} onChange={(value) => { setFromDate(value); if (value > toDate) setToDate(value); }} required />
          <TextInput label="Hasta el día" type="date" min={fromDate} value={toDate} onChange={setToDate} required />
        </div>
        {!fullDay && (
          <div className="two-fields">
            <TextInput label="Desde la hora" type="time" value={fromTime} onChange={setFromTime} required />
            <TextInput label="Hasta la hora" type="time" value={toTime} onChange={setToTime} required />
          </div>
        )}
        <label className="field"><span>Descripción (opcional)</span><textarea rows={2} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        {editing !== null && <label className="check-field"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> Bloqueo activo</label>}
        <button className="button button-primary button-full" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear bloqueo'}</button>
        {editing !== null && <button className="button button-secondary button-full" type="button" onClick={reset}>Cancelar edición</button>}
      </form>
    </section>
  );
}

function useProfessionals() {
  return useQuery({
    queryKey: ['admin-professionals'],
    queryFn: () => apiRequest<{ profesionales: Professional[] }>('/admin/profesionales'),
  });
}

function ProfessionalsPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const professionalsQuery = useProfessionals();
  const servicesQuery = useQuery({
    queryKey: ['admin-services'],
    queryFn: () => apiRequest<{ servicios: Service[] }>('/admin/servicios'),
  });
  const services = (servicesQuery.data?.servicios ?? []).filter((service) => service.activo);
  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [order, setOrder] = useState('0');
  const [active, setActive] = useState(true);
  const [serviceIds, setServiceIds] = useState<number[] | null>(null);
  const selectedServices = serviceIds ?? services.map((service) => service.id);
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-professionals'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-services'] });
  };
  const saveMutation = useMutation({
    mutationFn: () => apiRequest(editing ? `/admin/profesionales/${editing}` : '/admin/profesionales', {
      method: editing ? 'PUT' : 'POST',
      body: JSON.stringify({
        nombre: name,
        descripcion: description.trim() || null,
        orden: Number(order) || 0,
        activo: active,
        servicios: selectedServices,
      }),
    }),
    onSuccess: () => {
      reset();
      onFeedback({ message: 'Profesional guardado. Acordate de cargarle horarios.', error: false });
    },
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: invalidate,
  });
  const deactivateMutation = useMutation({
    mutationFn: (id: number) => apiRequest(`/admin/profesionales/${id}`, { method: 'DELETE' }),
    onSuccess: () => onFeedback({ message: 'Profesional desactivado. Sus turnos ya reservados siguen en pie.', error: false }),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: invalidate,
  });
  const professionals = professionalsQuery.data?.profesionales ?? [];
  const serviceName = (id: number) => (servicesQuery.data?.servicios ?? []).find((service) => service.id === id)?.nombre;

  function reset() {
    setEditing(null);
    setName('');
    setDescription('');
    setOrder('0');
    setActive(true);
    setServiceIds(null);
  }
  function edit(pro: Professional) {
    setEditing(pro.id);
    setName(pro.nombre);
    setDescription(pro.descripcion ?? '');
    setOrder(String(pro.orden));
    setActive(pro.activo);
    setServiceIds(pro.servicios);
  }
  function toggleService(id: number) {
    setServiceIds(selectedServices.includes(id) ? selectedServices.filter((value) => value !== id) : [...selectedServices, id]);
  }

  return (
    <section className="admin-section admin-manage-grid">
      <div>
        <SectionTitle title="Profesionales" description="Quiénes atienden y qué servicios hace cada uno. Los clientes pueden elegir con quién o dejar que se asigne solo." />
        {professionalsQuery.isPending && <Loading label="Cargando profesionales..." />}
        {professionalsQuery.isError && <ErrorBox message={errorMessage(professionalsQuery.error)} onRetry={() => void professionalsQuery.refetch()} />}
        <div className="manage-list">
          {professionals.map((pro) => (
            <article className={`manage-card ${!pro.activo ? 'inactive' : ''}`} key={pro.id}>
              <div className="manage-card-main">
                <div>
                  <strong>{pro.nombre}</strong>
                  <small>{pro.servicios.length === 0 ? 'Sin servicios asignados' : pro.servicios.map(serviceName).filter(Boolean).join(', ')}</small>
                </div>
                <span className={`status-tag ${pro.activo ? 'tag-active' : 'tag-muted'}`}>{pro.activo ? 'Activo' : 'Inactivo'}</span>
              </div>
              {pro.descripcion && <p>{pro.descripcion}</p>}
              <div className="manage-actions">
                <button className="text-button" type="button" onClick={() => edit(pro)}>Editar</button>
                {pro.activo && <button className="text-button danger-text" type="button" onClick={() => {
                  if (window.confirm(`¿Desactivar a ${pro.nombre}? Deja de aparecer para nuevas reservas.`)) deactivateMutation.mutate(pro.id);
                }}>Desactivar</button>}
              </div>
            </article>
          ))}
          {!professionalsQuery.isPending && professionals.length === 0 && <EmptyBox message="Todavía no cargaste profesionales." />}
        </div>
      </div>
      <form className="panel admin-form" onSubmit={(event) => { event.preventDefault(); saveMutation.mutate(); }}>
        <SectionTitle title={editing ? 'Editar profesional' : 'Nuevo profesional'} description="Después cargale sus horarios en la pestaña Horarios." />
        <TextInput label="Nombre" value={name} onChange={setName} minLength={2} maxLength={120} required />
        <label className="field"><span>Descripción (opcional)</span><textarea rows={2} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Ej.: especialista en color" /></label>
        <TextInput label="Orden en la lista" type="number" min="0" max="1000" value={order} onChange={setOrder} />
        <fieldset className="field">
          <span>Servicios que hace</span>
          {services.length === 0 && <small className="muted">Todavía no hay servicios activos.</small>}
          {services.map((service) => (
            <label className="check-field" key={service.id}>
              <input type="checkbox" checked={selectedServices.includes(service.id)} onChange={() => toggleService(service.id)} /> {service.nombre}
            </label>
          ))}
        </fieldset>
        {editing !== null && <label className="check-field"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> Profesional activo</label>}
        <button className="button button-primary button-full" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Guardando...' : editing ? 'Guardar cambios' : 'Agregar profesional'}</button>
        {editing !== null && <button className="button button-secondary button-full" type="button" onClick={reset}>Cancelar edición</button>}
      </form>
    </section>
  );
}

function LocalPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const negocioQuery = useQuery({
    queryKey: ['admin-negocio'],
    queryFn: () => apiRequest<{ negocio: Negocio; mercadoPago: MercadoPagoStatus }>('/admin/negocio'),
  });
  const [draft, setDraft] = useState<{ nombre: string; slug: string; direccion: string; telefono: string } | null>(null);
  const negocio = negocioQuery.data?.negocio;
  const mp = negocioQuery.data?.mercadoPago;
  const values = draft ?? (negocio ? {
    nombre: negocio.nombre,
    slug: negocio.slug,
    direccion: negocio.direccion ?? '',
    telefono: negocio.telefono ?? '',
  } : null);
  const saveMutation = useMutation({
    mutationFn: () => apiRequest('/admin/negocio', {
      method: 'PUT',
      body: JSON.stringify({
        nombre: values?.nombre ?? '',
        slug: values?.slug ?? '',
        direccion: values?.direccion.trim() || null,
        telefono: values?.telefono.trim() || null,
      }),
    }),
    onSuccess: () => {
      setDraft(null);
      onFeedback({ message: 'Datos del local guardados.', error: false });
    },
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-negocio'] }),
  });
  const connectMutation = useMutation({
    mutationFn: () => apiRequest<{ url: string }>('/admin/mercadopago/conectar', { method: 'POST' }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
  });
  const disconnectMutation = useMutation({
    mutationFn: () => apiRequest('/admin/mercadopago/desconectar', { method: 'POST' }),
    onSuccess: () => onFeedback({ message: 'Mercado Pago desconectado. No se van a poder tomar reservas hasta que lo vuelvas a conectar.', error: false }),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-negocio'] }),
  });

  if (negocioQuery.isPending) return <Loading label="Cargando tu local..." />;
  if (negocioQuery.isError) return <ErrorBox message={errorMessage(negocioQuery.error)} onRetry={() => void negocioQuery.refetch()} />;
  if (!values || !negocio || !mp) return <EmptyBox message="No encontramos los datos del local." />;
  const link = publicLink(negocio.slug);

  return (
    <section className="admin-section admin-manage-grid">
      <div>
        <SectionTitle title="Link de reservas" description="Compartilo en Instagram, WhatsApp o donde quieras." />
        <div className="panel link-box">
          <a href={`/${negocio.slug}`} target="_blank" rel="noreferrer">{link}</a>
          <button className="button button-secondary" type="button" onClick={() => {
            void navigator.clipboard?.writeText(link).then(
              () => onFeedback({ message: 'Link copiado.', error: false }),
              () => onFeedback({ message: 'No se pudo copiar. Copialo a mano.', error: true }),
            );
          }}>Copiar</button>
        </div>
        <ChannelsBox slug={negocio.slug} nombre={negocio.nombre} onFeedback={onFeedback} />
        <SectionTitle title="Mercado Pago" description="Las señas se cobran en la cuenta de Mercado Pago del local." />
        <div className="panel mp-box">
          {mp.conectado ? (
            <>
              <p><strong>Conectado</strong>{mp.cuenta ? ` · cuenta ${mp.cuenta}` : ''}{mp.conectadoEn ? ` · desde ${formatDateTime(mp.conectadoEn)}` : ''}</p>
              <button className="button button-secondary" type="button" disabled={disconnectMutation.isPending} onClick={() => {
                if (window.confirm('¿Desconectar Mercado Pago? Mientras esté desconectado no se pueden reservar turnos.')) disconnectMutation.mutate();
              }}>Desconectar</button>
            </>
          ) : (
            <>
              <p>Todavía no conectaste tu cuenta. Sin esto, los clientes no pueden pagar la seña.</p>
              {mp.modoPrueba && <p className="muted small">Modo prueba: mientras tanto se usa la cuenta de prueba del servidor.</p>}
              {mp.disponible
                ? <button className="button button-primary" type="button" disabled={connectMutation.isPending} onClick={() => connectMutation.mutate()}>{connectMutation.isPending ? 'Abriendo...' : 'Conectar Mercado Pago'}</button>
                : <p className="muted small">La conexión con Mercado Pago todavía no está configurada en el servidor.</p>}
            </>
          )}
        </div>
      </div>
      <form className="panel admin-form" onSubmit={(event) => { event.preventDefault(); saveMutation.mutate(); }}>
        <SectionTitle title="Datos del local" description="Si cambiás el link, el anterior deja de funcionar." />
        <TextInput label="Nombre" value={values.nombre} onChange={(value) => setDraft({ ...values, nombre: value })} minLength={2} maxLength={120} required />
        <TextInput label="Link" value={values.slug} onChange={(value) => setDraft({ ...values, slug: value.toLowerCase() })} minLength={3} maxLength={60} pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?" required />
        <TextInput label="Dirección" value={values.direccion} onChange={(value) => setDraft({ ...values, direccion: value })} maxLength={200} />
        <TextInput label="Teléfono" type="tel" value={values.telefono} onChange={(value) => setDraft({ ...values, telefono: value })} maxLength={40} />
        <button className="button button-primary button-full" disabled={saveMutation.isPending || draft === null}>{saveMutation.isPending ? 'Guardando...' : 'Guardar cambios'}</button>
      </form>
    </section>
  );
}

function ConfigPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const configQuery = useQuery({
    queryKey: ['admin-config'],
    queryFn: () => apiRequest<{ config: Config }>('/admin/config'),
  });
  const [values, setValues] = useState<Config | null>(null);
  const config = values ?? configQuery.data?.config;
  const saveMutation = useMutation({
    mutationFn: (payload: Config) => apiRequest<{ config: Config }>('/admin/config', {
      method: 'PUT',
      body: JSON.stringify(Object.fromEntries(Object.entries(payload).map(([key, value]) => [key, Number(value)]))),
    }),
    onSuccess: ({ config: updated }) => {
      setValues(updated);
      onFeedback({ message: 'Configuración actualizada.', error: false });
    },
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-config'] }),
  });
  if (configQuery.isPending) return <Loading label="Cargando configuración..." />;
  if (configQuery.isError) return <ErrorBox message={errorMessage(configQuery.error)} onRetry={() => void configQuery.refetch()} />;
  if (!config) return <EmptyBox message="No hay configuración disponible." />;

  const fields: Array<{ key: keyof Config; label: string; help: string; min: number; max: number }> = [
    { key: 'tiempo_espera_retencion', label: 'Retención de reserva (minutos)', help: 'Tiempo para completar el pago antes de liberar el horario.', min: 1, max: 60 },
    { key: 'horas_cancelacion', label: 'Anticipación mínima para cancelar (horas)', help: 'El cliente puede cancelar antes de este límite.', min: 0, max: 720 },
    { key: 'intervalo_grilla', label: 'Intervalo de horarios (minutos)', help: 'Separación entre los inicios posibles de los turnos.', min: 5, max: 240 },
    { key: 'dias_max_anticipacion', label: 'Anticipación máxima (días)', help: 'Hasta cuántos días en el futuro se puede reservar.', min: 1, max: 365 },
    { key: 'horas_recordatorio', label: 'Recordatorio (horas antes)', help: 'Cuándo le llega al cliente el recordatorio por email y WhatsApp. 0 para no mandarlo.', min: 0, max: 168 },
    { key: 'max_reprogramaciones', label: 'Cambios de horario por turno', help: 'Cuántas veces el cliente puede cambiar el horario solo, dentro del plazo de cancelación. 0 para no permitirlo.', min: 0, max: 10 },
  ];
  return (
    <section className="admin-section">
      <div className="admin-section-heading"><SectionTitle title="Configuración" description="Reglas generales para reservas y cancelaciones." /></div>
      <form className="panel config-form" onSubmit={(event) => { event.preventDefault(); saveMutation.mutate(config); }}>
        {fields.map((field) => (
          <label className="config-row" key={field.key}>
            <span><strong>{field.label}</strong><small>{field.help}</small></span>
            <input type="number" min={field.min} max={field.max} step="1" required value={config[field.key]} onChange={(event) => setValues({ ...config, [field.key]: event.target.value })} />
          </label>
        ))}
        <button className="button button-primary" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Guardando...' : 'Guardar configuración'}</button>
      </form>
    </section>
  );
}

function NotificationsPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const notificationsQuery = useQuery({
    queryKey: ['admin-notifications'],
    queryFn: () => apiRequest<{ notifications: Notification[]; unreadCount: number }>('/admin/notificaciones'),
  });
  const readMutation = useMutation({
    mutationFn: (id: number) => apiRequest(`/admin/notificaciones/${id}/leida`, { method: 'PATCH' }),
    onSuccess: () => onFeedback({ message: 'Aviso marcado como leído.', error: false }),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-notifications'] }),
  });
  const notifications = notificationsQuery.data?.notifications ?? [];
  return (
    <section className="admin-section">
      <div className="admin-section-heading"><SectionTitle title="Notificaciones" description={`${notificationsQuery.data?.unreadCount ?? 0} avisos sin leer.`} /></div>
      {notificationsQuery.isPending && <Loading label="Cargando notificaciones..." />}
      {notificationsQuery.isError && <ErrorBox message={errorMessage(notificationsQuery.error)} onRetry={() => void notificationsQuery.refetch()} />}
      {!notificationsQuery.isPending && !notificationsQuery.isError && notifications.length === 0 && <EmptyBox message="Todavía no hay avisos de turnos." />}
      <div className="notification-list">
        {notifications.map((notification) => (
          <article className={`notification-card ${notification.leida_en ? '' : 'unread'}`} key={notification.id}>
            <div className="notification-head"><div><span className="eyebrow">{notification.leida_en ? 'AVISO' : 'NUEVO AVISO'}</span><h3>{notification.asunto}</h3></div><time>{formatDateTime(notification.created_at)}</time></div>
            <p>{notification.cuerpo}</p>
            {!notification.leida_en && <button className="text-button" type="button" disabled={readMutation.isPending} onClick={() => readMutation.mutate(notification.id)}>Marcar como leído</button>}
          </article>
        ))}
      </div>
    </section>
  );
}



function TextInput({
  label,
  value,
  onChange,
  ...inputProps
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...inputProps} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function StatusTag({ state }: { state: TurnState }) {
  const labels: Record<TurnState, string> = {
    esperandoConfirmacion: 'Esperando pago',
    confirmado: 'Confirmado',
    expirado: 'Vencido',
    cancelado: 'Cancelado',
    completado: 'Atendido',
    ausente: 'Ausente',
  };
  return <span className={`status-tag status-${state}`}>{labels[state]}</span>;
}





function mondayOf(input: Date): string {
  const date = new Date(input.getFullYear(), input.getMonth(), input.getDate());
  const day = date.getDay();
  date.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
  return dateInputValue(date);
}

function addDays(date: string, amount: number): string {
  const value = new Date(`${date}T12:00:00`);
  value.setDate(value.getDate() + amount);
  return dateInputValue(value);
}

function formatShortDate(date: string): string {
  return new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', day: 'numeric', month: 'short' })
    .format(new Date(`${date}T12:00:00Z`));
}

function formatLongDate(date: string): string {
  return new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
    .format(new Date(`${date}T12:00:00Z`));
}

function formatClock(value: string): string {
  return new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Cordoba', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

function blockTypeLabel(type: Block['tipo']): string {
  return { feriado: 'Feriado', vacaciones: 'Vacaciones', descanso: 'Descanso' }[type];
}

function humanize(value: string): string {
  return value.replaceAll('_', ' ');
}

function publicLink(slug: string, origin?: string): string {
  return `${window.location.origin}/${slug}${origin ? `?origen=${origin}` : ''}`;
}

function originLabel(origin: string): string {
  return ({ instagram: 'Instagram', google: 'Google', qr: 'el QR del local', whatsapp: 'WhatsApp', facebook: 'Facebook', 'lista-espera': 'la lista de espera' } as Record<string, string>)[origin] ?? origin;
}

/** Links por canal (para saber de dónde llegan las reservas) y QR para imprimir. */
function ChannelsBox({ slug, nombre, onFeedback }: { slug: string; nombre: string; onFeedback: SetFeedback }) {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(publicLink(slug, 'qr'), { width: 512, margin: 2, errorCorrectionLevel: 'M' })
      .then((url) => { if (active) setQr(url); })
      .catch(() => { if (active) setQr(null); });
    return () => { active = false; };
  }, [slug]);
  const copy = (text: string) => void navigator.clipboard?.writeText(text).then(
    () => onFeedback({ message: 'Link copiado.', error: false }),
    () => onFeedback({ message: 'No se pudo copiar. Copialo a mano.', error: true }),
  );
  const channels = [
    {
      id: 'instagram',
      title: 'Instagram',
      steps: 'En tu perfil tocá Editar perfil → Botones de acción → Reservar, elegí "Agregar link" y pegá este link. También sirve en la bio.',
    },
    {
      id: 'google',
      title: 'Google (Perfil de Empresa)',
      steps: 'En tu Perfil de Empresa de Google entrá a Editar perfil → Reservas (o Links de citas) y pegá este link. Aparece como botón "Reservar" en Google Maps.',
    },
    {
      id: 'whatsapp',
      title: 'WhatsApp',
      steps: 'Ponelo en la respuesta automática o en el catálogo de WhatsApp Business.',
    },
  ];
  return (
    <>
      <SectionTitle title="Instagram, Google y QR" description="Cada canal tiene su link, así en la agenda ves de dónde llega cada reserva." />
      <div className="panel channel-box">
        {channels.map((channel) => (
          <div className="channel-row" key={channel.id}>
            <div>
              <strong>{channel.title}</strong>
              <p className="muted small">{channel.steps}</p>
              <code>{publicLink(slug, channel.id)}</code>
            </div>
            <button className="button button-secondary" type="button" onClick={() => copy(publicLink(slug, channel.id))}>Copiar</button>
          </div>
        ))}
        <div className="channel-row">
          <div>
            <strong>QR para el local</strong>
            <p className="muted small">Imprimilo para la caja, el espejo o la vidriera. Al escanearlo se abre tu página de reservas.</p>
          </div>
          {qr && (
            <div className="qr-box">
              <img src={qr} alt={`QR para reservar en ${nombre}`} width={128} height={128} />
              <a className="button button-secondary" href={qr} download={`qr-reservas-${slug}.png`}>Descargar</a>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function WaitlistPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const waitlistQuery = useQuery({
    queryKey: ['admin-waitlist'],
    queryFn: () => apiRequest<{ espera: WaitlistEntry[] }>('/admin/lista-espera'),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiRequest(`/admin/lista-espera/${id}`, { method: 'DELETE' }),
    onSuccess: () => onFeedback({ message: 'Pedido quitado de la lista.', error: false }),
    onError: (error) => onFeedback({ message: errorMessage(error), error: true }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-waitlist'] }),
  });
  const entries = waitlistQuery.data?.espera ?? [];
  return (
    <section className="admin-section">
      <div className="admin-section-heading">
        <SectionTitle title="Lista de espera" description="Clientes que quieren un turno en un día sin lugar. Cuando se libera un horario, les llega un email automático para reservarlo." />
      </div>
      {waitlistQuery.isPending && <Loading label="Cargando la lista..." />}
      {waitlistQuery.isError && <ErrorBox message={errorMessage(waitlistQuery.error)} onRetry={() => void waitlistQuery.refetch()} />}
      {!waitlistQuery.isPending && !waitlistQuery.isError && entries.length === 0 && <EmptyBox message="Nadie está esperando lugar por ahora." />}
      <div className="admin-turn-list">
        {entries.map((entry) => (
          <article className="admin-turn-card" key={entry.id}>
            <div className="admin-turn-time">{formatShortDate(entry.fecha)}</div>
            <div className="admin-turn-main">
              <div className="admin-turn-title"><h4>{entry.nombre}</h4>{entry.avisado_en ? <span className="status-badge status-confirmado">Avisado</span> : <span className="status-badge status-esperandoConfirmacion">Esperando</span>}</div>
              <p>{entry.servicio}{entry.profesional ? ` · con ${entry.profesional}` : ''} · {entry.email}{entry.telefono ? ` · ${entry.telefono}` : ''}</p>
            </div>
            <button className="button button-secondary admin-cancel" type="button" disabled={deleteMutation.isPending} onClick={() => deleteMutation.mutate(entry.id)}>Quitar</button>
          </article>
        ))}
      </div>
    </section>
  );
}

function timeValue(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatRange(from: string, until: string): string {
  const format = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `${format.format(new Date(from))} → ${format.format(new Date(until))}`;
}
