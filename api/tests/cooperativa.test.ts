import assert from "node:assert/strict";
import { test } from "node:test";
import { avisoTopeNrus, calcularAporte, cronograma, duracionMaximaDias, rucValido, situacionTributaria } from "../src/domain/cooperativa.ts";
import { motivoBloqueo } from "../src/domain/plataforma.ts";

const PLAZOS = { dias_max_abierta: 7, horas_respuesta: 24, horas_pago: 48, dias_max_entrega: 3 };

test("RUC: valida prefijo, longitud y dígito verificador", () => {
  for (const ruc of ["10456789019", "20619876548", "20512345671"]) assert.ok(rucValido(ruc), ruc);
  for (const ruc of ["10456789012", "30619876548", "2061987654", "2061987654a"]) assert.ok(!rucValido(ruc), ruc);
});

test("régimen: el Nuevo RUS recibe boleta y tiene tope; los demás reciben factura", () => {
  const nrus = situacionTributaria("NRUS", 1, 4000);
  assert.equal(nrus.comprobante_que_recibe, "BOLETA");
  assert.equal(nrus.tope_mensual, 5000);
  assert.equal(nrus.uso_tope_pct, 80);
  const rmt = situacionTributaria("RMT", null, 20000);
  assert.equal(rmt.comprobante_que_recibe, "FACTURA");
  assert.equal(rmt.tope_mensual, null);
});

test("régimen: avisa solo cuando una compra supera el tope del Nuevo RUS", () => {
  assert.equal(avisoTopeNrus("NRUS", 2, 7000, 900), null);
  assert.match(avisoTopeNrus("NRUS", 2, 7500, 900)!, /8,000/);
  assert.equal(avisoTopeNrus("RER", null, 90000, 900), null);
});

test("aporte: 2 % de lo que se paga al mayorista, redondeado a céntimos", () => {
  assert.equal(calcularAporte(1680, 2), 33.6);
  assert.equal(calcularAporte(855.55, 2), 17.11);
});

test("cronograma: compra abierta con todos los plazos por delante", () => {
  const creada = new Date("2026-11-02T15:00:00Z");
  const etapas = cronograma({
    estado: "ABIERTO", fecha_creacion: creada, fecha_limite: "2026-11-04T23:00:00Z", fecha_cierre: null,
    fecha_limite_pago: null, oferta: null, entrega: null,
  }, PLAZOS);
  assert.deepEqual(etapas.map((e) => e.estado), ["actual", "pendiente", "pendiente", "pendiente", "pendiente"]);
  // Cierre + 24 h de respuesta + 48 h de pago + 3 días de entrega.
  assert.equal(etapas[2].fecha, "2026-11-05T23:00:00.000Z");
  assert.equal(etapas[3].fecha, "2026-11-07T23:00:00.000Z");
  assert.equal(etapas[4].fecha, "2026-11-10T23:00:00.000Z");
  assert.equal(duracionMaximaDias(PLAZOS), 13);
});

test("cronograma: compra pagada y una cancelada por falta de respuesta", () => {
  const base = { fecha_creacion: "2026-11-01T15:00:00Z", fecha_limite: "2026-11-02T15:00:00Z", fecha_cierre: "2026-11-02T15:00:00Z" };
  const pagada = cronograma({ ...base, estado: "PAGADO", fecha_limite_pago: "2026-11-05T15:00:00Z",
    oferta: { estado: "ACEPTADA", fecha_creacion: "2026-11-02T16:00:00Z", fecha_respuesta: "2026-11-03T10:00:00Z" },
    entrega: null }, PLAZOS);
  assert.deepEqual(pagada.map((e) => e.estado), ["hecho", "hecho", "hecho", "hecho", "actual"]);
  assert.equal(pagada[2].es_plazo, false);
  const cancelada = cronograma({ ...base, estado: "CANCELADO", fecha_limite_pago: null,
    oferta: { estado: "RECHAZADA", fecha_creacion: "2026-11-02T16:00:00Z", fecha_respuesta: "2026-11-03T16:00:00Z" },
    entrega: null }, PLAZOS);
  assert.deepEqual(cancelada.map((e) => e.estado), ["hecho", "hecho", "cancelado", "pendiente", "pendiente"]);
});

test("plataforma: el modo libre no bloquea a nadie; el estricto separa navegador y app", () => {
  assert.equal(motivoBloqueo("COMERCIANTE", "web", "libre"), null);
  assert.ok(motivoBloqueo("COMERCIANTE", "web", "estricto"));
  assert.ok(motivoBloqueo("MAYORISTA", "web", "estricto"));
  assert.ok(motivoBloqueo("ADMINISTRADOR", "app", "estricto"));
  assert.equal(motivoBloqueo("ADMINISTRADOR", "web", "estricto"), null);
  assert.equal(motivoBloqueo("COMERCIANTE", "app", "estricto"), null);
  assert.equal(motivoBloqueo("COMERCIANTE", null, "estricto"), null);
});
