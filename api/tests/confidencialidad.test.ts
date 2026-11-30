/** Recorre la API real contra una base temporal: cada rol solo debe ver lo suyo. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const dir = mkdtempSync(path.join(tmpdir(), "junto-test-"));
process.env.EMBEDDED_DB_DIR = path.join(dir, "db");
process.env.DATABASE_URL = "";
process.env.SESSION_SECRET = "secreto-de-prueba";
// Un puerto sin servicio: estas pruebas ejercen los respaldos cuando el ML no responde, aunque haya
// un servicio de ML corriendo en la máquina (las respuestas del ML se prueban en integraciones.test.ts).
process.env.ML_URL = "http://127.0.0.1:9";

const LUIS = "geremy.gutarra@gmail.com", ROSA = "zahid.paredes@gmail.com", PEDRO = "pedrorojas.silva@gmail.com";
const SOL = "distribuidorasol.ventas@gmail.com", AGRO = "agroandes.pedidos@hotmail.com", ADMIN = "gerencia.cooperativajunto@gmail.com";
const PASSWORD = "clave-de-prueba-2026";
const PEDIDO_SURQUILLO_PAPA = "ffffffff-0000-0000-0000-000000000001"; // AgroAndes, zona de Zahid
const PEDIDO_LINCE_CEBOLLA = "ffffffff-0000-0000-0000-000000000003"; // AgroAndes, zona de Pedro
const ID_ADMIN = "aaaaaaaa-0000-0000-0000-000000000001";
const ID_SOL = "dddddddd-0000-0000-0000-000000000001";
const ZONA_ROSA = "11111111-0000-0000-0000-000000000001", ZONA_PEDRO = "11111111-0000-0000-0000-000000000003";
const CONSOLIDADO_SOL = "bbbbbbbb-0000-0000-0000-000000000001";

let server: Server, base: string, cerrar: () => Promise<void>;
const tokens: Record<string, string> = {};

async function pedir(ruta: string, opts: { como?: string; token?: string; method?: string; body?: unknown; cliente?: "web" | "app" } = {}) {
  const token = opts.token ?? (opts.como ? tokens[opts.como] : undefined);
  const r = await fetch(base + ruta, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.cliente ? { "X-Junto-Cliente": opts.cliente } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const texto = await r.text();
  let json: any = null;
  try { json = JSON.parse(texto); } catch { /* CSV */ }
  return { status: r.status, json, texto };
}

before(async () => {
  const { migrar } = await import("../src/migrate.ts");
  const { crearApp } = await import("../src/app.ts");
  const { query, pool } = await import("../src/db.ts");
  const { hashPassword } = await import("../src/auth/session.ts");
  await migrar();
  await query("UPDATE usuario SET password_hash = $1", [await hashPassword(PASSWORD)]);
  server = crearApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}/api`;
  for (const email of [LUIS, ROSA, PEDRO, SOL, AGRO, ADMIN]) {
    tokens[email] = (await pedir("/auth/login", { body: { email, password: PASSWORD } })).json.token;
  }
  cerrar = async () => { server.close(); await pool.end(); };
});

after(async () => {
  await cerrar();
  rmSync(dir, { recursive: true, force: true });
});

test("login: rechaza contraseñas incorrectas sin revelar si el correo existe", async () => {
  const mala = await pedir("/auth/login", { body: { email: ROSA, password: "incorrecta" } });
  const inexistente = await pedir("/auth/login", { body: { email: "nadie@junto.pe", password: "incorrecta" } });
  assert.equal(mala.status, 401);
  assert.equal(inexistente.status, 401);
  assert.equal(mala.json.error, inexistente.json.error);
});

test("login: bloquea tras varios intentos fallidos", async () => {
  const email = "bloqueo@junto.pe";
  for (let i = 0; i < 5; i++) await pedir("/auth/login", { body: { email, password: "x" } });
  assert.equal((await pedir("/auth/login", { body: { email, password: "x" } })).status, 429);
});

test("el antiguo atajo demo ya no da acceso", async () => {
  assert.equal((await pedir("/me", { token: `demo:${ID_ADMIN}` })).status, 401);
  assert.equal((await pedir("/auth/demo-login", { body: { email: ADMIN } })).status, 401);
});

test("un token alterado se rechaza", async () => {
  const datos = Buffer.from(JSON.stringify({ sub: ID_ADMIN, v: 0, exp: Date.now() + 1e7 })).toString("base64url");
  assert.equal((await pedir("/me", { token: `jnt.${datos}.${tokens[ROSA].split(".").at(-1)}` })).status, 401);
});

test("comerciante: el pedido de su zona no revela quién participa ni cuánto compra cada uno", async () => {
  const { status, json } = await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como: ROSA });
  assert.equal(status, 200);
  assert.equal(json.participaciones, undefined);
  assert.equal(json.nombres, undefined);
  assert.equal(json.creador_id, undefined);
  assert.equal(json.unidades, 41); // el total del grupo sí es visible: define el descuento
  assert.equal(json.mi_participacion.items[0].cantidad, 8);
  for (const fuga of ["Geremy", "Carmen", "Bodega Don Geremy", "Frutería Carmen", "cccccccc-0000-0000-0000-000000000002"]) {
    assert.ok(!JSON.stringify(json).includes(fuga), `se filtró: ${fuga}`);
  }
});

test("comerciante: no accede a pedidos ni demanda de otra zona", async () => {
  assert.equal((await pedir(`/pedidos-grupales/${PEDIDO_LINCE_CEBOLLA}`, { como: ROSA })).status, 404);
  const lista = await pedir(`/pedidos-grupales?zona_id=${ZONA_PEDRO}`, { como: ROSA });
  assert.ok(lista.json.length > 0);
  assert.ok(lista.json.every((p: any) => p.zona_id === ZONA_ROSA));
});

test("comerciante: las zonas no listan comercios y solo ve la actividad de la suya", async () => {
  const { json } = await pedir("/zonas", { como: ROSA });
  for (const z of json) {
    assert.equal(z.nombres, undefined);
    if (!z.es_mia) assert.equal(z.pedidos_activos, null);
  }
});

test("comerciante: el catálogo oculta el stock exacto", async () => {
  const { json } = await pedir("/productos", { como: ROSA });
  assert.ok(json.length > 0);
  assert.ok(json.every((p: any) => p.stock === undefined && typeof p.disponible === "boolean"));
});

test("comerciante: no entra a rutas de mayorista ni de administrador", async () => {
  assert.equal((await pedir("/mayorista/resumen", { como: ROSA })).status, 403);
  for (const ruta of ["/admin/ventas", "/admin/usuarios", "/admin/auditoria", "/admin/indicadores", "/admin/ventas/exportar"]) {
    assert.equal((await pedir(ruta, { como: ROSA })).status, 403, ruta);
  }
});

test("mayorista: no ve pedidos, catálogo ni consolidados de la competencia", async () => {
  assert.equal((await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como: SOL })).status, 404);
  const propio = await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como: AGRO });
  assert.equal(propio.status, 200);
  assert.equal((await pedir("/productos", { como: SOL })).status, 403);
  assert.equal((await pedir("/mayoristas", { como: SOL })).status, 403);
  assert.equal((await pedir(`/mayorista/consolidados/${CONSOLIDADO_SOL}`, { como: AGRO })).status, 403);
  const lista = await pedir("/pedidos-grupales", { como: SOL });
  assert.ok(lista.json.every((p: any) => p.mayorista_id === ID_SOL));
});

test("solo el mayorista del pedido ve a los participantes", async () => {
  const propio = await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como: AGRO });
  assert.equal(propio.json.participaciones.length, 4);
  assert.ok(propio.json.participaciones.every((p: any) => !!p.nombre_comercial));
  for (const como of [ADMIN, LUIS, ROSA]) {
    const { json } = await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como });
    assert.equal(json.participaciones, undefined, como);
  }
  const { consolidarDemanda } = await import("../src/services/flows.ts");
  const [pendiente] = await consolidarDemanda(ID_SOL);
  const consolidado = await pedir(`/mayorista/consolidados/${pendiente.id}`, { como: SOL });
  assert.ok(consolidado.json.productos[0].desglose.every((d: any) => !!d.comercio));
});

test("directiva: solo ella inicia y cierra compras; un comerciante no", async () => {
  const compra = { producto_id: "eeeeeeee-0000-0000-0000-000000000006", meta_unidades: 40, fecha_limite: new Date(Date.now() + 86_400_000).toISOString() };
  assert.equal((await pedir("/pedidos-grupales", { como: ROSA, body: compra })).status, 403);
  assert.equal((await pedir("/pedidos-grupales", { como: SOL, body: compra })).status, 403);

  const creada = await pedir("/pedidos-grupales", { como: LUIS, body: compra });
  assert.equal(creada.status, 201);
  const vista = await pedir(`/pedidos-grupales/${creada.json.id}`, { como: ROSA });
  assert.equal(vista.json.producto, "Azúcar rubia nacional", "se ve el producto aunque nadie se haya sumado");
  assert.equal(vista.json.unidades, 0);
  assert.equal(vista.json.puedo_cerrar, false);
  assert.equal((await pedir(`/pedidos-grupales/${creada.json.id}`, { como: LUIS })).json.puedo_cerrar, true);

  assert.equal((await pedir(`/pedidos-grupales/${creada.json.id}/cerrar`, { como: ROSA, method: "POST" })).status, 403);
  assert.equal((await pedir(`/pedidos-grupales/${creada.json.id}/cerrar`, { como: PEDRO, method: "POST" })).status, 403, "directiva o no, otra zona no cierra");
});

test("comerciante: no cambia precios, fechas ni ventas", async () => {
  const pedido = (await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como: ROSA })).json;
  const intento = await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}/unirse`, { como: ROSA, body: {
    items: [{ producto_id: pedido.producto_id, cantidad: 9, precio_unitario: 1 }], fecha_limite: "2030-01-01", subtotal: 1,
  } });
  assert.equal(intento.status, 200);
  const despues = (await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como: ROSA })).json;
  // El precio es el de lista del catálogo (promedio mayorista real), no el que mandó el socio.
  const lista = Number(pedido.precio_lista);
  assert.ok(lista > 1);
  assert.equal(Number(despues.mi_participacion.items[0].precio_unitario), lista);
  assert.equal(Number(despues.mi_participacion.subtotal), Math.round(9 * lista * 100) / 100);
  assert.equal(despues.fecha_limite, pedido.fecha_limite);
  for (const method of ["PATCH", "PUT", "DELETE"]) {
    assert.equal((await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como: ROSA, method, body: { fecha_limite: "2030-01-01" } })).status, 404, method);
  }
  await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}/unirse`, { como: ROSA, body: { items: [{ producto_id: pedido.producto_id, cantidad: 8 }] } });
});

test("precio estable: el mayorista no lo cambia con una compra en curso, pero sí el stock", async () => {
  const papa = "eeeeeeee-0000-0000-0000-000000000001";
  const ruta = `/mayorista/productos/${papa}`;
  assert.equal((await pedir(ruta, { como: AGRO, method: "PATCH", body: { precio_unitario: 120 } })).status, 409);
  assert.equal((await pedir(`${ruta}/descuentos`, { como: AGRO, method: "PUT", body: [{ cantidad_minima: 5, cantidad_maxima: null, porcentaje: 3 }] })).status, 409);
  assert.equal((await pedir(ruta, { como: AGRO, method: "PATCH", body: { stock: 390 } })).status, 200);
  const sinCambios = [
    { cantidad_minima: 10, cantidad_maxima: 24, porcentaje: 10 }, { cantidad_minima: 25, cantidad_maxima: 49, porcentaje: 18 }, { cantidad_minima: 50, cantidad_maxima: null, porcentaje: 28 },
  ];
  assert.equal((await pedir(`${ruta}/descuentos`, { como: AGRO, method: "PUT", body: sinCambios })).status, 200, "guardar lo mismo no bloquea");
});

test("recomendación de precio: usa la compra de este comercio y da ganancia sin ML", async () => {
  const leche = "eeeeeeee-0000-0000-0000-000000000007";
  const [r] = (await pedir(`/comerciante/recomendaciones?producto_id=${leche}`, { como: ROSA })).json;
  assert.equal(r.unidades_por_paquete, 24);
  assert.equal(r.unidad_venta, "lata");
  assert.ok(r.precio_venta_unidad > r.costo_unidad);
  // El costo real incluye el aporte del 2 % al fondo: la ganancia se calcula sobre él.
  assert.equal(r.aporte_pct, 2);
  assert.equal(r.aporte_paquete, Math.round(r.monto_compra * 2) / 100);
  assert.equal(r.costo_real_paquete, Math.round((r.monto_compra + r.aporte_paquete) * 100) / 100);
  assert.equal(Math.round((r.precio_venta_unidad * 24 - r.costo_real_paquete) * 100) / 100, r.ganancia_paquete);
  assert.ok(r.precio_venta_paquete > r.costo_real_paquete && r.ganancia_paquete_mayor < r.ganancia_paquete);
  assert.equal((await pedir("/comerciante/recomendaciones", { como: SOL })).status, 403);
  assert.equal((await pedir("/comerciante/recomendaciones", { como: ADMIN })).status, 403);
});

test("ciclo completo: aceptar, pagar, entregar; la venta llega al panel y un comercio no paga por otro", async () => {
  const propio = (await pedir("/pedidos-grupales/mios", { como: ROSA })).json.find((p: any) => p.estado === "CONSOLIDADO");
  const lista = await pedir("/mayorista/consolidados", { como: SOL });
  const consolidado = lista.json.find((c: any) => c.id === propio.pedido_consolidado_id);
  const antes = (await pedir("/admin/ventas", { como: ADMIN })).json;

  assert.equal((await pedir(`/mayorista/ofertas/${consolidado.oferta_id}/aceptar`, { como: AGRO, method: "POST" })).status, 403);
  assert.equal((await pedir(`/mayorista/ofertas/${consolidado.oferta_id}/aceptar`, { como: SOL, method: "POST" })).status, 200);

  const detalle = (await pedir(`/mayorista/consolidados/${consolidado.id}`, { como: SOL })).json;
  assert.ok(detalle.productos[0].desglose.every((d: any) => !!d.comercio), "aceptada la oferta, ve el detalle para entregar");

  const mios = (await pedir("/pedidos-grupales/mios", { como: ROSA })).json;
  const aceite = mios.find((p: any) => p.estado === "OFERTA_ACEPTADA");
  const parte = aceite.mi_participacion;
  const pago = { metodo: "YAPE", token: "tok_demo" };
  assert.equal((await pedir(`/participaciones/${parte.id}/pagar`, { como: PEDRO, body: pago })).status, 403);
  assert.equal((await pedir(`/participaciones/${parte.id}/pagar`, { como: ROSA, body: pago })).status, 201);

  const despues = (await pedir("/admin/ventas", { como: ADMIN })).json;
  assert.equal(Number(parte.aporte), Math.round(Number(parte.subtotal) * 2) / 100, "aporte del 2 % al fondo");
  assert.equal(Math.round((Number(despues.total) - Number(antes.total)) * 100) / 100, Math.round((Number(parte.subtotal) + Number(parte.aporte)) * 100) / 100);
  assert.equal(Math.round((Number(despues.fondo) - Number(antes.fondo)) * 100) / 100, Number(parte.aporte));

  const lejos = await pedir(`/mayorista/consolidados/${consolidado.id}/entrega`, { como: SOL, body: { fecha_programada: "2030-01-15", direccion: "Mercado N.º 1, puerta principal" } });
  assert.equal(lejos.status, 400, "la entrega no puede quedar para dentro de años");
  const manana = new Date(Date.now() - 5 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
  const entrega = await pedir(`/mayorista/consolidados/${consolidado.id}/entrega`, { como: SOL, body: { fecha_programada: manana, direccion: "Mercado N.º 1, puerta principal" } });
  assert.equal(entrega.status, 201);
  assert.equal((await pedir(`/mayorista/entregas/${entrega.json.id}`, { como: AGRO, method: "PATCH", body: { estado: "FALLIDA" } })).status, 403);
  const fallida = await pedir(`/mayorista/entregas/${entrega.json.id}`, { como: SOL, method: "PATCH", body: { estado: "FALLIDA" } });
  assert.equal(fallida.status, 200);
  assert.equal(fallida.json.estado, "FALLIDA");
});

test("notificaciones: no nombran a otros comercios", async () => {
  const creado = await pedir("/pedidos-grupales", { como: LUIS, body: {
    producto_id: "eeeeeeee-0000-0000-0000-000000000006", mi_cantidad: 3,
    meta_unidades: 20, fecha_limite: new Date(Date.now() + 86_400_000).toISOString(),
  } });
  assert.equal(creado.status, 201);
  const { query } = await import("../src/db.ts");
  const filas = await query("SELECT mensaje FROM notificacion WHERE referencia = $1", [creado.json.id]);
  assert.ok(filas.length > 0);
  assert.ok(filas.every((f) => !f.mensaje.includes("Geremy")));
});

test("administrador: ve las ventas del mes, con totales coherentes", async () => {
  const { status, json } = await pedir("/admin/ventas", { como: ADMIN });
  assert.equal(status, 200);
  assert.ok(json.total > 0);
  const suma = (filas: { total: number }[]) => Math.round(filas.reduce((s, f) => s + Number(f.total), 0) * 100) / 100;
  assert.equal(suma(json.por_dia), Number(json.total));
  assert.equal(suma(json.por_mayorista), Number(json.total));
  assert.equal(suma(json.por_zona), Number(json.total));
  assert.equal(json.movimientos.length, Math.min(200, json.transacciones));
  assert.equal((await pedir("/admin/ventas?mes=2026-13", { como: ADMIN })).status, 400);
});

test("administrador: exporta las ventas en CSV", async () => {
  const { status, texto } = await pedir("/admin/ventas/exportar", { como: ADMIN });
  assert.equal(status, 200);
  assert.ok(texto.includes("Comercio"));
});

test("administrador: gestiona usuarios y queda auditado, sin exponer contraseñas", async () => {
  const lista = await pedir("/admin/usuarios", { como: ADMIN });
  assert.ok(lista.json.some((u: any) => u.rol === "ADMINISTRADOR"));
  assert.ok(!lista.texto.includes("password_hash") && !lista.texto.includes("scrypt$"));

  const rosaId = lista.json.find((u: any) => u.email === ROSA).id;
  assert.equal((await pedir(`/admin/usuarios/${ID_ADMIN}`, { como: ADMIN, method: "PATCH", body: { estado: "SUSPENDIDA" } })).status, 403);

  await pedir(`/admin/usuarios/${rosaId}`, { como: ADMIN, method: "PATCH", body: { estado: "SUSPENDIDA" } });
  assert.equal((await pedir("/me", { como: ROSA })).status, 403);
  await pedir(`/admin/usuarios/${rosaId}`, { como: ADMIN, method: "PATCH", body: { estado: "ACTIVA" } });
  assert.equal((await pedir("/me", { como: ROSA })).status, 200);

  const nueva = (await pedir(`/admin/usuarios/${rosaId}/restablecer-password`, { como: ADMIN, method: "POST" })).json.password_temporal;
  assert.equal((await pedir("/me", { como: ROSA })).status, 401, "la sesión anterior debe cerrarse");
  const relogin = await pedir("/auth/login", { body: { email: ROSA, password: nueva } });
  assert.equal(relogin.status, 200);
  assert.equal(relogin.json.usuario.debe_cambiar_password, true, "con la contraseña temporal debe crear una nueva");
  const bloqueada = await pedir("/comerciante/socio", { token: relogin.json.token });
  assert.equal(bloqueada.status, 403);
  assert.equal(bloqueada.json.codigo, "CAMBIAR_PASSWORD");
  assert.equal((await pedir("/me", { token: relogin.json.token })).status, 200, "sí puede ver su perfil");
  assert.equal((await pedir("/me/password", { token: relogin.json.token, body: { actual: nueva, nueva: "corta1" } })).status, 400);
  const propia = await pedir("/me/password", { token: relogin.json.token, body: { actual: nueva, nueva: PASSWORD } });
  assert.equal(propia.status, 200);
  tokens[ROSA] = propia.json.token;
  assert.equal((await pedir("/comerciante/socio", { como: ROSA })).status, 200);

  const empresa = { rol: "MAYORISTA", nombre: "Nueva Empresa", email: "nueva@empresa.pe", razon_social: "Nueva S.A.C.", direccion_almacen: "Av. Prueba 123" };
  assert.equal((await pedir("/admin/usuarios", { como: ADMIN, body: { ...empresa, ruc: "20999999991" } })).status, 400, "dígito verificador inválido");
  const creado = await pedir("/admin/usuarios", { como: ADMIN, body: { ...empresa, ruc: "20999999990" } });
  assert.equal(creado.status, 201);
  assert.ok(creado.json.password_temporal);
  assert.equal((await pedir("/admin/usuarios", { como: ADMIN, body: { ...empresa, ruc: "20888888889" } })).status, 409);

  const audit = await pedir("/admin/auditoria", { como: ADMIN });
  const acciones = audit.json.map((a: any) => a.accion);
  for (const a of ["CUENTA_SUSPENDIDA", "RESTABLECER_PASSWORD", "CREAR_USUARIO"]) assert.ok(acciones.includes(a), a);
  assert.ok(!audit.texto.includes(nueva));

  assert.equal((await pedir(`/admin/usuarios/${rosaId}`, { como: ADMIN, method: "PATCH", body: { es_directiva: true } })).status, 200);
  const idSol = lista.json.find((u: any) => u.email === SOL).id;
  assert.equal((await pedir(`/admin/usuarios/${idSol}`, { como: ADMIN, method: "PATCH", body: { es_directiva: true } })).status, 400, "un mayorista no es directiva");
});

test("usuario: solo modifica lo permitido y cambia su contraseña con la actual", async () => {
  const pedro = tokens[PEDRO];
  const r = await pedir("/me", { token: pedro, method: "PATCH", body: { telefono: "+51 999 888 777", rol: "ADMINISTRADOR", email: "x@x.pe" } });
  assert.equal(r.status, 200);
  const me = await pedir("/me", { token: pedro });
  assert.equal(me.json.rol, "COMERCIANTE");
  assert.equal(me.json.email, PEDRO);
  assert.equal((await pedir("/me/password", { token: pedro, body: { actual: "mala", nueva: "nueva-clave-123" } })).status, 400);
  const ok = await pedir("/me/password", { token: pedro, body: { actual: PASSWORD, nueva: "nueva-clave-123" } });
  assert.equal(ok.status, 200);
  assert.equal((await pedir("/me", { token: pedro })).status, 401);
  assert.equal((await pedir("/me", { token: ok.json.token })).status, 200);
  tokens[PEDRO] = ok.json.token;
});

// ---------- Acceso por plataforma ---------------------------------------------
test("plataforma: el administrador entra desde el navegador; socios y mayoristas desde la app", async () => {
  const login = (email: string, cliente: "web" | "app") => pedir("/auth/login", { cliente, body: { email, password: PASSWORD } });
  const web = await login(LUIS, "web");
  assert.equal(web.status, 403);
  assert.equal(web.json.codigo, "PLATAFORMA");
  assert.equal((await login(SOL, "web")).status, 403);
  assert.equal((await login(ADMIN, "app")).status, 403);
  assert.equal((await login(ADMIN, "web")).status, 200);
  const app = await login(LUIS, "app");
  assert.equal(app.status, 200);
  // La sesión iniciada en la app sigue siendo de la app; una sesión sin plataforma no se usa en el navegador.
  assert.equal((await pedir("/me", { token: app.json.token, cliente: "web" })).status, 200);
  assert.equal((await pedir("/me", { como: LUIS, cliente: "web" })).status, 403);
});

// ---------- Cooperativa: quién compra, plazos y régimen tributario --------------
test("cooperativa: datos públicos con plazos máximos", async () => {
  const { status, json } = await pedir("/cooperativa");
  assert.equal(status, 200);
  assert.equal(json.ruc, "20619876548");
  assert.equal(json.dias_max_abierta, 7);
  assert.equal(json.duracion_max_dias, 7 + 1 + 2 + 3);
});

test("plazos: una compra no puede quedar abierta más de 7 días", async () => {
  const compra = { producto_id: "eeeeeeee-0000-0000-0000-000000000006", meta_unidades: 40 };
  const eterna = await pedir("/pedidos-grupales", { como: LUIS, body: { ...compra, fecha_limite: new Date(Date.now() + 8 * 86_400_000).toISOString() } });
  assert.equal(eterna.status, 400);
  const semana = await pedir("/pedidos-grupales", { como: LUIS, body: { ...compra, fecha_limite: new Date(Date.now() + 6 * 86_400_000).toISOString() } });
  assert.equal(semana.status, 201);
});

test("detalle: cronograma de 5 etapas y cadena mayorista → cooperativa → socio", async () => {
  const { json } = await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como: ROSA });
  assert.deepEqual(json.cronograma.map((e: any) => e.clave), ["apertura", "cierre", "respuesta", "pago", "entrega"]);
  assert.equal(json.cronograma[0].estado, "actual");
  assert.ok(json.cronograma.every((e: any) => e.fecha));
  assert.equal(json.cadena.cooperativa.ruc, "20619876548");
  assert.equal(json.cadena.mayorista.comprobante, "FACTURA");
  assert.equal(json.cadena.socio.comprobante, "BOLETA", "Zahid está en el Nuevo RUS");
  assert.equal(json.mi_participacion.total_a_pagar, Number(json.mi_participacion.subtotal) + Number(json.mi_participacion.aporte));
});

test("socio: ve su régimen, su tope del Nuevo RUS y su parte del fondo", async () => {
  const { status, json } = await pedir("/comerciante/socio", { como: ROSA });
  assert.equal(status, 200);
  assert.equal(json.tributario.regimen, "NRUS");
  assert.equal(json.tributario.tope_mensual, 8000);
  assert.equal(json.socio.ruc, "10456789019");
  assert.ok(json.anio.participacion_pct >= 0 && json.anio.participacion_pct <= 100);
  const luis = (await pedir("/comerciante/socio", { como: LUIS })).json;
  assert.equal(luis.tributario.comprobante_que_recibe, "FACTURA");
  assert.equal(luis.tributario.tope_mensual, null);
  assert.equal((await pedir("/comerciante/socio", { como: SOL })).status, 403);
});

test("ventas al público: el socio las registra con fecha del servidor y no las puede cambiar", async () => {
  const arroz = "eeeeeeee-0000-0000-0000-000000000005";
  const venta = await pedir("/comerciante/ventas", { como: ROSA, body: { producto_id: arroz, unidades: 5, precio_unitario: 3.4, fecha: "2020-01-01" } });
  assert.equal(venta.status, 201);
  assert.ok(Math.abs(new Date(venta.json.fecha).getTime() - Date.now()) < 60_000, "la fecha la pone el servidor");
  const mias = (await pedir("/comerciante/ventas", { como: ROSA })).json;
  assert.equal(mias.registros[0].id, venta.json.id);
  const dePedro = (await pedir("/comerciante/ventas", { como: PEDRO })).json;
  assert.ok(!dePedro.registros.some((r: any) => r.id === venta.json.id), "nadie ve las ventas de otro socio");
  for (const method of ["PATCH", "PUT", "DELETE"]) {
    assert.equal((await pedir(`/comerciante/ventas/${venta.json.id}`, { como: ROSA, method, body: { unidades: 1 } })).status, 404, method);
  }
  assert.equal((await pedir("/comerciante/ventas", { como: ROSA, body: { producto_id: arroz, unidades: 0, precio_unitario: 3 } })).status, 400);
});

test("sugerencia de compra: combina lo comprado y lo vendido (sin ML usa el promedio)", async () => {
  const { status, json } = await pedir("/comerciante/sugerencias", { como: ROSA });
  assert.equal(status, 200);
  assert.ok(json.productos.length > 0);
  for (const p of json.productos) {
    assert.equal(p.stock_estimado, p.stock, "la sugerencia usa el mismo stock que «Mis ventas»");
    assert.equal(p.paquetes_sugeridos, Math.ceil(Math.max(0, p.venta_prevista - p.stock - p.por_llegar) / p.unidades_por_paquete));
  }
});

test("administrador: panel con montos de 12 meses, proyección y desgloses", async () => {
  const { status, json } = await pedir("/admin/panel", { como: ADMIN });
  assert.equal(status, 200);
  assert.ok(json.mensual.length >= 6 && json.mensual.length <= 12);
  assert.ok(json.mensual.every((m: any) => m.compras > 0 && m.aporte >= 0));
  assert.ok(json.proyeccion.monto > 0);
  assert.ok(json.por_regimen.some((r: any) => r.regimen === "NRUS"));
  assert.equal((await pedir("/admin/panel", { como: LUIS })).status, 403);
});

test("administrador: el RUC del socio se valida y su régimen se puede cambiar", async () => {
  const lista = (await pedir("/admin/usuarios", { como: ADMIN })).json;
  const rosa = lista.find((u: any) => u.email === ROSA);
  assert.equal(rosa.regimen_tributario, "NRUS");
  assert.equal((await pedir(`/admin/usuarios/${rosa.id}`, { como: ADMIN, method: "PATCH", body: { regimen_tributario: "RMT" } })).status, 200);
  assert.equal((await pedir("/comerciante/socio", { como: ROSA })).json.tributario.tope_mensual, null);
  await pedir(`/admin/usuarios/${rosa.id}`, { como: ADMIN, method: "PATCH", body: { regimen_tributario: "NRUS", categoria_nrus: 2 } });
  const socio = { rol: "COMERCIANTE", nombre: "Socio Nuevo", email: "socio@nuevo.pe", razon_social: "Socio Nuevo", nombre_comercial: "Bodega Nueva",
    tipo_negocio: "BODEGA", direccion: "Jr. Prueba 456", zona_id: ZONA_ROSA, regimen_tributario: "NRUS", categoria_nrus: 1 };
  assert.equal((await pedir("/admin/usuarios", { como: ADMIN, body: { ...socio, ruc: "10777777771" } })).status, 400);
  assert.equal((await pedir("/admin/usuarios", { como: ADMIN, body: { ...socio, ruc: "10777777772" } })).status, 201);
});

test("plazos: el mayorista que no responde a tiempo pierde la venta", async () => {
  const compra = await pedir("/pedidos-grupales", { como: LUIS, body: {
    producto_id: "eeeeeeee-0000-0000-0000-000000000006", meta_unidades: 20, mi_cantidad: 20, fecha_limite: new Date(Date.now() + 86_400_000).toISOString(),
  } });
  await pedir(`/pedidos-grupales/${compra.json.id}/cerrar`, { como: LUIS, method: "POST" });
  const { consolidarDemanda, vencerOfertasSinRespuesta } = await import("../src/services/flows.ts");
  const { query } = await import("../src/db.ts");
  const [pc] = await consolidarDemanda(ID_SOL);
  await query("UPDATE oferta SET fecha_creacion = now() - interval '25 hours' WHERE pedido_consolidado_id = $1", [pc.id]);
  assert.ok((await vencerOfertasSinRespuesta()) >= 1);
  const vista = (await pedir(`/pedidos-grupales/${compra.json.id}`, { como: LUIS })).json;
  assert.equal(vista.estado, "CANCELADO");
  assert.equal(vista.cronograma.find((e: any) => e.clave === "respuesta").estado, "cancelado");
});

test("plazos: quien no paga a tiempo pierde su lugar y la compra sigue con quienes pagaron", async () => {
  const { vencerPagosPendientes } = await import("../src/services/flows.ts");
  const { query, one } = await import("../src/db.ts");
  // Tras el ciclo completo, Zahid pagó el aceite de Surquillo; Geremy y José no.
  await query("UPDATE pedido_grupal SET fecha_limite_pago = now() - interval '1 minute' WHERE estado = 'OFERTA_ACEPTADA'");
  assert.ok((await vencerPagosPendientes()) >= 1);
  const surquillo = await one("SELECT estado FROM pedido_grupal WHERE codigo = 'JNT-0098'");
  const lince = await one("SELECT estado FROM pedido_grupal WHERE codigo = 'JNT-0099'");
  assert.equal(surquillo.estado, "PAGADO");
  // Con ML, Lince se consolidó junto a Surquillo y nadie pagó: se cancela. Sin ML se negocia aparte y su plazo aún no corre.
  const juntos = (await one("SELECT count(DISTINCT pedido_consolidado_id)::int AS n FROM pedido_grupal WHERE codigo IN ('JNT-0098', 'JNT-0099')")).n === 1;
  assert.equal(lince.estado, juntos ? "CANCELADO" : "CONSOLIDADO");
  const luis = (await pedir("/pedidos-grupales/mios", { como: LUIS })).json.find((p: any) => p.codigo === "JNT-0098");
  assert.equal(luis.mi_participacion.estado_pago, "VENCIDO");
  assert.equal((await pedir(`/participaciones/${luis.mi_participacion.id}/pagar`, { como: LUIS, body: { metodo: "YAPE", token: "tok_demo" } })).status, 409);
});

// ---------- APF3: datos reales, rótulo de lo simulado y dataset del Contrato de Datos ----------
test("datos: los precios de lista salen de cotizaciones reales del MIDAGRI-SISAP", async () => {
  const { query } = await import("../src/db.ts");
  const precios = await query<{ sku: string; lista: number; real: number; fuente: string; semanas: number }>(
    `SELECT p.sku, p.precio_unitario::float8 AS lista, max(m.fuente) AS fuente, count(*)::int AS semanas,
            (SELECT avg(x.precio_prom * x.factor_paquete) FROM (SELECT * FROM precio_mercado WHERE producto_id = p.id ORDER BY semana DESC LIMIT 4) x)::float8 AS real
     FROM producto p JOIN precio_mercado m ON m.producto_id = p.id GROUP BY p.id`);
  assert.equal(precios.length, 7, "los 7 productos del catálogo tienen precio real");
  for (const p of precios) {
    assert.equal(p.fuente, "MIDAGRI-SISAP");
    assert.ok(p.semanas > 100, `${p.sku}: más de dos años de precios semanales`);
    assert.ok(Math.abs(p.lista - p.real) < 0.06, `${p.sku}: el precio de lista es el promedio real de 4 semanas`);
  }
  const detalle = (await pedir(`/pedidos-grupales/${PEDIDO_SURQUILLO_PAPA}`, { como: ROSA })).json;
  assert.equal(detalle.referencia_precio.fuente, "MIDAGRI-SISAP");
  assert.ok(detalle.referencia_precio.precio > 0.3 && detalle.referencia_precio.precio < 20);
});

test("datos: lo simulado va rotulado y lo que entra por la app queda como real", async () => {
  const { query } = await import("../src/db.ts");
  const antes = await query<{ origen: string; n: number }>("SELECT origen, count(*)::int AS n FROM participacion GROUP BY origen");
  assert.ok((antes.find((r) => r.origen === "simulado")?.n ?? 0) > 3000, "el historial demo está rotulado como simulado");
  const reales = await query<{ codigo: string }>(
    "SELECT pg.codigo FROM participacion pa JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id WHERE pa.origen = 'real'");
  assert.ok(reales.length > 0, "las participaciones creadas en estas pruebas por la app son reales");
  assert.ok(reales.every((r) => !r.codigo.startsWith("H")), "ningún lote del historial simulado figura como real");
  const simulados = await query<{ n: number }>("SELECT count(*)::int AS n FROM usuario WHERE email LIKE '%@simulado.junto.pe' AND origen = 'simulado'");
  assert.equal(simulados[0].n, 22, "los 22 puestos sin acceso están rotulados como simulados");
});

test("datos: el dataset del Contrato de Datos sale seudonimizado y con la columna origen", async () => {
  assert.equal((await pedir("/admin/dataset", { como: ROSA })).status, 403, "solo el administrador lo descarga");
  const r = await pedir("/admin/dataset", { como: ADMIN });
  assert.equal(r.status, 200);
  const [cabecera, ...filas] = r.texto.trim().split("\n");
  for (const campo of ["id_pedido", "id_comerciante", "id_producto", "cantidad_solicitada", "fecha_registro", "estado_lote", "origen"]) {
    assert.ok(cabecera.split(",").includes(campo), `falta el campo ${campo} del Contrato de Datos`);
  }
  assert.ok(filas.length > 3000);
  assert.ok(filas.some((f) => f.endsWith(",real")) && filas.some((f) => f.endsWith(",simulado")));
  // Ley N.º 29733: ni nombres, ni correos, ni RUC, ni identificadores internos.
  for (const fuga of ["Zahid", "Paredes", "@", "10456789019", "cccccccc-0000", "Abarrotes Zahid"]) {
    assert.ok(!r.texto.includes(fuga), `el dataset no debe contener «${fuga}»`);
  }
  const panel = (await pedir("/admin/panel", { como: ADMIN })).json;
  assert.ok(panel.datos.registros_simulados > 3000 && panel.datos.registros_reales > 0);
  assert.equal(panel.datos.precios.fuente, "MIDAGRI-SISAP");
});

// ---------- Inventario del socio, venta por mayor y pagos -------------------------
test("inventario: el stock sale de lo contado, lo recibido y lo vendido; no se vende lo que no hay", async () => {
  const inventario = (await pedir("/comerciante/inventario", { como: PEDRO })).json;
  assert.ok(inventario.length > 0);
  const p = inventario.find((s: any) => s.stock > 0);
  assert.ok(p, "los socios demo empiezan con un conteo inicial");
  const vender = (unidades: number) => pedir("/comerciante/ventas", { como: PEDRO, body: { producto_id: p.producto_id, unidades, precio_unitario: 2 } });

  const demas = await vender(p.stock + 1);
  assert.equal(demas.status, 409);
  assert.match(demas.json.error, /Ajustar inventario/);
  assert.equal((await vender(1)).status, 201);
  const despues = (await pedir("/comerciante/inventario", { como: PEDRO })).json.find((s: any) => s.producto_id === p.producto_id);
  assert.equal(despues.stock, p.stock - 1);

  const ajustar = (motivo: string, unidades: number) => pedir("/comerciante/inventario", { como: PEDRO, body: { producto_id: p.producto_id, motivo, unidades } });
  assert.equal((await ajustar("MERMA", despues.stock + 1)).status, 409, "no se pierde más de lo que hay");
  assert.equal((await ajustar("MERMA", 0)).status, 400);
  assert.equal((await ajustar("CONTEO", 30)).json.stock, 30, "el conteo físico fija el stock");
  assert.equal((await ajustar("MERMA", 4)).json.stock, 26);
  assert.equal((await pedir("/comerciante/inventario", { como: SOL })).status, 403);
});

test("venta por mayor: solo la directiva, por paquete completo y descuenta el stock en unidades", async () => {
  const [p] = (await pedir("/comerciante/inventario", { como: LUIS })).json;
  const upp = p.unidades_por_paquete;
  const porMayor = (paquetes: number, como = LUIS) => pedir("/comerciante/ventas", { como, body: { modalidad: "MAYOR", producto_id: p.producto_id, paquetes, precio_paquete: 150.5 } });
  assert.equal((await porMayor(1, PEDRO)).status, 403, "un socio que no es directiva no vende por mayor");

  await pedir("/comerciante/inventario", { como: LUIS, body: { producto_id: p.producto_id, motivo: "CONTEO", unidades: 2 * upp } });
  const venta = await porMayor(1);
  assert.equal(venta.status, 201);
  assert.equal(venta.json.modalidad, "MAYOR");
  assert.equal(venta.json.unidades, upp);
  assert.equal((await porMayor(2)).status, 409, "queda un solo paquete");

  const ventas = (await pedir("/comerciante/ventas", { como: LUIS })).json;
  assert.equal(ventas.registros[0].id, venta.json.id);
  assert.equal(Number(ventas.registros[0].total), 150.5, "el total es el precio del paquete, sin redondeo por unidad");
  assert.ok(Number(ventas.mes_por_mayor) >= 150.5);
  const stock = (await pedir("/comerciante/inventario", { como: LUIS })).json.find((s: any) => s.producto_id === p.producto_id);
  assert.equal(stock.stock, upp);
});

test("pagos: medios según la pasarela, transferencia con banco y operación, y sin doble cobro", async () => {
  const coop = (await pedir("/cooperativa")).json;
  assert.deepEqual(coop.medios_pago, ["YAPE", "PLIN", "TARJETA", "TRANSFERENCIA"]);
  assert.equal(coop.pagos_simulados, true);
  assert.equal(coop.cuenta_transferencia.demo, true, "la cuenta de demostración va rotulada");

  // Una compra nueva hasta que el mayorista acepta la oferta.
  const compra = await pedir("/pedidos-grupales", { como: LUIS, body: {
    producto_id: "eeeeeeee-0000-0000-0000-000000000006", meta_unidades: 20, mi_cantidad: 20, fecha_limite: new Date(Date.now() + 86_400_000).toISOString(),
  } });
  assert.equal(compra.status, 201);
  await pedir(`/pedidos-grupales/${compra.json.id}/cerrar`, { como: LUIS, method: "POST" });
  const { consolidarDemanda } = await import("../src/services/flows.ts");
  const { query, one } = await import("../src/db.ts");
  await consolidarDemanda(ID_SOL);
  const { pedido_consolidado_id } = await one("SELECT pedido_consolidado_id FROM pedido_grupal WHERE id = $1", [compra.json.id]);
  const consolidado = (await pedir("/mayorista/consolidados", { como: SOL })).json.find((c: any) => c.id === pedido_consolidado_id);
  assert.equal((await pedir(`/mayorista/ofertas/${consolidado.oferta_id}/aceptar`, { como: SOL, method: "POST" })).status, 200);
  const parte = (await pedir("/pedidos-grupales/mios", { como: LUIS })).json.find((p: any) => p.id === compra.json.id).mi_participacion;
  const pagar = (body: unknown) => pedir(`/participaciones/${parte.id}/pagar`, { como: LUIS, body });

  assert.equal((await pagar({ metodo: "TRANSFERENCIA", token: "trf_demo" })).status, 400, "falta banco y operación");
  assert.equal((await pagar({ metodo: "TRANSFERENCIA", token: "trf_demo", banco: "BCP", numero_operacion: "12ab" })).status, 400);
  const rechazada = await pagar({ metodo: "TRANSFERENCIA", token: "trf_rechazo", banco: "BCP", numero_operacion: "00123456" });
  assert.equal(rechazada.status, 402);
  assert.equal(rechazada.json.pago.referencia, "BCP · operación 00123456");
  // La app muestra el motivo del rechazo: viaja como error, igual que el resto de respuestas fallidas.
  assert.equal(rechazada.json.codigo, "PAGO_RECHAZADO");
  assert.match(rechazada.json.error, /No encontramos esa operación/);

  // Un pago quedó «en proceso» (la app se cerró a medio cobro): no se puede iniciar otro.
  await query("INSERT INTO pago (participacion_id, monto, metodo, estado, pasarela) VALUES ($1, 1, 'YAPE', 'PENDIENTE', 'fake')", [parte.id]);
  assert.equal((await pagar({ metodo: "YAPE", token: "tok_demo" })).status, 409);
  // Pasados 10 minutos el candado se libera.
  await query("UPDATE pago SET fecha = now() - interval '11 minutes' WHERE participacion_id = $1 AND estado = 'PENDIENTE'", [parte.id]);
  const [a, b] = await Promise.all([pagar({ metodo: "PLIN", token: "tok_demo" }), pagar({ metodo: "YAPE", token: "tok_demo" })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409], "dos pagos simultáneos: se cobra uno solo");
  const cobros = await query("SELECT count(*)::int AS n FROM pago WHERE participacion_id = $1 AND estado = 'APROBADO'", [parte.id]);
  assert.equal(cobros[0].n, 1);
  assert.equal((await pagar({ metodo: "YAPE", token: "tok_demo" })).status, 409, "ya está pagada");
});

test("mis pedidos: solo los recientes o en curso, con el total a pagar y la entrega", async () => {
  const { query } = await import("../src/db.ts");
  const mios = (await pedir("/pedidos-grupales/mios", { como: LUIS })).json;
  assert.ok(mios.length > 0 && mios.length <= 40);
  const viejos = await query("SELECT id FROM pedido_grupal WHERE estado IN ('ENTREGADO', 'CANCELADO') AND fecha_creacion < now() - interval '30 days'");
  const idsViejos = new Set(viejos.map((v: any) => v.id));
  assert.ok(viejos.length > 0, "el historial demo tiene pedidos antiguos");
  assert.ok(mios.every((p: any) => !idsViejos.has(p.id)), "los pedidos cerrados hace más de 30 días no se listan");
  for (const p of mios.filter((x: any) => x.mi_participacion)) {
    const mp = p.mi_participacion;
    assert.equal(Number(mp.total_a_pagar), Math.round((Number(mp.subtotal) + Number(mp.aporte)) * 100) / 100);
  }
});
// ---------- Registro, recuperación de acceso y contraseña temporal -----------------
const conDigito = (base: string) => base + ((11 - ([5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((s, p, i) => s + p * Number(base[i]), 0) % 11)) % 10);

test("registro: socios y mayoristas crean su cuenta; queda en revisión hasta que la gerencia la aprueba", async () => {
  const zonas = (await pedir("/registro/zonas")).json;
  assert.ok(zonas.some((z: any) => z.id === ZONA_ROSA));
  assert.ok(zonas.every((z: any) => z.miembros === undefined && z.pedidos_activos === undefined), "sin datos de los socios");

  const socia = {
    rol: "COMERCIANTE", nombre: "María Quispe Ramos", email: "MariaQuispe.Ramos@gmail.com", telefono: "987 654 321", password: "Mercado2026",
    acepta_politica_datos: true, ruc: conDigito("1048123456"), razon_social: "María Quispe Ramos", nombre_comercial: "Bodega María",
    tipo_negocio: "PUESTO_MERCADO", direccion: "Mercado Unicachi, puesto 140", zona_id: ZONA_ROSA, regimen_tributario: "NRUS", categoria_nrus: 1,
    es_directiva: true,
  };
  const registrar = (body: unknown) => pedir("/auth/registro-cuenta", { body });
  assert.equal((await registrar({ ...socia, rol: "ADMINISTRADOR" })).status, 400, "nadie se registra como gerencia");
  assert.equal((await registrar({ ...socia, password: "12345678" })).status, 400, "contraseña débil");
  assert.equal((await registrar({ ...socia, password: "mariaquispe.ramos1" })).status, 400, "contiene el correo");
  assert.equal((await registrar({ ...socia, telefono: "12345" })).status, 400);
  assert.equal((await registrar({ ...socia, acepta_politica_datos: false })).status, 400, "Ley 29733");
  assert.equal((await registrar({ ...socia, ruc: "10481234560" })).status, 400, "RUC con dígito verificador inválido");

  const creada = await registrar(socia);
  assert.equal(creada.status, 201);
  assert.equal(creada.json.estado, "PENDIENTE_VERIFICACION");
  assert.equal(creada.json.email, "mariaquispe.ramos@gmail.com", "el correo se guarda en minúsculas");
  assert.equal((await registrar(socia)).status, 409, "el correo ya existe");

  const { one } = await import("../src/db.ts");
  const fila = await one("SELECT u.telefono, c.es_directiva FROM usuario u JOIN comerciante c ON c.usuario_id = u.id WHERE u.id = $1", [creada.json.id]);
  assert.equal(fila.telefono, "+51 987 654 321");
  assert.equal(fila.es_directiva, false, "la directiva la asigna la gerencia, no se elige");
  const aviso = await one("SELECT count(*)::int AS n FROM notificacion WHERE referencia = $1 AND usuario_id = $2", [creada.json.id, ID_ADMIN]);
  assert.equal(aviso.n, 1, "la gerencia recibe el aviso");

  const login = () => pedir("/auth/login", { cliente: "app", body: { email: socia.email, password: socia.password } });
  const enRevision = await login();
  assert.equal(enRevision.status, 403);
  assert.equal(enRevision.json.codigo, "EN_REVISION");

  const pendientes = (await pedir("/admin/usuarios?estado=PENDIENTE_VERIFICACION", { como: ADMIN })).json;
  assert.ok(pendientes.some((u: any) => u.id === creada.json.id));
  assert.equal((await pedir(`/admin/usuarios/${creada.json.id}`, { como: ADMIN, method: "PATCH", body: { estado: "ACTIVA" } })).status, 200);
  const activa = await login();
  assert.equal(activa.status, 200);
  assert.equal(activa.json.usuario.rol, "COMERCIANTE");
  assert.equal(activa.json.usuario.debe_cambiar_password, false, "eligió su contraseña: no se le pide otra");
  const bienvenida = await one("SELECT count(*)::int AS n FROM notificacion WHERE usuario_id = $1", [creada.json.id]);
  assert.equal(bienvenida.n, 1, "se le avisa que su cuenta está activa");

  const empresa = {
    rol: "MAYORISTA", nombre: "Raúl Mendoza Paz", email: "comercialandina.ventas@gmail.com", telefono: "+51 912 345 678", password: "Andina2026",
    acepta_politica_datos: true, ruc: conDigito("2061234567"), razon_social: "Comercial Andina S.A.C.", direccion_almacen: "Av. Industrial 450, Ate",
  };
  assert.equal((await registrar(empresa)).status, 201);
});

test("recuperar acceso: misma respuesta exista o no la cuenta; la gerencia da una contraseña temporal", async () => {
  const JOSE = "josetorres.leon@gmail.com";
  const nadie = await pedir("/auth/recuperar", { body: { email: "nadie.registrado@gmail.com" } });
  const jose = await pedir("/auth/recuperar", { body: { email: JOSE } });
  assert.equal(nadie.status, 202);
  assert.deepEqual(nadie.json, jose.json, "no revela si el correo existe");
  await pedir("/auth/recuperar", { body: { email: JOSE.toUpperCase() } });

  assert.equal((await pedir("/admin/solicitudes", { como: ROSA })).status, 403);
  const solicitudes = (await pedir("/admin/solicitudes", { como: ADMIN })).json.filter((s: any) => s.email === JOSE);
  assert.equal(solicitudes.length, 1, "pedirla dos veces no duplica la solicitud");
  assert.ok(solicitudes[0].telefono, "la gerencia ve el celular para comunicarle la clave");

  const atendida = await pedir(`/admin/solicitudes/${solicitudes[0].id}/atender`, { como: ADMIN, method: "POST" });
  assert.equal(atendida.status, 200);
  const temporal = atendida.json.password_temporal;
  assert.ok(temporal.length >= 10);
  assert.ok(!(await pedir("/admin/solicitudes", { como: ADMIN })).json.some((s: any) => s.email === JOSE));

  const login = await pedir("/auth/login", { body: { email: JOSE, password: temporal } });
  assert.equal(login.status, 200);
  assert.equal(login.json.usuario.debe_cambiar_password, true);
  assert.equal((await pedir("/pedidos-grupales/mios", { token: login.json.token })).json.codigo, "CAMBIAR_PASSWORD");
  const nueva = await pedir("/me/password", { token: login.json.token, body: { actual: temporal, nueva: "Bodega2026" } });
  assert.equal(nueva.status, 200);
  assert.equal((await pedir("/pedidos-grupales/mios", { token: nueva.json.token })).status, 200);

  const auditoria = (await pedir("/admin/auditoria", { como: ADMIN })).texto;
  assert.ok(!auditoria.includes(temporal), "la clave temporal no queda en la auditoría");
});
test("fotos de producto: solo el dueño sube, se valida el archivo y se sirve como imagen pública", async () => {
  const productos = (await pedir("/mayorista/productos", { como: SOL })).json;
  assert.ok(productos.length >= 2);
  const [prod, otro] = productos;
  const raiz = base.replace(/\/api$/, "");
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const ruta = `/mayorista/productos/${prod.id}/foto`;

  assert.equal((await pedir(ruta, { body: { datos: PNG } })).status, 401, "sin sesión no lee el cuerpo");
  assert.equal((await pedir(ruta, { como: AGRO, body: { datos: PNG } })).status, 403, "otro mayorista");
  assert.equal((await pedir(ruta, { como: ROSA, body: { datos: PNG } })).status, 403, "un socio");
  const html = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");
  assert.equal((await pedir(ruta, { como: SOL, body: { datos: html } })).status, 415, "un HTML disfrazado no pasa");
  assert.equal((await pedir(ruta, { como: SOL, body: { datos: "esto no es base64 !!" } })).status, 400);
  const pesada = Buffer.concat([Buffer.from(PNG, "base64"), Buffer.alloc(1_000_000)]).toString("base64");
  assert.equal((await pedir(ruta, { como: SOL, body: { datos: pesada } })).status, 413);
  assert.equal((await pedir(`/mayorista/productos/${prod.id}`, { como: SOL, method: "PATCH", body: { nombre: prod.nombre, x: "a".repeat(250_000) } })).status, 413, "el resto de rutas sigue limitado a 200 KB");

  const subida = await pedir(ruta, { como: SOL, body: { datos: `data:image/png;base64,${PNG}` } });
  assert.equal(subida.status, 201);
  assert.match(subida.json.imagen_url, /^\/api\/productos\/[0-9a-f-]{36}\/foto\?v=\d+$/);
  const foto = await fetch(raiz + subida.json.imagen_url);
  assert.equal(foto.status, 200);
  assert.equal(foto.headers.get("content-type"), "image/png");
  assert.equal(foto.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.equal(foto.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await foto.arrayBuffer()), Buffer.from(PNG, "base64"));
  const catalogo = (await pedir("/mayorista/productos", { como: SOL })).json.find((p: any) => p.id === prod.id);
  assert.equal(catalogo.imagen_url, subida.json.imagen_url);

  const patch = (id: string, imagen_url: string) => pedir(`/mayorista/productos/${id}`, { como: SOL, method: "PATCH", body: { imagen_url } });
  assert.equal((await patch(prod.id, "http://ejemplo.com/foto.png")).status, 400, "solo https");
  assert.equal((await patch(prod.id, "javascript:alert(1)")).status, 400);
  assert.equal((await patch(otro.id, subida.json.imagen_url)).status, 400, "no usa la foto subida de otro producto");
  assert.equal((await patch(prod.id, "https://images.unsplash.com/photo-1586201375761-83865001e31c?w=900")).status, 200);
  assert.equal((await fetch(raiz + subida.json.imagen_url)).status, 404, "al cambiarla se borra la subida");
  assert.equal((await fetch(`${base}/productos/no-es-un-id/foto`)).status, 404);
});

test("resumen del mayorista: empresa, ventas de 6 meses y pendientes; ofertas por responder primero", async () => {
  const r = (await pedir("/mayorista/resumen", { como: SOL })).json;
  assert.match(r.empresa.ruc, /^\d{11}$/);
  assert.ok(r.empresa.razon_social.length > 3);
  assert.equal(r.ventas_meses.length, 6);
  const meses = r.ventas_meses.map((m: any) => m.mes);
  assert.deepEqual([...meses].sort(), meses);
  assert.ok(r.ventas_meses.every((m: any) => typeof m.monto === "number" && m.monto >= 0));
  for (const k of ["entregas_por_programar", "entregas_en_curso", "productos_publicados"]) assert.ok(Number.isInteger(r[k]), k);
  assert.ok(r.productos_publicados > 0);

  const lista = (await pedir("/mayorista/consolidados", { como: SOL })).json;
  const prioridad = (c: any) => (c.estado_oferta === "PENDIENTE" ? 0
    : c.estado === "ACEPTADO" && (!c.entrega_id || ["PROGRAMADA", "EN_CAMINO"].includes(c.estado_entrega)) ? 1 : 2);
  const orden = lista.map(prioridad);
  assert.deepEqual([...orden].sort((a: number, b: number) => a - b), orden);
});
test("entradas inválidas: un id que no es UUID da 400 (no error interno), un cuerpo comprimido 415 y el celular se valida", async () => {
  assert.equal((await pedir("/mayorista/productos/no-es-un-uuid", { como: SOL, method: "PATCH", body: { stock: 1 } })).status, 400);
  assert.equal((await pedir("/pedidos-grupales/123", { como: ROSA })).status, 400);
  const { gzipSync } = await import("node:zlib");
  const comprimido = await fetch(base + "/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" },
    body: gzipSync(JSON.stringify({ email: ROSA, password: "x" })),
  });
  assert.equal(comprimido.status, 415);
  assert.equal((await pedir("/me", { como: PEDRO, method: "PATCH", body: { telefono: "12345" } })).status, 400);
  assert.equal((await pedir("/me", { como: PEDRO, method: "PATCH", body: { nombre: "x".repeat(200) } })).status, 400);
  const ok = await pedir("/me", { como: PEDRO, method: "PATCH", body: { telefono: "987654321" } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.telefono, "+51 987 654 321");
});

test("despliegue: ADMIN_PASSWORD reemplaza la contraseña demo publicada de la gerencia, no una ya cambiada", async () => {
  const { protegerGerencia, CREDENCIALES_DEMO } = await import("../src/credenciales.ts");
  const { query } = await import("../src/db.ts");
  const { hashPassword } = await import("../src/auth/session.ts");
  const demo = CREDENCIALES_DEMO[ADMIN];
  await query("UPDATE usuario SET password_hash = $2 WHERE email = $1", [ADMIN, await hashPassword(demo)]);
  const privada = "Clave-Privada-De-Gerencia-2026";
  assert.equal(await protegerGerencia(privada), 1);
  assert.equal((await pedir("/auth/login", { body: { email: ADMIN, password: demo } })).status, 401, "la demo publicada ya no entra");
  const login = await pedir("/auth/login", { body: { email: ADMIN, password: privada } });
  assert.equal(login.status, 200);
  assert.equal(await protegerGerencia("Otra-Clave-Distinta-2026"), 0, "si ya no usa la demo, no se toca");
  assert.equal((await pedir("/admin/usuarios", { como: ADMIN })).status, 401, "las sesiones con la contraseña anterior se cierran");
  tokens[ADMIN] = login.json.token;
});

test("despliegue sin contraseñas demo: la gerencia sin contraseña recibe ADMIN_PASSWORD; nadie entra sin contraseña", async () => {
  const { protegerGerencia } = await import("../src/credenciales.ts");
  const { query } = await import("../src/db.ts");
  await query("UPDATE usuario SET password_hash = NULL WHERE email = $1", [ADMIN]);
  assert.equal((await pedir("/auth/login", { body: { email: ADMIN, password: "" } })).status, 400, "contraseña vacía: datos inválidos");
  assert.equal((await pedir("/auth/login", { body: { email: ADMIN, password: "cualquier-cosa-2026" } })).status, 401, "sin contraseña asignada no se entra");
  const privada = "Clave-Del-Despliegue-2026";
  assert.equal(await protegerGerencia(privada), 1);
  const login = await pedir("/auth/login", { body: { email: ADMIN, password: privada } });
  assert.equal(login.status, 200);
  assert.equal(await protegerGerencia("Otra-Clave-Distinta-2026"), 0, "una vez asignada, no se vuelve a tocar");
  tokens[ADMIN] = login.json.token;
});

test("perfil: dispositivos, consentimientos y notificaciones son solo de cada persona", async () => {
  const { one, query } = await import("../src/db.ts");
  const fcm = "fcm-token-de-prueba-0123456789";
  assert.equal((await pedir("/me/dispositivos", { como: ROSA, body: { fcm_token: "corto", plataforma: "android" } })).status, 400);
  assert.equal((await pedir("/me/dispositivos", { como: ROSA, body: { fcm_token: fcm, plataforma: "otra" } })).status, 400);
  assert.equal((await pedir("/me/dispositivos", { como: ROSA, body: { fcm_token: fcm, plataforma: "android" } })).status, 204);
  assert.equal((await pedir("/me/dispositivos", { como: LUIS, body: { fcm_token: fcm, plataforma: "android" } })).status, 204);
  const dueno = await one("SELECT u.email FROM dispositivo d JOIN usuario u ON u.id = d.usuario_id WHERE d.fcm_token = $1", [fcm]);
  assert.equal(dueno.email, LUIS, "un teléfono recibe los avisos de la última cuenta que entró en él");

  const c = await one(
    "INSERT INTO consentimiento_datos (usuario_id, finalidad, version_politica) SELECT id, 'Prueba de revocación', 'v-prueba' FROM usuario WHERE email = $1 RETURNING id",
    [LUIS]);
  assert.ok((await pedir("/me/consentimientos", { como: LUIS })).json.some((x: any) => x.id === c.id));
  assert.ok(!(await pedir("/me/consentimientos", { como: ROSA })).json.some((x: any) => x.id === c.id), "no ve los de otro");
  assert.equal((await pedir(`/me/consentimientos/${c.id}/revocar`, { como: ROSA, method: "POST" })).status, 404, "no revoca los de otro");
  assert.equal((await pedir("/me/consentimientos/no-es-un-id/revocar", { como: LUIS, method: "POST" })).status, 400);
  const revocado = await pedir(`/me/consentimientos/${c.id}/revocar`, { como: LUIS, method: "POST" });
  assert.equal(revocado.status, 200);
  assert.equal(revocado.json.revocado, true);
  assert.ok(revocado.json.fecha_revocacion);
  assert.equal((await pedir(`/me/consentimientos/${c.id}/revocar`, { como: LUIS, method: "POST" })).status, 404, "revocar dos veces no cambia nada");

  const n = await one(
    "INSERT INTO notificacion (usuario_id, titulo, mensaje, tipo) SELECT id, 'Aviso de prueba', 'Solo para Geremy', 'CUENTA' FROM usuario WHERE email = $1 RETURNING id",
    [LUIS]);
  assert.ok((await pedir("/notificaciones", { como: LUIS })).json.some((x: any) => x.id === n.id && !x.leida));
  assert.ok(!(await pedir("/notificaciones", { como: ROSA })).json.some((x: any) => x.id === n.id));
  assert.equal((await pedir("/notificaciones/leer-todas", { como: LUIS, method: "POST" })).status, 204);
  const pendientes = await query("SELECT 1 FROM notificacion n JOIN usuario u ON u.id = n.usuario_id WHERE u.email = $1 AND NOT n.leida", [LUIS]);
  assert.equal(pendientes.length, 0);
});

test("registro con Firebase: sin Firebase configurado, un token ajeno no registra a nadie", async () => {
  const datos = { nombre: "Nueva Socia", email: "nueva.socia@gmail.com", telefono: "987111222", acepta_politica_datos: true, rol: "MAYORISTA" };
  assert.equal((await pedir("/auth/registro", { body: datos })).status, 401);
  assert.equal((await pedir("/auth/registro", { token: "token-de-otro-proveedor", body: datos })).status, 401);
  assert.equal((await pedir("/auth/registro", { como: ROSA, body: datos })).status, 409, "una cuenta de Junto ya está registrada");
});

test("gerencia: zonas, plazos de la cooperativa y solicitudes descartadas", async () => {
  const zona = { nombre: "Sector de prueba", distrito: "Breña", latitud: -12.06, longitud: -77.05 };
  assert.equal((await pedir("/admin/zonas", { como: ROSA, body: zona })).status, 403);
  assert.equal((await pedir("/admin/zonas", { como: ADMIN, body: { ...zona, latitud: 200 } })).status, 400);
  const nueva = await pedir("/admin/zonas", { como: ADMIN, body: zona });
  assert.equal(nueva.status, 201);
  assert.equal(Number(nueva.json.radio_km), 1.5, "radio por defecto");
  assert.equal(nueva.json.activa, true);
  const editada = await pedir(`/admin/zonas/${nueva.json.id}`, { como: ADMIN, method: "PATCH", body: { activa: false } });
  assert.equal(editada.status, 200);
  assert.equal(editada.json.activa, false);
  assert.equal(editada.json.nombre, zona.nombre, "lo que no se envía se conserva");
  assert.equal((await pedir("/admin/zonas/11111111-0000-0000-0000-00000000ffff", { como: ADMIN, method: "PATCH", body: { activa: true } })).status, 404);
  assert.ok(!(await pedir("/registro/zonas")).json.some((z: any) => z.id === nueva.json.id), "una zona inactiva no se ofrece al registrarse");

  const antes = (await pedir("/cooperativa")).json.dias_max_abierta;
  assert.equal((await pedir("/admin/cooperativa", { como: ROSA, method: "PATCH", body: { dias_max_abierta: 3 } })).status, 403);
  assert.equal((await pedir("/admin/cooperativa", { como: ADMIN, method: "PATCH", body: {} })).status, 400);
  assert.equal((await pedir("/admin/cooperativa", { como: ADMIN, method: "PATCH", body: { dias_max_abierta: 99 } })).status, 400);
  const coop = await pedir("/admin/cooperativa", { como: ADMIN, method: "PATCH", body: { dias_max_abierta: antes === 4 ? 5 : 4 } });
  assert.equal(coop.status, 200);
  assert.equal((await pedir("/cooperativa")).json.dias_max_abierta, coop.json.dias_max_abierta, "el cambio se ve al instante");
  assert.equal((await pedir("/admin/cooperativa", { como: ADMIN, method: "PATCH", body: { dias_max_abierta: antes } })).status, 200);

  const ANA = "anaflores.cardenas@hotmail.com";
  assert.equal((await pedir("/auth/recuperar", { body: { email: ANA } })).status, 202);
  const s = (await pedir("/admin/solicitudes", { como: ADMIN })).json.find((x: any) => x.email === ANA);
  assert.ok(s);
  assert.equal((await pedir("/admin/solicitudes/no-es-un-id/descartar", { como: ADMIN, method: "POST" })).status, 400);
  assert.equal((await pedir(`/admin/solicitudes/${s.id}/descartar`, { como: ADMIN, method: "POST" })).status, 204);
  assert.equal((await pedir(`/admin/solicitudes/${s.id}/descartar`, { como: ADMIN, method: "POST" })).status, 404);
  assert.ok(!(await pedir("/admin/solicitudes", { como: ADMIN })).json.some((x: any) => x.email === ANA));
  const auditoria = (await pedir("/admin/auditoria", { como: ADMIN })).json;
  assert.ok(auditoria.some((a: any) => a.accion === "DESCARTAR_SOLICITUD" && a.email === ANA));
  assert.ok(auditoria.some((a: any) => a.accion === "EDITAR_COOPERATIVA"));
});

test("credenciales: solo las cuentas sin contraseña reciben una; la gerencia usa ADMIN_PASSWORD", async () => {
  const { generarCredenciales } = await import("../src/credenciales.ts");
  const { query } = await import("../src/db.ts");
  const { readFileSync } = await import("node:fs");
  const CARMEN = "carmenhuaman.rios@outlook.com", VALLE = "vallefresco.ventas@outlook.com";
  const archivo = path.join(dir, "credenciales.txt");

  await query("UPDATE usuario SET password_hash = NULL WHERE email = ANY($1)", [[CARMEN, VALLE]]);
  const demo = await generarCredenciales({ demo: true, archivo });
  assert.equal(demo?.total, 2);
  const textoDemo = readFileSync(archivo, "utf8");
  assert.match(textoDemo, /Modo demo/);
  assert.ok(textoDemo.includes("Carmen@2026") && textoDemo.includes("Jorge@2026"), "en demo, la contraseña legible de cada cuenta");
  assert.equal((await pedir("/auth/login", { body: { email: CARMEN, password: "Carmen@2026" } })).status, 200);
  assert.equal(await generarCredenciales({ demo: true, archivo }), null, "sin cuentas pendientes no hace nada");

  const privada = "Clave-Privada-De-Gerencia-2026";
  await query("UPDATE usuario SET password_hash = NULL WHERE email = ANY($1)", [[CARMEN, ADMIN]]);
  const real = await generarCredenciales({ archivo, adminPassword: privada });
  assert.equal(real?.total, 2);
  const texto = readFileSync(archivo, "utf8");
  assert.doesNotMatch(texto, /Modo demo/);
  assert.ok(!texto.includes("Carmen@2026"), "fuera de demo la contraseña es aleatoria");
  assert.match(texto, /\(la de ADMIN_PASSWORD\)/);
  assert.ok(!texto.includes(privada), "la de la gerencia no se escribe en el archivo");
  const aleatoria = texto.split("\n").find((l) => l.includes(CARMEN))!.trim().split(/\s+/).at(-1)!;
  assert.equal((await pedir("/auth/login", { body: { email: CARMEN, password: aleatoria } })).status, 200);
  const login = await pedir("/auth/login", { body: { email: ADMIN, password: privada } });
  assert.equal(login.status, 200);
  tokens[ADMIN] = login.json.token;
});