/** Configuración de producción: la API no arranca con valores por defecto inseguros. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { problemasDeProduccion } from "../src/config.ts";
import { detectarTipoImagen, esUrlSegura, RUTA_FOTO_INTERNA, rutaFotoProducto } from "../src/domain/imagen.ts";

const segura = {
  NODE_ENV: "production", SESSION_SECRET: "s".repeat(48), ML_INTERNAL_KEY: "k".repeat(40), CORS_ORIGINS: "https://junto-panel.onrender.com",
  ADMIN_PASSWORD: "Una-clave-larga-2026",
};

test("producción: con todo definido arranca; en desarrollo no exige nada", () => {
  assert.deepEqual(problemasDeProduccion(segura), []);
  assert.deepEqual(problemasDeProduccion({}), []);
  assert.deepEqual(problemasDeProduccion({ NODE_ENV: "development" }), []);
});

test("producción: exige clave de sesión, clave del ML propia y orígenes del panel", () => {
  const faltan = (cambio: Record<string, string | undefined>) => problemasDeProduccion({ ...segura, ...cambio }).join(" ");
  assert.match(faltan({ SESSION_SECRET: undefined }), /SESSION_SECRET/);
  assert.match(faltan({ SESSION_SECRET: "corta" }), /SESSION_SECRET/);
  assert.match(faltan({ ML_INTERNAL_KEY: "dev-internal-key" }), /ML_INTERNAL_KEY/, "la clave de desarrollo es pública");
  assert.match(faltan({ ML_INTERNAL_KEY: undefined }), /ML_INTERNAL_KEY/);
  assert.match(faltan({ CORS_ORIGINS: " " }), /CORS_ORIGINS/);
});

test("producción: la gerencia necesita su propia contraseña, con o sin cuentas demo", () => {
  for (const demo of ["true", "false", undefined]) {
    assert.match(problemasDeProduccion({ ...segura, DEMO_CREDENCIALES: demo, ADMIN_PASSWORD: undefined }).join(" "), /ADMIN_PASSWORD/, String(demo));
    assert.match(problemasDeProduccion({ ...segura, DEMO_CREDENCIALES: demo, ADMIN_PASSWORD: "corta" }).join(" "), /ADMIN_PASSWORD/, String(demo));
    assert.deepEqual(problemasDeProduccion({ ...segura, DEMO_CREDENCIALES: demo }), [], String(demo));
  }
});

test("fotos: se reconocen por su firma, no por lo que dice el cliente", () => {
  assert.equal(detectarTipoImagen(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(detectarTipoImagen(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(detectarTipoImagen(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(detectarTipoImagen(new TextEncoder().encode("<svg onload=alert(1)>")), null);
  assert.equal(detectarTipoImagen(new Uint8Array()), null);
});

test("fotos: enlaces solo https y rutas internas con formato exacto", () => {
  assert.ok(esUrlSegura("https://images.unsplash.com/photo-1?w=900"));
  for (const u of ["http://ejemplo.com/a.png", "javascript:alert(1)", "data:image/png;base64,AAAA", "no es url", "//ejemplo.com/a.png"]) {
    assert.equal(esUrlSegura(u), false, u);
  }
  const id = "eeeeeeee-0000-0000-0000-000000000004";
  assert.ok(RUTA_FOTO_INTERNA.test(rutaFotoProducto(id, 1794891734624)));
  assert.equal(RUTA_FOTO_INTERNA.test(`/api/productos/${id}/foto?v=1&x=<script>`), false);
  assert.equal(RUTA_FOTO_INTERNA.test(`/api/productos/../admin/foto?v=1`), false);
});
