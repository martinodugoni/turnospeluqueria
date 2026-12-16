import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AdminPage } from './AdminPage.js';
import {
  LAST_MANAGE_TOKEN_KEY,
  ManageRules,
  ManageTurnPage,
  readBookingOrigin,
  ReschedulePicker,
  WaitlistBox,
} from './turnos-extra.js';
import {
  ApiError,
  apiRequest,
  dateInputValue,
  DEFAULT_TIME_ZONE,
  formatARS,
  formatClock,
  formatDateTime,
} from './api.js';
import type { ApiUser, AvailableSlot, CustomerTurn, NegocioPublic } from './api.js';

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
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/registro" element={<AuthPage mode="registro" />} />
            <Route path="/registrar-negocio" element={<RegisterBusinessPage />} />
            <Route path="/recuperar" element={<RecoverPasswordPage />} />
            <Route path="/restablecer" element={<ResetPasswordPage />} />
            <Route path="/mis-turnos" element={<RoleRoute role="cliente"><MyTurnsPage /></RoleRoute>} />
            <Route path="/turno/gestionar" element={<ManageTurnPage />} />
            <Route path="/turno/ok" element={<PaymentResultPage kind="ok" />} />
            <Route path="/turno/error" element={<PaymentResultPage kind="error" />} />
            <Route path="/turno/pendiente" element={<PaymentResultPage kind="pendiente" />} />
            <Route path="/admin" element={<RoleRoute role="admin"><AdminPage /></RoleRoute>} />
            <Route path="/:slug" element={<BookingPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </main>
        <footer className="footer">Turnos online para peluquerías</footer>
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
      navigate('/');
    } catch (error) {
      setLogoutError(errorMessage(error));
    }
  }

  return (
    <header className="topbar">
      <Link className="brand" to={user?.rol === 'admin' ? '/admin' : user ? '/mis-turnos' : '/'}>
        <span className="brand-mark">T</span>
        <span><strong>{APP_NAME}</strong><small>TURNOS ONLINE</small></span>
      </Link>
      <nav className="nav-links" aria-label="Navegación principal">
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
  if (user.rol !== role) return <Navigate to={homeFor(user)} replace />;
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

  if (user) return <Navigate to={user.rol === 'admin' ? '/admin' : from ?? homeFor(user)} replace />;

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
      navigate(result.user.rol === 'admin' ? '/admin' : from ?? homeFor(result.user), { replace: true });
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="auth-layout">
      <div className="auth-art">
        <span className="eyebrow">TURNOS ONLINE</span>
        <h1>Tu próximo<br /><em>turno, en un minuto.</em></h1>
        <p>Elegí el servicio, quién te atiende y el horario que te quede cómodo.</p>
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
        {!isRegister && <p className="form-switch"><Link to="/recuperar">¿Olvidaste tu contraseña?</Link></p>}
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
  maxLength?: number;
  pattern?: string;
  placeholder?: string;
  hint?: string;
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
        maxLength={props.maxLength}
        pattern={props.pattern}
        placeholder={props.placeholder}
      />
      {props.hint && <small className="muted">{props.hint}</small>}
    </label>
  );
}

function BookingPage() {
  const { slug = '' } = useParams();
  const { user } = useAuth();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [serviceId, setServiceId] = useState<number | null>(null);
  const [professionalId, setProfessionalId] = useState<number | null>(null);
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot | null>(null);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [phone, setPhone] = useState(user?.telefono ?? '');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [hold, setHold] = useState<{ turnId: number; expiresAt: string; initPoint: string; professional: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [guest, setGuest] = useState({ nombre: '', email: '' });
  const [whatsapp, setWhatsapp] = useState(true);
  const [deepLinkApplied, setDeepLinkApplied] = useState(false);
  const origin = useMemo(() => readBookingOrigin(slug, location.search), [slug, location.search]);
  const monthText = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const base = `/negocios/${encodeURIComponent(slug)}`;
  const professionalParam = professionalId ? `&profesional=${professionalId}` : '';

  const negocioQuery = useQuery({
    queryKey: ['negocio', slug],
    queryFn: () => apiRequest<NegocioPublic>(base),
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });
  const negocio = negocioQuery.data?.negocio;
  const timeZone = negocio?.zona_horaria ?? DEFAULT_TIME_ZONE;
  const services = negocioQuery.data?.servicios ?? [];
  const professionals = negocioQuery.data?.profesionales ?? [];
  const selectedService = services.find((service) => service.id === serviceId);
  const professionalsForService = professionals.filter((pro) => serviceId !== null && pro.servicios.includes(serviceId));
  const selectedProfessional = professionals.find((pro) => pro.id === professionalId);

  const daysQuery = useQuery({
    queryKey: ['available-days', slug, serviceId, professionalId, monthText],
    queryFn: () => apiRequest<{ dias: string[] }>(`${base}/agenda/dias?servicio=${serviceId}&mes=${monthText}${professionalParam}`),
    enabled: serviceId !== null,
  });
  const slotsQuery = useQuery({
    queryKey: ['available-slots', slug, serviceId, professionalId, selectedDate],
    queryFn: () => apiRequest<{ horarios: AvailableSlot[] }>(`${base}/agenda/horarios?servicio=${serviceId}&fecha=${selectedDate}${professionalParam}`),
    enabled: serviceId !== null && selectedDate.length > 0 && !hold,
    refetchInterval: 30_000,
  });
  const bookingMutation = useMutation({
    mutationFn: () => apiRequest<{
      turno: { id: number; holdExpiraEn: string; profesional: string };
      initPoint: string;
      tokenGestion?: string;
    }>(`${base}/turnos`, {
      method: 'POST',
      body: JSON.stringify({
        servicioId: serviceId,
        profesionalId: professionalId,
        inicio: selectedSlot?.inicio,
        datosExtra: { telefono: phone || undefined, notas: notes || undefined, whatsapp: Boolean(phone) && whatsapp },
        cliente: user ? undefined : { nombre: guest.nombre, email: guest.email, telefono: phone || undefined },
        origen: origin ?? undefined,
      }),
    }),
    onSuccess: ({ turno, initPoint, tokenGestion }) => {
      if (tokenGestion) sessionStorage.setItem(LAST_MANAGE_TOKEN_KEY, tokenGestion);
      setHold({ turnId: turno.id, expiresAt: turno.holdExpiraEn, initPoint, professional: turno.profesional });
      setFormError(null);
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409) {
        setFormError('Ese turno ya no está disponible. Actualizamos los horarios para que elijas otro.');
        await queryClient.invalidateQueries({ queryKey: ['available-slots', slug] });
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
      setFormError('El horario que elegiste dejó de estar disponible. Elegí otro.');
    }
  }, [selectedSlot, slots, slotsQuery.isSuccess]);

  useEffect(() => {
    if (negocio) document.title = `${negocio.nombre} · Reservá tu turno`;
  }, [negocio]);

  // Links con el servicio, el día y el profesional ya elegidos (por ejemplo,
  // el aviso de la lista de espera).
  useEffect(() => {
    const data = negocioQuery.data;
    if (deepLinkApplied || !data) return;
    setDeepLinkApplied(true);
    const params = new URLSearchParams(location.search);
    const wantedService = Number(params.get('servicio'));
    if (!data.servicios.some((service) => service.id === wantedService)) return;
    setServiceId(wantedService);
    const wantedPro = Number(params.get('profesional'));
    if (data.profesionales.some((pro) => pro.id === wantedPro && pro.servicios.includes(wantedService))) setProfessionalId(wantedPro);
    const wantedDate = params.get('fecha') ?? '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(wantedDate) && wantedDate >= dateInputValue(new Date())) {
      setSelectedDate(wantedDate);
      setMonth(new Date(Number(wantedDate.slice(0, 4)), Number(wantedDate.slice(5, 7)) - 1, 1));
    }
  }, [deepLinkApplied, negocioQuery.data, location.search]);

  function resetSchedule() {
    setSelectedDate('');
    setSelectedSlot(null);
    setFormError(null);
  }

  function chooseService(id: number) {
    setServiceId(id);
    const stillValid = professionals.some((pro) => pro.id === professionalId && pro.servicios.includes(id));
    if (!stillValid) setProfessionalId(null);
    resetSchedule();
  }

  function chooseProfessional(id: number | null) {
    setProfessionalId(id);
    resetSchedule();
  }

  function expireHold() {
    setHold(null);
    setSelectedSlot(null);
    setNotice('Se venció el tiempo para pagar. Elegí de nuevo un horario disponible.');
    void queryClient.invalidateQueries({ queryKey: ['available-slots'] });
  }

  if (negocioQuery.isPending) return <LoadingPanel label="Cargando el local..." />;
  if (negocioQuery.isError) {
    if (negocioQuery.error instanceof ApiError && negocioQuery.error.status === 404) return <NotFoundPage />;
    return <ErrorPanel message={errorMessage(negocioQuery.error)} onRetry={() => void negocioQuery.refetch()} />;
  }
  if (!negocio) return <NotFoundPage />;
  if (negocio.toma_reservas === false) {
    const phone = negocio.telefono?.replace(/\D/g, '');
    return (
      <section className="panel empty-state">
        <span className="eyebrow">{negocio.nombre}</span>
        <h1>Por ahora no toma reservas online</h1>
        <p>Comunicate directamente con el local para pedir tu turno.</p>
        {phone && <a className="button button-primary" href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer">Escribir por WhatsApp</a>}
      </section>
    );
  }

  if (hold) {
    return (
      <HoldPanel
        expiresAt={hold.expiresAt}
        turnId={hold.turnId}
        professional={hold.professional}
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
  const slotProfessional = selectedSlot && !professionalId && selectedSlot.profesionales.length === 1
    ? professionals.find((pro) => pro.id === selectedSlot.profesionales[0])
    : undefined;

  return (
    <section className="booking-page">
      <div className="page-heading">
        <span className="eyebrow">RESERVAS ONLINE</span>
        <h1>{negocio.nombre}</h1>
        <p>{negocio.direccion ?? 'Elegí el servicio, quién te atiende y el horario que te quede cómodo.'}</p>
      </div>
      {notice && <div className="alert alert-info" role="status">{notice}</div>}
      <div className="booking-grid">
        <div className="booking-main">
          <StepCard number="01" title="Elegí el servicio" hint="Tocá el que te quieras hacer">
            {services.length === 0 && <EmptyPanel message="Este local todavía no cargó servicios para reservar online." />}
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

          <StepCard number="02" title="¿Con quién?" hint="Si te da igual, te asignamos a quien esté libre">
            {!serviceId && <EmptyPanel message="Primero elegí un servicio." />}
            {serviceId && (
              <div className="pro-grid">
                <button
                  className={`pro-card ${professionalId === null ? 'selected' : ''}`}
                  type="button"
                  aria-pressed={professionalId === null}
                  onClick={() => chooseProfessional(null)}
                >
                  <span className="pro-avatar" aria-hidden="true">★</span>
                  <strong>Cualquiera</strong>
                  <small>Más horarios disponibles</small>
                </button>
                {professionalsForService.map((pro) => (
                  <button
                    className={`pro-card ${professionalId === pro.id ? 'selected' : ''}`}
                    key={pro.id}
                    type="button"
                    aria-pressed={professionalId === pro.id}
                    onClick={() => chooseProfessional(pro.id)}
                  >
                    <span className="pro-avatar" aria-hidden="true">{pro.nombre.charAt(0).toUpperCase()}</span>
                    <strong>{pro.nombre}</strong>
                    {pro.descripcion && <small>{pro.descripcion}</small>}
                  </button>
                ))}
              </div>
            )}
          </StepCard>

          <StepCard number="03" title="Día y horario" hint="Los días con lugar aparecen resaltados">
            {!serviceId && <EmptyPanel message="Primero elegí un servicio para ver los días disponibles." />}
            {serviceId && (
              <>
                <div className="calendar-top">
                  <button className="icon-button" type="button" aria-label="Mes anterior" onClick={() => {
                    setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1));
                    resetSchedule();
                  }}>‹</button>
                  <strong>{new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' }).format(month)}</strong>
                  <button className="icon-button" type="button" aria-label="Mes siguiente" onClick={() => {
                    setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1));
                    resetSchedule();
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
                {!daysQuery.isPending && !daysQuery.isError && availableDays.length === 0 && (
                  <EmptyPanel message="No hay lugar este mes. Probá con el mes siguiente u otro profesional." />
                )}
                <WaitlistBox
                  base={base}
                  serviceId={serviceId}
                  professionalId={professionalId}
                  defaultDate={selectedDate}
                  user={user}
                />
                {selectedDate && (
                  <div className="slot-section">
                    <h3>Horarios para el {formatLongDate(selectedDate)}</h3>
                    {slotsQuery.isFetching && <p className="muted small">Actualizando disponibilidad...</p>}
                    {slotsQuery.isError && <ErrorPanel message={errorMessage(slotsQuery.error)} onRetry={() => void slotsQuery.refetch()} />}
                    {!slotsQuery.isError && slots.length === 0 && !slotsQuery.isFetching && <EmptyPanel message="No quedan horarios para este día. Elegí otra fecha." />}
                    <div className="slot-grid">
                      {slots.map((slot) => (
                        <button
                          className={`slot-button ${selectedSlot?.inicio === slot.inicio ? 'selected' : ''}`}
                          key={slot.inicio}
                          type="button"
                          onClick={() => setSelectedSlot(slot)}
                        >{formatClock(slot.inicio, timeZone)}</button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </StepCard>

          <StepCard number="04" title="Datos y pago" hint="Revisá los importes antes de seguir">
            {!selectedSlot || !selectedService
              ? <EmptyPanel message="Elegí un día y un horario para seguir." />
              : user && user.rol !== 'cliente'
                ? <EmptyPanel message="Estás con una cuenta de administración. Para reservar, cerrá sesión o usá una cuenta de cliente." />
                : (
                  <form className="details-form" onSubmit={(event) => {
                    event.preventDefault();
                    setFormError(null);
                    bookingMutation.mutate();
                  }}>
                    {!user && (
                      <>
                        <p className="muted small">
                          No hace falta crear cuenta. ¿Ya tenés una?{' '}
                          <Link to="/login" state={{ from: `${location.pathname}${location.search}` }}>Ingresá</Link>
                        </p>
                        <label className="field">
                          <span>Nombre y apellido</span>
                          <input required minLength={2} maxLength={120} autoComplete="name" value={guest.nombre}
                            onChange={(event) => setGuest({ ...guest, nombre: event.target.value })} />
                        </label>
                        <label className="field">
                          <span>Email <small>(te mandamos la confirmación)</small></span>
                          <input required type="email" maxLength={160} autoComplete="email" value={guest.email}
                            onChange={(event) => setGuest({ ...guest, email: event.target.value })} />
                        </label>
                      </>
                    )}
                    <label className="field">
                      <span>Celular {user ? <small>(opcional)</small> : <small>(para el recordatorio)</small>}</span>
                      <input type="tel" maxLength={40} autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="351 123 4567" />
                    </label>
                    {phone.trim() && (
                      <label className="check-field">
                        <input type="checkbox" checked={whatsapp} onChange={(event) => setWhatsapp(event.target.checked)} />
                        <span>Quiero el recordatorio por WhatsApp</span>
                      </label>
                    )}
                    <label className="field">
                      <span>Notas <small>(opcional)</small></span>
                      <textarea maxLength={1000} rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="¿Algo que tengan que saber antes de tu turno?" />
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
                    <p className="fine-print">Te guardamos el horario unos minutos mientras pagás con Mercado Pago. Después te llega un email con un link para cancelar o cambiar el horario.</p>
                  </form>
                )}
          </StepCard>
        </div>

        <aside className="summary-card">
          <span className="eyebrow">RESUMEN</span>
          <h2>Tu visita</h2>
          <div className="summary-line"><span>Local</span><strong>{negocio.nombre}</strong></div>
          <div className="summary-line"><span>Servicio</span><strong>{selectedService?.nombre ?? 'A elegir'}</strong></div>
          <div className="summary-line"><span>Profesional</span><strong>{selectedProfessional?.nombre ?? slotProfessional?.nombre ?? 'Cualquiera'}</strong></div>
          <div className="summary-line"><span>Fecha</span><strong>{selectedDate ? formatLocalDate(selectedDate) : 'A elegir'}</strong></div>
          <div className="summary-line"><span>Horario</span><strong>{selectedSlot ? formatClock(selectedSlot.inicio, timeZone) : 'A elegir'}</strong></div>
          <div className="summary-divider" />
          <div className="summary-total"><span>Total</span><strong>{selectedService ? formatARS(selectedService.precio) : '—'}</strong></div>
          <div className="summary-deposit"><span>Seña para confirmar</span><strong>{selectedService ? formatARS(selectedService.monto_sena) : '—'}</strong></div>
          <p className="fine-print">El resto se paga en el local. Podés cancelar hasta {negocio.horas_cancelacion} h antes.</p>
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
  professional,
  expiresAt,
  onExpire,
  onPay,
}: {
  turnId: number;
  professional: string;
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
        {professional && <div className="hold-details">Te atiende <strong>{professional}</strong></div>}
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
  const [moving, setMoving] = useState<number | null>(null);
  const rescheduleMutation = useMutation({
    mutationFn: (input: { id: number; inicio: string; profesionalId: number | null }) => apiRequest(`/turnos/${input.id}/reprogramar`, {
      method: 'POST',
      body: JSON.stringify({ inicio: input.inicio, profesionalId: input.profesionalId }),
    }),
    onSuccess: () => {
      setMoving(null);
      setFeedback('Listo, cambiamos el horario. Te mandamos la confirmación por email.');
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
          <p className="muted small">Para reservar, entrá al link que te pasó tu peluquería.</p>
        </div>
      )}
      <div className="turn-list">
        {turns.map((turn) => (
          <TurnCard key={turn.id} turn={turn} busy={cancellationMutation.isPending} onCancel={() => {
            if (window.confirm('¿Querés cancelar este turno? Si tiene una seña pagada, se solicitará el reembolso.')) {
              cancellationMutation.mutate(turn.id);
            }
          }}>
            {moving === turn.id ? (
              <ReschedulePicker
                slug={turn.negocio_slug}
                serviceId={turn.servicio_id}
                professionalId={turn.profesional_id}
                currentStart={turn.inicio}
                timeZone={turn.zona_horaria || DEFAULT_TIME_ZONE}
                busy={rescheduleMutation.isPending}
                onConfirm={(slot) => rescheduleMutation.mutate({ id: turn.id, ...slot })}
                onCancel={() => setMoving(null)}
              />
            ) : turn.estado === 'confirmado' && (
              <button className="button button-secondary" disabled={!turn.puede_reprogramar} onClick={() => {
                setFeedback(null);
                setMoving(turn.id);
              }}>Cambiar horario</button>
            )}
          </TurnCard>
        ))}
      </div>
    </section>
  );
}

function TurnCard({ turn, busy, onCancel, children }: { turn: CustomerTurn; busy: boolean; onCancel: () => void; children?: ReactNode }) {
  const statusLabels: Record<CustomerTurn['estado'], string> = {
    esperandoConfirmacion: 'Esperando pago',
    confirmado: 'Confirmado',
    expirado: 'Vencido',
    cancelado: 'Cancelado',
    completado: 'Atendido',
    ausente: 'No asististe',
  };
  const cancellationDeadline = new Intl.DateTimeFormat('es-AR', {
    timeZone: turn.zona_horaria || DEFAULT_TIME_ZONE,
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(turn.fecha_limite_cancelacion));
  const isActive = turn.estado === 'confirmado' || turn.estado === 'esperandoConfirmacion';
  return (
    <article className="panel turn-card">
      <div className="turn-card-head">
        <div><span className="eyebrow">{turn.negocio.toUpperCase()} · TURNO #{turn.id}</span><h2>{turn.servicio}</h2></div>
        <span className={`status-badge status-${turn.estado}`}>{statusLabels[turn.estado]}</span>
      </div>
      <p className="turn-date">{formatDateTime(turn.inicio, turn.zona_horaria)}</p>
      <p className="muted small">
        {turn.profesional ? `Con ${turn.profesional}` : ''}
        {turn.profesional && turn.negocio_direccion ? ' · ' : ''}
        {turn.negocio_direccion ?? ''}
      </p>
      <div className="turn-financials">
        <span>Total<strong>{formatARS(turn.precio_total)}</strong></span>
        <span>Seña<strong>{formatARS(turn.monto_sena)}</strong></span>
        <span>Saldo en local<strong>{formatARS(turn.saldo_local)}</strong></span>
      </div>
      {turn.pago_estado && <p className="muted small">Pago: {turn.pago_estado === 'approved' ? 'seña aprobada' : humanizeStatus(turn.pago_estado)}</p>}
      {turn.estado === 'confirmado' && <p className="cancellation-deadline">Podés cancelar hasta el {cancellationDeadline}.</p>}
      {children}
      <ManageRules turn={turn} />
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
        <p className="alert alert-error">El reembolso de la seña no pudo confirmarse. Contactá con el local.</p>
      )}
      {!isActive && <Link className="button button-secondary" to={`/${turn.negocio_slug}`}>Volver a reservar</Link>}
    </article>
  );
}

function PaymentResultPage({ kind }: { kind: 'ok' | 'error' | 'pendiente' }) {
  const { user } = useAuth();
  const manageToken = sessionStorage.getItem(LAST_MANAGE_TOKEN_KEY);
  const content = {
    ok: {
      icon: '✓',
      title: '¡Gracias por tu reserva!',
      message: 'Recibimos el regreso de Mercado Pago. La confirmación final llega cuando procesemos el pago; en unos instantes te llega el email de confirmación.',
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
      message: 'Mercado Pago todavía está procesando el pago. Te avisamos por email cuando se confirme.',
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
          {user?.rol === 'cliente'
            ? <Link className="button button-primary" to="/mis-turnos">Ver mis turnos</Link>
            : manageToken && <Link className="button button-primary" to={`/turno/gestionar?token=${manageToken}`}>Ver mi turno</Link>}
          <Link className="button button-secondary" to="/">Ir al inicio</Link>
        </div>
      </div>
    </section>
  );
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

function formatLongDate(date: string): string {
  return new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
    .format(new Date(`${date}T12:00:00Z`));
}

function humanizeStatus(status: string): string {
  return status.replaceAll('_', ' ');
}

const APP_NAME = (import.meta.env.VITE_APP_NAME as string | undefined)?.trim() || 'Turnos Peluquería';

function homeFor(user: ApiUser): string {
  return user.rol === 'admin' ? '/admin' : '/mis-turnos';
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function LandingPage() {
  const { user } = useAuth();
  return (
    <section className="content-page landing">
      <div className="page-heading">
        <span className="eyebrow">PARA PELUQUERÍAS</span>
        <h1>Tu agenda online,<br /><em>con seña incluida.</em></h1>
        <p>Cada local tiene su propio link para que sus clientes reserven solos, eligiendo servicio, profesional y horario. La seña se cobra con tu cuenta de Mercado Pago.</p>
        <div className="result-actions">
          {user?.rol === 'admin'
            ? <Link className="button button-primary" to="/admin">Ir a mi panel</Link>
            : <Link className="button button-primary" to="/registrar-negocio">Registrar mi peluquería</Link>}
          {!user && <Link className="button button-secondary" to="/login">Ya tengo cuenta</Link>}
          {user?.rol === 'cliente' && <Link className="button button-secondary" to="/mis-turnos">Ver mis turnos</Link>}
        </div>
      </div>
      <div className="feature-grid">
        <div className="panel feature"><strong>Varios profesionales</strong><p>Cada uno con sus horarios y los servicios que hace.</p></div>
        <div className="panel feature"><strong>Seña con Mercado Pago</strong><p>El cobro va directo a la cuenta del local.</p></div>
        <div className="panel feature"><strong>Menos ausencias</strong><p>El turno se confirma recién cuando se paga la seña.</p></div>
      </div>
      <p className="muted small">¿Venís a sacar un turno? Usá el link que te compartió tu peluquería.</p>
    </section>
  );
}

function RegisterBusinessPage() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (user?.rol === 'admin') return <Navigate to="/admin" replace />;
  if (user) {
    return (
      <section className="panel empty-state">
        <h1>Estás con una cuenta de cliente</h1>
        <p>Para registrar un local, salí de tu cuenta y creá una nueva para administrarlo.</p>
      </section>
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? '').trim();
    try {
      const result = await apiRequest<{ user: ApiUser }>('/negocios', {
        method: 'POST',
        body: JSON.stringify({
          negocio: {
            nombre: name.trim(),
            slug,
            telefono: text('negocioTelefono') || undefined,
            direccion: text('direccion') || undefined,
          },
          admin: {
            nombre: text('nombre'),
            email: text('email'),
            password: String(form.get('password') ?? ''),
            telefono: text('telefono') || undefined,
          },
        }),
      });
      setUser(result.user);
      navigate('/admin?tab=local&bienvenida=1', { replace: true });
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="auth-layout">
      <div className="auth-art">
        <span className="eyebrow">NUEVO LOCAL</span>
        <h1>Registrá tu<br /><em>peluquería.</em></h1>
        <p>En un par de minutos tenés tu link de reservas. Después cargás servicios, profesionales y horarios desde el panel.</p>
        <div className="auth-art-line" />
      </div>
      <form className="panel auth-card" onSubmit={submit}>
        <h2>Datos del local</h2>
        <label className="field">
          <span>Nombre del local</span>
          <input required minLength={2} maxLength={120} value={name} onChange={(event) => {
            setName(event.target.value);
            if (!slugTouched) setSlug(slugify(event.target.value));
          }} />
        </label>
        <label className="field">
          <span>Tu link</span>
          <input required minLength={3} maxLength={60} pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?" value={slug} onChange={(event) => {
            setSlugTouched(true);
            setSlug(event.target.value.toLowerCase());
          }} />
          <small className="muted">{window.location.origin}/{slug || 'tu-local'}</small>
        </label>
        <Field label="Dirección (opcional)" name="direccion" maxLength={200} />
        <Field label="Teléfono del local (opcional)" name="negocioTelefono" type="tel" maxLength={40} />
        <h2>Tu cuenta</h2>
        <Field label="Tu nombre" name="nombre" autoComplete="name" minLength={2} required />
        <Field label="Correo electrónico" name="email" type="email" autoComplete="email" required />
        <Field label="Tu teléfono (opcional)" name="telefono" type="tel" autoComplete="tel" />
        <Field label="Contraseña" name="password" type="password" autoComplete="new-password" minLength={8} required />
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <button className="button button-primary button-full" disabled={submitting}>
          {submitting ? 'Creando...' : 'Crear mi local'}
        </button>
        <p className="form-switch">¿Ya tenés cuenta? <Link to="/login">Ingresá</Link></p>
      </form>
    </section>
  );
}

function RecoverPasswordPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    try {
      await apiRequest('/auth/recuperar', {
        method: 'POST',
        body: JSON.stringify({ email: String(form.get('email') ?? '') }),
      });
      setSent(true);
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="hold-layout">
      <form className="panel auth-card" onSubmit={submit}>
        <h2>Recuperar contraseña</h2>
        {sent ? (
          <>
            <p>Si hay una cuenta con ese correo, te mandamos un link para crear una contraseña nueva. Vence en una hora.</p>
            <Link className="button button-secondary" to="/login">Volver a ingresar</Link>
          </>
        ) : (
          <>
            <p className="muted">Te mandamos un link a tu correo para crear una contraseña nueva.</p>
            <Field label="Correo electrónico" name="email" type="email" autoComplete="email" required />
            {error && <div className="alert alert-error" role="alert">{error}</div>}
            <button className="button button-primary button-full" disabled={submitting}>
              {submitting ? 'Enviando...' : 'Enviarme el link'}
            </button>
          </>
        )}
      </form>
    </section>
  );
}

function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    if (password !== String(form.get('confirm') ?? '')) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/auth/restablecer', { method: 'POST', body: JSON.stringify({ token, password }) });
      setDone(true);
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="hold-layout">
      <form className="panel auth-card" onSubmit={submit}>
        <h2>Nueva contraseña</h2>
        {!token && <div className="alert alert-error">El link no es válido. Pedí uno nuevo desde “¿Olvidaste tu contraseña?”.</div>}
        {done ? (
          <>
            <p>Listo, ya podés ingresar con tu contraseña nueva.</p>
            <Link className="button button-primary" to="/login">Ingresar</Link>
          </>
        ) : token && (
          <>
            <Field label="Contraseña nueva" name="password" type="password" autoComplete="new-password" minLength={8} required />
            <Field label="Repetila" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
            {error && <div className="alert alert-error" role="alert">{error}</div>}
            <button className="button button-primary button-full" disabled={submitting}>
              {submitting ? 'Guardando...' : 'Guardar contraseña'}
            </button>
          </>
        )}
      </form>
    </section>
  );
}
