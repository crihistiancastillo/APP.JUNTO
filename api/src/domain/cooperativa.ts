/**
 * Reglas del modelo cooperativo (funciones puras, sin base de datos).
 *
 * Quién le compra a quién: el mayorista vende a la cooperativa (una factura a su RUC);
 * la cooperativa entrega a cada socio su parte al costo más un aporte al fondo común;
 * el socio vende al público por unidad. Ver docs/MODELO_COOPERATIVO.md.
 */
import type { EstadoPedido } from "./orderState.js";

export type Plazos = { dias_max_abierta: number; horas_respuesta: number; horas_pago: number; dias_max_entrega: number };
export type Regimen = "NRUS" | "RER" | "RMT" | "GENERAL";

const HORA = 3600_000, DIA = 24 * HORA;
const dos = (n: number) => Math.round(n * 100) / 100;

// ---------- RUC y régimen tributario ------------------------------------------

/** RUC de SUNAT: 11 dígitos, prefijo válido y dígito verificador (módulo 11). */
export function rucValido(ruc: string) {
  if (!/^(10|15|17|20)\d{9}$/.test(ruc)) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((s, p, i) => s + p * Number(ruc[i]), 0);
  return (11 - (suma % 11)) % 10 === Number(ruc[10]); // 11 → 1 y 10 → 0
}

/** Topes mensuales de compras del Nuevo RUS por categoría (S/). */
export const TOPE_NRUS: Record<1 | 2, number> = { 1: 5000, 2: 8000 };

export const REGIMENES: Record<Regimen, { nombre: string; emite: string; recibe: "FACTURA" | "BOLETA"; detalle: string }> = {
  NRUS: {
    nombre: "Nuevo RUS",
    emite: "boletas y tickets",
    recibe: "BOLETA",
    detalle: "Cuota fija mensual. Tus compras no pueden pasar de S/ 5,000 (categoría 1) o S/ 8,000 (categoría 2) al mes.",
  },
  RER: { nombre: "Régimen Especial", emite: "facturas y boletas", recibe: "FACTURA", detalle: "Ingresos de hasta S/ 525,000 al año." },
  RMT: { nombre: "Régimen MYPE Tributario", emite: "facturas y boletas", recibe: "FACTURA", detalle: "Para ingresos de hasta 1,700 UIT al año." },
  GENERAL: { nombre: "Régimen General", emite: "facturas y boletas", recibe: "FACTURA", detalle: "Sin tope de ingresos." },
};

export function situacionTributaria(regimen: Regimen, categoria: number | null, comprasMes: number) {
  const r = REGIMENES[regimen];
  const tope = regimen === "NRUS" ? TOPE_NRUS[(categoria === 1 ? 1 : 2) as 1 | 2] : null;
  return {
    regimen, categoria_nrus: regimen === "NRUS" ? (categoria ?? 2) : null,
    nombre: r.nombre, emite: r.emite, comprobante_que_recibe: r.recibe, detalle: r.detalle,
    compras_mes: dos(comprasMes), tope_mensual: tope,
    uso_tope_pct: tope ? Math.round((comprasMes / tope) * 100) : null,
  };
}

/** Aviso si una compra haría que un socio del NRUS pase su tope del mes. */
export function avisoTopeNrus(regimen: Regimen, categoria: number | null, comprasMes: number, nuevaCompra: number) {
  if (regimen !== "NRUS") return null;
  const tope = TOPE_NRUS[(categoria === 1 ? 1 : 2) as 1 | 2];
  const total = comprasMes + nuevaCompra;
  if (total <= tope) return null;
  return `Con esta compra llegarías a S/ ${total.toLocaleString("es-PE", { maximumFractionDigits: 0 })} este mes y tu tope del Nuevo RUS es S/ ${tope.toLocaleString("es-PE")}. Pasarlo te obliga a cambiar de régimen: consulta con tu contador.`;
}

// ---------- Dinero ---------------------------------------------------------------

/** Aporte al fondo cooperativo sobre lo que el socio paga al mayorista. */
export const calcularAporte = (subtotal: number, aportePct: number) => dos((subtotal * aportePct) / 100);

// ---------- Plazos y cronograma ---------------------------------------------------

/** Ninguna compra puede durar más que esto, de la apertura a la entrega. */
export const duracionMaximaDias = (p: Plazos) =>
  Math.ceil(p.dias_max_abierta + p.horas_respuesta / 24 + p.horas_pago / 24 + p.dias_max_entrega);

export const limiteApertura = (p: Plazos, desde = new Date()) => new Date(desde.getTime() + p.dias_max_abierta * DIA);

export type EtapaCronograma = {
  clave: "apertura" | "cierre" | "respuesta" | "pago" | "entrega";
  titulo: string; detalle: string; fecha: string | null;
  /** true: la fecha es un plazo máximo («hasta»); false: ya ocurrió o está programada. */
  es_plazo: boolean;
  estado: "hecho" | "actual" | "pendiente" | "cancelado";
};

export type DatosCronograma = {
  estado: EstadoPedido;
  fecha_creacion: string | Date; fecha_limite: string | Date; fecha_cierre: string | Date | null;
  fecha_limite_pago: string | Date | null;
  oferta: { estado: string; fecha_creacion: string | Date; fecha_respuesta: string | Date | null } | null;
  entrega: { fecha_programada: string | Date; fecha_entrega: string | Date | null; estado: string } | null;
};

const iso = (d: string | Date | null | undefined) => (d == null ? null : new Date(d).toISOString());
const mas = (d: string | Date, ms: number) => new Date(new Date(d).getTime() + ms).toISOString();

/** Etapa en curso según el estado del pedido (5 = todas cumplidas). */
const ETAPA_ACTUAL: Record<EstadoPedido, number> = {
  ABIERTO: 0, CERRADO: 2, CONSOLIDADO: 2, OFERTA_ACEPTADA: 3, PAGADO: 4, EN_REPARTO: 4, ENTREGADO: 5, CANCELADO: -1,
};

/** Cronograma de una compra grupal: lo que ya pasó y los plazos máximos de lo que falta. */
export function cronograma(d: DatosCronograma, p: Plazos): EtapaCronograma[] {
  const cierre = d.fecha_cierre ?? d.fecha_limite;
  const respuesta = d.oferta?.fecha_respuesta ?? mas(d.oferta?.fecha_creacion ?? cierre, p.horas_respuesta * HORA);
  const pago = d.fecha_limite_pago ?? mas(respuesta, p.horas_pago * HORA);
  const entrega = d.entrega?.fecha_entrega ?? d.entrega?.fecha_programada ?? mas(pago, p.dias_max_entrega * DIA);

  let actual = ETAPA_ACTUAL[d.estado];
  if (d.estado === "CANCELADO") {
    // Se marca como cancelada la etapa donde se detuvo la compra.
    actual = !d.fecha_cierre ? 0 : !d.oferta || d.oferta.estado !== "ACEPTADA" ? 2 : 3;
  }
  const estadoDe = (i: number): EtapaCronograma["estado"] =>
    d.estado === "CANCELADO" ? (i < actual ? "hecho" : i === actual ? "cancelado" : "pendiente")
      : i < actual ? "hecho" : i === actual ? "actual" : "pendiente";

  return [
    { clave: "apertura", titulo: "Compra abierta", detalle: "Los socios de la zona se suman con sus unidades.", fecha: iso(d.fecha_creacion), es_plazo: false, estado: estadoDe(0) },
    { clave: "cierre", titulo: "Cierre de la cuota", detalle: `Como máximo ${p.dias_max_abierta} días después de abrir.`, fecha: iso(cierre), es_plazo: !d.fecha_cierre, estado: estadoDe(1) },
    { clave: "respuesta", titulo: "Respuesta del mayorista", detalle: `Tiene ${p.horas_respuesta} h para aceptar; si no, la compra se cancela sin cobrar.`, fecha: iso(respuesta), es_plazo: !d.oferta?.fecha_respuesta, estado: estadoDe(2) },
    { clave: "pago", titulo: "Pago a la cooperativa", detalle: `${p.horas_pago} h para pagar tu parte. Quien no paga pierde su lugar.`, fecha: iso(pago), es_plazo: true, estado: estadoDe(3) },
    { clave: "entrega", titulo: "Entrega", detalle: `El mayorista entrega a más tardar ${p.dias_max_entrega} días después del pago.`, fecha: iso(entrega), es_plazo: !d.entrega, estado: estadoDe(4) },
  ];
}
