/**
 * Configuración del modelo en producción y registro de cada predicción (consigna PROY, Paso 2b y sección 4):
 * cada predicción guarda entrada, salida, probabilidad, versión del modelo y fecha, para poder reproducir
 * cualquier resultado mostrado en la demo con el mismo archivo del modelo (su versión lleva la huella SHA-256).
 */
import { one, query } from "../db.js";

export type ConfigMl = { umbral: number | null; timeout_ms: number; forzar_respaldo: boolean; actualizado: string | null };

const POR_DEFECTO: ConfigMl = { umbral: null, timeout_ms: 4000, forzar_respaldo: false, actualizado: null };

export async function configMl(): Promise<ConfigMl> {
  const r = await one<ConfigMl>("SELECT umbral, timeout_ms, forzar_respaldo, actualizado FROM config_ml");
  return r ? { ...r, umbral: r.umbral == null ? null : Number(r.umbral) } : POR_DEFECTO;
}

export type RegistroPrediccion = {
  usuario_id?: string | null; zona_id?: string | null; producto_id?: string | null; semana: string;
  tipo: "EVALUAR_META" | "DEMANDA_SEMANAL"; fuente: "modelo" | "respaldo"; motivo_respaldo?: string | null;
  entrada: unknown; salida: unknown; cantidad_estimada?: number | null; probabilidad?: number | null;
  umbral?: number | null; decision?: string | null; modelo_version: string; latencia_ms?: number | null;
};

/** Guarda la predicción y devuelve su id (la app lo envía al publicar la compra para enlazarlas). */
export async function registrarPrediccion(r: RegistroPrediccion): Promise<string> {
  const fila = await one<{ id: string }>(
    `INSERT INTO prediccion_log (usuario_id, zona_id, producto_id, semana, tipo, fuente, motivo_respaldo, entrada, salida,
                                 cantidad_estimada, probabilidad, umbral, decision, modelo_version, latencia_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12, $13, $14, $15) RETURNING id`,
    [r.usuario_id ?? null, r.zona_id ?? null, r.producto_id ?? null, r.semana, r.tipo, r.fuente, r.motivo_respaldo ?? null,
     JSON.stringify(r.entrada), JSON.stringify(r.salida), r.cantidad_estimada ?? null, r.probabilidad ?? null, r.umbral ?? null,
     r.decision ?? null, r.modelo_version, r.latencia_ms ?? null],
  );
  return fila!.id;
}

/** Ley N.º 29733 (conservación): el registro no guarda datos personales salvo quién consultó; se conserva 24 meses. */
export function depurarRegistroPredicciones() {
  return query("DELETE FROM prediccion_log WHERE fecha < now() - interval '24 months' AND pedido_grupal_id IS NULL");
}
