import { query } from '../../config/db.js';

export interface ServiceRecord {
  id: number;
  nombre: string;
  descripcion: string | null;
  duracion_min: number;
  precio: string;
  tipo_sena: 'fija' | 'porcentaje';
  valor_sena: string;
  monto_sena: string;
}

export async function listActiveServices(): Promise<ServiceRecord[]> {
  const result = await query<ServiceRecord>(
    `SELECT
       id,
       nombre,
       descripcion,
       duracion_min,
       precio,
       tipo_sena,
       valor_sena,
       CASE
         WHEN tipo_sena = 'fija' THEN valor_sena
         ELSE ROUND(precio * valor_sena / 100, 2)
       END AS monto_sena
     FROM servicios
     WHERE activo = TRUE
     ORDER BY nombre`,
  );
  return result.rows;
}
