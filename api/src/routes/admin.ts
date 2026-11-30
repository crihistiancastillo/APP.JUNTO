/** Panel de administración: el único lugar donde se ven datos de varios comercios a la vez. */
import { Router, type Request } from "express";
import { z } from "zod";
import { generarPassword, hashPassword } from "../auth/session.js";
import { config } from "../config.js";
import { one, query, tx } from "../db.js";
import { rucValido } from "../domain/cooperativa.js";
import { requiereRol } from "../middleware/auth.js";
import { conflict, forbidden, h, HttpError, notFound } from "../middleware/errors.js";
import { cooperativaPublica, olvidarCooperativa } from "../services/cooperativa.js";
import { aCsv, aCsvReales, filasDataset, filasRegistrosReales, resumenDatos } from "../services/dataset.js";
import { ml, prediccionesDemandaZona } from "../services/ml.js";
import { monitoreoModelo } from "../services/monitoreo.js";
import { notificar } from "../services/notifications.js";
import { configMl } from "../services/registro-ml.js";

export const adminRouter = Router();
adminRouter.use(requiereRol("ADMINISTRADOR"));

const auditar = (req: Request, accion: string, usuarioId: string | null, detalle?: string, db?: any) =>
  query("INSERT INTO auditoria (admin_id, accion, usuario_id, detalle) VALUES ($1, $2, $3, $4)",
    [req.user!.id, accion, usuarioId, detalle ?? null], db);

// ---------- Indicadores -----------------------------------------------------
adminRouter.get("/indicadores", h(async (_req, res) => {
  const mensual = await query("SELECT * FROM v_indicadores ORDER BY periodo DESC LIMIT 12");
  const global = await one(
    `SELECT round(avg(pc.porcentaje_descuento) FILTER (WHERE pc.estado = 'ACEPTADO'), 2) AS descuento_promedio,
            round((avg(extract(epoch FROM pg.fecha_cierre - pg.fecha_creacion)) / 3600)::numeric, 1) AS horas_promedio_armado,
            count(DISTINCT pg.id) FILTER (WHERE pg.estado = 'ENTREGADO')::int AS pedidos_completados,
            (SELECT COALESCE(SUM(monto_bruto - monto_neto), 0) FROM pedido_consolidado WHERE estado = 'ACEPTADO') AS ahorro_total,
            (SELECT count(*) FROM comerciante)::int AS comercios,
            (SELECT count(*) FROM usuario WHERE rol = 'MAYORISTA' AND estado = 'PENDIENTE_VERIFICACION')::int AS mayoristas_por_verificar
     FROM pedido_grupal pg LEFT JOIN pedido_consolidado pc ON pc.id = pg.pedido_consolidado_id`,
  );
  const porZona = await query(
    `SELECT z.nombre, count(pg.id)::int AS pedidos,
            round(avg(pc.porcentaje_descuento) FILTER (WHERE pc.estado = 'ACEPTADO'), 1) AS descuento_promedio
     FROM zona z LEFT JOIN pedido_grupal pg ON pg.zona_id = z.id
     LEFT JOIN pedido_consolidado pc ON pc.id = pg.pedido_consolidado_id
     GROUP BY z.id ORDER BY pedidos DESC`,
  );
  res.json({ global, mensual, por_zona: porZona });
}));

// ---------- Ventas ----------------------------------------------------------
// Una venta es un pago aprobado. Perú no cambia de horario: los meses se cortan a UTC-5.
const LIMA = "AT TIME ZONE INTERVAL '-05:00'";
const mesSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes inválido (AAAA-MM).");

function rangoMes(mes: string) {
  const [a, m] = mes.split("-").map(Number);
  const hora = (anio: number, mesIdx: number) => new Date(Date.UTC(anio, mesIdx, 1, 5)).toISOString();
  return { desde: hora(a, m - 1), hasta: hora(a, m), anteriorDesde: hora(a, m - 2), dias: new Date(Date.UTC(a, m, 0)).getUTCDate() };
}
const mesActual = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 7);

const SQL_MOVIMIENTOS = `
  SELECT p.id, p.fecha, p.monto, p.metodo, pg.codigo, c.nombre_comercial AS comercio, c.ruc,
         m.razon_social AS mayorista, z.nombre AS zona
  FROM pago p
  JOIN participacion pa ON pa.id = p.participacion_id
  JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
  JOIN comerciante c ON c.usuario_id = pa.comerciante_id
  JOIN mayorista m ON m.usuario_id = pg.mayorista_id
  JOIN zona z ON z.id = pg.zona_id
  WHERE p.estado = 'APROBADO' AND p.fecha >= $1 AND p.fecha < $2
  ORDER BY p.fecha DESC`;

adminRouter.get("/ventas", h(async (req, res) => {
  const mes = mesSchema.parse(req.query.mes ?? mesActual());
  const { desde, hasta, anteriorDesde, dias } = rangoMes(mes);
  const rango = [desde, hasta];

  const resumen = await one(
    `SELECT COALESCE(SUM(p.monto), 0) AS total, count(*)::int AS transacciones,
            count(DISTINCT pa.comerciante_id)::int AS comercios, COALESCE(SUM(pa.aporte), 0) AS fondo
     FROM pago p JOIN participacion pa ON pa.id = p.participacion_id
     WHERE p.estado = 'APROBADO' AND p.fecha >= $1 AND p.fecha < $2`, rango);
  const anterior = await one(
    "SELECT COALESCE(SUM(monto), 0) AS total FROM pago WHERE estado = 'APROBADO' AND fecha >= $1 AND fecha < $2",
    [anteriorDesde, desde]);
  const acumulado = await one(
    "SELECT COALESCE(SUM(monto), 0) AS total, count(*)::int AS transacciones FROM pago WHERE estado = 'APROBADO'");

  const filasDia = await query(
    `SELECT to_char(fecha ${LIMA}, 'YYYY-MM-DD') AS dia, SUM(monto) AS total, count(*)::int AS transacciones
     FROM pago WHERE estado = 'APROBADO' AND fecha >= $1 AND fecha < $2 GROUP BY 1`, rango);
  const porDia = new Map(filasDia.map((f) => [f.dia, f]));

  const desglose = (columna: string, joins: string) => query(
    `SELECT ${columna} AS nombre, SUM(p.monto) AS total, count(*)::int AS transacciones
     FROM pago p JOIN participacion pa ON pa.id = p.participacion_id
     JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id ${joins}
     WHERE p.estado = 'APROBADO' AND p.fecha >= $1 AND p.fecha < $2
     GROUP BY 1 ORDER BY total DESC`, rango);
  const [porMayorista, porZona, porComercio, porMetodo] = await Promise.all([
    desglose("m.razon_social", "JOIN mayorista m ON m.usuario_id = pg.mayorista_id"),
    desglose("z.nombre", "JOIN zona z ON z.id = pg.zona_id"),
    desglose("c.nombre_comercial", "JOIN comerciante c ON c.usuario_id = pa.comerciante_id"),
    desglose("p.metodo::text", ""),
  ]);
  const porProducto = await query(
    `SELECT pr.nombre, SUM(i.cantidad * i.precio_unitario) AS total, SUM(i.cantidad)::int AS unidades
     FROM pago p JOIN item_pedido i ON i.participacion_id = p.participacion_id JOIN producto pr ON pr.id = i.producto_id
     WHERE p.estado = 'APROBADO' AND p.fecha >= $1 AND p.fecha < $2 GROUP BY 1 ORDER BY total DESC LIMIT 10`, rango);
  const historico = await query(
    `SELECT to_char(fecha ${LIMA}, 'YYYY-MM') AS mes, SUM(monto) AS total, count(*)::int AS transacciones
     FROM pago WHERE estado = 'APROBADO' AND fecha < $1 GROUP BY 1 ORDER BY 1 DESC LIMIT 12`, [hasta]);
  const movimientos = await query(`${SQL_MOVIMIENTOS} LIMIT 200`, rango);

  res.json({
    mes,
    total: resumen.total,
    transacciones: resumen.transacciones,
    comercios: resumen.comercios,
    ticket_promedio: resumen.transacciones ? Math.round((resumen.total / resumen.transacciones) * 100) / 100 : 0,
    fondo: resumen.fondo,
    a_mayoristas: Math.round((resumen.total - resumen.fondo) * 100) / 100,
    mes_anterior: anterior.total,
    variacion_pct: anterior.total > 0 ? Math.round(((resumen.total - anterior.total) / anterior.total) * 1000) / 10 : null,
    acumulado,
    por_dia: Array.from({ length: dias }, (_, i) => {
      const dia = `${mes}-${String(i + 1).padStart(2, "0")}`;
      return { dia, total: porDia.get(dia)?.total ?? 0, transacciones: porDia.get(dia)?.transacciones ?? 0 };
    }),
    por_mayorista: porMayorista, por_zona: porZona, por_comercio: porComercio, por_metodo: porMetodo, por_producto: porProducto,
    historico: historico.reverse(),
    movimientos,
  });
}));

// Evita que una hoja de cálculo ejecute como fórmula un valor escrito por un usuario.
const celdaCsv = (v: unknown) => {
  const t = String(v ?? "");
  return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
};

adminRouter.get("/ventas/exportar", h(async (req, res) => {
  const mes = mesSchema.parse(req.query.mes ?? mesActual());
  const { desde, hasta } = rangoMes(mes);
  const filas = await query(SQL_MOVIMIENTOS, [desde, hasta]);
  const cabecera = ["Fecha", "Pedido", "Comercio", "RUC", "Mayorista", "Zona", "Metodo", "Monto (S/)"];
  const cuerpo = filas.map((f) => [new Date(f.fecha).toISOString(), f.codigo, f.comercio, f.ruc, f.mayorista, f.zona, f.metodo]
    .map(celdaCsv).concat(Number(f.monto).toFixed(2)).join(","));
  await auditar(req, "EXPORTAR_VENTAS", null, mes);
  res.type("text/csv; charset=utf-8").attachment(`ventas-junto-${mes}.csv`)
    .send("﻿" + [cabecera.map(celdaCsv).join(","), ...cuerpo].join("\r\n"));
}));

// ---------- Gestión de usuarios ---------------------------------------------
const SQL_USUARIOS = `
  SELECT u.id, u.nombre, u.email, u.telefono, u.rol, u.estado, u.fecha_registro, u.ultimo_acceso,
         COALESCE(c.nombre_comercial, m.razon_social) AS negocio, COALESCE(c.ruc, m.ruc) AS ruc,
         c.regimen_tributario, c.categoria_nrus,
         c.zona_id, z.nombre AS zona, c.es_mype, COALESCE(c.es_directiva, false) AS es_directiva,
         c.direccion, c.tipo_negocio, m.direccion_almacen, u.debe_cambiar_password,
         EXISTS (SELECT 1 FROM solicitud_acceso s WHERE s.usuario_id = u.id AND s.estado = 'PENDIENTE') AS pide_acceso
  FROM usuario u LEFT JOIN comerciante c ON c.usuario_id = u.id LEFT JOIN zona z ON z.id = c.zona_id
  LEFT JOIN mayorista m ON m.usuario_id = u.id`;

adminRouter.get("/usuarios", h(async (req, res) => {
  const f = z.object({
    rol: z.enum(["COMERCIANTE", "MAYORISTA", "ADMINISTRADOR"]).optional(),
    estado: z.enum(["ACTIVA", "SUSPENDIDA", "PENDIENTE_VERIFICACION"]).optional(),
    q: z.string().max(80).optional(),
  }).parse(req.query);
  res.json(await query(
    `${SQL_USUARIOS}
     WHERE ($1::rol_usuario IS NULL OR u.rol = $1) AND ($2::estado_cuenta IS NULL OR u.estado = $2)
       AND ($3::text IS NULL OR u.nombre ILIKE '%' || $3 || '%' OR u.email ILIKE '%' || $3 || '%'
            OR COALESCE(c.nombre_comercial, m.razon_social, '') ILIKE '%' || $3 || '%' OR COALESCE(c.ruc, m.ruc, '') LIKE '%' || $3 || '%')
     ORDER BY (u.estado = 'PENDIENTE_VERIFICACION') DESC, u.rol, u.nombre`,
    [f.rol ?? null, f.estado ?? null, f.q?.trim() || null],
  ));
}));

const ruc = z.string().trim().refine(rucValido, "RUC inválido: revisa los 11 dígitos.");
const regimen = z.enum(["NRUS", "RER", "RMT", "GENERAL"]);
const datosBase = { nombre: z.string().min(2), email: z.string().email(), telefono: z.string().min(6).optional() };
const nuevoUsuario = z.discriminatedUnion("rol", [
  z.object({ rol: z.literal("ADMINISTRADOR"), ...datosBase }),
  z.object({
    rol: z.literal("COMERCIANTE"), ...datosBase,
    ruc, razon_social: z.string().min(2), nombre_comercial: z.string().min(2), tipo_negocio: z.enum(["BODEGA", "PUESTO_MERCADO"]),
    direccion: z.string().min(5), zona_id: z.string().uuid(),
    regimen_tributario: regimen.default("NRUS"), categoria_nrus: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
  }),
  z.object({ rol: z.literal("MAYORISTA"), ...datosBase, ruc, razon_social: z.string().min(2), direccion_almacen: z.string().min(5) }),
]);

const errorDuplicado = (err: any) =>
  err?.code === "23505" || /duplicate key|unique constraint/i.test(err?.message ?? "")
    ? conflict("Ya existe una cuenta con ese correo o RUC.")
    : err;

adminRouter.post("/usuarios", h(async (req, res) => {
  const b = nuevoUsuario.parse(req.body);
  const password = generarPassword();
  const hash = await hashPassword(password);
  const creado = await tx(async (db) => {
    const u = await one(
      `INSERT INTO usuario (nombre, email, telefono, rol, password_hash, debe_cambiar_password) VALUES ($1, lower($2), $3, $4, $5, true)
       RETURNING id, nombre, email, rol, estado`,
      [b.nombre, b.email, b.telefono ?? null, b.rol, hash], db);
    if (b.rol === "COMERCIANTE") {
      const zona = await one("SELECT latitud, longitud FROM zona WHERE id = $1", [b.zona_id], db);
      if (!zona) throw new HttpError(400, "La zona no existe.");
      await db.query(
        `INSERT INTO comerciante (usuario_id, ruc, razon_social, nombre_comercial, tipo_negocio, direccion, latitud, longitud, zona_id,
                                  regimen_tributario, categoria_nrus)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [u.id, b.ruc, b.razon_social, b.nombre_comercial, b.tipo_negocio, b.direccion, zona.latitud, zona.longitud, b.zona_id,
         b.regimen_tributario, b.regimen_tributario === "NRUS" ? (b.categoria_nrus ?? 2) : null]);
    } else if (b.rol === "MAYORISTA") {
      await db.query("INSERT INTO mayorista (usuario_id, ruc, razon_social, direccion_almacen) VALUES ($1,$2,$3,$4)",
        [u.id, b.ruc, b.razon_social, b.direccion_almacen]);
    }
    await auditar(req, "CREAR_USUARIO", u.id, b.rol, db);
    return u;
  }).catch((e) => { throw errorDuplicado(e); });
  // La contraseña temporal solo se muestra en esta respuesta; no se guarda en claro.
  res.status(201).json({ ...creado, password_temporal: password });
}));

adminRouter.patch("/usuarios/:id", h(async (req, res) => {
  const b = z.object({
    estado: z.enum(["ACTIVA", "SUSPENDIDA"]).optional(),
    nombre: z.string().min(2).optional(),
    email: z.string().email().optional(),
    telefono: z.string().min(6).optional(),
    zona_id: z.string().uuid().optional(),
    nombre_comercial: z.string().min(2).optional(),
    es_directiva: z.boolean().optional(),
    regimen_tributario: regimen.optional(),
    categoria_nrus: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
  }).parse(req.body);
  const datosSocio = b.zona_id || b.nombre_comercial || b.es_directiva != null || b.regimen_tributario || b.categoria_nrus !== undefined;
  if (b.estado === "SUSPENDIDA" && req.params.id === req.user!.id) throw forbidden("No puedes suspender tu propia cuenta.");

  const u = await tx(async (db) => {
    const actual = await one("SELECT id, rol, estado FROM usuario WHERE id = $1 FOR UPDATE", [req.params.id], db);
    if (!actual) throw notFound("El usuario");
    if (datosSocio && actual.rol !== "COMERCIANTE") {
      throw new HttpError(400, "La zona, el nombre comercial, la directiva y el régimen tributario solo aplican a socios.");
    }
    const fila = await one(
      `UPDATE usuario SET estado = COALESCE($2::estado_cuenta, estado), nombre = COALESCE($3, nombre),
         email = COALESCE(lower($4), email), telefono = COALESCE($5, telefono)
       WHERE id = $1 RETURNING id, nombre, email, telefono, rol, estado`,
      [req.params.id, b.estado ?? null, b.nombre ?? null, b.email ?? null, b.telefono ?? null], db);
    if (datosSocio) {
      await db.query(
        `UPDATE comerciante SET zona_id = COALESCE($2, zona_id), nombre_comercial = COALESCE($3, nombre_comercial),
           es_directiva = COALESCE($4, es_directiva), regimen_tributario = COALESCE($5, regimen_tributario),
           categoria_nrus = CASE WHEN COALESCE($5, regimen_tributario) = 'NRUS' THEN COALESCE($6, categoria_nrus, 2) ELSE NULL END
         WHERE usuario_id = $1`,
        [req.params.id, b.zona_id ?? null, b.nombre_comercial ?? null, b.es_directiva ?? null, b.regimen_tributario ?? null, b.categoria_nrus ?? null]);
    }
    const aprobada = actual.estado === "PENDIENTE_VERIFICACION" && b.estado === "ACTIVA";
    const rechazada = actual.estado === "PENDIENTE_VERIFICACION" && b.estado === "SUSPENDIDA";
    const accion = aprobada ? "APROBAR_CUENTA" : rechazada ? "RECHAZAR_CUENTA"
      : b.estado ? `CUENTA_${b.estado}` : b.es_directiva != null ? (b.es_directiva ? "ASIGNAR_DIRECTIVA" : "QUITAR_DIRECTIVA")
      : b.regimen_tributario ? "CAMBIAR_REGIMEN" : "EDITAR_USUARIO";
    await auditar(req, accion, req.params.id, Object.keys(b).join(", "), db);
    if (aprobada) {
      await notificar([req.params.id], {
        titulo: "¡Tu cuenta está activa!",
        mensaje: "La gerencia validó tu RUC. Ya puedes iniciar sesión en Junto con tu correo y contraseña.",
        tipo: "CUENTA",
      }, db);
    }
    return fila;
  }).catch((e) => { throw errorDuplicado(e); });
  res.json(u);
}));

/**
 * Contraseña temporal: cierra las sesiones abiertas y obliga a crear una nueva al entrar.
 * Atiende además cualquier solicitud de acceso pendiente de esa persona.
 */
async function restablecer(req: Request, usuarioId: string) {
  if (usuarioId === req.user!.id) throw new HttpError(400, "Cambia tu propia contraseña desde Mi cuenta.");
  const password = generarPassword();
  const u = await tx(async (db) => {
    const fila = await one(
      `UPDATE usuario SET password_hash = $2, token_version = token_version + 1, debe_cambiar_password = true
       WHERE id = $1 RETURNING id, nombre, email, telefono`,
      [usuarioId, await hashPassword(password)], db);
    if (!fila) throw notFound("El usuario");
    await db.query(
      `UPDATE solicitud_acceso SET estado = 'ATENDIDA', atendida_por = $2, fecha_atencion = now()
       WHERE usuario_id = $1 AND estado = 'PENDIENTE'`, [usuarioId, req.user!.id]);
    await auditar(req, "RESTABLECER_PASSWORD", fila.id, undefined, db);
    return fila;
  });
  // La contraseña temporal solo se muestra en esta respuesta; no se guarda en claro.
  return { ...u, password_temporal: password };
}

adminRouter.post("/usuarios/:id/restablecer-password", h(async (req, res) => {
  res.json(await restablecer(req, z.string().uuid().parse(req.params.id)));
}));

// ---------- Solicitudes de acceso («¿Olvidaste tu contraseña?») --------------
adminRouter.get("/solicitudes", h(async (_req, res) => {
  res.json(await query(
    `SELECT s.id, s.fecha, u.id AS usuario_id, u.nombre, u.email, u.telefono, u.rol,
            COALESCE(c.nombre_comercial, m.razon_social) AS negocio
     FROM solicitud_acceso s JOIN usuario u ON u.id = s.usuario_id
     LEFT JOIN comerciante c ON c.usuario_id = u.id LEFT JOIN mayorista m ON m.usuario_id = u.id
     WHERE s.estado = 'PENDIENTE' ORDER BY s.fecha`,
  ));
}));

adminRouter.post("/solicitudes/:id/atender", h(async (req, res) => {
  const s = await one("SELECT usuario_id FROM solicitud_acceso WHERE id = $1 AND estado = 'PENDIENTE'", [z.string().uuid().parse(req.params.id)]);
  if (!s) throw notFound("La solicitud");
  res.json(await restablecer(req, s.usuario_id));
}));

adminRouter.post("/solicitudes/:id/descartar", h(async (req, res) => {
  const s = await one(
    `UPDATE solicitud_acceso SET estado = 'DESCARTADA', atendida_por = $2, fecha_atencion = now()
     WHERE id = $1 AND estado = 'PENDIENTE' RETURNING id, usuario_id`,
    [z.string().uuid().parse(req.params.id), req.user!.id]);
  if (!s) throw notFound("La solicitud");
  await auditar(req, "DESCARTAR_SOLICITUD", s.usuario_id);
  res.status(204).end();
}));

adminRouter.get("/auditoria", h(async (_req, res) => {
  res.json(await query(
    `SELECT a.id, a.accion, a.detalle, a.fecha, ad.nombre AS admin, u.nombre AS usuario, u.email
     FROM auditoria a LEFT JOIN usuario ad ON ad.id = a.admin_id LEFT JOIN usuario u ON u.id = a.usuario_id
     ORDER BY a.fecha DESC LIMIT 100`,
  ));
}));

// ---------- Zonas y modelo --------------------------------------------------
const zonaSchema = z.object({
  nombre: z.string().min(3), distrito: z.string().min(3),
  latitud: z.number().min(-90).max(90), longitud: z.number().min(-180).max(180),
  radio_km: z.number().positive().max(20).default(1.5), activa: z.boolean().default(true),
});

adminRouter.post("/zonas", h(async (req, res) => {
  const z1 = zonaSchema.parse(req.body);
  res.status(201).json(await one(
    "INSERT INTO zona (nombre, distrito, latitud, longitud, radio_km, activa) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    [z1.nombre, z1.distrito, z1.latitud, z1.longitud, z1.radio_km, z1.activa],
  ));
}));

adminRouter.patch("/zonas/:id", h(async (req, res) => {
  const b = zonaSchema.partial().parse(req.body);
  const actual = await one("SELECT * FROM zona WHERE id = $1", [req.params.id]);
  if (!actual) throw notFound("La zona");
  const m = { ...actual, ...b };
  res.json(await one(
    "UPDATE zona SET nombre=$2, distrito=$3, latitud=$4, longitud=$5, radio_km=$6, activa=$7 WHERE id=$1 RETURNING *",
    [req.params.id, m.nombre, m.distrito, m.latitud, m.longitud, m.radio_km, m.activa],
  ));
}));

/** Recalcula la demanda prevista de todas las zonas con el historial de compras más reciente. */
adminRouter.post("/ml/entrenar", h(async (_req, res) => {
  res.json(await prediccionesDemandaZona());
}));

// ---------- PROY: modelo en producción, configuración, registro y monitoreo --------
adminRouter.get("/modelo", h(async (_req, res) => {
  const [cfg, uso, monitoreo, datos] = await Promise.all([
    configMl(),
    one(`SELECT count(*)::int AS consultas,
                count(*) FILTER (WHERE fuente = 'respaldo')::int AS en_respaldo,
                count(*) FILTER (WHERE decision = 'ABRIR')::int AS abrir,
                count(*) FILTER (WHERE decision = 'AJUSTAR')::int AS ajustar,
                count(*) FILTER (WHERE decision = 'ESCALAR')::int AS escalar,
                count(pedido_grupal_id)::int AS compras_publicadas,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY latencia_ms) AS latencia_p50_ms,
                percentile_cont(0.95) WITHIN GROUP (ORDER BY latencia_ms) AS latencia_p95_ms
         FROM prediccion_log WHERE tipo = 'EVALUAR_META' AND fecha >= now() - interval '30 days'`),
    monitoreoModelo(),
    resumenDatos(),
  ]);
  let info = null, error = null;
  try {
    info = await ml.infoModelo(Math.max(cfg.timeout_ms, 5000));
  } catch (err) {
    error = (err as Error).message;
  }
  res.json({ servicio: info ? "disponible" : "no disponible", error, info, config: cfg, uso_30_dias: uso, monitoreo, datos });
}));

adminRouter.patch("/modelo/config", h(async (req, res) => {
  const b = z.object({
    umbral: z.number({ invalid_type_error: "El umbral es un número entre 0.05 y 0.99." }).min(0.05, "El umbral mínimo es 0.05.")
      .max(0.99, "El umbral máximo es 0.99.").nullable().optional(),
    timeout_ms: z.number().int().min(500, "El tiempo límite mínimo es 500 ms.").max(30_000, "El tiempo límite máximo es 30 s.").optional(),
    forzar_respaldo: z.boolean().optional(),
  }).parse(req.body);
  const campos = Object.entries(b).filter(([, v]) => v !== undefined);
  if (!campos.length) throw new HttpError(400, "Indica qué quieres cambiar.");
  await query(
    `UPDATE config_ml SET ${campos.map(([k], i) => `${k} = $${i + 1}`).join(", ")}, actualizado_por = $${campos.length + 1}, actualizado = now()`,
    [...campos.map(([, v]) => v), req.user!.id]);
  await auditar(req, "CONFIG_MODELO", null, campos.map(([k, v]) => `${k}=${v}`).join(", "));
  res.json(await configMl());
}));

const SQL_REGISTRO = `
  SELECT pl.id, pl.fecha, pl.tipo, pl.fuente, pl.motivo_respaldo, to_char(pl.semana, 'YYYY-MM-DD') AS semana, pl.decision,
         pl.cantidad_estimada, pl.probabilidad, pl.umbral, pl.modelo_version, pl.latencia_ms, pl.entrada, pl.salida,
         pr.nombre AS producto, z.nombre AS zona, u.nombre AS usuario, pg.codigo AS compra
  FROM prediccion_log pl LEFT JOIN producto pr ON pr.id = pl.producto_id LEFT JOIN zona z ON z.id = pl.zona_id
  LEFT JOIN usuario u ON u.id = pl.usuario_id LEFT JOIN pedido_grupal pg ON pg.id = pl.pedido_grupal_id`;

/** Registro consultable de predicciones (consigna: entrada, salida, probabilidad, versión y fecha de cada una). */
adminRouter.get("/predicciones", h(async (req, res) => {
  const q = z.object({ limite: z.coerce.number().int().min(1).max(500).default(50), tipo: z.enum(["EVALUAR_META", "DEMANDA_SEMANAL"]).optional() }).parse(req.query);
  const filas = await query(`${SQL_REGISTRO} WHERE ($1::text IS NULL OR pl.tipo = $1) ORDER BY pl.fecha DESC LIMIT $2`, [q.tipo ?? null, q.limite]);
  res.json(filas.map(({ entrada, salida, ...f }) => ({ ...f, explicacion: salida?.explicacion?.titulo ?? null, nivel: salida?.nivel ?? null,
                                                       meta: salida?.meta ?? null, prob_meta: salida?.prob_meta ?? null })));
}));

adminRouter.get("/predicciones/:id", h(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const fila = await one(`${SQL_REGISTRO} WHERE pl.id = $1`, [id]);
  if (!fila) throw notFound("La predicción");
  res.json(fila);
}));

adminRouter.get("/predicciones-exportar", h(async (_req, res) => {
  const filas = await query(`${SQL_REGISTRO} ORDER BY pl.fecha`);
  const columnas = ["id", "fecha", "tipo", "fuente", "motivo_respaldo", "semana", "producto", "zona", "decision", "cantidad_estimada",
                    "probabilidad", "umbral", "modelo_version", "latencia_ms", "compra", "entrada", "salida"];
  const celda = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v instanceof Date ? v.toISOString() : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="registro_predicciones.csv"');
  res.send([columnas.join(","), ...filas.map((f) => columnas.map((c) => celda(f[c])).join(","))].join("\n") + "\n");
}));

/** Compras reales del cuaderno (seudonimizadas, solo con consentimiento): registros_reales_mipyme.csv del script del PROY. */
adminRouter.get("/dataset/registros-reales", h(async (_req, res) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="registros_reales_mipyme.csv"');
  res.send(aCsvReales(await filasRegistrosReales()));
}));

// ---------- Ley N.º 29733: solicitudes ARCO -----------------------------------
adminRouter.get("/solicitudes-arco", h(async (_req, res) => {
  res.json(await query(
    `SELECT s.id, s.tipo, s.detalle, s.estado, s.fecha, s.respuesta, s.fecha_atencion, u.nombre, u.email,
            (now()::date - s.fecha::date) AS dias_transcurridos
     FROM solicitud_arco s LEFT JOIN usuario u ON u.id = s.usuario_id ORDER BY s.estado = 'PENDIENTE' DESC, s.fecha DESC LIMIT 200`));
}));

adminRouter.patch("/solicitudes-arco/:id", h(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z.object({ estado: z.enum(["ATENDIDA", "RECHAZADA"]), respuesta: z.string().trim().min(5, "Explica la respuesta a la persona.").max(1000) }).parse(req.body);
  const r = await tx(async (db) => {
    const s = await one("SELECT * FROM solicitud_arco WHERE id = $1 FOR UPDATE", [id], db);
    if (!s) throw notFound("La solicitud");
    if (s.estado !== "PENDIENTE") throw conflict("La solicitud ya fue atendida.");
    if (b.estado === "ATENDIDA" && s.tipo === "CANCELACION" && s.usuario_id) {
      // Cancelación: se borran los datos de contacto y se cierra la cuenta. Las compras y el RUC se conservan
      // por obligaciones tributarias (excepción de la Ley N.º 29733), sin datos para contactar a la persona.
      await db.query(
        `UPDATE usuario SET nombre = 'Cuenta cancelada', email = 'cancelada-' || id || '@junto.invalid', telefono = NULL,
                            estado = 'SUSPENDIDA', password_hash = NULL, token_version = token_version + 1 WHERE id = $1`, [s.usuario_id]);
      await db.query("UPDATE consentimiento_datos SET revocado = true, fecha_revocacion = now() WHERE usuario_id = $1 AND NOT revocado", [s.usuario_id]);
      await db.query("DELETE FROM dispositivo WHERE usuario_id = $1", [s.usuario_id]);
      await db.query("DELETE FROM compra_externa WHERE comerciante_id = $1", [s.usuario_id]);
    }
    if (b.estado === "ATENDIDA" && s.tipo === "OPOSICION" && s.usuario_id) {
      // Oposición: sus compras del cuaderno dejan de usarse para validar el modelo.
      await db.query("UPDATE consentimiento_datos SET revocado = true, fecha_revocacion = now() WHERE usuario_id = $1 AND finalidad <> 'Gestión de compras colectivas y notificaciones' AND NOT revocado", [s.usuario_id]);
    }
    return one(
      "UPDATE solicitud_arco SET estado = $2, respuesta = $3, atendida_por = $4, fecha_atencion = now() WHERE id = $1 RETURNING *",
      [id, b.estado, b.respuesta, req.user!.id], db);
  });
  await auditar(req, `ARCO_${r.tipo}`, r.usuario_id, `${b.estado}: ${b.respuesta}`);
  if (r.usuario_id && r.tipo !== "CANCELACION") {
    await notificar([r.usuario_id], { titulo: "Respuesta a tu solicitud de datos", mensaje: b.respuesta, tipo: "CUENTA", referencia: r.id });
  }
  res.json(r);
}));

// ---------- Cooperativa: datos y plazos máximos ------------------------------
adminRouter.patch("/cooperativa", h(async (req, res) => {
  const b = z.object({
    aporte_pct: z.number().min(0).max(10).optional(),
    dias_max_abierta: z.number().int().min(1).max(15).optional(),
    horas_respuesta: z.number().int().min(1).max(72).optional(),
    horas_pago: z.number().int().min(1).max(120).optional(),
    dias_max_entrega: z.number().int().min(1).max(10).optional(),
  }).parse(req.body);
  const campos = Object.entries(b).filter(([, v]) => v != null);
  if (!campos.length) throw new HttpError(400, "Indica qué quieres cambiar.");
  await query(`UPDATE cooperativa SET ${campos.map(([k], i) => `${k} = $${i + 1}`).join(", ")}`, campos.map(([, v]) => v));
  olvidarCooperativa();
  await auditar(req, "EDITAR_COOPERATIVA", null, campos.map(([k, v]) => `${k}=${v}`).join(", "));
  res.json(await cooperativaPublica());
}));

// ---------- Panel: montos de la cooperativa en gráficos -----------------------
adminRouter.get("/panel", h(async (_req, res) => {
  const coop = await cooperativaPublica();
  const MES = `to_char(p.fecha ${LIMA}, 'YYYY-MM')`;
  // Cada pago aprobado = lo que el socio pagó al mayorista (a través de la cooperativa) + su aporte al fondo.
  const mensual = (await query(
    `SELECT ${MES} AS mes, SUM(p.monto - pa.aporte) AS compras, SUM(pa.aporte) AS aporte, count(*)::int AS pagos,
            count(DISTINCT pa.comerciante_id)::int AS socios
     FROM pago p JOIN participacion pa ON pa.id = p.participacion_id
     WHERE p.estado = 'APROBADO' AND p.fecha >= date_trunc('month', now() ${LIMA}) - interval '11 months'
     GROUP BY 1 ORDER BY 1`,
  ));
  const actual = mesActual();
  const delMes = mensual.find((m) => m.mes === actual) ?? { compras: 0, aporte: 0, pagos: 0, socios: 0 };

  // Proyección: regresión sobre los montos semanales de las últimas 26 semanas.
  const semanas = await query<{ semana: string; monto: number }>(
    `SELECT to_char(date_trunc('week', p.fecha ${LIMA}), 'YYYY-MM-DD') AS semana, SUM(p.monto) AS monto
     FROM pago p WHERE p.estado = 'APROBADO' AND p.fecha >= now() - interval '26 weeks' GROUP BY 1 ORDER BY 1`,
  );
  const [a, m] = actual.split("-").map(Number);
  const siguiente = new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 7);
  let proyeccion: { mes: string; monto: number; modelo: string; confianza: number | null };
  try {
    const r = await ml.proyectarMontos(semanas, 9);
    const monto = r.proyeccion.filter((s) => s.semana.slice(0, 7) === siguiente).reduce((s, x) => s + x.monto, 0);
    proyeccion = { mes: siguiente, monto: Math.round(monto), modelo: r.modelo, confianza: r.confianza };
  } catch (err) {
    console.warn("[panel] ML no disponible:", (err as Error).message);
    const ultimos = mensual.filter((x) => x.mes < actual).slice(-3);
    const prom = ultimos.reduce((s, x) => s + x.compras + x.aporte, 0) / Math.max(1, ultimos.length);
    proyeccion = { mes: siguiente, monto: Math.round(prom), modelo: "promedio-3-meses", confianza: null };
  }

  const ultimos90 = "p.estado = 'APROBADO' AND p.fecha >= now() - interval '90 days'";
  const porCategoria = await query(
    `SELECT pr.categoria AS nombre, SUM(i.cantidad * i.precio_unitario) AS total
     FROM pago p JOIN item_pedido i ON i.participacion_id = p.participacion_id JOIN producto pr ON pr.id = i.producto_id
     WHERE ${ultimos90} GROUP BY 1 ORDER BY 2 DESC`,
  );
  const porZona = await query(
    `SELECT z.nombre, SUM(p.monto) AS total FROM pago p JOIN participacion pa ON pa.id = p.participacion_id
     JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id JOIN zona z ON z.id = pg.zona_id
     WHERE ${ultimos90} GROUP BY 1 ORDER BY 2 DESC`,
  );
  const porMayorista = await query(
    `SELECT m.razon_social AS nombre, SUM(p.monto - pa.aporte) AS total FROM pago p JOIN participacion pa ON pa.id = p.participacion_id
     JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id JOIN mayorista m ON m.usuario_id = pg.mayorista_id
     WHERE ${ultimos90} GROUP BY 1 ORDER BY 2 DESC`,
  );
  const porRegimen = await query(
    `SELECT c.regimen_tributario AS regimen, count(DISTINCT c.usuario_id)::int AS socios,
            COALESCE(SUM(p.monto) FILTER (WHERE p.fecha >= now() - interval '90 days'), 0) AS total
     FROM comerciante c LEFT JOIN participacion pa ON pa.comerciante_id = c.usuario_id
     LEFT JOIN pago p ON p.participacion_id = pa.id AND p.estado = 'APROBADO'
     GROUP BY 1 ORDER BY 2 DESC`,
  );
  const plazos = await one(
    `SELECT count(*) FILTER (WHERE estado_pago = 'APROBADO')::int AS pagados,
            count(*) FILTER (WHERE estado_pago = 'VENCIDO')::int AS vencidos
     FROM participacion pa JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
     WHERE pg.fecha_creacion >= now() - interval '90 days' AND pa.estado_pago IN ('APROBADO', 'VENCIDO')`,
  );
  const kpis = await one(
    `SELECT (SELECT count(*) FROM comerciante c JOIN usuario u ON u.id = c.usuario_id WHERE u.estado = 'ACTIVA')::int AS socios,
            (SELECT count(*) FROM comerciante WHERE regimen_tributario = 'NRUS')::int AS socios_nrus,
            (SELECT count(*) FROM pedido_grupal WHERE estado IN ('ABIERTO','CERRADO','CONSOLIDADO','OFERTA_ACEPTADA'))::int AS compras_en_curso,
            (SELECT count(*) FROM oferta WHERE estado = 'PENDIENTE')::int AS ofertas_por_responder,
            (SELECT COALESCE(SUM(aporte), 0) FROM participacion WHERE estado_pago = 'APROBADO'
               AND (fecha_union ${LIMA}) >= date_trunc('year', now() ${LIMA})) AS fondo_anio,
            (SELECT COALESCE(SUM(monto_bruto - monto_neto), 0) FROM pedido_consolidado WHERE estado = 'ACEPTADO') AS ahorro_total,
            (SELECT round(avg(porcentaje_descuento), 1) FROM pedido_consolidado WHERE estado = 'ACEPTADO') AS descuento_promedio,
            (SELECT round((avg(extract(epoch FROM e.fecha_entrega - pg.fecha_creacion)) / 86400)::numeric, 1)
               FROM entrega e JOIN pedido_grupal pg ON pg.pedido_consolidado_id = e.pedido_consolidado_id
              WHERE e.fecha_entrega IS NOT NULL) AS dias_ciclo_promedio`,
  );
  res.json({
    cooperativa: { ...coop, acceso_por_plataforma: config.accesoPorPlataforma },
    mes: actual,
    kpis: {
      ...kpis, ventas_mes: delMes.compras + delMes.aporte, fondo_mes: delMes.aporte, socios_compraron_mes: delMes.socios,
      pagos_a_tiempo_pct: plazos.pagados + plazos.vencidos ? Math.round((plazos.pagados / (plazos.pagados + plazos.vencidos)) * 100) : null,
      pagos_vencidos: plazos.vencidos,
    },
    mensual, proyeccion,
    por_categoria: porCategoria, por_zona: porZona, por_mayorista: porMayorista, por_regimen: porRegimen,
    // APF3: qué parte de los datos es real y cuál simulada, y qué modelo generó la última predicción.
    datos: await resumenDatos(),
    modelo_demanda: await one(
      `SELECT modelo_version, to_char(periodo, 'YYYY-MM-DD') AS semana, sum(cantidad_estimada)::int AS paquetes,
              round(avg(confianza) * 100)::int AS confianza_pct
       FROM prediccion_demanda WHERE periodo = (SELECT max(periodo) FROM prediccion_demanda)
       GROUP BY modelo_version, periodo ORDER BY max(generada) DESC LIMIT 1`),
  });
}));

/** Dataset del Contrato de Datos de APF2 (seudonimizado, con la columna origen), tal como está en la base. */
adminRouter.get("/dataset", h(async (_req, res) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="dataset_transacciones.csv"');
  res.send(aCsv(await filasDataset()));
}));
