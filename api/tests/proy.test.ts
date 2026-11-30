/**
 * PROY: el modelo integrado en el flujo de la directiva, con degradación controlada, registro de cada
 * predicción, captura de compras reales y derechos ARCO. El servicio de ML se simula con un servidor local.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const dir = mkdtempSync(path.join(tmpdir(), "junto-proy-"));
process.env.EMBEDDED_DB_DIR = path.join(dir, "db");
process.env.DATABASE_URL = "";
process.env.SESSION_SECRET = "secreto-de-prueba";
const CLAVE_ML = "clave-interna-de-prueba-2026";
process.env.ML_INTERNAL_KEY = CLAVE_ML;

const ADMIN = "gerencia.cooperativajunto@gmail.com", DIRECTIVA = "geremy.gutarra@gmail.com", SOCIO = "zahid.paredes@gmail.com";
const PASSWORD = "clave-de-prueba-2026";
const ARROZ = "eeeeeeee-0000-0000-0000-000000000005", AZUCAR = "eeeeeeee-0000-0000-0000-000000000006";

// ---------- Servicio de ML simulado ---------------------------------------------
type Modo = "abrir" | "riesgo_alto" | "fuera_de_rango" | "lento" | "sin_modelo" | "historial_corto";
let modo: Modo = "abrir";
const recibidos: any[] = [];

const servidorMl = createServer(async (req, res) => {
  let datos = "";
  for await (const c of req) datos += c;
  const cuerpo = datos ? JSON.parse(datos) : null;
  const enviar = (status: number, obj: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
  if (req.headers["x-internal-key"] !== CLAVE_ML) return enviar(401, { detail: "Clave interna inválida" });
  if (req.url === "/demanda/modelo") {
    return enviar(200, { version: "proy-demanda-2.0+abc123def456", sha256: "abc123def456", fecha: "2026-11-28", algoritmo: "Ridge", entrenado_hasta: "2026-11-02",
                         umbral_por_defecto: 0.95, metricas: { MAE: 4.19 }, linea_base: { promedio_4_MAE: 4.9 }, esquema: { entrada: {} } });
  }
  if (req.url === "/demanda/evaluar-meta") {
    recibidos.push(cuerpo);
    if (modo === "lento") await new Promise((r) => setTimeout(r, 1500));
    if (modo === "sin_modelo") return enviar(503, { detail: "Falta el modelo del PROY" });
    if (modo === "historial_corto") return enviar(422, { detail: "se necesitan 8 semanas" });
    const p = modo === "riesgo_alto" ? 0.3 : 0.97;
    return enviar(200, {
      modelo: "proy-demanda-2.0+abc123def456", sha256: "abc123def456", algoritmo: "Ridge", umbral: cuerpo.umbral ?? 0.95,
      id_producto: cuerpo.id_producto, semana: cuerpo.semana, meta: cuerpo.meta, parte_zona: cuerpo.parte,
      mercado: { cantidad_estimada: 40, rango: [30, 50], promedio_4_semanas: 38 }, zona: { cantidad_estimada: 20, rango: [15, 25] },
      prob_exito: p, prob_meta: 0.6, tramos: [{ cantidad_minima: 20, descuento_pct: 6, probabilidad: p }], descuento_esperado_pct: 5.8,
      decision: modo === "fuera_de_rango" ? "ESCALAR" : p >= (cuerpo.umbral ?? 0.95) ? "ABRIR" : "AJUSTAR",
      fuera_de_rango: modo === "fuera_de_rango", motivos_fuera_de_rango: modo === "fuera_de_rango" ? ["precio_rel = 3.10 fuera de lo visto al entrenar (0.70 a 1.40)"] : [],
    });
  }
  if (req.url === "/series/predecir") return enviar(200, { modelo: "series-prueba", confianza: 0.7, predicciones: [] });
  enviar(404, { detail: "Ruta desconocida" });
});

// ---------- API -----------------------------------------------------------------
let api: Server, base: string;
const tokens: Record<string, string> = {};
let db: typeof import("../src/db.ts");

async function pedir(ruta: string, opts: { como?: string; method?: string; body?: unknown } = {}) {
  const token = opts.como ? tokens[opts.como] : undefined;
  const r = await fetch(base + ruta, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}),
               "X-Junto-Cliente": opts.como === ADMIN ? "web" : "app" },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const texto = await r.text();
  let json: any = null;
  try { json = JSON.parse(texto); } catch { /* CSV */ }
  return { status: r.status, json, texto };
}

const evaluar = (meta: unknown, producto_id: unknown = ARROZ, como = DIRECTIVA) => pedir("/demanda/evaluar", { como, body: { producto_id, meta } });
const config = (body: unknown) => pedir("/admin/modelo/config", { como: ADMIN, method: "PATCH", body });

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
  for (const email of [ADMIN, DIRECTIVA, SOCIO]) {
    const r = await fetch(base + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Junto-Cliente": email === ADMIN ? "web" : "app" },
                                                    body: JSON.stringify({ email, password: PASSWORD }) });
    tokens[email] = (await r.json()).token;
  }
});

after(async () => {
  api.close();
  servidorMl.close();
  await db.pool.end();
  rmSync(dir, { recursive: true, force: true });
});

test("flujo principal: la directiva evalúa la meta, el modelo responde y queda registrado", async () => {
  modo = "abrir";
  const r = await evaluar(25);
  assert.equal(r.status, 200);
  const e = r.json;
  assert.equal(e.fuente, "modelo");
  assert.equal(e.decision, "ABRIR");
  assert.equal(e.nivel, "verde");
  assert.equal(e.requiere_confirmacion, false);
  assert.equal(e.prob_exito, 0.97);
  assert.match(e.explicacion.titulo, /abre la compra/i);
  assert.match(e.explicacion.significado, /97 %/);
  assert.match(e.aviso_ia, /decisión final es de la directiva/);

  const enviado = recibidos.at(-1);
  assert.equal(enviado.id_producto, "ARR-SUP-50", "viaja el SKU, no el id interno");
  assert.equal(enviado.meta, 25);
  assert.ok(enviado.parte > 0 && enviado.parte <= 1, "fracción de la zona entre 0 y 1");
  assert.ok(enviado.historial.length > 0 && enviado.historial.every((h: any) => h.id_producto === "ARR-SUP-50"), "solo el historial del producto");
  assert.ok(enviado.precios.length > 0 && enviado.precios.every((p: any) => p.id_producto === "ARR-SUP-50"), "precios reales del SISAP");

  const log = await db.one("SELECT * FROM prediccion_log WHERE id = $1", [e.id]);
  assert.equal(log.tipo, "EVALUAR_META");
  assert.equal(log.fuente, "modelo");
  assert.equal(log.modelo_version, "proy-demanda-2.0+abc123def456");
  assert.equal(Number(log.probabilidad), 0.97);
  assert.equal(log.decision, "ABRIR");
  assert.equal(log.entrada.meta, 25, "la entrada completa queda guardada");
  assert.equal(log.salida.respuesta_modelo.prob_exito, 0.97, "y la salida del modelo también");
  assert.ok(log.fecha);
});

test("entradas inválidas se rechazan con un mensaje claro", async () => {
  for (const [meta, producto, mensaje] of [["abc", ARROZ, /número/], [0, ARROZ, /al menos 1/], [2.5, ARROZ, /entero/], [200000, ARROZ, /100,000/],
                                           [10, "no-es-un-id", /producto/], [10, null, /producto/]] as const) {
    const r = await evaluar(meta, producto);
    assert.equal(r.status, 400, String(meta));
    assert.match(r.json.error, mensaje);
  }
  assert.equal((await evaluar(10, "eeeeeeee-0000-0000-0000-0000000000ff")).status, 400, "producto inexistente");
  assert.equal((await evaluar(10, ARROZ, SOCIO)).status, 403, "un socio que no es directiva no evalúa");
});

test("degradación: si el modelo tarda más que el límite, se usa la regla de respaldo y se dice en pantalla", async () => {
  assert.equal((await config({ timeout_ms: 500 })).status, 200);
  modo = "lento";
  const r = await evaluar(25);
  assert.equal(r.status, 200);
  assert.equal(r.json.fuente, "respaldo");
  assert.equal(r.json.nivel, "gris");
  assert.equal(r.json.prob_exito, null, "sin probabilidad: no se inventa");
  assert.match(r.json.motivo_respaldo, /no respondió en 0\.5 s/);
  assert.match(r.json.explicacion.titulo, /Modo respaldo/);
  assert.ok(r.json.mercado.promedio_4_semanas >= 0);
  const log = await db.one("SELECT fuente, motivo_respaldo, modelo_version FROM prediccion_log WHERE id = $1", [r.json.id]);
  assert.equal(log.fuente, "respaldo");
  assert.equal(log.modelo_version, "regla-promedio-4-semanas");
  await config({ timeout_ms: 4000 });
});

test("degradación: servicio sin modelo, historial corto y caída simulada por la gerencia", async () => {
  modo = "sin_modelo";
  assert.match((await evaluar(25)).json.motivo_respaldo, /no tiene cargado el modelo/);
  modo = "historial_corto";
  assert.match((await evaluar(25)).json.motivo_respaldo, /8 semanas/);
  modo = "abrir";
  assert.equal((await config({ forzar_respaldo: true })).json.forzar_respaldo, true);
  const antes = recibidos.length;
  const r = await evaluar(25);
  assert.equal(r.json.fuente, "respaldo");
  assert.match(r.json.motivo_respaldo, /gerencia activó el modo respaldo/);
  assert.equal(recibidos.length, antes, "ni siquiera se llama al modelo");
  await config({ forzar_respaldo: false });
  assert.equal((await evaluar(25)).json.fuente, "modelo");
});

test("umbral configurable: la gerencia lo cambia y viaja al modelo; valores fuera de rango se rechazan", async () => {
  modo = "abrir";
  assert.equal((await config({ umbral: 1.5 })).status, 400);
  assert.equal((await config({ timeout_ms: 10 })).status, 400);
  assert.equal((await config({})).status, 400);
  assert.equal((await pedir("/admin/modelo/config", { como: DIRECTIVA, method: "PATCH", body: { umbral: 0.8 } })).status, 403);
  assert.equal((await config({ umbral: 0.8 })).json.umbral, 0.8);
  await evaluar(25);
  assert.equal(recibidos.at(-1).umbral, 0.8);
  await config({ umbral: null });
  await evaluar(25);
  assert.equal(recibidos.at(-1).umbral, undefined, "sin umbral propio, vale el del modelo");
});

test("riesgo alto: publicar exige confirmación de la directiva (supervisión humana) y la compra queda enlazada", async () => {
  modo = "riesgo_alto";
  const ev = (await evaluar(30, AZUCAR)).json;
  assert.equal(ev.decision, "AJUSTAR");
  assert.equal(ev.nivel, "rojo");
  assert.equal(ev.requiere_confirmacion, true);
  assert.match(ev.explicacion.accion, /Amplía el plazo/);
  const compra = { producto_id: AZUCAR, meta_unidades: 30, fecha_limite: new Date(Date.now() + 86_400_000).toISOString(), prediccion_id: ev.id };
  const sin = await pedir("/pedidos-grupales", { como: DIRECTIVA, body: compra });
  assert.equal(sin.status, 409);
  assert.equal(sin.json.codigo, "CONFIRMAR_RIESGO");
  assert.equal((await pedir("/pedidos-grupales", { como: DIRECTIVA, body: { ...compra, meta_unidades: 31 } })).status, 400, "otra meta: hay que reevaluar");
  assert.equal((await pedir("/pedidos-grupales", { como: DIRECTIVA, body: { ...compra, producto_id: ARROZ } })).status, 400, "otro producto");
  const con = await pedir("/pedidos-grupales", { como: DIRECTIVA, body: { ...compra, confirmo_riesgo: true } });
  assert.equal(con.status, 201);
  assert.equal(con.json.riesgo_confirmado, true);
  assert.equal(con.json.prediccion_id, ev.id);
  const log = await db.one("SELECT pedido_grupal_id FROM prediccion_log WHERE id = $1", [ev.id]);
  assert.equal(log.pedido_grupal_id, con.json.id);
});

test("predicción fuera de rango: se escala a la gerencia y se pide confirmación", async () => {
  modo = "fuera_de_rango";
  const ev = (await evaluar(25)).json;
  assert.equal(ev.decision, "ESCALAR");
  assert.equal(ev.requiere_confirmacion, true);
  assert.match(ev.explicacion.significado, /precio_rel/);
  const aviso = await db.one(
    "SELECT n.titulo FROM notificacion n JOIN usuario u ON u.id = n.usuario_id WHERE u.email = $1 AND n.referencia = $2", [ADMIN, ev.id]);
  assert.equal(aviso.titulo, "Predicción fuera de rango");
  modo = "abrir";
});

test("gerencia: modelo en producción, registro consultable y exportable", async () => {
  const m = await pedir("/admin/modelo", { como: ADMIN });
  assert.equal(m.status, 200);
  assert.equal(m.json.servicio, "disponible");
  assert.equal(m.json.info.version, "proy-demanda-2.0+abc123def456");
  assert.ok(m.json.uso_30_dias.consultas >= 5);
  assert.ok(m.json.uso_30_dias.en_respaldo >= 3);
  assert.ok(Array.isArray(m.json.monitoreo.alertas));
  assert.equal(m.json.datos.minimo_consigna, 30);

  const lista = await pedir("/admin/predicciones?limite=5", { como: ADMIN });
  assert.equal(lista.status, 200);
  assert.equal(lista.json.length, 5);
  assert.ok(lista.json.every((f: any) => f.modelo_version && f.fecha && f.semana && !("entrada" in f)));
  const detalle = await pedir(`/admin/predicciones/${lista.json[0].id}`, { como: ADMIN });
  assert.ok(detalle.json.entrada && detalle.json.salida, "el detalle trae entrada y salida para reproducirla");
  const csv = await pedir("/admin/predicciones-exportar", { como: ADMIN });
  assert.equal(csv.status, 200);
  assert.match(csv.texto.split("\n")[0], /^id,fecha,tipo,fuente,motivo_respaldo,semana,producto,zona,decision,cantidad_estimada,probabilidad,umbral,modelo_version/);
  assert.equal((await pedir("/admin/predicciones", { como: DIRECTIVA })).status, 403);
});

test("datos reales: el socio registra compras de su cuaderno solo con consentimiento y salen seudonimizadas", async () => {
  const compra = { producto_id: ARROZ, fecha: "2026-11-03", paquetes: 3, precio_paquete: 118, fuente: "CUADERNO" };
  const sin = await pedir("/comerciante/compras-externas", { como: SOCIO, body: compra });
  assert.equal(sin.status, 409);
  assert.equal(sin.json.codigo, "CONSENTIMIENTO");
  assert.equal((await pedir("/me/consentimientos", { como: SOCIO, body: { finalidad: "VALIDACION_MODELO" } })).status, 201);
  const ok = await pedir("/comerciante/compras-externas", { como: SOCIO, body: compra });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.origen, "real");
  for (const [cambio, mensaje] of [[{ fecha: "2099-01-01" }, /futura/], [{ fecha: "2026-13-45" }, /no existe/], [{ paquetes: 0 }, /Al menos 1/],
                                   [{ precio_paquete: -5 }, /mayor que 0/], [{ fuente: "WHATSAPP" }, /cuaderno, boleta o factura/]] as const) {
    const r = await pedir("/comerciante/compras-externas", { como: SOCIO, body: { ...compra, ...cambio } });
    assert.equal(r.status, 400, JSON.stringify(cambio));
    assert.match(r.json.error, mensaje);
  }
  const csv = await pedir("/admin/dataset/registros-reales", { como: ADMIN });
  const [cabecera, fila] = csv.texto.trim().split("\n");
  assert.equal(cabecera, "fecha,puesto,id_producto,cantidad_paquetes,precio_paquete,fuente");
  assert.match(fila, /^2026-11-03,P[0-9a-f]{10},ARR-SUP-50,3,118,CUADERNO$/);
  assert.doesNotMatch(csv.texto, /Zahid|Paredes|zahid|10\d{9}/, "sin nombre, correo ni RUC");
  const mias = await pedir("/comerciante/compras-externas", { como: SOCIO });
  assert.equal(mias.json.consentimiento, true);
  assert.equal(mias.json.compras.length, 1);
});

test("ARCO: acceso a mis datos, oposición atendida por la gerencia y efecto en la exportación", async () => {
  const datos = await pedir("/me/datos", { como: SOCIO });
  assert.equal(datos.status, 200);
  assert.equal(datos.json.usuario.email, SOCIO);
  assert.equal(datos.json.compras_registradas.length, 1);
  assert.ok(!("password_hash" in datos.json.usuario));
  assert.equal((await pedir("/me/solicitudes-arco", { como: SOCIO, body: { tipo: "BORRAR_TODO" } })).status, 400);
  const s = await pedir("/me/solicitudes-arco", { como: SOCIO, body: { tipo: "OPOSICION", detalle: "No quiero que usen mis compras para el modelo." } });
  assert.equal(s.status, 201);
  const pendientes = await pedir("/admin/solicitudes-arco", { como: ADMIN });
  assert.ok(pendientes.json.some((x: any) => x.id === s.json.id && x.estado === "PENDIENTE"));
  const atendida = await pedir(`/admin/solicitudes-arco/${s.json.id}`, { como: ADMIN, method: "PATCH", body: { estado: "ATENDIDA", respuesta: "Dejamos de usar tus compras para validar el modelo." } });
  assert.equal(atendida.status, 200);
  assert.equal((await pedir(`/admin/solicitudes-arco/${s.json.id}`, { como: ADMIN, method: "PATCH", body: { estado: "ATENDIDA", respuesta: "otra vez" } })).status, 409);
  const csv = await pedir("/admin/dataset/registros-reales", { como: ADMIN });
  assert.equal(csv.texto.trim().split("\n").length, 1, "sin consentimiento, sus compras ya no se exportan");
});

test("regla del MVP: si el volumen consolidado no llega al primer tramo, la compra se cancela sin cobrar", async () => {
  const compra = await pedir("/pedidos-grupales", { como: DIRECTIVA, body: {
    producto_id: AZUCAR, meta_unidades: 20, mi_cantidad: 3, fecha_limite: new Date(Date.now() + 86_400_000).toISOString() } });
  assert.equal(compra.status, 201);
  await pedir(`/pedidos-grupales/${compra.json.id}/cerrar`, { como: DIRECTIVA, method: "POST" });
  // La compra de azúcar con riesgo confirmado del test anterior sigue abierta: la cerramos para que consolide junta.
  await db.query("UPDATE pedido_grupal SET estado = 'CERRADO', fecha_cierre = now() WHERE producto_id = $1 AND estado = 'ABIERTO'", [AZUCAR]);
  const { consolidarDemanda } = await import("../src/services/flows.ts");
  await consolidarDemanda("dddddddd-0000-0000-0000-000000000001");
  const p = await db.one("SELECT estado, pedido_consolidado_id FROM pedido_grupal WHERE id = $1", [compra.json.id]);
  assert.equal(p.estado, "CANCELADO");
  assert.equal(p.pedido_consolidado_id, null);
  const aviso = await db.one("SELECT mensaje FROM notificacion WHERE referencia = $1 AND titulo LIKE 'Compra % cancelada' LIMIT 1", [compra.json.id]);
  assert.match(aviso.mensaje, /mínimo para el descuento es 20/);
});
