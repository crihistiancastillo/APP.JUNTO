/**
 * Dataset del Contrato de Datos de APF2, tal como lo captura el MVP en PostgreSQL:
 * una fila por participación (lo que pidió un puesto en un lote).
 *  - Seudonimizado (Ley N.º 29733): el puesto sale como un código que no revela su RUC,
 *    su nombre ni su cuenta. El mismo puesto conserva siempre el mismo código.
 *  - Rotulado: `origen` dice si el registro entró por la app (real) o es de la base demo (simulado).
 */
import { createHash } from "node:crypto";
import { one, query } from "../db.js";

export const COLUMNAS_DATASET = [
  "id_pedido", "id_comerciante", "rubro", "regimen", "sector", "id_producto", "producto", "categoria", "cantidad_solicitada",
  "fecha_registro", "semana", "estado_lote", "lote_exitoso", "estado_pago", "precio_paquete", "descuento_pct", "origen",
] as const;
export type FilaDataset = Record<(typeof COLUMNAS_DATASET)[number], string | number | null>;

const seudonimo = (id: string) => "P" + createHash("sha256").update("junto-dataset|" + id).digest("hex").slice(0, 10);

export async function filasDataset(): Promise<FilaDataset[]> {
  const filas = await query<any>(
    `SELECT pg.codigo AS id_pedido, pa.comerciante_id, c.rubro, c.regimen_tributario || COALESCE(c.categoria_nrus::text, '') AS regimen, z.nombre AS sector, pr.sku AS id_producto, pr.nombre AS producto,
            pr.categoria, i.cantidad AS cantidad_solicitada,
            to_char(pa.fecha_union AT TIME ZONE 'America/Lima', 'YYYY-MM-DD HH24:MI') AS fecha_registro,
            to_char(date_trunc('week', pg.fecha_creacion AT TIME ZONE 'America/Lima'), 'YYYY-MM-DD') AS semana,
            pg.estado AS estado_lote,
            CASE WHEN pg.estado = 'CANCELADO' THEN 0
                 WHEN pg.estado IN ('OFERTA_ACEPTADA', 'PAGADO', 'EN_REPARTO', 'ENTREGADO') THEN 1 END AS lote_exitoso,
            pa.estado_pago, i.precio_unitario AS precio_paquete, COALESCE(pc.porcentaje_descuento, 0) AS descuento_pct, pa.origen
     FROM participacion pa
     JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
     JOIN item_pedido i ON i.participacion_id = pa.id
     JOIN producto pr ON pr.id = i.producto_id
     JOIN comerciante c ON c.usuario_id = pa.comerciante_id
     JOIN zona z ON z.id = pg.zona_id
     LEFT JOIN pedido_consolidado pc ON pc.id = pg.pedido_consolidado_id
     ORDER BY pa.fecha_union, pg.codigo, pa.comerciante_id`,
  );
  return filas.map(({ comerciante_id, ...f }) => ({
    ...f, id_comerciante: seudonimo(comerciante_id), sector: String(f.sector).replace(/^.*·\s*/, ""),
    precio_paquete: Number(f.precio_paquete), descuento_pct: Number(f.descuento_pct),
  }));
}

const celda = (v: unknown) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
export const aCsv = (filas: FilaDataset[]) =>
  [COLUMNAS_DATASET.join(","), ...filas.map((f) => COLUMNAS_DATASET.map((c) => celda(f[c])).join(","))].join("\n") + "\n";

/** Finalidad del consentimiento para usar las compras del cuaderno del socio (Ley N.º 29733). */
export const FINALIDAD_VALIDACION = "Validación del modelo de demanda con mis compras registradas (sin mi nombre)";

/**
 * Compras REALES del cuaderno, boletas o facturas, con el esquema de apf3/datos/registros_reales_mipyme.csv.
 * Solo de socios con el consentimiento vigente; el puesto sale con el mismo seudónimo del dataset.
 */
export const COLUMNAS_REALES = ["fecha", "puesto", "id_producto", "cantidad_paquetes", "precio_paquete", "fuente"] as const;
export async function filasRegistrosReales() {
  const filas = await query<any>(
    `SELECT to_char(ce.fecha, 'YYYY-MM-DD') AS fecha, ce.comerciante_id, pr.sku AS id_producto, ce.paquetes AS cantidad_paquetes,
            ce.precio_paquete, ce.fuente
     FROM compra_externa ce JOIN producto pr ON pr.id = ce.producto_id
     WHERE ce.origen = 'real' AND EXISTS (SELECT 1 FROM consentimiento_datos cd WHERE cd.usuario_id = ce.comerciante_id
                                          AND cd.finalidad = $1 AND NOT cd.revocado)
     ORDER BY ce.fecha, pr.sku`, [FINALIDAD_VALIDACION]);
  return filas.map(({ comerciante_id, ...f }) => ({ ...f, puesto: seudonimo(comerciante_id), precio_paquete: Number(f.precio_paquete) }));
}
export const aCsvReales = (filas: Awaited<ReturnType<typeof filasRegistrosReales>>) =>
  [COLUMNAS_REALES.join(","), ...filas.map((f: any) => COLUMNAS_REALES.map((c) => celda(f[c])).join(","))].join("\n") + "\n";

/** Cuántos registros reales y simulados hay, y hasta cuándo llegan los precios reales. */
export async function resumenDatos() {
  const [porOrigen, precios, compras] = await Promise.all([
    query<{ origen: string; n: number }>("SELECT origen, count(*)::int AS n FROM participacion GROUP BY origen"),
    query<{ semanas: number; desde: string | null; hasta: string | null; fuente: string | null }>(
      `SELECT count(DISTINCT semana)::int AS semanas, to_char(min(semana), 'YYYY-MM-DD') AS desde,
              to_char(max(semana), 'YYYY-MM-DD') AS hasta, max(fuente) AS fuente FROM precio_mercado`),
    one<{ n: number; socios: number }>("SELECT count(*)::int AS n, count(DISTINCT comerciante_id)::int AS socios FROM compra_externa WHERE origen = 'real'"),
  ]);
  const n = (o: string) => porOrigen.find((r) => r.origen === o)?.n ?? 0;
  return { registros_reales: n("real"), registros_simulados: n("simulado"), precios: precios[0],
           compras_reales_cuaderno: compras?.n ?? 0, socios_con_compras_reales: compras?.socios ?? 0, minimo_consigna: 30 };
}
