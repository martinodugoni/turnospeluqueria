import { useMemo, useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiRequest, dateInputValue, formatARS, formatDateTime } from './api.js';

type AdminTab = 'agenda' | 'servicios' | 'horarios' | 'bloqueos' | 'config' | 'notificaciones';
type TurnState = 'esperandoConfirmacion' | 'confirmado' | 'expirado' | 'cancelado' | 'completado';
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
type Schedule = { id: number; dia_semana: number; inicio: string; fin: string; activo: boolean };
type Block = { id: number; tipo: 'feriado' | 'vacaciones' | 'descanso'; fecha: string; descripcion: string | null; activo: boolean };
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
  pago_estado: string | null;
};
type Notification = { id: number; asunto: string; cuerpo: string; created_at: string; leida_en: string | null };
type Config = Record<'tiempo_espera_retencion' | 'horas_cancelacion' | 'intervalo_grilla' | 'dias_max_anticipacion', string>;

const tabs: Array<{ id: AdminTab; label: string }> = [
  { id: 'agenda', label: 'Agenda' },
  { id: 'servicios', label: 'Servicios' },
  { id: 'horarios', label: 'Horarios' },
  { id: 'bloqueos', label: 'Bloqueos' },
  { id: 'config', label: 'Configuración' },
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
  const [tab, setTab] = useState<AdminTab>('agenda');
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const queryClient = useQueryClient();
  const notificationsQuery = useQuery({
    queryKey: ['admin-notifications'],
    queryFn: () => apiRequest<{ notifications: Notification[]; unreadCount: number }>('/admin/notificaciones'),
  });
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const content = {
    agenda: <AgendaPanel onFeedback={setFeedback} />,
    servicios: <ServicesPanel onFeedback={setFeedback} />,
    horarios: <SchedulesPanel onFeedback={setFeedback} />,
    bloqueos: <BlocksPanel onFeedback={setFeedback} />,
    config: <ConfigPanel onFeedback={setFeedback} />,
    notificaciones: <NotificationsPanel onFeedback={setFeedback} />,
  }[tab];

  return (
    <section className="admin-page">
      <div className="admin-welcome">
        <div><span className="eyebrow">PANEL DE GESTIÓN</span><h1>Administración</h1><p>Controlá la agenda y la operación de la barbería.</p></div>
        <button className="button button-secondary" type="button" onClick={() => {
          void queryClient.invalidateQueries();
          setFeedback({ message: 'Datos actualizados.', error: false });
        }}>Actualizar</button>
      </div>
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
  const rangeEnd = useMemo(() => addDays(rangeStart, 6), [rangeStart]);
  const turnsQuery = useQuery({
    queryKey: ['admin-turns', rangeStart, rangeEnd, status],
    queryFn: () => apiRequest<{ turnos: AdminTurn[] }>(
      `/admin/turnos?desde=${rangeStart}&hasta=${rangeEnd}${status ? `&estado=${status}` : ''}`,
    ),
  });
  const cancelMutation = useMutation({
    mutationFn: (turnId: number) => apiRequest<{ refundStatus: string }>(`/admin/turnos/${turnId}/cancelar`, { method: 'POST' }),
    onSuccess: (result) => {
      onFeedback({ message: result.refundStatus === 'pending' ? 'Turno cancelado; el reembolso está pendiente.' : 'Turno cancelado y operación de reembolso completada.', error: false });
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
            <option value="completado">Completado</option>
          </select>
        </label>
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
                  <p>{turn.servicio} · {turn.cliente_email}{turn.cliente_telefono ? ` · ${turn.cliente_telefono}` : ''}</p>
                  {turn.datos_extra?.notas != null && <p className="admin-note">Nota: {String(turn.datos_extra.notas)}</p>}
                  <div className="admin-turn-meta">
                    <span>Total <strong>{formatARS(turn.precio_total)}</strong></span>
                    <span>Seña <strong>{formatARS(turn.monto_sena)}</strong></span>
                    {turn.pago_estado && <span>Pago <strong>{humanize(turn.pago_estado)}</strong></span>}
                  </div>
                </div>
                {['confirmado', 'esperandoConfirmacion'].includes(turn.estado) && (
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
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-services'] }),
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
        <SectionTitle title={editing ? 'Editar servicio' : 'Nuevo servicio'} description="La seña fija no puede ser mayor al precio." />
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
      body: JSON.stringify({ dia_semana: Number(day), inicio: start, fin: end, activo: active }),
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
  const schedules = schedulesQuery.data?.horarios ?? [];
  function reset() {
    setEditing(null);
    setDay('1');
    setStart('09:00');
    setEnd('13:00');
    setActive(true);
  }
  function edit(schedule: Schedule) {
    setEditing(schedule.id);
    setDay(String(schedule.dia_semana));
    setStart(schedule.inicio);
    setEnd(schedule.fin);
    setActive(schedule.activo);
  }

  return (
    <section className="admin-section admin-manage-grid">
      <div>
        <SectionTitle title="Horarios de atención" description="Podés agregar varios tramos en un mismo día, por ejemplo mañana y tarde." />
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
          {!schedulesQuery.isPending && schedules.length === 0 && <EmptyBox message="No hay horarios de atención configurados." />}
        </div>
      </div>
      <form className="panel admin-form" onSubmit={(event) => { event.preventDefault(); saveMutation.mutate(); }}>
        <SectionTitle title={editing ? 'Editar tramo' : 'Agregar tramo'} description="La hora final debe ser posterior a la inicial." />
        <label className="field"><span>Día</span><select value={day} onChange={(event) => setDay(event.target.value)}>{weekdays.map((name, index) => <option value={index} key={name}>{name}</option>)}</select></label>
        <div className="two-fields">
          <TextInput label="Desde" type="time" value={start} onChange={setStart} required />
          <TextInput label="Hasta" type="time" value={end} onChange={setEnd} required />
        </div>
        <label className="check-field"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> Horario activo</label>
        <button className="button button-primary button-full" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Guardando...' : editing ? 'Guardar cambios' : 'Agregar horario'}</button>
        {editing !== null && <button className="button button-secondary button-full" type="button" onClick={reset}>Cancelar edición</button>}
      </form>
    </section>
  );
}

function BlocksPanel({ onFeedback }: { onFeedback: SetFeedback }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<number | null>(null);
  const [type, setType] = useState<Block['tipo']>('feriado');
  const [date, setDate] = useState(dateInputValue(new Date()));
  const [description, setDescription] = useState('');
  const [active, setActive] = useState(true);
  const blocksQuery = useQuery({
    queryKey: ['admin-blocks'],
    queryFn: () => apiRequest<{ bloqueos: Block[] }>('/admin/bloqueos'),
  });
  const saveMutation = useMutation({
    mutationFn: () => apiRequest<{ bloqueo: Block }>(editing ? `/admin/bloqueos/${editing}` : '/admin/bloqueos', {
      method: editing ? 'PUT' : 'POST',
      body: JSON.stringify({ tipo: type, fecha: date, descripcion: description.trim() || null, activo: active }),
    }),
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
    setDate(dateInputValue(new Date()));
    setDescription('');
    setActive(true);
  }
  function edit(block: Block) {
    setEditing(block.id);
    setType(block.tipo);
    setDate(block.fecha);
    setDescription(block.descripcion ?? '');
    setActive(block.activo);
  }
  return (
    <section className="admin-section admin-manage-grid">
      <div>
        <SectionTitle title="Bloqueos de agenda" description="Los bloqueos activos impiden que se reserven turnos en esa fecha." />
        {blocksQuery.isPending && <Loading label="Cargando bloqueos..." />}
        {blocksQuery.isError && <ErrorBox message={errorMessage(blocksQuery.error)} onRetry={() => void blocksQuery.refetch()} />}
        <div className="manage-list">
          {blocks.map((block) => (
            <article className={`manage-card ${!block.activo ? 'inactive' : ''}`} key={block.id}>
              <div className="manage-card-main">
                <div><strong>{blockTypeLabel(block.tipo)}</strong><small>{formatShortDate(block.fecha)}{block.descripcion ? ` · ${block.descripcion}` : ''}</small></div>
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
        <SectionTitle title={editing ? 'Editar bloqueo' : 'Agregar bloqueo'} description="Elegí la fecha que no tendrá disponibilidad." />
        <label className="field"><span>Tipo</span><select value={type} onChange={(event) => setType(event.target.value as Block['tipo'])}><option value="feriado">Feriado</option><option value="vacaciones">Vacaciones</option><option value="descanso">Descanso</option></select></label>
        <TextInput label="Fecha" type="date" value={date} onChange={setDate} required />
        <label className="field"><span>Descripción (opcional)</span><textarea rows={2} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        {editing !== null && <label className="check-field"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> Bloqueo activo</label>}
        <button className="button button-primary button-full" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear bloqueo'}</button>
        {editing !== null && <button className="button button-secondary button-full" type="button" onClick={reset}>Cancelar edición</button>}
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

type SetFeedback = (value: { message: string; error: boolean } | null) => void;

function SectionTitle({ title, description }: { title: string; description: string }) {
  return <div className="admin-panel-title"><h2>{title}</h2><p>{description}</p></div>;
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
    completado: 'Completado',
  };
  return <span className={`status-tag status-${state}`}>{labels[state]}</span>;
}

function Loading({ label }: { label: string }) {
  return <div className="loading-panel"><span className="spinner" />{label}</div>;
}

function EmptyBox({ message }: { message: string }) {
  return <div className="inline-empty">{message}</div>;
}

function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="alert alert-error" role="alert"><span>{message}</span><button type="button" onClick={onRetry}>Reintentar</button></div>;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : 'Ocurrió un error inesperado.';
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
