import { ApiError } from './api.js';

export type SetFeedback = (value: { message: string; error: boolean } | null) => void;

export function SectionTitle({ title, description }: { title: string; description: string }) {
  return <div className="admin-panel-title"><h2>{title}</h2><p>{description}</p></div>;
}

export function Loading({ label }: { label: string }) {
  return <div className="loading-panel"><span className="spinner" />{label}</div>;
}

export function EmptyBox({ message }: { message: string }) {
  return <div className="inline-empty">{message}</div>;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="alert alert-error" role="alert"><span>{message}</span><button type="button" onClick={onRetry}>Reintentar</button></div>;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : 'Ocurrió un error inesperado.';
}
