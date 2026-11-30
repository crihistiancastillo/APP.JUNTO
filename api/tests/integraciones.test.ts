/**
 * Integraciones externas sin red: un servicio de ML simulado (HTTP local) y la pasarela Culqi
 * con fetch reemplazado. Comprueba qué se envía y cómo se interpreta cada respuesta.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const dir = mkdtempSync(path.join(tmpdir(), "junto-integraciones-"));
process.env.EMBEDDED_DB_DIR = path.join(dir, "db");
process.env.DATABASE_URL = "";
process.env.SESSION_SECRET = "secreto-de-prueba";
const CLAVE_ML = "clave-interna-de-prueba-2026";
process.env.ML_INTERNAL_KEY = CLAVE_ML;

const ADMIN = "gerencia.cooperativajunto@gmail.com", ROSA = "zahid.paredes@gmail.com";
const PASSWORD = "clave-de-prueba-2026";
const ZONA_ROSA = "11111111-0000-0000-0000-000000000001";
const PRODUCTO = "eeeeeeee-0000-0000-0000-000000000001";

// ---------- Servicio de ML simulado --------------------------------------------
type Llamada = { ruta: string; clave: string | undefined; cuerpo: any };
const llamadas: Llamada[] = [];
let modoSemanal: "ok" | "vacio" | "error" = "ok";

function proximoLunes(semanas = 1) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7) + 7 * (semanas - 1));
  return d.toISOString().slice(0, 10);
}

const servidorMl = createServer(async (req, res) => {
  let datos = "";
  for await (const c of req) datos += c;
  const cuerpo = datos ? JSON.parse(datos) : null;
  llamadas.push({ ruta: req.url ?? "", clave: req.headers["x-internal-key"] as string | undefined, cuerpo });
  const enviar = (status: number, obj: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  if (req.headers["x-internal-key"] !== CLAVE_ML) return enviar(401, { detail: "Clave interna inválida" });

  switch (req.url) {
    case "/demanda/semanal": {
      if (modoSemanal === "error") return enviar(503, { detail: "Falta el modelo exportado" });
      const skus = [...new Set<string>(cuerpo.historial.map((f: any) => f.id_producto))];
      return enviar(200, {
        modelo: "apf3-prueba", algoritmo: "prueba", entrenado_hasta: "2026-11-09",
        metricas: { "WAPE_%": 20 }, linea_base: { "WAPE_%": 35 },
        predicciones: modoSemanal === "vacio" ? [] : skus.map((s) => ({
          id_producto: s, semana: cuerpo.semana, cantidad_estimada: 100, rango: [80, 120], descuento_esperado_pct: 5, promedio_4_semanas: 90,
        })),
      });
    }
    case "/series/predecir": {
      const historial: any[] = cuerpo.historial;
      const series: string[] = cuerpo.series ?? [...new Set(historial.map((f) => f.serie))].slice(0, 3);
      if (!series.length) series.push(ZONA_ROSA);
      return enviar(200, {
        modelo: "series-prueba", confianza: 0.7,
        predicciones: series.map((s) => ({
          serie: s, producto_id: historial.find((f) => f.serie === s)?.producto_id ?? PRODUCTO,
          periodo: proximoLunes(), cantidad_estimada: 12, confianza: 0.7,
        })),
      });
    }
    case "/precios/recomendar":
      return enviar(200, {
        modelo: "precios-prueba",
        recomendaciones: cuerpo.productos.map((p: any) => ({ producto_id: p.producto_id, recargo_pct: 25, confianza: 0.6, fuente: "ventas", observaciones: 12 })),
      });
    case "/montos/proyectar":
      return enviar(200, {
        modelo: "montos-prueba", confianza: 0.75,
        proyeccion: Array.from({ length: cuerpo.horizonte_semanas }, (_, i) => ({ semana: proximoLunes(i + 1), monto: 1000 })),
      });
    case "/pedidos/agrupar":
      return enviar(200, { grupos: [] });
  }
  enviar(404, { detail: "Ruta desconocida" });
});

// ---------- API -----------------------------------------------------------------
let api: Server, base: string, cerrar: () => Promise<void>;
const tokens: Record<string, string> = {};
let db: typeof import("../src/db.ts");

async function pedir(ruta: string, opts: { como?: string; method?: string; body?: unknown; cliente?: "web" | "app" } = {}) {
  const token = opts.como ? tokens[opts.como] : undefined;
  const r = await fetch(base + ruta, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.cliente ? { "X-Junto-Cliente": opts.cliente } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null) as any };
}

before(async () => {
  await new Promise<void>((ok) => servidorMl.listen(0, "127.0.0.1", ok));
  process.env.ML_URL = `http://127.0.0.1:${(servidorMl.address() as any).port}`;
  const { migrar } = await import("../src/migrate.ts");
  const { crearApp } = await import("../src/app.ts");
  const { hashPassword } = await import("../src/auth/session.ts");
  db = await import("../src/db.ts");
  await migrar();
  await db.query("UPDATE usuario SET password_hash = $1", [await hashPassword(PASSWORD)]);
  api = crearApp().listen(0);
  base = `http://127.0.0.1:${(api.address() as any).port}/api`;
  tokens[ADMIN] = (await pedir("/auth/login", { body: { email: ADMIN, password: PASSWORD }, cliente: "web" })).json.token;
  tokens[ROSA] = (await pedir("/auth/login", { body: { email: ROSA, password: PASSWORD }, cliente: "app" })).json.token;
  cerrar = async () => { api.close(); servidorMl.close(); await db.pool.end(); };
});

after(async () => {
  await cerrar();
  rmSync(dir, { recursive: true, force: true });
});

test("APF3: guarda la demanda prevista por zona con confianza = 1 − WAPE", async () => {
  const { prediccionesApf3 } = await import("../src/services/ml.ts");
  modoSemanal = "ok";
  const r = await prediccionesApf3();
  assert.equal(r.modelo, "apf3-prueba");
  assert.equal(r.confianza, 0.8);
  assert.match(r.semana, /^\d{4}-\d{2}-\d{2}$/);

  const enviada = llamadas.findLast((l) => l.ruta === "/demanda/semanal")!;
  assert.equal(enviada.clave, CLAVE_ML, "la API se identifica con la clave interna");
  assert.ok(enviada.cuerpo.precios.length > 0, "envía los precios reales del SISAP");
  assert.ok(enviada.cuerpo.historial.every((f: any) => !("producto_id" in f)), "solo viaja el SKU, no el id interno");

  const guardadas = await db.query("SELECT confianza FROM prediccion_demanda WHERE modelo_version = 'apf3-prueba'");
  assert.equal(guardadas.length, r.guardadas);
  for (const g of guardadas) assert.equal(Number(g.confianza), 0.8);
});

test("Demanda: si el modelo de APF3 falla o no tiene historial, usa el pronóstico por zona", async () => {
  const { prediccionesDemandaZona } = await import("../src/services/ml.ts");
  for (const modo of ["error", "vacio"] as const) {
    modoSemanal = modo;
    const r = await prediccionesDemandaZona(ZONA_ROSA);
    assert.equal(r.modelo, "series-prueba", modo);
    assert.equal(r.confianza, 0.7);
    assert.ok(r.guardadas >= 1);
    const pedido = llamadas.findLast((l) => l.ruta === "/series/predecir")!;
    assert.deepEqual(pedido.cuerpo.series, [ZONA_ROSA], "pide solo la zona solicitada");
  }
  const fila = await db.one("SELECT count(*)::int AS n FROM prediccion_demanda WHERE zona_id = $1 AND modelo_version = 'series-prueba'", [ZONA_ROSA]);
  assert.ok(fila.n >= 1);
  modoSemanal = "ok";
});

test("Gerencia: recalcular la demanda y proyectar los montos con el ML", async () => {
  const entrenar = await pedir("/admin/ml/entrenar", { como: ADMIN, method: "POST", cliente: "web" });
  assert.equal(entrenar.status, 200);
  assert.equal(entrenar.json.modelo, "apf3-prueba");

  const panel = await pedir("/admin/panel", { como: ADMIN, cliente: "web" });
  assert.equal(panel.status, 200);
  assert.equal(panel.json.proyeccion.modelo, "montos-prueba");
  assert.equal(panel.json.proyeccion.confianza, 0.75);
  assert.equal(panel.json.proyeccion.monto % 1000, 0, "suma las semanas del mes siguiente");
  assert.ok(panel.json.modelo_demanda, "muestra el modelo de la última predicción");

  const socio = await pedir("/admin/ml/entrenar", { como: ROSA, method: "POST", cliente: "app" });
  assert.equal(socio.status, 403);
});

test("Socio: precios sugeridos y compra sugerida salen del modelo cuando responde", async () => {
  const precios = await pedir("/comerciante/recomendaciones", { como: ROSA, cliente: "app" });
  assert.equal(precios.status, 200);
  assert.ok(precios.json.length > 0);
  for (const p of precios.json) {
    assert.equal(p.modelo, "precios-prueba");
    assert.equal(p.recargo_pct, 25);
    assert.equal(p.fuente, "ventas");
  }

  const sugerencias = await pedir("/comerciante/sugerencias", { como: ROSA, cliente: "app" });
  assert.equal(sugerencias.status, 200);
  assert.equal(sugerencias.json.modelo, "series-prueba");
  assert.equal(sugerencias.json.confianza, 0.7);
  const pedido = llamadas.findLast((l) => l.ruta === "/series/predecir")!;
  assert.equal(pedido.cuerpo.series.length, 1, "el modelo responde solo lo de este socio");

  const demanda = await pedir("/demanda/sugerida", { como: ROSA, cliente: "app" });
  assert.equal(demanda.status, 200);
  assert.ok(Array.isArray(demanda.json));
});

test("Culqi: cobra en céntimos con la clave secreta y traduce cada respuesta", async () => {
  const { CulqiAdapter } = await import("../src/payments/gateway.ts");
  assert.throws(() => new CulqiAdapter(""), /CULQI_SECRET_KEY/);

  const original = globalThis.fetch;
  const vistos: { url: string; init: RequestInit }[] = [];
  let respuesta: { status: number; texto: string } = { status: 200, texto: "{}" };
  const responder = (status: number, cuerpo: unknown) => { respuesta = { status, texto: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo) }; };
  globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
    vistos.push({ url: String(url), init });
    return new Response(respuesta.texto, { status: respuesta.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    const culqi = new CulqiAdapter("sk_test_prueba");
    const cargo = { montoSoles: 12.5, token: "tkn_test_1", email: "rosa@ejemplo.pe", descripcion: "Compra grupal ".repeat(10) };

    responder(201, { id: "chr_1", outcome: { user_message: "Su compra ha sido exitosa." } });
    assert.deepEqual(await culqi.crearCargo(cargo), { aprobado: true, idTransaccion: "chr_1", mensaje: "Su compra ha sido exitosa." });
    const enviado = JSON.parse(String(vistos[0].init.body));
    assert.equal(vistos[0].url, "https://api.culqi.com/v2/charges");
    assert.equal((vistos[0].init.headers as Record<string, string>).Authorization, "Bearer sk_test_prueba");
    assert.equal(enviado.amount, 1250);
    assert.equal(enviado.currency_code, "PEN");
    assert.equal(enviado.source_id, "tkn_test_1");
    assert.equal(enviado.description.length, 80);

    responder(201, { id: "chr_2" });
    assert.equal((await culqi.crearCargo(cargo)).mensaje, "Pago aprobado.");
    responder(402, { user_message: "Fondos insuficientes." });
    assert.deepEqual(await culqi.crearCargo(cargo), { aprobado: false, idTransaccion: null, mensaje: "Fondos insuficientes." });
    responder(502, "<html>Bad gateway</html>");
    assert.equal((await culqi.crearCargo(cargo)).mensaje, "No se pudo procesar el pago.");

    responder(200, { capture: true, total_refunded: 0 });
    assert.equal(await culqi.consultarEstado("chr_1"), "APROBADO");
    assert.equal(vistos.at(-1)!.url, "https://api.culqi.com/v2/charges/chr_1");
    responder(200, { capture: false, total_refunded: 0 });
    assert.equal(await culqi.consultarEstado("chr_1"), "PENDIENTE");
    responder(200, { capture: true, total_refunded: 1250 });
    assert.equal(await culqi.consultarEstado("chr_1"), "REEMBOLSADO");
    responder(404, {});
    assert.equal(await culqi.consultarEstado("chr_x"), "PENDIENTE");

    responder(201, { id: "ref_1" });
    assert.equal(await culqi.reembolsar("chr_1", 12.5), true);
    const reembolso = JSON.parse(String(vistos.at(-1)!.init.body));
    assert.deepEqual(reembolso, { charge_id: "chr_1", amount: 1250, reason: "solicitud_comprador" });
    responder(400, { user_message: "Ya fue reembolsado." });
    assert.equal(await culqi.reembolsar("chr_1", 12.5), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("Pasarela simulada y medios de pago según la pasarela configurada", async () => {
  const { FakeGateway, mediosDePago } = await import("../src/payments/gateway.ts");
  const { config } = await import("../src/config.ts");
  const fake = new FakeGateway();
  const ok = await fake.crearCargo({ montoSoles: 10, token: "tok_visa", email: "x@ejemplo.pe", descripcion: "x" });
  assert.ok(ok.aprobado && ok.idTransaccion);
  assert.equal(await fake.consultarEstado(ok.idTransaccion!), "APROBADO");
  assert.equal(await fake.reembolsar(ok.idTransaccion!), true);
  assert.equal(await fake.consultarEstado(ok.idTransaccion!), "REEMBOLSADO");
  assert.equal(await fake.consultarEstado("desconocida"), "PENDIENTE");
  assert.equal((await fake.crearCargo({ montoSoles: 10, token: "tok_rechazo", email: "", descripcion: "" })).aprobado, false);
  assert.equal((await fake.crearCargo({ montoSoles: 10, token: "trf_rechazo", email: "", descripcion: "" })).aprobado, false);

  const c = config as { paymentGateway: string; cuentaCooperativa: unknown };
  const antes = { pasarela: c.paymentGateway, cuenta: c.cuentaCooperativa };
  try {
    c.cuentaCooperativa = null;
    assert.deepEqual(mediosDePago(), ["YAPE", "PLIN", "TARJETA"], "sin cuenta de la cooperativa no hay transferencia");
    c.cuentaCooperativa = { banco: "BCP", cuenta: "191-0000000-0-00" };
    assert.ok(mediosDePago().includes("TRANSFERENCIA"));
    c.paymentGateway = "culqi";
    assert.deepEqual(mediosDePago(), ["YAPE", "TARJETA"], "con dinero real solo lo que Culqi procesa");
  } finally {
    c.paymentGateway = antes.pasarela;
    c.cuentaCooperativa = antes.cuenta;
  }
});

test("APF3: sin precios reales cargados no se llama al modelo", async () => {
  const { prediccionesApf3 } = await import("../src/services/ml.ts");
  const antes = llamadas.length;
  await db.query("DELETE FROM precio_mercado");
  await assert.rejects(prediccionesApf3(), /precios reales/);
  assert.equal(llamadas.filter((l) => l.ruta === "/demanda/semanal").length, llamadas.slice(0, antes).filter((l) => l.ruta === "/demanda/semanal").length);
});
