/**
 * La app repite algunos cálculos y validaciones de la API para responder al instante
 * (mobile/src/logic). Estas pruebas cubren esa lógica y comprueban que nunca se aparte de la API.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as app from "../../mobile/src/logic/reventa.ts";
import * as appCuentas from "../../mobile/src/logic/cuentas.ts";
import { normalizarCelular, problemaPassword } from "../src/domain/cuentas.ts";
import { rucValido } from "../src/domain/cooperativa.ts";
import { calcularReventa, margenPorMayor } from "../src/domain/reventa.ts";

/** Generador pseudoaleatorio con semilla: las pruebas recorren muchos casos y siempre los mismos. */
function azar(semilla: number) {
  return () => ((semilla = (semilla * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
}

test("reventa: el socio paga el aporte del 2 % sobre el monto de compra y el precio lo cubre", () => {
  // Saco de arroz de 50 kg comprado a S/ 152.40, aporte 2 %, recargo 28 %.
  const r = app.calcularReventa(152.4, 50, 28, 2);
  assert.equal(r.monto_compra, 152.4);
  assert.equal(r.aporte_paquete, 3.05);
  assert.equal(r.costo_real_paquete, 155.45);
  assert.equal(r.costo_unidad, 3.11);
  assert.equal(r.precio_venta_unidad, 4, "redondea hacia arriba a 10 céntimos");
  assert.equal(r.ingreso_paquete, 200);
  assert.equal(r.ganancia_paquete, 44.55);
  assert.ok(r.ganancia_unidad > 0);
  assert.equal(r.margen_mayor_pct, 9, "por mayor: un tercio del recargo");
  assert.equal(r.precio_venta_paquete, 169.5);
  assert.equal(r.ganancia_paquete_mayor, 14.05);

  const sinAporte = app.calcularReventa(152.4, 50, 28);
  assert.equal(sinAporte.aporte_paquete, 0);
  assert.equal(sinAporte.costo_real_paquete, 152.4);
  assert.equal(app.calcularReventa(152.4, 50, 28, 2, 12).margen_mayor_pct, 12, "la directiva puede fijar su margen por mayor");
});

test("reventa: el margen por mayor nunca baja de 5 %", () => {
  assert.equal(app.margenPorMayor(0), 5);
  assert.equal(app.margenPorMayor(12), 5);
  assert.equal(app.margenPorMayor(30), 10);
  assert.equal(app.margenPorMayor(50), 17);
});

test("reventa: la app calcula exactamente lo mismo que la API", () => {
  const r = azar(2026);
  for (let i = 0; i < 2_000; i++) {
    const monto = Math.round((0.5 + r() * 1_500) * 100) / 100;
    const unidades = 1 + Math.floor(r() * 60);
    const recargo = Math.round(r() * 80);
    const aporte = [0, 1, 2, 2.5, 5][Math.floor(r() * 5)];
    const mayor = r() < 0.3 ? Math.round(r() * 30) : undefined;
    assert.deepEqual(app.calcularReventa(monto, unidades, recargo, aporte, mayor), calcularReventa(monto, unidades, recargo, aporte, mayor),
      `monto ${monto}, ${unidades} u., recargo ${recargo}, aporte ${aporte}, mayor ${mayor}`);
    assert.equal(app.margenPorMayor(recargo), margenPorMayor(recargo));
  }
});

test("reventa: plural y artículo del empaque", () => {
  assert.equal(app.plural(1, "botella"), "botella");
  assert.equal(app.plural(3, "botella"), "botellas");
  assert.equal(app.plural(3, "unidad"), "unidades");
  assert.equal(app.plural(3, "kg"), "kg");
  assert.equal(app.plural(2, "L"), "L");
  assert.equal(app.empaque("saco 50 kg"), "saco");
  assert.equal(app.empaque("caja"), "caja");
  assert.equal(app.delEmpaque("saco"), "del saco");
  assert.equal(app.delEmpaque("caja"), "de la caja");
  assert.equal(app.elEmpaque("jaba"), "la jaba");
  assert.equal(app.elEmpaque("paquete"), "el paquete");
});

test("registro: correo, RUC y celular se validan igual que en la API", () => {
  for (const ok of ["rosa.mendoza@gmail.com", " luis@hotmail.com ", "ventas@empresa.com.pe"]) assert.ok(appCuentas.emailValido(ok), ok);
  for (const malo of ["rosa", "rosa@", "rosa@gmail", "rosa @gmail.com", "@gmail.com", "rosa@gmail.c"]) assert.equal(appCuentas.emailValido(malo), false, malo);

  assert.ok(appCuentas.rucValido("20512345671"), "RUC de la demo");
  for (const malo of ["20512345670", "30512345671", "2051234567", "205123456711", "abcdefghijk", ""]) assert.equal(appCuentas.rucValido(malo), false, malo);
  const r = azar(51);
  for (let i = 0; i < 5_000; i++) {
    const ruc = ["10", "15", "17", "20", "30"][Math.floor(r() * 5)] + String(Math.floor(r() * 1e9)).padStart(9, "0");
    assert.equal(appCuentas.rucValido(ruc), rucValido(ruc), ruc);
  }

  for (const [entrada, esperado] of [
    ["987654321", "+51 987 654 321"], ["+51 987 654 321", "+51 987 654 321"], ["51987654321", "+51 987 654 321"],
    ["987-654-321", "+51 987 654 321"], ["887654321", null], ["98765432", null], ["", null],
  ] as const) {
    assert.equal(appCuentas.normalizarCelular(entrada), esperado, entrada);
    assert.equal(appCuentas.normalizarCelular(entrada), normalizarCelular(entrada), entrada);
  }
});

test("contraseña: la app muestra cada regla y nunca rechaza lo que la API acepta", () => {
  const email = "zahid.paredes@gmail.com";
  const reglas = (p: string) => appCuentas.reglasPassword(p, email).map((x) => x.ok);
  assert.deepEqual(reglas(""), [false, false, true]);
  assert.deepEqual(reglas("solotexto"), [true, false, true]);
  assert.deepEqual(reglas("Bodega2026"), [true, true, true]);
  assert.deepEqual(reglas("zahid.paredes1"), [true, true, false], "no puede contener el correo");
  assert.deepEqual(appCuentas.reglasPassword("Ñandú2026").map((x) => x.ok), [true, true, true], "acepta letras con tilde");

  for (const p of ["Bodega2026", "mercado99", "Ñandú2026", "corta1", "solotexto", "12345678", "zahid.paredes1", "Clave-Segura-2026", "junto2026"]) {
    const api = problemaPassword(p, email) === null;
    if (api) assert.ok(appCuentas.passwordValida(p, email), `la API acepta «${p}»`);
    if (!appCuentas.passwordValida(p, email)) assert.equal(api, false, `la app rechaza «${p}»`);
  }
});

test("contraseña: barra de fuerza de 0 a 3", () => {
  assert.equal(appCuentas.fuerzaPassword(""), 0);
  assert.equal(appCuentas.fuerzaPassword("abc"), 1);
  assert.equal(appCuentas.fuerzaPassword("solotexto"), 1);
  assert.equal(appCuentas.fuerzaPassword("bodega2026"), 2);
  assert.equal(appCuentas.fuerzaPassword("Bodega2026"), 2, "con 10 caracteres aún no es fuerte");
  assert.equal(appCuentas.fuerzaPassword("Bodega-Zahid-2026"), 3);
});
