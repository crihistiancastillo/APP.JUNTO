import { config } from "../config.js";
import { query } from "../db.js";
import { configMl, registrarPrediccion } from "./registro-ml.js";

/**
 * Cliente del microservicio de Python (scikit-learn).
 * El servicio no lee la base de datos: la API le envía el historial de compras y ventas
 * en cada pedido. Así funciona igual con PostgreSQL real o con la base embebida.
 */
/** Error del servicio de ML con el código HTTP (si respondió) para explicar la degradación al usuario. */
export class ErrorMl extends Error {
  constructor(message: string, public status: number | null, public detalle?: string) {
    super(message);
  }
}

async function llamar<T>(path: string, init: RequestInit, timeoutMs: number, intento = 1): Promise<T> {
  let res: Response;
  try {
    res = await fetch(config.mlUrl + path, {
      ...init,
      headers: { "Content-Type": "application/json", "X-Internal-Key": config.mlInternalKey },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const e = err as Error;
    const tiempo = e.name === "TimeoutError" || e.name === "AbortError";
    // Una conexión reutilizada que el servidor ya cerró falla al instante: las llamadas al ML no cambian nada,
    // así que se reintenta una vez. Un tiempo agotado no se reintenta (la directiva ya esperó el límite).
    if (!tiempo && intento === 1) return llamar<T>(path, init, timeoutMs, 2);
    throw new ErrorMl(tiempo ? `ML ${path} no respondió en ${timeoutMs} ms` : `ML ${path} no disponible: ${e.message}`, null, tiempo ? "TIEMPO" : "RED");
  }
  if (!res.ok) {
    const cuerpo = (await res.json().catch(() => null)) as { detail?: unknown } | null;
    throw new ErrorMl(`ML ${path} respondió ${res.status}`, res.status, typeof cuerpo?.detail === "string" ? cuerpo.detail : undefined);
  }
  return res.json() as Promise<T>;
}

const post = <T>(path: string, body: unknown, timeoutMs = 15_000) => llamar<T>(path, { method: "POST", body: JSON.stringify(body) }, timeoutMs);

export type PedidoParaAgrupar = {
  id: string;
  mayorista_id: string;
  zona_id: string;
  latitud: number;
  longitud: number;
  fecha_cierre: string;
  unidades: number;
  productos: string[];
};
export type GrupoML = { cluster_id: number; mayorista_id: string; pedido_ids: string[]; zonas: string[]; total_unidades: number };
/** Una fila del historial semanal: serie = zona o socio; semana = lunes (AAAA-MM-DD). */
export type FilaSemanal = { serie: string; producto_id: string; semana: string; cantidad: number };
export type PrediccionSerie = { serie: string; producto_id: string; periodo: string; cantidad_estimada: number; confianza: number };
export type VentaParaPrecio = { categoria: string; producto_id: string; semana: number; precio_sobre_costo: number; unidades: number };

/** Contrato de integración del modelo de demanda (PROY): lo que el MVP envía al modelo y lo que recibe. */
export type DemandaSemana = { id_producto: string; semana: string; demanda: number; puestos: number };
export type PrecioSemana = { id_producto: string; semana: string; precio: number; volumen?: number | null };
export type TramoProbable = { cantidad_minima: number; descuento_pct: number; probabilidad: number };
export type PrediccionSemanal = {
  id_producto: string; semana: string; cantidad_estimada: number; rango: [number, number];
  descuento_esperado_pct: number; promedio_4_semanas: number;
  prob_exito?: number; tramos?: TramoProbable[]; decision?: "ABRIR" | "AJUSTAR"; umbral?: number;
  fuera_de_rango?: boolean; motivos_fuera_de_rango?: string[];
};
export type RespuestaDemandaSemanal = {
  modelo: string; algoritmo: string; entrenado_hasta: string; sha256?: string; umbral?: number;
  metricas: Record<string, number>; linea_base: Record<string, number>; predicciones: PrediccionSemanal[];
};
export type EntradaEvaluarMeta = {
  historial: DemandaSemana[]; precios: PrecioSemana[]; semana: string; id_producto: string; meta: number; parte: number; umbral?: number;
};
export type RespuestaEvaluarMeta = {
  modelo: string; sha256: string; algoritmo: string; umbral: number; id_producto: string; semana: string; meta: number; parte_zona: number;
  mercado: { cantidad_estimada: number; rango: [number, number]; promedio_4_semanas: number };
  zona: { cantidad_estimada: number; rango: [number, number] };
  prob_exito: number; prob_meta: number; tramos: TramoProbable[]; descuento_esperado_pct: number;
  decision: "ABRIR" | "AJUSTAR" | "ESCALAR"; fuera_de_rango: boolean; motivos_fuera_de_rango: string[];
};
export type InfoModelo = {
  version: string; sha256: string; fecha: string | null; algoritmo: string; entrenado_hasta: string; umbral_por_defecto: number;
  metricas: Record<string, number>; linea_base: Record<string, number>; esquema: unknown;
};

export const ml = {
  agrupar: (pedidos: PedidoParaAgrupar[]) => post<{ grupos: GrupoML[] }>("/pedidos/agrupar", { pedidos }),
  /** Pronóstico semanal por serie × producto; series limita la respuesta (el modelo aprende de todas). */
  predecirSeries: (historial: FilaSemanal[], horizonte_semanas: number, series?: string[]) =>
    post<{ modelo: string; confianza: number; predicciones: PrediccionSerie[] }>("/series/predecir", { historial, horizonte_semanas, series }),
  recomendarPrecios: (productos: { producto_id: string; categoria: string }[], ventas: VentaParaPrecio[] = []) =>
    post<{ modelo: string; recomendaciones: { producto_id: string; recargo_pct: number; confianza: number; fuente: string; observaciones: number }[] }>(
      "/precios/recomendar", { productos, ventas }),
  /** PROY: demanda consolidada de una semana por producto, con el modelo exportado (joblib). */
  demandaSemanal: (historial: DemandaSemana[], precios: PrecioSemana[], semana: string, umbral?: number | null) =>
    post<RespuestaDemandaSemanal>("/demanda/semanal", { historial, precios, semana, ...(umbral != null ? { umbral } : {}) }),
  /** PROY: probabilidad de que la zona alcance la meta y de que el lote no se cancele. */
  evaluarMeta: (entrada: EntradaEvaluarMeta, timeoutMs: number) => post<RespuestaEvaluarMeta>("/demanda/evaluar-meta", entrada, timeoutMs),
  /** Versión con huella SHA-256, métricas, umbral por defecto y esquema JSON del modelo servido. */
  infoModelo: (timeoutMs = 5_000) => llamar<InfoModelo>("/demanda/modelo", { method: "GET" }, timeoutMs),
  proyectarMontos: (semanas: { semana: string; monto: number }[], horizonte_semanas: number) =>
    post<{ modelo: string; confianza: number; proyeccion: { semana: string; monto: number }[] }>("/montos/proyectar", { semanas, horizonte_semanas }),
};

/** Demanda de la próxima semana por zona × producto, a partir de lo comprado en la cooperativa. Se guarda en la base. */
export async function prediccionesDemandaZona(zonaId?: string) {
  const cfg = await configMl();
  let motivo = "La gerencia activó el modo respaldo.";
  if (!cfg.forzar_respaldo) {
    try {
      return await prediccionesApf3(cfg.umbral);
    } catch (err) {
      // Sin el modelo exportado (o con poco historial) se usa el pronóstico por zona que ya existía.
      motivo = (err as Error).message;
      console.warn("[demanda] Modelo del PROY no disponible, se usa el pronóstico por zona:", motivo);
    }
  }
  const historial = await query<FilaSemanal>(
    `SELECT zona_id::text AS serie, producto_id::text AS producto_id, to_char(semana, 'YYYY-MM-DD') AS semana, cantidad
     FROM historial_demanda WHERE semana >= now() - interval '26 weeks'`,
  );
  const inicio = Date.now();
  const r = await ml.predecirSeries(historial, 1, zonaId ? [zonaId] : undefined);
  await registrarPrediccion({
    zona_id: zonaId ?? null, semana: r.predicciones[0]?.periodo ?? new Date().toISOString().slice(0, 10), tipo: "DEMANDA_SEMANAL",
    fuente: "respaldo", motivo_respaldo: motivo, entrada: { series: zonaId ? [zonaId] : null, filas: historial.length },
    salida: r, modelo_version: r.modelo, latencia_ms: Date.now() - inicio,
  });
  for (const p of r.predicciones) {
    await query(
      `INSERT INTO prediccion_demanda (zona_id, producto_id, periodo, cantidad_estimada, confianza, modelo_version)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (zona_id, producto_id, periodo) DO UPDATE SET cantidad_estimada = EXCLUDED.cantidad_estimada,
         confianza = EXCLUDED.confianza, modelo_version = EXCLUDED.modelo_version, generada = now()`,
      [p.serie, p.producto_id, p.periodo, p.cantidad_estimada, p.confianza, r.modelo],
    );
  }
  return { modelo: r.modelo, confianza: r.confianza, guardadas: r.predicciones.length };
}

const LUNES_LIMA = "date_trunc('week', now() AT TIME ZONE 'America/Lima')";

/** Demanda semanal por producto (paquetes pedidos y puestos que pidieron) de las últimas semanas completas. */
export function demandaSemanalDelMvp(semanas = 20) {
  return query<DemandaSemana & { producto_id: string }>(
    `SELECT pr.sku AS id_producto, pr.id AS producto_id,
            to_char(date_trunc('week', pg.fecha_creacion AT TIME ZONE 'America/Lima'), 'YYYY-MM-DD') AS semana,
            SUM(i.cantidad)::int AS demanda, COUNT(DISTINCT pa.comerciante_id)::int AS puestos
     FROM participacion pa
     JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
     JOIN item_pedido i ON i.participacion_id = pa.id
     JOIN producto pr ON pr.id = i.producto_id
     WHERE pg.fecha_creacion AT TIME ZONE 'America/Lima' >= ${LUNES_LIMA} - make_interval(weeks => $1::int)
       AND pg.fecha_creacion AT TIME ZONE 'America/Lima' < ${LUNES_LIMA}
     GROUP BY 1, 2, 3 ORDER BY 3`,
    [semanas],
  );
}

/** Precios reales del SISAP por semana (y volumen promedio diario aproximado, si se publicó). */
export function preciosReales(sku?: string) {
  return query<PrecioSemana>(
    `SELECT pr.sku AS id_producto, to_char(pm.semana, 'YYYY-MM-DD') AS semana, pm.precio_prom::float8 AS precio,
            (pm.volumen_t / NULLIF(pm.dias, 0))::float8 AS volumen
     FROM precio_mercado pm JOIN producto pr ON pr.id = pm.producto_id
     WHERE pm.semana >= (now() - interval '40 weeks')::date AND ($1::text IS NULL OR pr.sku = $1) ORDER BY 2`,
    [sku ?? null]);
}

/**
 * PROY: el modelo exportado predice la demanda consolidada del mercado para la semana en curso.
 * Entrada: lo que el MVP capturó (pedidos por semana) y los precios reales del SISAP.
 * La predicción del mercado se reparte por sector según lo que cada uno pidió en las últimas 8 semanas,
 * se guarda en prediccion_demanda (de ahí la leen las pantallas) y queda en el registro de predicciones.
 */
export async function prediccionesApf3(umbral: number | null = null) {
  const [historial, precios, reparto, hoy] = await Promise.all([
    demandaSemanalDelMvp(),
    preciosReales(),
    query<{ sku: string; producto_id: string; zona_id: string; parte: number }>(
      `SELECT pr.sku, pr.id AS producto_id, pg.zona_id,
              (SUM(i.cantidad) / SUM(SUM(i.cantidad)) OVER (PARTITION BY pr.id))::float8 AS parte
       FROM participacion pa JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
       JOIN item_pedido i ON i.participacion_id = pa.id JOIN producto pr ON pr.id = i.producto_id
       WHERE pg.fecha_creacion AT TIME ZONE 'America/Lima' >= ${LUNES_LIMA} - interval '8 weeks'
         AND pg.fecha_creacion AT TIME ZONE 'America/Lima' < ${LUNES_LIMA}
       GROUP BY pr.sku, pr.id, pg.zona_id`),
    query<{ semana: string }>(`SELECT to_char(${LUNES_LIMA}, 'YYYY-MM-DD') AS semana`),
  ]);
  if (!precios.length) throw new Error("no hay precios reales cargados");
  const semana = hoy[0].semana;
  const entrada = { historial: historial.map(({ producto_id: _, ...f }) => f), precios, semana, umbral };
  const inicio = Date.now();
  const r = await ml.demandaSemanal(entrada.historial, precios, semana, umbral);
  if (!r.predicciones.length) throw new Error("historial insuficiente (se necesitan 8 semanas)");
  await registrarPrediccion({
    semana, tipo: "DEMANDA_SEMANAL", fuente: "modelo", entrada, salida: r, modelo_version: r.modelo,
    cantidad_estimada: r.predicciones.reduce((s, p) => s + p.cantidad_estimada, 0), umbral: r.umbral ?? null, latencia_ms: Date.now() - inicio,
  });
  const confianza = Math.min(0.99, Math.max(0, 1 - (r.metricas["WAPE_%"] ?? 100) / 100));
  let guardadas = 0;
  for (const p of r.predicciones) {
    for (const z of reparto.filter((x) => x.sku === p.id_producto)) {
      await query(
        `INSERT INTO prediccion_demanda (zona_id, producto_id, periodo, cantidad_estimada, confianza, modelo_version)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (zona_id, producto_id, periodo) DO UPDATE SET cantidad_estimada = EXCLUDED.cantidad_estimada,
           confianza = EXCLUDED.confianza, modelo_version = EXCLUDED.modelo_version, generada = now()`,
        [z.zona_id, z.producto_id, semana, Math.round(p.cantidad_estimada * z.parte), confianza, r.modelo],
      );
      guardadas++;
    }
  }
  return { modelo: r.modelo, algoritmo: r.algoritmo, confianza, guardadas, semana, mercado: r.predicciones, metricas: r.metricas, linea_base: r.linea_base };
}
