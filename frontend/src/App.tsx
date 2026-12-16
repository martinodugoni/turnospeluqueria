import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AdminPage } from './AdminPage.js';
import {
  ApiError,
  apiRequest,
  dateInputValue,
  formatARS,
  formatDateTime,
} from './api.js';
import type { ApiUser, AvailableSlot, CustomerTurn, Service } from './api.js';

interface AuthContextValue {
  user: ApiUser | null;
  loading: boolean;
  authError: string | null;
  setUser: (user: ApiUser | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const EMPTY_AVAILABLE_SLOTS: AvailableSlot[] = [];

function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('AuthProvider no está disponible');
  return context;
}

export function App() {
  const [user, setUser] = useState<ApiUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ user: ApiUser }>('/auth/me')
      .then(({ user: currentUser }) => {
        if (active) setUser(currentUser);
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status !== 401 && active) {
          setAuthError(error.message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const authValue = useMemo(() => ({ user, loading, authError, setUser }), [user, loading, authError]);
  return (
    <AuthContext.Provider value={authValue}>
      <div className="app-shell">
        <Header />
        {authError && <div className="global-error" role="alert">{authError}</div>}
        <main className="main-content">
          <Routes>
            <Route path="/" element={<RoleRoute role="cliente"><BookingPage /></RoleRoute>} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/registro" element={<AuthPage mode="registro" />} />
            <Route path="/mis-turnos" element={<RoleRoute role="cliente"><MyTurnsPage /></RoleRoute>} />
            <Route path="/turno/ok" element={<PaymentResultPage kind="ok" />} />
            <Route path="/turno/error" element={<PaymentResultPage kind="error" />} />
            <Route path="/turno/pendiente" element={<PaymentResultPage kind="pendiente" />} />
            <Route path="/admin" element={<RoleRoute role="admin"><AdminPlaceholder /></RoleRoute>} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </main>
        <footer className="footer">Atención con cita previa · Córdoba, Argentina</footer>
      </div>
    </AuthContext.Provider>
  );
}

function Header() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [logoutError, setLogoutError] = useState<string | null>(null);

  async function logout() {
    setLogoutError(null);
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
      setUser(null);
      await queryClient.clear();
      navigate('/login');
    } catch (error) {
      setLogoutError(errorMessage(error));
    }
  }

  return (
    <header className="topbar">
      <Link className="brand" to={user?.rol === 'admin' ? '/admin' : '/'}>
        <span className="brand-mark">B</span>
        <span><strong>BARBERÍA</strong><small>TURNOS ONLINE</small></span>
      </Link>
      <nav className="nav-links" aria-label="Navegación principal">
        {user?.rol === 'cliente' && <Link to="/">Reservar</Link>}
        {user?.rol === 'cliente' && <Link to="/mis-turnos">Mis turnos</Link>}
        {user?.rol === 'admin' && <Link to="/admin">Administración</Link>}
        {!user && <Link to="/login">Ingresar</Link>}
        {!user && <Link className="nav-cta" to="/registro">Crear cuenta</Link>}
        {user && (
          <button className="nav-button" type="button" onClick={() => void logout()}>
            Salir
          </button>
        )}
      </nav>
      {logoutError && <span className="nav-error" role="alert">{logoutError}</span>}
    </header>
  );
}

function RoleRoute({ role, children }: { role: ApiUser['rol']; children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <LoadingPanel label="Verificando sesión..." />;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (user.rol !== role) return <Navigate to={user.rol === 'admin' ? '/admin' : '/'} replace />;
  return children;
}

function AuthPage({ mode }: { mode: 'login' | 'registro' }) {
  const isRegister = mode === 'registro';
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (user) return <Navigate to={user.rol === 'admin' ? '/admin' : from ?? '/'} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    const payload = isRegister
      ? {
        nombre: String(form.get('nombre') ?? ''),
        email: String(form.get('email') ?? ''),
        password: String(form.get('password') ?? ''),
        telefono: String(form.get('telefono') ?? ''),
      }
      : {
        email: String(form.get('email') ?? ''),
        password: String(form.get('password') ?? ''),
      };
    try {
      const result = await apiRequest<{ user: ApiUser }>(`/auth/${mode}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setUser(result.user);
      navigate(result.user.rol === 'admin' ? '/admin' : from ?? '/', { replace: true });
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="auth-layout">
      <div className="auth-art">
        <span className="eyebrow">BARBERÍA · CÓRDOBA</span>
        <h1>Tu próximo<br /><em>corte empieza acá.</em></h1>
        <p>Elegí tu servicio, encontrá el horario que te quede cómodo y reservá en minutos.</p>
        <div className="auth-art-line" />
      </div>
      <form className="panel auth-card" onSubmit={submit}>
        <span className="eyebrow">{isRegister ? 'NUEVO CLIENTE' : 'QUÉ BUENO VERTE'}</span>
        <h2>{isRegister ? 'Crear cuenta' : 'Iniciar sesión'}</h2>
        <p className="muted">{isRegister ? 'Registrate para reservar y administrar tus turnos.' : 'Ingresá para continuar con tus reservas.'}</p>
        {isRegister && <Field label="Nombre" name="nombre" autoComplete="name" minLength={2} required />}
        <Field label="Correo electrónico" name="email" type="email" autoComplete="email" required />
        {isRegister && <Field label="Teléfono (opcional)" name="telefono" type="tel" autoComplete="tel" />}
        <Field label="Contraseña" name="password" type="password" autoComplete={isRegister ? 'new-password' : 'current-password'} minLength={isRegister ? 8 : undefined} required />
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <button className="button button-primary button-full" disabled={submitting}>
          {submitting ? 'Un momento...' : isRegister ? 'Crear mi cuenta' : 'Ingresar'}
        </button>
        <p className="form-switch">
          {isRegister ? '¿Ya tenés una cuenta? ' : '¿Todavía no tenés cuenta? '}
          <Link to={isRegister ? '/login' : '/registro'}>{isRegister ? 'Ingresá' : 'Registrate'}</Link>
        </p>
      </form>
    </section>
  );
}

function Field(props: {
  label: string;
  name: string;
  type?: string;
  autoComplete?: string;
  required?: boolean;
  minLength?: number;
}) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <input
        name={props.name}
        type={props.type ?? 'text'}
        autoComplete={props.autoComplete}
        required={props.required}
        minLength={props.minLength}
      />
    </label>
  );
}

function BookingPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [serviceId, setServiceId] = useState<number | null>(null);
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot | null>(null);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [phone, setPhone] = useState(user?.telefono ?? '');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [hold, setHold] = useState<{ turnId: number; expiresAt: string; initPoint: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const monthText = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;

  const servicesQuery = useQuery({
    queryKey: ['services'],
    queryFn: () => apiRequest<{ servicios: Service[] }>('/servicios'),
  });
  const services = servicesQuery.data?.servicios ?? [];
  const selectedService = services.find((service) => service.id === serviceId);
  const daysQuery = useQuery({
    queryKey: ['available-days', serviceId, monthText],
    queryFn: () => apiRequest<{ dias: string[] }>(`/agenda/dias?servicio=${serviceId}&mes=${monthText}`),
    enabled: serviceId !== null,
  });
  const slotsQuery = useQuery({
    queryKey: ['available-slots', serviceId, selectedDate],
    queryFn: () => apiRequest<{ horarios: AvailableSlot[] }>(`/agenda/horarios?servicio=${serviceId}&fecha=${selectedDate}`),
    enabled: serviceId !== null && selectedDate.length > 0 && !hold,
    refetchInterval: 30_000,
  });
  const bookingMutation = useMutation({
    mutationFn: () => apiRequest<{
      turno: { id: number; holdExpiraEn: string };
      initPoint: string;
    }>('/turnos', {
      method: 'POST',
      body: JSON.stringify({
        servicioId: serviceId,
        inicio: selectedSlot?.inicio,
        datosExtra: { telefono: phone || undefined, notas: notes || undefined },
      }),
    }),
    onSuccess: ({ turno, initPoint }) => {
      setHold({ turnId: turno.id, expiresAt: turno.holdExpiraEn, initPoint });
      setFormError(null);
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409) {
        setFormError('Ese turno ya no está disponible. Actualizamos los horarios para que elijas otro.');
        await queryClient.invalidateQueries({ queryKey: ['available-slots', serviceId, selectedDate] });
      } else {
        setFormError(errorMessage(error));
      }
    },
  });

  const availableDays = daysQuery.data?.dias ?? [];
  const slots = slotsQuery.data?.horarios ?? EMPTY_AVAILABLE_SLOTS;

  useEffect(() => {
    if (
      selectedSlot
      && slotsQuery.isSuccess
      && !slots.some((slot) => new Date(slot.inicio).getTime() === new Date(selectedSlot.inicio).getTime())
    ) {
      setSelectedSlot(null);
      setFormError('El horario seleccionado dejó de estar disponible. Elegí otro horario.');
    }
  }, [selectedSlot, slots, slotsQuery.isSuccess]);

  function chooseService(id: number) {
    setServiceId(id);
    setSelectedDate('');
    setSelectedSlot(null);
    setFormError(null);
  }

  function expireHold() {
    setHold(null);
    setSelectedSlot(null);
    setNotice('La retención venció. Elegí nuevamente un horario disponible.');
    void queryClient.invalidateQueries({ queryKey: ['available-slots'] });
  }

  if (hold) {
    return (
      <HoldPanel
        expiresAt={hold.expiresAt}
        turnId={hold.turnId}
        onExpire={expireHold}
        onPay={() => window.location.assign(hold.initPoint)}
      />
    );
  }

  const today = dateInputValue(new Date());
  const monthStartWeekday = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const calendarCells = [
    ...Array.from({ length: monthStartWeekday }, (_, index) => ({ key: `empty-${index}`, date: '', day: 0 })),
    ...Array.from({ length: daysInMonth }, (_, index) => {
      const day = index + 1;
      const date = `${monthText}-${String(day).padStart(2, '0')}`;
      return { key: date, date, day };
    }),
  ];

  return (
    <section className="booking-page">
      <div className="page-heading">
        <span className="eyebrow">RESERVAS ONLINE</span>
        <h1>Reservá tu turno</h1>
        <p>Un buen corte empieza eligiendo el momento justo.</p>
      </div>
      {notice && <div className="alert alert-info" role="status">{notice}</div>}
      <div className="booking-grid">
        <div className="booking-main">
          <StepCard number="01" title="Elegí tu servicio" hint="Seleccioná el servicio que querés realizarte">
            {servicesQuery.isPending ? <LoadingPanel label="Cargando servicios..." compact /> : null}
            {servicesQuery.isError && <ErrorPanel message={errorMessage(servicesQuery.error)} onRetry={() => void servicesQuery.refetch()} />}
            {!servicesQuery.isPending && !servicesQuery.isError && services.length === 0 && <EmptyPanel message="Todavía no hay servicios disponibles." />}
            <div className="service-grid">
              {services.map((service) => (
                <button
                  className={`service-card ${service.id === serviceId ? 'selected' : ''}`}
                  key={service.id}
                  type="button"
                  onClick={() => chooseService(service.id)}
                  aria-pressed={service.id === serviceId}
                >
                  <span className="service-icon" aria-hidden="true">✦</span>
                  <strong>{service.nombre}</strong>
                  <small>{service.duracion_min} min</small>
                  <span className="service-price">{formatARS(service.precio)}</span>
                  <small>Seña {formatARS(service.monto_sena)}</small>
                </button>
              ))}
            </div>
          </StepCard>

          <StepCard number="02" title="Día y horario" hint="Los días con disponibilidad aparecen resaltados">
            {!serviceId && <EmptyPanel message="Primero elegí un servicio para ver los días disponibles." />}
            {serviceId && (
              <>
                <div className="calendar-top">
                  <button className="icon-button" type="button" aria-label="Mes anterior" onClick={() => {
                    setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1));
                    setSelectedDate('');
                    setSelectedSlot(null);
                  }}>‹</button>
                  <strong>{new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' }).format(month)}</strong>
                  <button className="icon-button" type="button" aria-label="Mes siguiente" onClick={() => {
                    setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1));
                    setSelectedDate('');
                    setSelectedSlot(null);
                  }}>›</button>
                </div>
                {daysQuery.isPending && <LoadingPanel label="Buscando días disponibles..." compact />}
                {daysQuery.isError && <ErrorPanel message={errorMessage(daysQuery.error)} onRetry={() => void daysQuery.refetch()} />}
                <div className="calendar-grid" aria-label="Calendario">
                  {['D', 'L', 'M', 'M', 'J', 'V', 'S'].map((day, index) => <span className="weekday" key={`${day}-${index}`}>{day}</span>)}
                  {calendarCells.map(({ key, date, day }) => {
                    if (!date) return <span className="calendar-blank" key={key} />;
                    const isAvailable = availableDays.includes(date);
                    const isPast = date < today;
                    return (
                      <button
                        className={`calendar-day ${isAvailable ? 'available' : ''} ${selectedDate === date ? 'selected' : ''}`}
                        disabled={!isAvailable || isPast || daysQuery.isPending}
                        key={key}
                        type="button"
                        onClick={() => {
                          setSelectedDate(date);
                          setSelectedSlot(null);
                          setFormError(null);
                        }}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
                {selectedDate && (
                  <div className="slot-section">
                    <h3>Horarios para {new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${selectedDate}T12:00:00Z`))}</h3>
                    {slotsQuery.isFetching && <p className="muted small">Actualizando disponibilidad...</p>}
                    {slotsQuery.isError && <ErrorPanel message={errorMessage(slotsQuery.error)} onRetry={() => void slotsQuery.refetch()} />}
                    {!slotsQuery.isError && slots.length === 0 && !slotsQuery.isFetching && <EmptyPanel message="No quedan horarios para este día. Elegí otra fecha." />}
                    <div className="slot-grid">
                      {slots.map((slot) => {
                        const label = new Intl.DateTimeFormat('es-AR', {
                          timeZone: 'America/Argentina/Cordoba',
                          hour: '2-digit',
                          minute: '2-digit',
                        }).format(new Date(slot.inicio));
                        return (
                          <button
                            className={`slot-button ${selectedSlot?.inicio === slot.inicio ? 'selected' : ''}`}
                            key={slot.inicio}
                            type="button"
                            onClick={() => setSelectedSlot(slot)}
                          >{label}</button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </StepCard>

          <StepCard number="03" title="Detalles y pago" hint="Revisá los importes antes de continuar">
            {!selectedSlot || !selectedService
              ? <EmptyPanel message="Elegí un día y horario para continuar." />
              : (
                <form className="details-form" onSubmit={(event) => {
                  event.preventDefault();
                  setFormError(null);
                  bookingMutation.mutate();
                }}>
                  <label className="field">
                    <span>Teléfono <small>(opcional)</small></span>
                    <input type="tel" maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+54 9 351..." />
                  </label>
                  <label className="field">
                    <span>Notas <small>(opcional)</small></span>
                    <textarea maxLength={1000} rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="¿Algo que debamos saber antes de tu turno?" />
                  </label>
                  <div className="price-breakdown">
                    <span>Precio del servicio <strong>{formatARS(selectedService.precio)}</strong></span>
                    <span>Seña ahora <strong>{formatARS(selectedService.monto_sena)}</strong></span>
                    <span>Saldo en el local <strong>{formatARS(Number(selectedService.precio) - Number(selectedService.monto_sena))}</strong></span>
                  </div>
                  {formError && <div className="alert alert-error" role="alert">{formError}</div>}
                  <button className="button button-primary button-full" disabled={bookingMutation.isPending}>
                    {bookingMutation.isPending ? 'Reservando...' : `Reservar y pagar seña · ${formatARS(selectedService.monto_sena)}`}
                  </button>
                  <p className="fine-print">Tu horario se retiene por unos minutos mientras completás el pago seguro.</p>
                </form>
              )}
          </StepCard>
        </div>

        <aside className="summary-card">
          <span className="eyebrow">RESUMEN</span>
          <h2>Tu visita</h2>
          <div className="summary-line"><span>Cliente</span><strong>{user?.nombre}</strong></div>
          <div className="summary-line"><span>Servicio</span><strong>{selectedService?.nombre ?? 'A elegir'}</strong></div>
          <div className="summary-line"><span>Fecha</span><strong>{selectedDate ? formatLocalDate(selectedDate) : 'A elegir'}</strong></div>
          <div className="summary-line"><span>Horario</span><strong>{selectedSlot ? formatClock(selectedSlot.inicio) : 'A elegir'}</strong></div>
          <div className="summary-divider" />
          <div className="summary-total"><span>Total</span><strong>{selectedService ? formatARS(selectedService.precio) : '—'}</strong></div>
          <div className="summary-deposit"><span>Seña para confirmar</span><strong>{selectedService ? formatARS(selectedService.monto_sena) : '—'}</strong></div>
          <p className="fine-print">El saldo restante se abona en el local.</p>
          <div className="secure-note"><span aria-hidden="true">✓</span> Pago seguro con Mercado Pago</div>
        </aside>
      </div>
    </section>
  );
}

function StepCard({ number, title, hint, children }: { number: string; title: string; hint: string; children: ReactNode }) {
  return (
    <section className="panel step-card">
      <div className="step-heading">
        <span className="step-number">{number}</span>
        <div><h2>{title}</h2><p>{hint}</p></div>
      </div>
      {children}
    </section>
  );
}

function HoldPanel({
  turnId,
  expiresAt,
  onExpire,
  onPay,
}: {
  turnId: number;
  expiresAt: string;
  onExpire: () => void;
  onPay: () => void;
}) {
  const [remaining, setRemaining] = useState(() => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000)));
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const interval = window.setInterval(() => {
      const next = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000));
      setRemaining(next);
      if (next === 0 && !expired) {
        setExpired(true);
        onExpire();
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [expiresAt, expired, onExpire]);
  const minutes = String(Math.floor(remaining / 60)).padStart(2, '0');
  const seconds = String(remaining % 60).padStart(2, '0');
  return (
    <section className="hold-layout">
      <div className="panel hold-card">
        <span className="eyebrow">HORARIO RETENIDO</span>
        <div className="hold-clock">{minutes}:{seconds}</div>
        <h1>Tu turno está reservado</h1>
        <p>Completá el pago de la seña antes de que termine el tiempo para confirmar tu horario.</p>
        <div className="hold-details">Número de reserva <strong>#{turnId}</strong></div>
        <button className="button button-primary button-full" disabled={remaining === 0} onClick={onPay}>
          Continuar al pago seguro
        </button>
        <p className="fine-print">Mercado Pago abrirá en una nueva pantalla para finalizar el pago.</p>
      </div>
    </section>
  );
}

function MyTurnsPage() {
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<string | null>(null);
  const turnsQuery = useQuery({
    queryKey: ['my-turns'],
    queryFn: () => apiRequest<{ turnos: CustomerTurn[] }>('/turnos/mios'),
  });
  const cancellationMutation = useMutation({
    mutationFn: (id: number) => apiRequest<{
      refundStatus: string;
      alreadyCancelled: boolean;
    }>(`/turnos/${id}/cancelar`, { method: 'POST' }),
    onSuccess: (result) => {
      setFeedback(result.refundStatus === 'pending'
        ? 'El turno está cancelado. El reembolso está pendiente de confirmación.'
        : result.refundStatus === 'refunded'
          ? 'Turno cancelado y reembolso procesado.'
          : 'Turno cancelado.');
    },
    onError: (error) => setFeedback(errorMessage(error)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['my-turns'] }),
  });
  const turns = turnsQuery.data?.turnos ?? [];

  return (
    <section className="content-page">
      <div className="page-heading">
        <span className="eyebrow">TU AGENDA</span>
        <h1>Mis turnos</h1>
        <p>Consultá el estado de tus reservas y gestioná las próximas visitas.</p>
      </div>
      {feedback && <div className="alert alert-info" role="status">{feedback}</div>}
      {turnsQuery.isPending && <LoadingPanel label="Cargando tus turnos..." />}
      {turnsQuery.isError && <ErrorPanel message={errorMessage(turnsQuery.error)} onRetry={() => void turnsQuery.refetch()} />}
      {!turnsQuery.isPending && !turnsQuery.isError && turns.length === 0 && (
        <div className="panel empty-state">
          <span className="empty-icon">✦</span>
          <h2>Todavía no tenés turnos</h2>
          <p>Cuando reserves, vas a poder ver acá el estado y los detalles de tu visita.</p>
          <Link className="button button-primary" to="/">Reservar un turno</Link>
        </div>
      )}
      <div className="turn-list">
        {turns.map((turn) => (
          <TurnCard key={turn.id} turn={turn} busy={cancellationMutation.isPending} onCancel={() => {
            if (window.confirm('¿Querés cancelar este turno? Si tiene una seña pagada, se solicitará el reembolso.')) {
              cancellationMutation.mutate(turn.id);
            }
          }} />
        ))}
      </div>
    </section>
  );
}

function TurnCard({ turn, busy, onCancel }: { turn: CustomerTurn; busy: boolean; onCancel: () => void }) {
  const statusLabels: Record<CustomerTurn['estado'], string> = {
    esperandoConfirmacion: 'Esperando pago',
    confirmado: 'Confirmado',
    expirado: 'Vencido',
    cancelado: 'Cancelado',
    completado: 'Completado',
  };
  const cancellationDeadline = new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Cordoba',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(turn.fecha_limite_cancelacion));
  const isActive = turn.estado === 'confirmado' || turn.estado === 'esperandoConfirmacion';
  return (
    <article className="panel turn-card">
      <div className="turn-card-head">
        <div><span className="eyebrow">TURNO #{turn.id}</span><h2>{turn.servicio}</h2></div>
        <span className={`status-badge status-${turn.estado}`}>{statusLabels[turn.estado]}</span>
      </div>
      <p className="turn-date">{formatDateTime(turn.inicio)}</p>
      <div className="turn-financials">
        <span>Total<strong>{formatARS(turn.precio_total)}</strong></span>
        <span>Seña<strong>{formatARS(turn.monto_sena)}</strong></span>
        <span>Saldo en local<strong>{formatARS(turn.saldo_local)}</strong></span>
      </div>
      {turn.pago_estado && <p className="muted small">Pago: {turn.pago_estado === 'approved' ? 'seña aprobada' : humanizeStatus(turn.pago_estado)}</p>}
      {turn.estado === 'confirmado' && <p className="cancellation-deadline">Podés cancelar hasta el {cancellationDeadline}.</p>}
      {(turn.estado === 'confirmado' || turn.estado === 'esperandoConfirmacion') && (
        <button className="button button-secondary cancel-button" disabled={!turn.puede_cancelar || busy} onClick={onCancel}>
          {!turn.puede_cancelar
            ? 'Plazo de cancelación vencido'
            : busy
              ? 'Cancelando...'
              : turn.estado === 'esperandoConfirmacion'
                ? 'Cancelar retención'
                : 'Cancelar turno'}
        </button>
      )}
      {turn.estado === 'esperandoConfirmacion' && <p className="muted small">La seña todavía no figura como aprobada.</p>}
      {!isActive && turn.estado !== 'completado' && turn.pago_estado === 'refund_pending' && (
        <p className="alert alert-info">El reembolso de la seña está pendiente.</p>
      )}
      {!isActive && turn.estado !== 'completado' && turn.pago_estado === 'refund_error' && (
        <p className="alert alert-error">El reembolso de la seña no pudo confirmarse. Contactá con la barbería.</p>
      )}
    </article>
  );
}

function PaymentResultPage({ kind }: { kind: 'ok' | 'error' | 'pendiente' }) {
  const content = {
    ok: {
      icon: '✓',
      title: '¡Gracias por tu reserva!',
      message: 'Recibimos el regreso de Mercado Pago. La confirmación final llega cuando procesemos el pago; revisá “Mis turnos” en unos instantes.',
      style: 'result-success',
    },
    error: {
      icon: '×',
      title: 'El pago no se completó',
      message: 'Tu turno puede permanecer retenido por unos minutos. Podés volver a reservar cuando estés listo.',
      style: 'result-error',
    },
    pendiente: {
      icon: '…',
      title: 'Pago pendiente',
      message: 'Mercado Pago todavía está procesando el pago. Revisá “Mis turnos” más tarde para conocer el estado.',
      style: 'result-pending',
    },
  }[kind];
  return (
    <section className="hold-layout">
      <div className="panel result-card">
        <span className={`result-icon ${content.style}`}>{content.icon}</span>
        <h1>{content.title}</h1>
        <p>{content.message}</p>
        <div className="result-actions">
          <Link className="button button-primary" to="/mis-turnos">Ver mis turnos</Link>
          <Link className="button button-secondary" to="/">Volver a reservar</Link>
        </div>
      </div>
    </section>
  );
}

function AdminPlaceholder() {
  return <AdminPage />;
}

function NotFoundPage() {
  return (
    <section className="panel empty-state">
      <span className="eyebrow">404</span>
      <h1>No encontramos esa página</h1>
      <p>El enlace puede estar vencido o no existir.</p>
      <Link className="button button-primary" to="/">Ir al inicio</Link>
    </section>
  );
}

function LoadingPanel({ label, compact = false }: { label: string; compact?: boolean }) {
  return <div className={`loading-panel ${compact ? 'compact' : ''}`} role="status"><span className="spinner" />{label}</div>;
}

function EmptyPanel({ message }: { message: string }) {
  return <div className="inline-empty">{message}</div>;
}

function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="alert alert-error" role="alert">
      <span>{message}</span>
      {onRetry && <button type="button" onClick={onRetry}>Reintentar</button>}
    </div>
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Ocurrió un error inesperado. Intentá nuevamente.';
}

function formatLocalDate(date: string): string {
  return new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(`${date}T12:00:00Z`));
}

function formatClock(value: string): string {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Cordoba',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function humanizeStatus(status: string): string {
  return status.replaceAll('_', ' ');
}
