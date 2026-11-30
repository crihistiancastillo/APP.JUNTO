import { Router } from "express";
import { z } from "zod";
import { crearToken, hashPassword, limpiarFallos, loginBloqueado, registrarFallo, verificarPassword } from "../auth/session.js";
import { one, query, tx } from "../db.js";
import { autenticar } from "../middleware/auth.js";
import { config } from "../config.js";
import { rucValido } from "../domain/cooperativa.js";
import { leerCliente, motivoBloqueo } from "../domain/plataforma.js";
import { conflict, forbidden, h, HttpError, notFound } from "../middleware/errors.js";
import { cooperativaPublica } from "../services/cooperativa.js";
import { mediosDePago } from "../payments/gateway.js";
import { normalizarCelular, problemaPassword } from "../domain/cuentas.js";
import { limitePorIp } from "../middleware/limite.js";
import { notificar } from "../services/notifications.js";
import { FINALIDAD_VALIDACION } from "../services/dataset.js";

export const publicRouter = Router();
export const comunRouter = Router();

const POLITICA_VIGENTE = "2026.1";

// ---------- Iniciar sesión ---------------------------------------------------
// Además del límite por correo, uno por conexión frena a quien prueba muchas cuentas a la vez.
// Es holgado porque un aula o un mercado comparten la misma IP.
const limiteLogin = limitePorIp(100, 15 * 60_000);

publicRouter.post("/auth/login", limiteLogin, h(async (req, res) => {
  const { email, password } = z.object({ email: z.string().trim().email(), password: z.string().min(1).max(200) }).parse(req.body);
  const clave = `${email.toLowerCase()}|${req.ip}`;
  if (loginBloqueado(clave)) throw new HttpError(429, "Demasiados intentos. Espera 15 minutos o usa «¿Olvidaste tu contraseña?».");
  const u = await one(
    `SELECT u.id, u.nombre, u.email, u.rol, u.estado, u.password_hash, u.token_version, u.debe_cambiar_password,
            c.zona_id, COALESCE(c.es_directiva, false) AS es_directiva FROM usuario u
     LEFT JOIN comerciante c ON c.usuario_id = u.id WHERE lower(u.email) = lower($1)`,
    [email],
  );
  // Mismo mensaje exista o no el correo: el login no debe revelar quién tiene cuenta.
  if (!(await verificarPassword(password, u?.password_hash))) {
    registrarFallo(clave);
    throw new HttpError(401, "Correo o contraseña incorrectos.");
  }
  limpiarFallos(clave);
  if (u.estado === "SUSPENDIDA") throw new HttpError(403, "Tu cuenta está suspendida. Comunícate con la gerencia de la cooperativa.", "SUSPENDIDA");
  if (u.estado === "PENDIENTE_VERIFICACION") {
    throw new HttpError(403, "Tu cuenta está en revisión. La gerencia valida tu RUC y te avisamos cuando esté activa (máximo 2 días hábiles).", "EN_REVISION");
  }
  // El administrador entra desde el navegador; socios y mayoristas, desde la app.
  const cliente = leerCliente(req.headers["x-junto-cliente"]);
  const bloqueo = motivoBloqueo(u.rol, cliente, config.accesoPorPlataforma);
  if (bloqueo) return res.status(403).json({ error: bloqueo, codigo: "PLATAFORMA" });
  await query("UPDATE usuario SET ultimo_acceso = now() WHERE id = $1", [u.id]);
  const { password_hash, token_version, estado, ...usuario } = u;
  res.json({ token: crearToken(u.id, token_version, cliente), usuario });
}));

// Reglas de la cooperativa: quién compra a quién, plazos máximos y aporte. Son públicas.
publicRouter.get("/cooperativa", h(async (_req, res) => {
  const medios = mediosDePago();
  res.json({
    ...(await cooperativaPublica()),
    acceso_por_plataforma: config.accesoPorPlataforma,
    medios_pago: medios,
    pagos_simulados: config.paymentGateway !== "culqi",
    cuenta_transferencia: medios.includes("TRANSFERENCIA") ? config.cuentaCooperativa : null,
  });
}));

// ---------- Crear cuenta desde la app ----------------------------------------
// Socios (comerciantes) y mayoristas se registran solos; la cuenta queda en revisión hasta que
// la gerencia valida el RUC. Nadie puede registrarse como gerencia ni como directiva.
const limiteRegistro = limitePorIp(20, 60 * 60_000, "Se crearon demasiadas cuentas desde esta conexión. Intenta en una hora.");
const limiteRecuperar = limitePorIp(10, 60 * 60_000);

// Sectores del mercado donde opera la cooperativa (para elegir el suyo al registrarse).
publicRouter.get("/registro/zonas", h(async (_req, res) => {
  res.json(await query("SELECT id, nombre, distrito FROM zona WHERE activa ORDER BY nombre"));
}));

const rucSchema = z.string().trim().refine(rucValido, "RUC inválido: revisa los 11 dígitos.");
const baseCuenta = z.object({
  nombre: z.string().trim().min(5, "Escribe tu nombre y apellido.").max(80),
  email: z.string().trim().toLowerCase().email("Escribe un correo válido.").max(120),
  telefono: z.string().transform((t, ctx) => normalizarCelular(t) ?? (ctx.addIssue({ code: "custom", message: "Escribe un celular de 9 dígitos que empiece en 9." }), z.NEVER)),
  password: z.string().max(200),
  acepta_politica_datos: z.literal(true, { errorMap: () => ({ message: "Debes aceptar la política de datos (Ley N.º 29733)." }) }),
});
const registroSchema = z.discriminatedUnion("rol", [
  baseCuenta.extend({
    rol: z.literal("COMERCIANTE"), ruc: rucSchema,
    razon_social: z.string().trim().min(2).max(120), nombre_comercial: z.string().trim().min(2).max(80),
    tipo_negocio: z.enum(["BODEGA", "PUESTO_MERCADO"]), direccion: z.string().trim().min(5).max(160),
    zona_id: z.string().uuid("Elige tu sector."),
    regimen_tributario: z.enum(["NRUS", "RER", "RMT", "GENERAL"]),
    categoria_nrus: z.union([z.literal(1), z.literal(2)]).optional(),
  }),
  baseCuenta.extend({
    rol: z.literal("MAYORISTA"), ruc: rucSchema.refine((r) => r.startsWith("20") || r.startsWith("10"), "El RUC debe empezar en 10 o 20."),
    razon_social: z.string().trim().min(2).max(120), direccion_almacen: z.string().trim().min(5).max(160),
  }),
]);

const yaRegistrado = (err: any) =>
  err?.code === "23505" || /duplicate key|unique constraint/i.test(err?.message ?? "")
    ? conflict("Ya existe una cuenta con ese correo o RUC. Si es tuya, usa «¿Olvidaste tu contraseña?».")
    : err;

publicRouter.post("/auth/registro-cuenta", limiteRegistro, h(async (req, res) => {
  const b = registroSchema.parse(req.body);
  const problema = problemaPassword(b.password, b.email);
  if (problema) throw new HttpError(400, problema);
  const hash = await hashPassword(b.password);
  const creado = await tx(async (db) => {
    const u = await one(
      `INSERT INTO usuario (nombre, email, telefono, rol, estado, password_hash)
       VALUES ($1, $2, $3, $4, 'PENDIENTE_VERIFICACION', $5) RETURNING id, nombre, email, rol, estado`,
      [b.nombre, b.email, b.telefono, b.rol, hash], db);
    if (b.rol === "COMERCIANTE") {
      const zona = await one("SELECT latitud, longitud FROM zona WHERE id = $1 AND activa", [b.zona_id], db);
      if (!zona) throw new HttpError(400, "Ese sector no está disponible.");
      await db.query(
        `INSERT INTO comerciante (usuario_id, ruc, razon_social, nombre_comercial, tipo_negocio, direccion, latitud, longitud, zona_id,
                                  regimen_tributario, categoria_nrus)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [u.id, b.ruc, b.razon_social, b.nombre_comercial, b.tipo_negocio, b.direccion, zona.latitud, zona.longitud, b.zona_id,
         b.regimen_tributario, b.regimen_tributario === "NRUS" ? (b.categoria_nrus ?? 1) : null]);
    } else {
      await db.query("INSERT INTO mayorista (usuario_id, ruc, razon_social, direccion_almacen) VALUES ($1,$2,$3,$4)",
        [u.id, b.ruc, b.razon_social, b.direccion_almacen]);
    }
    await db.query(
      "INSERT INTO consentimiento_datos (usuario_id, finalidad, version_politica) VALUES ($1, $2, $3)",
      [u.id, "Gestión de compras colectivas y notificaciones", POLITICA_VIGENTE]);
    const admins = (await query<{ id: string }>("SELECT id FROM usuario WHERE rol = 'ADMINISTRADOR' AND estado = 'ACTIVA'", [], db)).map((a) => a.id);
    await notificar(admins, {
      titulo: b.rol === "COMERCIANTE" ? "Nuevo socio por aprobar" : "Nuevo mayorista por aprobar",
      mensaje: `${b.rol === "COMERCIANTE" ? b.nombre_comercial : b.razon_social} (RUC ${b.ruc}) pidió unirse. Valida su RUC en Usuarios.`,
      tipo: "CUENTA",
      referencia: u.id,
    }, db);
    return u;
  }).catch((e) => { throw yaRegistrado(e); });
  res.status(201).json({
    ...creado,
    mensaje: "Recibimos tu solicitud. La gerencia valida tu RUC y te avisamos cuando tu cuenta esté activa (máximo 2 días hábiles).",
  });
}));

// ---------- ¿Olvidaste tu contraseña? ---------------------------------------
// Sin correo saliente, la gerencia atiende la solicitud: genera una contraseña temporal y se la
// comunica a la persona por su celular registrado. Al entrar, la app le pide crear una nueva.
// La respuesta es la misma exista o no la cuenta, para no revelar quién está registrado.
publicRouter.post("/auth/recuperar", limiteRecuperar, h(async (req, res) => {
  const { email } = z.object({ email: z.string().trim().toLowerCase().email("Escribe un correo válido.") }).parse(req.body);
  const u = await one("SELECT id, nombre, rol FROM usuario WHERE lower(email) = $1 AND estado <> 'SUSPENDIDA' AND password_hash IS NOT NULL", [email]);
  if (u) {
    const nueva = await one(
      `INSERT INTO solicitud_acceso (usuario_id) VALUES ($1)
       ON CONFLICT (usuario_id) WHERE estado = 'PENDIENTE' DO NOTHING RETURNING id`, [u.id]);
    if (nueva) {
      const admins = (await query<{ id: string }>("SELECT id FROM usuario WHERE rol = 'ADMINISTRADOR' AND estado = 'ACTIVA' AND id <> $1", [u.id])).map((a) => a.id);
      await notificar(admins, { titulo: "Solicitud de acceso", mensaje: `${u.nombre} olvidó su contraseña. Atiéndela en Usuarios.`, tipo: "CUENTA", referencia: u.id });
    }
  }
  res.status(202).json({
    mensaje: "Si el correo está registrado, la gerencia te llamará o escribirá a tu celular con una contraseña temporal (en horario de oficina, el mismo día).",
  });
}));

// ---------- Registro con Firebase ------------------------------------------
publicRouter.post("/auth/registro", autenticar({ permitirSinRegistro: true }), h(async (req, res) => {
  if (req.user) throw conflict("Esta cuenta ya está registrada.");
  const base = z.object({
    nombre: z.string().trim().min(2).max(80),
    email: z.string().trim().toLowerCase().email().max(120),
    telefono: z.string().min(6).max(20),
    acepta_politica_datos: z.literal(true, { errorMap: () => ({ message: "Debes aceptar la política de datos (Ley N.º 29733)." }) }),
  });
  const ruc = z.string().trim().refine(rucValido, "RUC inválido: revisa los 11 dígitos.");
  const body = z.discriminatedUnion("rol", [
    base.extend({
      rol: z.literal("COMERCIANTE"), ruc, razon_social: z.string().trim().min(2).max(120), nombre_comercial: z.string().trim().max(80).optional(),
      tipo_negocio: z.enum(["BODEGA", "PUESTO_MERCADO"]), es_mype: z.boolean().default(true),
      direccion: z.string().trim().min(5).max(160), latitud: z.number().min(-90).max(90), longitud: z.number().min(-180).max(180),
      regimen_tributario: z.enum(["NRUS", "RER", "RMT", "GENERAL"]).default("NRUS"),
      categoria_nrus: z.union([z.literal(1), z.literal(2)]).optional(),
    }),
    base.extend({ rol: z.literal("MAYORISTA"), ruc, razon_social: z.string().trim().min(2).max(120), direccion_almacen: z.string().trim().min(5).max(160) }),
  ]).parse(req.body);

  const usuario = await tx(async (db) => {
    // Igual que el registro con contraseña: toda cuenta nueva queda en revisión hasta que la
    // gerencia valida su RUC (antes un socio por Firebase quedaba activo sin revisión).
    const u = await one(
      "INSERT INTO usuario (firebase_uid, nombre, email, telefono, rol, estado) VALUES ($1,$2,$3,$4,$5,'PENDIENTE_VERIFICACION') RETURNING id, nombre, email, rol, estado",
      [req.firebaseUid, body.nombre, body.email, body.telefono, body.rol],
      db,
    );
    if (body.rol === "COMERCIANTE") {
      // Asigna la zona activa más cercana al negocio.
      const zona = await one(
        `SELECT id FROM zona WHERE activa ORDER BY
           (latitud - $1) ^ 2 + ((longitud - $2) * cos(radians($1))) ^ 2 LIMIT 1`,
        [body.latitud, body.longitud],
        db,
      );
      if (!zona) throw new HttpError(400, "Aún no operamos en tu zona.");
      await db.query(
        `INSERT INTO comerciante (usuario_id, ruc, razon_social, nombre_comercial, tipo_negocio, es_mype, direccion, latitud, longitud, zona_id,
                                  regimen_tributario, categoria_nrus)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [u.id, body.ruc, body.razon_social, body.nombre_comercial ?? null, body.tipo_negocio, body.es_mype,
         body.direccion, body.latitud, body.longitud, zona.id,
         body.regimen_tributario, body.regimen_tributario === "NRUS" ? (body.categoria_nrus ?? 2) : null],
      );
    } else {
      await db.query("INSERT INTO mayorista (usuario_id, ruc, razon_social, direccion_almacen) VALUES ($1,$2,$3,$4)",
        [u.id, body.ruc, body.razon_social, body.direccion_almacen]);
    }
    await db.query(
      "INSERT INTO consentimiento_datos (usuario_id, finalidad, version_politica) VALUES ($1, $2, $3)",
      [u.id, "Gestión de compras colectivas y notificaciones", POLITICA_VIGENTE],
    );
    return u;
  });
  res.status(201).json(usuario);
}));

// ---------- Perfil ---------------------------------------------------------
comunRouter.get("/me", h(async (req, res) => {
  const me = req.user!;
  const perfil = await one(
    `SELECT u.id, u.nombre, u.email, u.telefono, u.rol, u.estado, u.fecha_registro, u.debe_cambiar_password,
            c.ruc AS c_ruc, c.razon_social AS c_razon, c.nombre_comercial, c.tipo_negocio, c.es_mype, c.direccion,
            c.zona_id, COALESCE(c.es_directiva, false) AS es_directiva, z.nombre AS zona, z.distrito,
            c.regimen_tributario, c.categoria_nrus,
            m.ruc AS m_ruc, m.razon_social AS m_razon, m.direccion_almacen
     FROM usuario u LEFT JOIN comerciante c ON c.usuario_id = u.id LEFT JOIN zona z ON z.id = c.zona_id
     LEFT JOIN mayorista m ON m.usuario_id = u.id WHERE u.id = $1`,
    [me.id],
  );
  const { c_ruc, m_ruc, c_razon, m_razon, ...resto } = perfil;
  res.json({ ...resto, ruc: c_ruc ?? m_ruc, razon_social: c_razon ?? m_razon });
}));

comunRouter.patch("/me", h(async (req, res) => {
  const b = z.object({
    nombre: z.string().trim().min(2).max(80).optional(),
    telefono: z.string().max(20).transform((t, ctx) => normalizarCelular(t) ?? (ctx.addIssue({ code: "custom", message: "Escribe un celular de 9 dígitos que empiece en 9." }), z.NEVER)).optional(),
  }).parse(req.body);
  res.json(await one(
    "UPDATE usuario SET nombre = COALESCE($2, nombre), telefono = COALESCE($3, telefono) WHERE id = $1 RETURNING id, nombre, telefono",
    [req.user!.id, b.nombre ?? null, b.telefono ?? null],
  ));
}));

comunRouter.post("/me/password", h(async (req, res) => {
  const b = z.object({ actual: z.string().min(1).max(200), nueva: z.string().max(200) }).parse(req.body);
  const u = await one("SELECT password_hash FROM usuario WHERE id = $1", [req.user!.id]);
  if (!(await verificarPassword(b.actual, u.password_hash))) throw new HttpError(400, "La contraseña actual no es correcta.");
  const problema = problemaPassword(b.nueva, req.user!.email);
  if (problema) throw new HttpError(400, problema);
  if (b.nueva === b.actual) throw new HttpError(400, "La nueva contraseña debe ser distinta de la actual.");
  // Subir la versión cierra las demás sesiones; este dispositivo recibe un token nuevo.
  const r = await one(
    `UPDATE usuario SET password_hash = $2, token_version = token_version + 1, debe_cambiar_password = false
     WHERE id = $1 RETURNING token_version`,
    [req.user!.id, await hashPassword(b.nueva)]);
  await query("UPDATE solicitud_acceso SET estado = 'ATENDIDA', fecha_atencion = COALESCE(fecha_atencion, now()) WHERE usuario_id = $1 AND estado = 'PENDIENTE'", [req.user!.id]);
  res.json({ token: crearToken(req.user!.id, r.token_version, leerCliente(req.headers["x-junto-cliente"])) });
}));

comunRouter.post("/me/dispositivos", h(async (req, res) => {
  const b = z.object({ fcm_token: z.string().min(10).max(4096), plataforma: z.enum(["ios", "android", "web"]) }).parse(req.body);
  await query(
    `INSERT INTO dispositivo (usuario_id, fcm_token, plataforma) VALUES ($1, $2, $3)
     ON CONFLICT (fcm_token) DO UPDATE SET usuario_id = EXCLUDED.usuario_id, actualizado = now()`,
    [req.user!.id, b.fcm_token, b.plataforma],
  );
  res.status(204).end();
}));

comunRouter.get("/me/consentimientos", h(async (req, res) => {
  res.json(await query("SELECT * FROM consentimiento_datos WHERE usuario_id = $1 ORDER BY fecha_aceptacion DESC", [req.user!.id]));
}));

comunRouter.post("/me/consentimientos/:id/revocar", h(async (req, res) => {
  const c = await one(
    `UPDATE consentimiento_datos SET revocado = true, fecha_revocacion = now()
     WHERE id = $1 AND usuario_id = $2 AND NOT revocado RETURNING *`,
    [req.params.id, req.user!.id],
  );
  if (!c) throw notFound("El consentimiento");
  res.json(c);
}));

// Consentimiento para una finalidad adicional (hoy: validar el modelo con las compras del cuaderno).
comunRouter.post("/me/consentimientos", h(async (req, res) => {
  const { finalidad } = z.object({ finalidad: z.literal("VALIDACION_MODELO", { errorMap: () => ({ message: "Finalidad desconocida." }) }) }).parse(req.body);
  const texto = finalidad === "VALIDACION_MODELO" ? FINALIDAD_VALIDACION : finalidad;
  const vigente = await one("SELECT * FROM consentimiento_datos WHERE usuario_id = $1 AND finalidad = $2 AND NOT revocado", [req.user!.id, texto]);
  if (vigente) return res.json(vigente);
  res.status(201).json(await one(
    "INSERT INTO consentimiento_datos (usuario_id, finalidad, version_politica) VALUES ($1, $2, $3) RETURNING *",
    [req.user!.id, texto, POLITICA_VIGENTE]));
}));

// ---------- Ley N.º 29733: derechos ARCO ------------------------------------
// Acceso: la persona descarga todo lo que la cooperativa guarda de ella, en un archivo legible.
comunRouter.get("/me/datos", h(async (req, res) => {
  const id = req.user!.id;
  const [usuario, comerciante, mayorista, consentimientos, participaciones, ventas, compras, solicitudes, predicciones] = await Promise.all([
    one("SELECT id, nombre, email, telefono, rol, estado, fecha_registro, ultimo_acceso FROM usuario WHERE id = $1", [id]),
    one(`SELECT c.ruc, c.razon_social, c.nombre_comercial, c.tipo_negocio, c.es_mype, c.direccion, c.regimen_tributario, c.categoria_nrus,
                c.rubro, z.nombre AS zona FROM comerciante c LEFT JOIN zona z ON z.id = c.zona_id WHERE c.usuario_id = $1`, [id]),
    one("SELECT ruc, razon_social, direccion_almacen FROM mayorista WHERE usuario_id = $1", [id]),
    query("SELECT finalidad, version_politica, fecha_aceptacion, revocado, fecha_revocacion FROM consentimiento_datos WHERE usuario_id = $1 ORDER BY fecha_aceptacion", [id]),
    query(`SELECT pg.codigo, pr.nombre AS producto, i.cantidad, i.precio_unitario, pa.subtotal, pa.aporte, pa.estado_pago, pa.fecha_union
           FROM participacion pa JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id JOIN item_pedido i ON i.participacion_id = pa.id
           JOIN producto pr ON pr.id = i.producto_id WHERE pa.comerciante_id = $1 ORDER BY pa.fecha_union`, [id]),
    query(`SELECT pr.nombre AS producto, v.unidades, v.precio_unitario, v.modalidad, v.fecha FROM venta_minorista v
           JOIN producto pr ON pr.id = v.producto_id WHERE v.comerciante_id = $1 ORDER BY v.fecha`, [id]),
    query(`SELECT pr.nombre AS producto, ce.fecha, ce.paquetes, ce.precio_paquete, ce.fuente FROM compra_externa ce
           JOIN producto pr ON pr.id = ce.producto_id WHERE ce.comerciante_id = $1 ORDER BY ce.fecha`, [id]),
    query("SELECT tipo, detalle, estado, fecha, respuesta, fecha_atencion FROM solicitud_arco WHERE usuario_id = $1 ORDER BY fecha", [id]),
    one("SELECT count(*)::int AS consultas FROM prediccion_log WHERE usuario_id = $1", [id]),
  ]);
  res.setHeader("Content-Disposition", 'attachment; filename="mis-datos-junto.json"');
  res.json({
    generado: new Date().toISOString(),
    responsable: "Cooperativa Junto (MVP académico). Ley N.º 29733 y su Reglamento (D.S. N.º 016-2024-JUS).",
    usuario, comerciante, mayorista, consentimientos, participaciones, ventas_al_publico: ventas, compras_registradas: compras,
    solicitudes_arco: solicitudes, consultas_al_modelo: predicciones?.consultas ?? 0,
  });
}));

comunRouter.get("/me/solicitudes-arco", h(async (req, res) => {
  res.json(await query("SELECT id, tipo, detalle, estado, fecha, respuesta, fecha_atencion FROM solicitud_arco WHERE usuario_id = $1 ORDER BY fecha DESC", [req.user!.id]));
}));

comunRouter.post("/me/solicitudes-arco", h(async (req, res) => {
  const b = z.object({
    tipo: z.enum(["ACCESO", "RECTIFICACION", "CANCELACION", "OPOSICION"], { errorMap: () => ({ message: "Elige qué derecho quieres ejercer." }) }),
    detalle: z.string().trim().max(1000, "Escribe como máximo 1000 caracteres.").optional(),
  }).parse(req.body);
  const s = await one("INSERT INTO solicitud_arco (usuario_id, tipo, detalle) VALUES ($1, $2, $3) RETURNING id, tipo, estado, fecha",
    [req.user!.id, b.tipo, b.detalle ?? null]);
  const admins = (await query<{ id: string }>("SELECT id FROM usuario WHERE rol = 'ADMINISTRADOR' AND estado = 'ACTIVA' AND id <> $1", [req.user!.id])).map((a) => a.id);
  await notificar(admins, { titulo: "Solicitud de datos personales", mensaje: `${req.user!.nombre} pidió ${b.tipo.toLowerCase()} de sus datos (Ley N.º 29733).`,
                            tipo: "CUENTA", referencia: req.user!.id });
  res.status(201).json(s);
}));

// ---------- Zonas / comunidades -------------------------------------------
// Confidencial: nunca se listan los comercios de una zona. El comerciante ve la
// actividad solo de la suya; el mayorista, únicamente el nombre de las zonas.
comunRouter.get("/zonas", h(async (req, res) => {
  const { rol, zona_id } = req.user!;
  const filas = await query(
    `SELECT z.id, z.nombre, z.distrito, z.latitud, z.longitud, z.activa,
            (SELECT count(*) FROM comerciante c WHERE c.zona_id = z.id)::int AS miembros,
            (SELECT count(*) FROM pedido_grupal pg WHERE pg.zona_id = z.id AND pg.estado = 'ABIERTO')::int AS pedidos_activos,
            COALESCE(z.id = $1::uuid, false) AS es_mia
     FROM zona z WHERE z.activa OR $2 ORDER BY COALESCE(z.id = $1::uuid, false) DESC, z.nombre`,
    [zona_id, rol === "ADMINISTRADOR"],
  );
  if (rol === "ADMINISTRADOR") return res.json(filas);
  res.json(filas.map(({ id, nombre, distrito, es_mia, miembros, pedidos_activos }) =>
    rol === "COMERCIANTE"
      ? { id, nombre, distrito, es_mia, miembros, pedidos_activos: es_mia ? pedidos_activos : null }
      : { id, nombre, distrito }));
}));

// ---------- Recibir notificaciones ----------------------------------------
comunRouter.get("/notificaciones", h(async (req, res) => {
  res.json(await query(
    "SELECT * FROM notificacion WHERE usuario_id = $1 ORDER BY fecha_envio DESC LIMIT 50", [req.user!.id],
  ));
}));

comunRouter.post("/notificaciones/leer-todas", h(async (req, res) => {
  await query("UPDATE notificacion SET leida = true WHERE usuario_id = $1 AND NOT leida", [req.user!.id]);
  res.status(204).end();
}));
