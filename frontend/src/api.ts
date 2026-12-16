export interface ApiUser {
  id: number;
  nombre: string;
  email: string;
  telefono: string | null;
  rol: 'cliente' | 'admin';
  negocio: { id: number; slug: string; nombre: string } | null;
}

export const DEFAULT_TIME_ZONE = 'America/Argentina/Cordoba';

export interface NegocioInfo {
  slug: string;
  nombre: string;
  direccion: string | null;
  telefono: string | null;
  zona_horaria: string;
  horas_cancelacion: number;
  acepta_pagos: boolean;
  toma_reservas?: boolean;
}

export interface PublicService extends Service {
  profesionales: number[];
}

export interface PublicProfessional {
  id: number;
  nombre: string;
  descripcion: string | null;
  servicios: number[];
}

export interface NegocioPublic {
  negocio: NegocioInfo;
  servicios: PublicService[];
  profesionales: PublicProfessional[];
}

export interface Service {
  id: number;
  nombre: string;
  descripcion: string | null;
  duracion_min: number;
  precio: string;
  monto_sena: string;
}

export interface AvailableSlot {
  inicio: string;
  fin: string;
  profesionales: number[];
}

export interface CustomerTurn {
  id: number;
  inicio: string;
  fin: string;
  estado: 'esperandoConfirmacion' | 'confirmado' | 'expirado' | 'cancelado' | 'completado' | 'ausente';
  profesional: string | null;
  negocio: string;
  negocio_slug: string;
  negocio_direccion: string | null;
  zona_horaria: string;
  precio_total: string;
  monto_sena: string;
  saldo_local: string;
  servicio: string;
  pago_estado: string | null;
  horas_cancelacion: number;
  fecha_limite_cancelacion: string;
  puede_cancelar: boolean;
  servicio_id: number;
  profesional_id: number;
  negocio_telefono: string | null;
  reprogramaciones: number;
  max_reprogramaciones: number;
  puede_reprogramar: boolean;
  token_gestion: string;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

const apiBase = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const payload = await response.json() as {
    success?: boolean;
    data?: T;
    error?: { message?: string };
  };

  if (!response.ok) {
    throw new ApiError(payload.error?.message ?? 'No se pudo completar la solicitud', response.status);
  }
  if (payload.data === undefined) {
    throw new ApiError('El servidor respondió con un formato inesperado', response.status);
  }
  return payload.data;
}

export function formatARS(value: string | number): string {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(Number(value));
}

export function formatDateTime(value: string, timeZone: string = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function dateInputValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatClock(value: string, timeZone: string = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('es-AR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}
