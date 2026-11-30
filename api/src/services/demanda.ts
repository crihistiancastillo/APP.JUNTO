/**
 * Flujo central de la demo (PROY, Paso 3): la directiva elige producto y meta → la API arma la entrada con lo
 * que el MVP capturó y los precios reales del SISAP → el modelo servido devuelve cantidad, rango y probabilidad →
 * la interfaz actúa (abre, recomienda ajustar o pide confirmación) y todo queda en el registro de predicciones.
 *
 * Degradación controlada: si el modelo no responde, tarda más que el límite configurado, responde con error o
 * da un valor fuera de rango, se usa la regla que la directiva usaba antes (promedio de 4 semanas), se dice
 * en pantalla y la decisión queda en manos de la directiva; si la predicción está fuera de rango, se avisa a la gerencia.
 */
import { one, query } from "../db.js";
import { HttpError } from "../middleware/errors.js";
import { obtenerCooperativa } from "./cooperativa.js";
import { demandaSemanalDelMvp, ErrorMl, ml, preciosReales, type DemandaSemana, type RespuestaEvaluarMeta } from "./ml.js";
import { notificar } from "./notifications.js";
import { configMl, registrarPrediccion } from "./registro-ml.js";

export type Nivel = "verde" | "ambar" | "rojo" | "gris";
export type Evaluacion = {
  id: string;
  fuente: "modelo" | "respaldo";
  motivo_respaldo: string | null;
  modelo_version: string;
  producto: { id: string; sku: string; nombre: string; unidad: string };
  semana: string;
  meta: number;
  tramo_minimo: number | null;
  descuento_tramo_minimo: number | null;
  prob_exito: number | null;
  prob_meta: number | null;
  umbral: number | null;
  mercado: { cantidad_estimada: number; rango: [number, number] | null; promedio_4_semanas: number };
  zona: { cantidad_estimada: number; rango: [number, number] | null; parte: number };
  decision: "ABRIR" | "AJUSTAR" | "ESCALAR";
  nivel: Nivel;
  requiere_confirmacion: boolean;
  explicacion: { titulo: string; significado: string; accion: string };
  aviso_ia: string;
  motivos_fuera_de_rango: string[];
  latencia_ms: number;
};

const REGLA = "regla-promedio-4-semanas";
const pct = (p: number) => `${Math.round(p * 100)} %`;
/** "saco 50 kg" → "sacos"; "caja 12 × 900 ml" → "cajas". */
export const empaque = (unidadMedida: string, n = 2) => {
  const base = (unidadMedida.split(" ")[0] || "paquete").toLowerCase();
  return n === 1 ? base : base.endsWith("s") ? base : `${base}s`;
};

/** Explica el motivo técnico de la degradación en palabras de la directiva. */
export function motivoLegible(err: unknown, timeoutMs: number): string {
  if (err instanceof ErrorMl) {
    if (err.detalle === "TIEMPO") return `El modelo no respondió en ${Math.round(timeoutMs / 100) / 10} s.`;
    if (err.detalle === "RED") return "El servicio de predicción no está disponible en este momento.";
    if (err.status === 422) return "Este producto aún no tiene 8 semanas de pedidos para que el modelo lo prediga.";
    if (err.status === 503) return "El servicio de predicción no tiene cargado el modelo.";
    return `El servicio de predicción respondió con un error (${err.status}).`;
  }
  return "El servicio de predicción falló.";
}

/** Promedio de las últimas 4 semanas completas (las semanas sin pedidos cuentan como 0). */
export function promedio4(historial: Pick<DemandaSemana, "semana" | "demanda">[], semanaActual: string): number {
  const lunes = new Date(semanaActual + "T00:00:00Z").getTime();
  const semanas = [1, 2, 3, 4].map((k) => new Date(lunes - k * 7 * 86_400_000).toISOString().slice(0, 10));
  return semanas.reduce((s, w) => s + (historial.find((h) => h.semana === w)?.demanda ?? 0), 0) / 4;
}

type Contexto = {
  unidad: string; meta: number; tramo: { minimo: number; pct: number } | null; diasMax: number;
};

/** Qué significa el resultado y qué debe hacer la directiva (lo que se muestra en la pantalla). */
export function explicar(e: Pick<Evaluacion, "fuente" | "decision" | "prob_exito" | "prob_meta" | "zona" | "mercado" | "motivo_respaldo" | "motivos_fuera_de_rango">, c: Contexto) {
  const u = c.unidad;
  const tramo = c.tramo ? `${c.tramo.minimo} ${u} (mínimo para el ${c.tramo.pct} % de descuento)` : "el volumen mínimo del mayorista";
  const zona = e.zona.rango ? `${e.zona.cantidad_estimada} ${u} (entre ${e.zona.rango[0]} y ${e.zona.rango[1]})` : `${e.zona.cantidad_estimada} ${u}`;
  if (e.fuente === "respaldo") {
    const alcanza = c.tramo ? e.mercado.promedio_4_semanas >= c.tramo.minimo : true;
    return {
      titulo: "Modo respaldo: sin predicción del modelo",
      significado: `${e.motivo_respaldo ?? "El modelo no está disponible."} Se usa la regla de siempre: en las últimas 4 semanas el mercado pidió en promedio ` +
        `${Math.round(e.mercado.promedio_4_semanas)} ${u} por semana; tu zona, unos ${e.zona.cantidad_estimada}.`,
      accion: alcanza
        ? `El promedio alcanza ${tramo}: puedes abrir la compra. La decisión es tuya.`
        : `El promedio no alcanza ${tramo}: amplía el plazo a ${c.diasMax} días y avisa a todos los socios antes de abrirla.`,
    };
  }
  if (e.decision === "ESCALAR") {
    return {
      titulo: "Predicción fuera de rango: revisión de la gerencia",
      significado: `El modelo recibió datos distintos a los que conoce (${e.motivos_fuera_de_rango.join("; ")}). Su cifra no es confiable esta vez.`,
      accion: `Guíate por el promedio de 4 semanas (${Math.round(e.mercado.promedio_4_semanas)} ${u} en el mercado). Avisamos a la gerencia para que lo revise.`,
    };
  }
  const p = e.prob_exito ?? 0;
  const meta = e.prob_meta != null ? ` La probabilidad de que tu zona junte tu meta de ${c.meta} es ${pct(e.prob_meta)}.` : "";
  const metaAlta = e.zona.rango && c.meta > e.zona.rango[1] ? ` Tu meta está por encima de lo esperado: una meta realista para tu zona es ${e.zona.cantidad_estimada}.` : "";
  if (e.decision === "ABRIR") {
    return {
      titulo: "Meta alcanzable: abre la compra",
      significado: `Es muy probable (${pct(p)}) que entre todos los sectores se junten al menos ${tramo}, así que la compra no se cancelaría. ` +
        `Tu zona pediría unos ${zona}.${meta}`,
      accion: `Abre la compra con el plazo de siempre.${metaAlta}`,
    };
  }
  return {
    titulo: p < 0.5 ? "Alto riesgo de que la compra se cancele" : "Riesgo de que la compra se cancele",
    significado: `Hay ${pct(1 - p)} de probabilidad de que el mercado no llegue a ${tramo}; si pasa, la compra se cancela y nadie obtiene descuento. ` +
      `Tu zona pediría unos ${zona}.${meta}`,
    accion: `Amplía el plazo a ${c.diasMax} días y avisa a todos los socios, o júntala con la compra de la próxima semana.` +
      (p < 0.5 ? " Si igual quieres abrirla ahora, confirma que aceptas el riesgo." : "") + metaAlta,
  };
}

/** Fracción de la demanda del mercado que pidió la zona en las últimas 8 semanas (si no hay historial, partes iguales). */
async function parteDeLaZona(productoId: string, zonaId: string): Promise<number> {
  const r = await one<{ zona: number; total: number; zonas: number }>(
    `SELECT COALESCE(SUM(i.cantidad) FILTER (WHERE pg.zona_id = $2), 0)::float8 AS zona, COALESCE(SUM(i.cantidad), 0)::float8 AS total,
            (SELECT count(*) FROM zona WHERE activa)::int AS zonas
     FROM participacion pa JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id JOIN item_pedido i ON i.participacion_id = pa.id
     WHERE i.producto_id = $1 AND pg.fecha_creacion >= now() - interval '8 weeks'`, [productoId, zonaId]);
  if (!r || r.total <= 0 || r.zona <= 0) return 1 / Math.max(1, r?.zonas ?? 1);
  return Math.min(1, r.zona / r.total);
}

export async function evaluarMeta(usuario: { id: string; zona_id: string | null }, productoId: string, meta: number): Promise<Evaluacion> {
  if (!usuario.zona_id) throw new HttpError(400, "Tu negocio no tiene una zona asignada.");
  const prod = await one<{ id: string; sku: string; nombre: string; unidad_medida: string }>(
    "SELECT id, sku, nombre, unidad_medida FROM producto WHERE id = $1 AND activo", [productoId]);
  if (!prod) throw new HttpError(400, "Elige un producto disponible del catálogo.");
  const [tramos, hoy, coop, cfg, parte, mvp, precios] = await Promise.all([
    query<{ cantidad_minima: number; porcentaje: number }>("SELECT cantidad_minima, porcentaje FROM descuento_volumen WHERE producto_id = $1 ORDER BY cantidad_minima", [productoId]),
    one<{ semana: string }>("SELECT to_char(date_trunc('week', now() AT TIME ZONE 'America/Lima'), 'YYYY-MM-DD') AS semana"),
    obtenerCooperativa(), configMl(), parteDeLaZona(productoId, usuario.zona_id), demandaSemanalDelMvp(20), preciosReales(prod.sku),
  ]);
  const semana = hoy!.semana;
  const historial = mvp.filter((h) => h.id_producto === prod.sku).map(({ producto_id: _, ...f }) => f);
  const tramo = tramos[0] ? { minimo: Number(tramos[0].cantidad_minima), pct: Number(tramos[0].porcentaje) } : null;
  const p4 = promedio4(historial, semana);
  const entrada = { historial, precios, semana, id_producto: prod.sku, meta, parte: Math.round(parte * 10_000) / 10_000,
                    ...(cfg.umbral != null ? { umbral: cfg.umbral } : {}) };

  const inicio = Date.now();
  let r: RespuestaEvaluarMeta | null = null;
  let motivo: string | null = null;
  if (cfg.forzar_respaldo) {
    motivo = "La gerencia activó el modo respaldo (prueba de caída del modelo).";
  } else {
    try {
      r = await ml.evaluarMeta(entrada, cfg.timeout_ms);
    } catch (err) {
      motivo = motivoLegible(err, cfg.timeout_ms);
      console.warn("[demanda] Modelo no disponible, modo respaldo:", (err as Error).message);
    }
  }
  const latencia = Date.now() - inicio;

  const base = {
    producto: { id: prod.id, sku: prod.sku, nombre: prod.nombre, unidad: prod.unidad_medida }, semana, meta,
    tramo_minimo: tramo?.minimo ?? null, descuento_tramo_minimo: tramo?.pct ?? null, latencia_ms: latencia,
    aviso_ia: "Recomendación generada por un modelo de inteligencia artificial con los pedidos de la cooperativa y los precios del MIDAGRI. " +
      "La decisión final es de la directiva.",
  };
  let e: Omit<Evaluacion, "id" | "explicacion">;
  if (r) {
    const decision = r.decision;
    const nivel: Nivel = decision === "ESCALAR" ? "gris" : decision === "ABRIR" ? "verde" : r.prob_exito < 0.5 ? "rojo" : "ambar";
    e = { ...base, fuente: "modelo", motivo_respaldo: null, modelo_version: r.modelo, prob_exito: r.prob_exito, prob_meta: r.prob_meta,
          umbral: r.umbral, mercado: { ...r.mercado, promedio_4_semanas: r.mercado.promedio_4_semanas ?? p4 },
          zona: { cantidad_estimada: r.zona.cantidad_estimada, rango: r.zona.rango, parte: r.parte_zona },
          decision, nivel, requiere_confirmacion: nivel === "rojo" || nivel === "gris", motivos_fuera_de_rango: r.motivos_fuera_de_rango ?? [] };
  } else {
    const alcanza = tramo ? p4 >= tramo.minimo : true;
    e = { ...base, fuente: "respaldo", motivo_respaldo: motivo, modelo_version: REGLA, prob_exito: null, prob_meta: null, umbral: null,
          mercado: { cantidad_estimada: Math.round(p4), rango: null, promedio_4_semanas: p4 },
          zona: { cantidad_estimada: Math.round(p4 * parte), rango: null, parte }, decision: alcanza ? "ABRIR" : "AJUSTAR",
          nivel: "gris", requiere_confirmacion: !alcanza, motivos_fuera_de_rango: [] };
  }
  const explicacion = explicar(e, { unidad: empaque(prod.unidad_medida), meta, tramo, diasMax: coop.dias_max_abierta });
  const salida = { ...e, explicacion, respuesta_modelo: r };
  const id = await registrarPrediccion({
    usuario_id: usuario.id, zona_id: usuario.zona_id, producto_id: prod.id, semana, tipo: "EVALUAR_META", fuente: e.fuente,
    motivo_respaldo: e.motivo_respaldo, entrada, salida, cantidad_estimada: e.mercado.cantidad_estimada, probabilidad: e.prob_exito,
    umbral: e.umbral, decision: e.decision, modelo_version: e.modelo_version, latencia_ms: latencia,
  });
  if (e.decision === "ESCALAR") {
    // Escalamiento a una persona: la gerencia revisa la predicción fuera de rango.
    const admins = (await query<{ id: string }>("SELECT id FROM usuario WHERE rol = 'ADMINISTRADOR' AND estado = 'ACTIVA'")).map((a) => a.id);
    await notificar(admins, { titulo: "Predicción fuera de rango", mensaje: `${prod.nombre}: ${e.motivos_fuera_de_rango.join("; ")}. Revísala en el panel (registro de predicciones).`,
                              tipo: "MODELO", referencia: id });
  }
  return { id, ...e, explicacion };
}
