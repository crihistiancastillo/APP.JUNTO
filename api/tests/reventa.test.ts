import assert from "node:assert/strict";
import { test } from "node:test";
import { calcularReventa, recargoPorRegla } from "../src/domain/reventa.ts";

test("ejemplo del docente: una caja de 24 comprada a S/ 200", () => {
  const r = calcularReventa(200, 24, 30);
  assert.equal(r.costo_unidad, 8.33);
  assert.equal(r.precio_venta_unidad, 10.9); // 8.33 × 1.30 = 10.83, redondeado hacia arriba
  assert.equal(r.ingreso_paquete, 261.6);
  assert.equal(r.ganancia_paquete, 61.6);
});

test("el redondeo nunca deja el precio por debajo del recargo", () => {
  for (const [costo, unidades, recargo] of [[95, 50, 50], [230, 12, 28], [96, 24, 25], [78, 25, 33]]) {
    const r = calcularReventa(costo, unidades, recargo);
    assert.ok(r.precio_venta_unidad >= (costo / unidades) * (1 + recargo / 100) - 0.01);
    assert.ok(r.ganancia_paquete > 0);
  }
});

test("una categoría desconocida usa el recargo general", () => {
  assert.equal(recargoPorRegla("Ferretería"), 30);
  assert.equal(recargoPorRegla("Frutas y verduras"), 50);
});
