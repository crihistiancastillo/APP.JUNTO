import { Router } from "express";
import { z } from "zod";
import { one, query, tx } from "../db.js";
import { avisoTopeNrus, cronograma, limiteApertura, REGIMENES, situacionTributaria, type Regimen } from "../domain/cooperativa.js";
import { ETIQUETA_ESTADO, progreso, type EstadoPedido } from "../domain/orderState.js";
import { siguienteTramo, type Tramo } from "../domain/pricing.js";
import { faltaStock, paquetesSugeridos, unidadesDeVenta } from "../domain/inventario.js";
import { calcularReventa, recargoPorRegla } from "../domain/reventa.js";
import { requiereRol, type UsuarioSesion } from "../middleware/auth.js";
import { conflict, forbidden, h, HttpError, notFound } from "../middleware/errors.js";
import { obtenerCooperativa } from "../services/cooperativa.js";
import { evaluarMeta } from "../services/demanda.js";
import { FINALIDAD_VALIDACION } from "../services/dataset.js";
import { cerrarPedido, pagarParticipacion } from "../services/flows.js";
import { stockDelSocio, TOTAL_VENTA } from "../services/inventario.js";
import { ml, prediccionesDemandaZona } from "../services/ml.js";
import { notificar } from "../services/notifications.js";

export const comercianteRouter = Router();
const soloComerciante = requiereRol("COMERCIANTE");
const compradores = requiereRol("COMERCIANTE", "ADMINISTRADOR");

/** Quién puede abrir un pedido. Lo ajeno responde 404: tampoco se revela que existe. */
async function puedeVerPedido(p: { id: string; zona_id: string; mayorista_id: string }, me: UsuarioSesion) {
  if (me.rol === "ADMINISTRADOR") return true;
  if (me.rol === "MAYORISTA") return p.mayorista_id === me.id;
  if (p.zona_id === me.zona_id) return true;
  return !!(await one("SELECT 1 AS si FROM participacion WHERE pedido_grupal_id = $1 AND comerciante_id = $2", [p.id, me.id]));
}

// Consulta base: pedido grupal + producto principal + avance + participantes
const SQL_PEDIDOS = `
  SELECT pg.id, pg.codigo, pg.estado, pg.meta_unidades, pg.fecha_creacion, pg.fecha_limite, pg.fecha_cierre, pg.fecha_limite_pago,
         pg.nota, pg.zona_id, z.nombre AS zona, pg.mayorista_id, m.razon_social AS mayorista,
         pg.creador_id, pg.pedido_consolidado_id,
         COALESCE(SUM(i.cantidad), 0)::int AS unidades,
         COUNT(DISTINCT pa.comerciante_id)::int AS participantes,
         pr.id AS producto_id, pr.nombre AS producto, pr.unidad_medida, pr.precio_unitario AS precio_lista, pr.imagen_url
  FROM pedido_grupal pg
  JOIN zona z ON z.id = pg.zona_id
  JOIN mayorista m ON m.usuario_id = pg.mayorista_id
  LEFT JOIN producto pr ON pr.id = pg.producto_id
  LEFT JOIN participacion pa ON pa.pedido_grupal_id = pg.id AND pa.estado_pago <> 'VENCIDO'
  LEFT JOIN item_pedido i ON i.participacion_id = pa.id`;
const GROUP = " GROUP BY pg.id, z.nombre, m.razon_social, pr.id";

async function tramosDe(productoIds: string[]) {
  const rows = await query<Tramo & { producto_id: string }>(
    "SELECT * FROM descuento_volumen WHERE producto_id = ANY($1::uuid[]) ORDER BY cantidad_minima",
    [productoIds],
  );
  const map: Record<string, Tramo[]> = {};
  for (const t of rows) (map[t.producto_id] ??= []).push(t);
  return map;
}

/** Agrega campos calculados y quita los identificadores que el solicitante no debe ver. */
async function enriquecer(pedidos: any[], me: UsuarioSesion) {
  const tramos = await tramosDe(pedidos.map((p) => p.producto_id).filter(Boolean));
  return pedidos.map(({ creador_id, ...p }) => {
    const t = tramos[p.producto_id] ?? [];
    const mejor = t.reduce((m, x) => Math.max(m, Number(x.porcentaje)), 0);
    return {
      ...p,
      puedo_cerrar: p.estado === "ABIERTO" && me.es_directiva && p.zona_id === me.zona_id,
      etiqueta_estado: ETIQUETA_ESTADO[p.estado as EstadoPedido],
      progreso: progreso(p.estado, p.unidades, p.meta_unidades),
      descuento_maximo: mejor,
      precio_meta: p.precio_lista ? Math.round(p.precio_lista * (1 - mejor / 100) * 100) / 100 : null,
      siguiente_tramo: siguienteTramo(t, p.unidades),
      tramos: t.map(({ cantidad_minima, cantidad_maxima, porcentaje }) => ({ cantidad_minima, cantidad_maxima, porcentaje })),
    };
  });
}

/** Lo que el socio compró este mes en la cooperativa (hora de Lima), incluido el aporte. */
async function comprasDelMes(comercianteId: string) {
  const r = await one(
    `SELECT COALESCE(SUM(pa.subtotal + pa.aporte), 0) AS total
     FROM participacion pa JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
     WHERE pa.comerciante_id = $1 AND pg.estado <> 'CANCELADO' AND pa.estado_pago <> 'VENCIDO'
       AND (pa.fecha_union AT TIME ZONE INTERVAL '-05:00') >= date_trunc('month', now() AT TIME ZONE INTERVAL '-05:00')`,
    [comercianteId],
  );
  return Number(r.total);
}

async function datosTributarios(comercianteId: string) {
  return one<{ ruc: string; razon_social: string; nombre_comercial: string; regimen_tributario: Regimen; categoria_nrus: number | null }>(
    "SELECT ruc, razon_social, nombre_comercial, regimen_tributario, categoria_nrus FROM comerciante WHERE usuario_id = $1",
    [comercianteId],
  );
}

// ---------- Resumen de inicio -----------------------------------------------
comercianteRouter.get("/comerciante/resumen", soloComerciante, h(async (req, res) => {
  const me = req.user!;
  const r = await one(
    `SELECT
       (SELECT COALESCE(SUM(i.cantidad * (pr.precio_unitario - i.precio_unitario)), 0)
          FROM participacion pa JOIN item_pedido i ON i.participacion_id = pa.id
          JOIN producto pr ON pr.id = i.producto_id
          JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
         WHERE pa.comerciante_id = $1 AND pg.estado IN ('PAGADO','EN_REPARTO','ENTREGADO')
           AND pa.fecha_union >= date_trunc('month', now()) - interval '1 month') AS ahorro,
       (SELECT count(*) FROM participacion pa JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
         WHERE pa.comerciante_id = $1 AND pg.estado NOT IN ('ENTREGADO','CANCELADO'))::int AS activos,
       (SELECT count(*) FROM comerciante WHERE zona_id = $2 AND usuario_id <> $1)::int AS aliados,
       (SELECT count(*) FROM pedido_grupal WHERE zona_id = $2 AND estado = 'ABIERTO')::int AS oportunidades`,
    [me.id, me.zona_id],
  );
  res.json(r);
}));

// ---------- Catálogo del mayorista -----------------------------------------
comercianteRouter.get("/mayoristas", compradores, h(async (_req, res) => {
  res.json(await query(
    `SELECT m.usuario_id AS id, m.razon_social, count(p.id)::int AS productos
     FROM mayorista m JOIN usuario u ON u.id = m.usuario_id AND u.estado = 'ACTIVA'
     LEFT JOIN producto p ON p.mayorista_id = m.usuario_id AND p.activo GROUP BY 1, 2 ORDER BY 2`,
  ));
}));

comercianteRouter.get("/productos", compradores, h(async (req, res) => {
  const { mayorista_id, categoria, q } = req.query as Record<string, string | undefined>;
  const productos = await query(
    `SELECT p.*, m.razon_social AS mayorista FROM producto p
     JOIN mayorista m ON m.usuario_id = p.mayorista_id
     WHERE p.activo AND ($1::uuid IS NULL OR p.mayorista_id = $1)
       AND ($2::text IS NULL OR p.categoria = $2)
       AND ($3::text IS NULL OR p.nombre ILIKE '%' || $3 || '%')
     ORDER BY p.categoria, p.nombre`,
    [mayorista_id ?? null, categoria ?? null, q ?? null],
  );
  const tramos = await tramosDe(productos.map((p) => p.id));
  // El stock exacto es información del mayorista: al comprador solo le importa si hay.
  res.json(productos.map(({ stock, ...p }) => ({
    ...p,
    disponible: stock > 0,
    ...(req.user!.rol === "ADMINISTRADOR" ? { stock } : {}),
    tramos: tramos[p.id] ?? [],
  })));
}));

// ---------- Ver demanda sugerida por zona («extend» de Crear pedido) --------
comercianteRouter.get("/demanda/sugerida", soloComerciante, h(async (req, res) => {
  const zona = req.user!.zona_id!; // solo la demanda de su propia zona
  const sql = `
    SELECT pd.producto_id, pr.nombre AS producto, pr.unidad_medida, m.razon_social AS mayorista,
           pd.periodo, pd.cantidad_estimada, pd.confianza, pd.modelo_version
    FROM prediccion_demanda pd JOIN producto pr ON pr.id = pd.producto_id
    JOIN mayorista m ON m.usuario_id = pr.mayorista_id
    WHERE pd.zona_id = $1 AND pd.periodo >= date_trunc('week', now())::date
    ORDER BY pd.periodo, pd.cantidad_estimada DESC LIMIT 10`;
  let filas = await query(sql, [zona]);
  if (!filas.length) {
    // Sin predicciones vigentes: se calculan con el historial de compras de la zona.
    try {
      await prediccionesDemandaZona(zona);
      filas = await query(sql, [zona]);
    } catch (err) {
      console.warn("[demanda] ML no disponible:", (err as Error).message);
    }
  }
  res.json(filas);
}));

// ---------- PROY: evaluar la meta con el modelo antes de iniciar la compra -----
// Acción principal de la demo: la directiva elige producto y meta; el modelo responde con la probabilidad
// de que la compra no se cancele y la interfaz actúa según el resultado. Cada evaluación queda registrada.
const evaluarSchema = z.object({
  producto_id: z.string({ required_error: "Elige un producto del catálogo.", invalid_type_error: "Elige un producto del catálogo." })
    .uuid("Elige un producto del catálogo."),
  meta: z.coerce.number({ invalid_type_error: "La meta debe ser un número." })
    .int("La meta debe ser un número entero de paquetes.").min(1, "La meta debe ser al menos 1 paquete.").max(100_000, "La meta no puede pasar de 100,000 paquetes."),
});

comercianteRouter.post("/demanda/evaluar", soloComerciante, h(async (req, res) => {
  const me = req.user!;
  if (!me.es_directiva) throw forbidden("Solo la directiva de la zona evalúa e inicia compras grupales.");
  const r = evaluarSchema.safeParse(req.body);
  if (!r.success) {
    const primero = r.error.issues[0];
    throw new HttpError(400, primero?.message ?? "Datos inválidos.");
  }
  res.json(await evaluarMeta({ id: me.id, zona_id: me.zona_id ?? null }, r.data.producto_id, r.data.meta));
}));

// ---------- Datos REALES: compras del cuaderno, boletas o facturas del socio --
// Condición 5 de la consigna: las compras reales de la MiPYME se capturan en el MVP (origen = real).
// Solo con consentimiento para esta finalidad (Ley N.º 29733); se exportan seudonimizadas.
const compraExternaSchema = z.object({
  producto_id: z.string().uuid("Elige un producto del catálogo."),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Escribe la fecha como AAAA-MM-DD.")
    .refine((d) => !Number.isNaN(Date.parse(d + "T12:00:00-05:00")), "La fecha no existe.")
    .refine((d) => Date.parse(d + "T00:00:00-05:00") <= Date.now(), "La fecha no puede ser futura.")
    .refine((d) => Date.parse(d + "T00:00:00-05:00") >= Date.now() - 730 * 86_400_000, "Solo se registran compras de los últimos 2 años."),
  paquetes: z.number({ invalid_type_error: "Escribe cuántos paquetes compraste." }).int("Los paquetes son un número entero.")
    .min(1, "Al menos 1 paquete.").max(500, "Revisa la cantidad: más de 500 paquetes no es una compra de un puesto."),
  precio_paquete: z.number({ invalid_type_error: "Escribe el precio por paquete." }).positive("El precio debe ser mayor que 0.")
    .max(5000, "Revisa el precio: supera S/ 5,000 por paquete."),
  fuente: z.enum(["CUADERNO", "BOLETA", "FACTURA"], { errorMap: () => ({ message: "Indica de dónde copias la compra: cuaderno, boleta o factura." }) }),
});

const consentimientoValidacion = (usuarioId: string) =>
  one("SELECT id FROM consentimiento_datos WHERE usuario_id = $1 AND finalidad = $2 AND NOT revocado", [usuarioId, FINALIDAD_VALIDACION]);

comercianteRouter.get("/comerciante/compras-externas", soloComerciante, h(async (req, res) => {
  const [filas, cons] = await Promise.all([
    query(
      `SELECT ce.id, to_char(ce.fecha, 'YYYY-MM-DD') AS fecha, ce.paquetes, ce.precio_paquete, ce.fuente, ce.registrado,
              p.nombre AS producto, p.unidad_medida, p.id AS producto_id
       FROM compra_externa ce JOIN producto p ON p.id = ce.producto_id
       WHERE ce.comerciante_id = $1 ORDER BY ce.fecha DESC, ce.registrado DESC LIMIT 100`, [req.user!.id]),
    consentimientoValidacion(req.user!.id),
  ]);
  res.json({ consentimiento: !!cons, finalidad: FINALIDAD_VALIDACION, compras: filas });
}));

comercianteRouter.post("/comerciante/compras-externas", soloComerciante, h(async (req, res) => {
  const r = compraExternaSchema.safeParse(req.body);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? "Datos inválidos.");
  if (!(await consentimientoValidacion(req.user!.id))) {
    throw new HttpError(409, "Para registrar tus compras, primero acepta que se usen (sin tu nombre) para validar el modelo.", "CONSENTIMIENTO");
  }
  const prod = await one("SELECT id FROM producto WHERE id = $1", [r.data.producto_id]);
  if (!prod) throw new HttpError(400, "Elige un producto del catálogo.");
  const fila = await one(
    `INSERT INTO compra_externa (comerciante_id, producto_id, fecha, paquetes, precio_paquete, fuente)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, to_char(fecha, 'YYYY-MM-DD') AS fecha, paquetes, precio_paquete, fuente, origen`,
    [req.user!.id, r.data.producto_id, r.data.fecha, r.data.paquetes, r.data.precio_paquete, r.data.fuente]);
  res.status(201).json(fila);
}));

// Rectificación: el socio borra un registro mal copiado (solo los suyos).
comercianteRouter.delete("/comerciante/compras-externas/:id", soloComerciante, h(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const r = await one("DELETE FROM compra_externa WHERE id = $1 AND comerciante_id = $2 RETURNING id", [id, req.user!.id]);
  if (!r) throw notFound("La compra");
  res.status(204).end();
}));

// ---------- Recomendación del precio de venta al por menor -------------------
comercianteRouter.get("/comerciante/recomendaciones", soloComerciante, h(async (req, res) => {
  const productoId = z.string().uuid().optional().parse(req.query.producto_id);
  // El costo base es lo último que pagó este comercio; nunca lo que pagaron otros.
  const productos = await query(
    `SELECT p.id, p.nombre, p.categoria, p.unidad_medida, p.unidades_por_paquete, p.unidad_venta, p.precio_unitario, p.imagen_url,
            (SELECT i.precio_unitario FROM item_pedido i JOIN participacion pa ON pa.id = i.participacion_id
             WHERE i.producto_id = p.id AND pa.comerciante_id = $1 ORDER BY pa.fecha_union DESC LIMIT 1) AS mi_precio
     FROM producto p WHERE p.activo AND ($2::uuid IS NULL OR p.id = $2)
     ORDER BY (SELECT count(*) FROM item_pedido i JOIN participacion pa ON pa.id = i.participacion_id
               WHERE i.producto_id = p.id AND pa.comerciante_id = $1) DESC, p.nombre`,
    [req.user!.id, productoId ?? null],
  );
  const { aporte_pct } = await obtenerCooperativa();
  let modelo = "regla";
  const recargos = new Map<string, { recargo_pct: number; confianza: number | null; fuente?: string; observaciones?: number }>();
  try {
    // El modelo aprende de las ventas al público de todos los socios (agregadas por categoría):
    // cuánto cae la venta cuando sube el precio sobre el costo. Nadie ve las ventas de otro.
    // Solo ventas por menor: la venta por mayor tiene otro margen y confundiría al modelo.
    const ventas = await query(
      `SELECT p.categoria, v.producto_id::text AS producto_id, extract(week FROM v.fecha)::int AS semana, v.unidades,
              v.precio_unitario / (COALESCE(ult.precio, p.precio_unitario) / p.unidades_por_paquete) AS precio_sobre_costo
       FROM venta_minorista v JOIN producto p ON p.id = v.producto_id
       LEFT JOIN LATERAL (SELECT i.precio_unitario AS precio FROM item_pedido i JOIN participacion pa ON pa.id = i.participacion_id
                          WHERE pa.comerciante_id = v.comerciante_id AND i.producto_id = v.producto_id
                          ORDER BY pa.fecha_union DESC LIMIT 1) ult ON true
       WHERE v.fecha >= now() - interval '26 weeks' AND v.modalidad = 'MENOR'`,
    );
    const r = await ml.recomendarPrecios(productos.map((p) => ({ producto_id: p.id, categoria: p.categoria })), ventas);
    modelo = r.modelo;
    for (const x of r.recomendaciones) recargos.set(x.producto_id, x);
  } catch (err) {
    console.warn("[precios] ML no disponible:", (err as Error).message);
  }
  res.json(productos.map((p) => {
    const costo = Number(p.mi_precio ?? p.precio_unitario);
    const rec = recargos.get(p.id) ?? { recargo_pct: recargoPorRegla(p.categoria), confianza: null, fuente: "regla", observaciones: 0 };
    return {
      producto_id: p.id, producto: p.nombre, categoria: p.categoria, unidad_medida: p.unidad_medida, imagen_url: p.imagen_url,
      unidades_por_paquete: p.unidades_por_paquete, unidad_venta: p.unidad_venta,
      // costo_paquete = monto de compra; el costo real suma el aporte al fondo (aporte_pct).
      costo_paquete: costo, origen_costo: p.mi_precio != null ? "MI_COMPRA" : "LISTA", aporte_pct,
      recargo_pct: rec.recargo_pct, confianza: rec.confianza, modelo, fuente: rec.fuente ?? "simulado", observaciones: rec.observaciones ?? 0,
      ...calcularReventa(costo, p.unidades_por_paquete, rec.recargo_pct, aporte_pct),
    };
  }));
}));

// ---------- Pedidos grupales ----------------------------------------------
comercianteRouter.get("/pedidos-grupales", h(async (req, res) => {
  const me = req.user!;
  const estado = (req.query.estado as string) ?? "ABIERTO";
  // Comerciante: solo su zona. Mayorista: solo sus pedidos. Solo el administrador filtra libremente.
  const zona = me.rol === "COMERCIANTE" ? me.zona_id : (req.query.zona_id as string) ?? null;
  const mayorista = me.rol === "MAYORISTA" ? me.id : null;
  const rows = await query(
    `${SQL_PEDIDOS} WHERE ($1::uuid IS NULL OR pg.zona_id = $1) AND ($3::uuid IS NULL OR pg.mayorista_id = $3)
       AND pg.estado = $2::estado_pedido ${GROUP}
     ORDER BY pg.fecha_limite`,
    [zona, estado, mayorista],
  );
  const mias = new Set((await query(
    "SELECT pedido_grupal_id FROM participacion WHERE comerciante_id = $1", [me.id],
  )).map((r) => r.pedido_grupal_id));
  res.json((await enriquecer(rows, me)).map((p) => ({ ...p, mi_participacion: mias.has(p.id) ? { id: p.id } : null })));
}));

/** Mis pedidos: los que siguen en curso y los terminados en los últimos 30 días (nada del historial antiguo). */
comercianteRouter.get("/pedidos-grupales/mios", soloComerciante, h(async (req, res) => {
  const rows = await query(
    `${SQL_PEDIDOS} WHERE pg.id IN (SELECT pedido_grupal_id FROM participacion WHERE comerciante_id = $1)
       AND (pg.estado NOT IN ('ENTREGADO', 'CANCELADO') OR pg.fecha_creacion >= now() - interval '30 days') ${GROUP}
     ORDER BY CASE pg.estado WHEN 'OFERTA_ACEPTADA' THEN 0 WHEN 'EN_REPARTO' THEN 1 WHEN 'PAGADO' THEN 2 WHEN 'ABIERTO' THEN 3 ELSE 4 END,
              pg.fecha_creacion DESC
     LIMIT 40`,
    [req.user!.id],
  );
  const mias = await query(
    `SELECT pa.id, pa.pedido_grupal_id, pa.subtotal, pa.aporte, pa.estado_pago, pa.fecha_union,
            (SELECT max(pg2.fecha) FROM pago pg2 WHERE pg2.participacion_id = pa.id AND pg2.estado = 'APROBADO') AS fecha_pago,
            COALESCE(SUM(i.cantidad), 0)::int AS mis_unidades
     FROM participacion pa LEFT JOIN item_pedido i ON i.participacion_id = pa.id
     WHERE pa.comerciante_id = $1 GROUP BY pa.id`,
    [req.user!.id],
  );
  const porPedido = new Map(mias.map((m) => [m.pedido_grupal_id, { ...m, total_a_pagar: Math.round((m.subtotal + m.aporte) * 100) / 100 }]));
  const entregas = await query(
    "SELECT pedido_consolidado_id, fecha_programada, fecha_entrega, estado FROM entrega WHERE pedido_consolidado_id = ANY($1::uuid[])",
    [rows.map((r) => r.pedido_consolidado_id).filter(Boolean)],
  );
  const entregaDe = new Map(entregas.map(({ pedido_consolidado_id, ...e }) => [pedido_consolidado_id, e]));
  res.json((await enriquecer(rows, req.user!)).map((p) => ({
    ...p, mi_participacion: porPedido.get(p.id) ?? null, entrega: entregaDe.get(p.pedido_consolidado_id) ?? null,
  })));
}));

comercianteRouter.get("/pedidos-grupales/:id", h(async (req, res) => {
  const me = req.user!;
  const p = await one(`${SQL_PEDIDOS} WHERE pg.id = $1 ${GROUP}`, [req.params.id]);
  if (!p || !(await puedeVerPedido(p, me))) throw notFound("El pedido");
  const [detalle] = await enriquecer([p], me);
  // De dónde sale el precio de lista: la última cotización mayorista real del producto (MIDAGRI-SISAP).
  const referencia = p.producto_id ? await one(
    `SELECT fuente, mercado, variedad, unidad, precio_prom::float8 AS precio, to_char(semana, 'YYYY-MM-DD') AS semana
     FROM precio_mercado WHERE producto_id = $1 ORDER BY semana DESC LIMIT 1`, [p.producto_id]) : null;
  const participaciones = await query(
    `SELECT pa.id, pa.comerciante_id, c.nombre_comercial, pa.subtotal, pa.aporte, pa.estado_pago, pa.fecha_union,
            (SELECT max(pg2.fecha) FROM pago pg2 WHERE pg2.participacion_id = pa.id AND pg2.estado = 'APROBADO') AS fecha_pago,
            json_agg(json_build_object('producto_id', i.producto_id, 'cantidad', i.cantidad,
                                       'precio_unitario', i.precio_unitario)) AS items
     FROM participacion pa JOIN comerciante c ON c.usuario_id = pa.comerciante_id
     JOIN item_pedido i ON i.participacion_id = pa.id
     WHERE pa.pedido_grupal_id = $1 GROUP BY pa.id, c.nombre_comercial ORDER BY pa.fecha_union`,
    [req.params.id],
  );
  const mia = participaciones.find((pa) => pa.comerciante_id === me.id) ?? null;
  // La entrega (dirección incluida) es solo para quienes participan, el mayorista y el administrador.
  const entregaCompleta = p.pedido_consolidado_id
    ? await one("SELECT * FROM entrega WHERE pedido_consolidado_id = $1", [p.pedido_consolidado_id])
    : null;
  const entrega = me.rol !== "COMERCIANTE" || mia ? entregaCompleta : null;
  const oferta = p.pedido_consolidado_id
    ? await one("SELECT estado, fecha_creacion, fecha_respuesta FROM oferta WHERE pedido_consolidado_id = $1 ORDER BY fecha_creacion DESC LIMIT 1", [p.pedido_consolidado_id])
    : null;
  const coop = await obtenerCooperativa();
  const mayorista = await one("SELECT razon_social, ruc FROM mayorista WHERE usuario_id = $1", [p.mayorista_id]);
  const socio = me.rol === "COMERCIANTE" ? await datosTributarios(me.id) : null;
  res.json({
    ...detalle,
    // Confidencial: quién compra y cuánto compra cada comercio solo lo ve el mayorista del pedido.
    // Los demás ven el total del grupo, que es lo que define el descuento.
    ...(me.rol === "MAYORISTA" ? { participaciones: participaciones.filter((pa) => pa.estado_pago !== "VENCIDO") } : {}),
    mi_participacion: mia && { ...mia, total_a_pagar: Math.round((Number(mia.subtotal) + Number(mia.aporte)) * 100) / 100 },
    entrega,
    referencia_precio: referencia,
    cronograma: cronograma({ ...p, oferta, entrega: entregaCompleta }, coop),
    // Quién le compra a quién: el mayorista vende a la cooperativa y la cooperativa entrega a cada socio.
    cadena: {
      mayorista: { razon_social: mayorista.razon_social, ruc: mayorista.ruc, comprobante: "FACTURA" },
      cooperativa: { razon_social: coop.razon_social, nombre_corto: coop.nombre_corto, ruc: coop.ruc, aporte_pct: coop.aporte_pct },
      socio: socio && {
        nombre_comercial: socio.nombre_comercial, ruc: socio.ruc, regimen: REGIMENES[socio.regimen_tributario].nombre,
        comprobante: REGIMENES[socio.regimen_tributario].recibe, emite: REGIMENES[socio.regimen_tributario].emite,
      },
    },
  });
}));

const itemsSchema = z.array(z.object({ producto_id: z.string().uuid(), cantidad: z.number().int().positive() })).min(1);

/** El precio siempre sale del catálogo: el comerciante solo elige cuántas unidades. */
async function guardarItems(db: any, participacionId: string, pedido: { mayorista_id: string; producto_id: string | null }, items: z.infer<typeof itemsSchema>) {
  const productos = await query(
    "SELECT id, precio_unitario, mayorista_id, stock FROM producto WHERE id = ANY($1::uuid[]) AND activo",
    [items.map((i) => i.producto_id)],
    db,
  );
  for (const item of items) {
    const p = productos.find((x) => x.id === item.producto_id);
    if (!p) throw new HttpError(400, "Uno de los productos ya no está disponible.");
    if (p.mayorista_id !== pedido.mayorista_id) throw new HttpError(400, "Todos los productos deben ser del mismo mayorista del pedido.");
    if (pedido.producto_id && item.producto_id !== pedido.producto_id) throw new HttpError(400, "Este pedido es de otro producto.");
    await db.query(
      `INSERT INTO item_pedido (participacion_id, producto_id, cantidad, precio_unitario) VALUES ($1, $2, $3, $4)
       ON CONFLICT (participacion_id, producto_id) DO UPDATE SET cantidad = EXCLUDED.cantidad`,
      [participacionId, item.producto_id, item.cantidad, p.precio_unitario],
    );
  }
  await db.query(
    `UPDATE participacion SET subtotal = (SELECT COALESCE(SUM(cantidad * precio_unitario), 0) FROM item_pedido
     WHERE participacion_id = $1) WHERE id = $1`,
    [participacionId],
  );
}

// Iniciar compra grupal: solo la directiva de la zona define producto, volumen meta y plazo.
comercianteRouter.post("/pedidos-grupales", soloComerciante, h(async (req, res) => {
  const me = req.user!;
  if (!me.es_directiva) throw forbidden("Solo la directiva de la zona puede iniciar compras grupales.");
  const coop = await obtenerCooperativa();
  const body = z.object({
    producto_id: z.string().uuid(),
    meta_unidades: z.number().int().positive(),
    fecha_limite: z.coerce.date().refine((d) => d.getTime() > Date.now() + 3600_000, "La fecha límite debe ser al menos en 1 hora."),
    nota: z.string().max(500).optional(),
    mi_cantidad: z.number().int().positive().optional(), // la directiva también puede comprar
    prediccion_id: z.string().uuid().optional(),          // la evaluación del modelo que vio la directiva
    confirmo_riesgo: z.boolean().optional(),               // supervisión humana: acepta un riesgo alto
  }).parse(req.body);
  // Ninguna compra queda abierta para siempre.
  if (body.fecha_limite > limiteApertura(coop)) {
    throw new HttpError(400, `Una compra puede estar abierta como máximo ${coop.dias_max_abierta} días.`);
  }
  if (!me.zona_id) throw new HttpError(400, "Tu negocio no tiene una zona asignada.");
  if (body.prediccion_id) {
    const ev = await one<{ usuario_id: string; producto_id: string; salida: any }>(
      "SELECT usuario_id, producto_id, salida FROM prediccion_log WHERE id = $1 AND tipo = 'EVALUAR_META'", [body.prediccion_id]);
    if (!ev || ev.usuario_id !== me.id || ev.producto_id !== body.producto_id) {
      throw new HttpError(400, "La evaluación no corresponde a esta compra. Vuelve a evaluarla.");
    }
    if (Number(ev.salida?.meta) !== body.meta_unidades) throw new HttpError(400, "Cambiaste la meta: vuelve a evaluarla antes de publicar.");
    if (ev.salida?.requiere_confirmacion && !body.confirmo_riesgo) {
      throw new HttpError(409, "La compra tiene un riesgo alto de cancelarse. Confirma que quieres publicarla igual.", "CONFIRMAR_RIESGO");
    }
  }

  const creado = await tx(async (db) => {
    const prod = await one("SELECT mayorista_id FROM producto WHERE id = $1 AND activo", [body.producto_id], db);
    if (!prod) throw new HttpError(400, "El producto no está disponible.");
    const { n } = await one("SELECT count(*)::int + 101 AS n FROM pedido_grupal", [], db);
    const pg = await one(
      `INSERT INTO pedido_grupal (codigo, creador_id, mayorista_id, producto_id, zona_id, meta_unidades, fecha_limite, nota, prediccion_id, riesgo_confirmado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [`JNT-${String(n).padStart(4, "0")}`, me.id, prod.mayorista_id, body.producto_id, me.zona_id, body.meta_unidades, body.fecha_limite,
       body.nota ?? null, body.prediccion_id ?? null, !!body.confirmo_riesgo],
      db,
    );
    if (body.prediccion_id) await db.query("UPDATE prediccion_log SET pedido_grupal_id = $1 WHERE id = $2", [pg.id, body.prediccion_id]);
    if (body.mi_cantidad) {
      const pa = await one("INSERT INTO participacion (pedido_grupal_id, comerciante_id) VALUES ($1, $2) RETURNING id", [pg.id, me.id], db);
      await guardarItems(db, pa.id, pg, [{ producto_id: body.producto_id, cantidad: body.mi_cantidad }]);
    }
    const vecinos = (await query("SELECT usuario_id FROM comerciante WHERE zona_id = $1 AND usuario_id <> $2", [me.zona_id, me.id], db))
      .map((r) => r.usuario_id);
    await notificar(vecinos, {
      titulo: "Nueva compra grupal en tu zona",
      mensaje: `La directiva abrió el pedido ${pg.codigo}. Únete antes de que cierre.`,
      tipo: "PEDIDO",
      referencia: pg.id,
    }, db);
    return pg;
  });
  res.status(201).json(creado);
}));

// Unirse a pedido grupal (o actualizar mis cantidades)
comercianteRouter.post("/pedidos-grupales/:id/unirse", soloComerciante, h(async (req, res) => {
  const { items } = z.object({ items: itemsSchema }).parse(req.body);
  const me = req.user!;
  let aumento = 0;
  const comprasPrevias = await comprasDelMes(me.id);
  const resultado = await tx(async (db) => {
    const pg = await one("SELECT * FROM pedido_grupal WHERE id = $1 FOR UPDATE", [req.params.id], db);
    if (!pg) throw notFound("El pedido");
    if (pg.estado !== "ABIERTO" || new Date(pg.fecha_limite) <= new Date()) throw conflict("Este pedido ya cerró.");
    if (pg.zona_id !== me.zona_id) throw forbidden("Solo pueden unirse comercios de la misma zona.");
    const pa = await one(
      `INSERT INTO participacion (pedido_grupal_id, comerciante_id) VALUES ($1, $2)
       ON CONFLICT (pedido_grupal_id, comerciante_id) DO UPDATE SET fecha_union = participacion.fecha_union
       RETURNING id, (xmax = 0) AS nueva`,
      [pg.id, me.id],
      db,
    );
    const antes = await one("SELECT subtotal FROM participacion WHERE id = $1", [pa.id], db);
    await guardarItems(db, pa.id, pg, items);
    const despues = await one("SELECT subtotal FROM participacion WHERE id = $1", [pa.id], db);
    aumento = Number(despues.subtotal) - Number(antes.subtotal);
    if (pa.nueva && pg.creador_id !== me.id) {
      await notificar([pg.creador_id], {
        titulo: "La compra sumó un comercio",
        mensaje: `Otro comercio se unió al pedido ${pg.codigo}.`,
        tipo: "PEDIDO",
        referencia: pg.id,
      }, db);
    }
    return { participacion_id: pa.id, nueva: pa.nueva };
  });
  const socio = await datosTributarios(me.id);
  const aviso = socio && aumento > 0 ? avisoTopeNrus(socio.regimen_tributario, socio.categoria_nrus, comprasPrevias, aumento) : null;
  res.status(resultado.nueva ? 201 : 200).json({ ...resultado, aviso_tributario: aviso });
}));

comercianteRouter.delete("/pedidos-grupales/:id/participacion", soloComerciante, h(async (req, res) => {
  const pg = await one("SELECT estado FROM pedido_grupal WHERE id = $1", [req.params.id]);
  if (!pg) throw notFound("El pedido");
  if (pg.estado !== "ABIERTO") throw conflict("Ya no puedes salir: el pedido está cerrado.");
  await query("DELETE FROM participacion WHERE pedido_grupal_id = $1 AND comerciante_id = $2", [req.params.id, req.user!.id]);
  res.status(204).end();
}));

comercianteRouter.post("/pedidos-grupales/:id/cerrar", soloComerciante, h(async (req, res) => {
  const me = req.user!;
  const pg = await one("SELECT zona_id FROM pedido_grupal WHERE id = $1", [req.params.id]);
  if (!pg) throw notFound("El pedido");
  if (!me.es_directiva || pg.zona_id !== me.zona_id) throw forbidden("Solo la directiva de la zona puede cerrar la compra.");
  await cerrarPedido(req.params.id);
  res.json({ ok: true });
}));

// Pagar su parte del pedido («include» de Unirse)
comercianteRouter.post("/participaciones/:id/pagar", soloComerciante, h(async (req, res) => {
  const b = z.object({
    metodo: z.enum(["TARJETA", "YAPE", "PLIN", "TRANSFERENCIA"]),
    token: z.string().min(3).max(200), // token de Culqi Checkout (o "tok_demo" con la pasarela simulada)
    // Transferencia: banco de origen y número de operación que figura en el voucher.
    banco: z.enum(["BCP", "BBVA", "INTERBANK", "SCOTIABANK", "BANCO_NACION"]).optional(),
    numero_operacion: z.string().regex(/^\d{6,12}$/, "El número de operación tiene de 6 a 12 dígitos.").optional(),
  }).refine((x) => x.metodo !== "TRANSFERENCIA" || (x.banco && x.numero_operacion), {
    message: "Indica el banco y el número de operación de la transferencia.", path: ["numero_operacion"],
  }).parse(req.body);
  const referencia = b.metodo === "TRANSFERENCIA" ? `${b.banco} · operación ${b.numero_operacion}` : null;
  const r = await pagarParticipacion(req.params.id, req.user!, b.metodo, b.token, referencia);
  // Rechazado: se envía también como error para que la app muestre el motivo que dio el banco.
  if (r.pago.estado === "APROBADO") res.status(201).json(r);
  else res.status(402).json({ ...r, error: r.mensaje ?? "El pago fue rechazado.", codigo: "PAGO_RECHAZADO" });
}));

// ---------- Mi cuenta en la cooperativa ---------------------------------------
comercianteRouter.get("/comerciante/socio", soloComerciante, h(async (req, res) => {
  const me = req.user!;
  const coop = await obtenerCooperativa();
  const socio = (await datosTributarios(me.id))!;
  // Año en curso: lo comprado, lo aportado al fondo y la parte de las compras de la cooperativa.
  const anio = await one(
    `SELECT COALESCE(SUM(pa.subtotal) FILTER (WHERE pa.comerciante_id = $1), 0) AS mis_compras,
            COALESCE(SUM(pa.aporte) FILTER (WHERE pa.comerciante_id = $1), 0) AS mis_aportes,
            COALESCE(SUM(pa.subtotal), 0) AS compras_cooperativa,
            COALESCE(SUM(pa.aporte), 0) AS fondo_cooperativa,
            count(DISTINCT pa.pedido_grupal_id) FILTER (WHERE pa.comerciante_id = $1)::int AS mis_compras_grupales
     FROM participacion pa
     WHERE pa.estado_pago = 'APROBADO'
       AND (pa.fecha_union AT TIME ZONE INTERVAL '-05:00') >= date_trunc('year', now() AT TIME ZONE INTERVAL '-05:00')`,
    [me.id],
  );
  const participacion = anio.compras_cooperativa > 0 ? anio.mis_compras / anio.compras_cooperativa : 0;
  const zona = await one(
    `SELECT z.nombre, z.distrito, (SELECT count(*) FROM comerciante c WHERE c.zona_id = z.id)::int AS socios,
            (SELECT u.nombre FROM comerciante c JOIN usuario u ON u.id = c.usuario_id WHERE c.zona_id = z.id AND c.es_directiva LIMIT 1) AS directiva
     FROM zona z WHERE z.id = $1`,
    [me.zona_id],
  );
  res.json({
    cooperativa: { razon_social: coop.razon_social, nombre_corto: coop.nombre_corto, ruc: coop.ruc, aporte_pct: coop.aporte_pct },
    socio: { nombre_comercial: socio.nombre_comercial, razon_social: socio.razon_social, ruc: socio.ruc, es_directiva: me.es_directiva },
    tributario: situacionTributaria(socio.regimen_tributario, socio.categoria_nrus, await comprasDelMes(me.id)),
    anio: {
      mis_compras: anio.mis_compras, mis_aportes: anio.mis_aportes, compras_grupales: anio.mis_compras_grupales,
      fondo_cooperativa: anio.fondo_cooperativa,
      // Principio cooperativo: el excedente se devuelve según lo que cada socio compró.
      participacion_pct: Math.round(participacion * 1000) / 10,
    },
    zona,
  });
}));

// ---------- Ventas (las registra el socio; no se editan) ------------------------
// Por menor: unidades sueltas (kg, botella, lata). Por mayor (solo la directiva): paquetes completos.
// Ninguna venta puede superar el stock: lo que no llegó todavía no se puede vender.
const ventaSchema = z.discriminatedUnion("modalidad", [
  z.object({
    modalidad: z.literal("MENOR"), producto_id: z.string().uuid(),
    unidades: z.number().int().positive().max(10_000), precio_unitario: z.number().positive().max(10_000),
  }),
  z.object({
    modalidad: z.literal("MAYOR"), producto_id: z.string().uuid(),
    paquetes: z.number().int().positive().max(1_000), precio_paquete: z.number().positive().max(100_000),
  }),
]);

comercianteRouter.post("/comerciante/ventas", soloComerciante, h(async (req, res) => {
  const me = req.user!;
  // Compatibilidad: las versiones anteriores de la app no envían la modalidad.
  const b = ventaSchema.parse({ modalidad: "MENOR", ...req.body });
  if (b.modalidad === "MAYOR" && !me.es_directiva) throw forbidden("La venta por mayor es para la directiva de la zona.");
  const venta = await tx(async (db) => {
    // Un candado por socio y producto: dos ventas simultáneas no pueden gastar el mismo stock.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${me.id}|${b.producto_id}`]);
    const prod = await one("SELECT id, nombre, unidades_por_paquete, unidad_venta FROM producto WHERE id = $1 AND activo", [b.producto_id], db);
    if (!prod) throw new HttpError(400, "El producto no está disponible.");
    const unidades = unidadesDeVenta(b.modalidad, b.modalidad === "MAYOR" ? b.paquetes : b.unidades, prod.unidades_por_paquete);
    const [stock] = await stockDelSocio(me.id, b.producto_id, db);
    const falta = faltaStock(stock?.stock ?? 0, unidades, prod.unidad_venta);
    if (falta) throw conflict(falta);
    // La fecha la pone el servidor: el socio no puede registrar ventas en otra fecha.
    return one(
      `INSERT INTO venta_minorista (comerciante_id, producto_id, modalidad, unidades, paquetes, precio_unitario, precio_paquete)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, producto_id, modalidad, unidades, paquetes, precio_unitario, precio_paquete, fecha`,
      [me.id, b.producto_id, b.modalidad, unidades,
       b.modalidad === "MAYOR" ? b.paquetes : null,
       b.modalidad === "MAYOR" ? Math.round((b.precio_paquete / prod.unidades_por_paquete) * 100) / 100 : b.precio_unitario,
       b.modalidad === "MAYOR" ? b.precio_paquete : null],
      db,
    );
  });
  res.status(201).json(venta);
}));

comercianteRouter.get("/comerciante/ventas", soloComerciante, h(async (req, res) => {
  const me = req.user!.id;
  const resumen = await one(
    `SELECT COALESCE(SUM(${TOTAL_VENTA}) FILTER (WHERE (v.fecha AT TIME ZONE INTERVAL '-05:00') >= date_trunc('day', now() AT TIME ZONE INTERVAL '-05:00')), 0) AS hoy,
            COALESCE(SUM(${TOTAL_VENTA}) FILTER (WHERE v.fecha >= now() - interval '7 days'), 0) AS semana,
            COALESCE(SUM(${TOTAL_VENTA}) FILTER (WHERE v.fecha >= now() - interval '30 days'), 0) AS mes,
            COALESCE(SUM(${TOTAL_VENTA}) FILTER (WHERE v.fecha >= now() - interval '30 days' AND v.modalidad = 'MAYOR'), 0) AS mes_por_mayor,
            count(*) FILTER (WHERE v.fecha >= now() - interval '7 days')::int AS registros_semana
     FROM venta_minorista v WHERE v.comerciante_id = $1`,
    [me],
  );
  const registros = await query(
    `SELECT v.id, v.fecha, v.modalidad, v.unidades, v.paquetes, v.precio_unitario, v.precio_paquete, ${TOTAL_VENTA} AS total,
            p.nombre AS producto, p.unidad_venta, p.unidad_medida
     FROM venta_minorista v JOIN producto p ON p.id = v.producto_id
     WHERE v.comerciante_id = $1 ORDER BY v.fecha DESC LIMIT 30`,
    [me],
  );
  res.json({ ...resumen, registros });
}));

// ---------- Inventario: stock actual y ajustes (conteo físico o merma) -----------
comercianteRouter.get("/comerciante/inventario", soloComerciante, h(async (req, res) => {
  res.json(await stockDelSocio(req.user!.id));
}));

comercianteRouter.post("/comerciante/inventario", soloComerciante, h(async (req, res) => {
  const b = z.object({
    producto_id: z.string().uuid(),
    // CONTEO: lo que el socio contó (fija el stock). MERMA: lo que se perdió o malogró (lo descuenta).
    motivo: z.enum(["CONTEO", "MERMA"]),
    unidades: z.number().int().min(0).max(100_000),
    nota: z.string().trim().max(200).optional(),
  }).parse(req.body);
  if (b.motivo === "MERMA" && b.unidades === 0) throw new HttpError(400, "Indica cuántas unidades se perdieron.");
  const me = req.user!.id;
  const resultado = await tx(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${me}|${b.producto_id}`]);
    const prod = await one("SELECT unidad_venta FROM producto WHERE id = $1", [b.producto_id], db);
    if (!prod) throw notFound("El producto");
    if (b.motivo === "MERMA") {
      const [actual] = await stockDelSocio(me, b.producto_id, db);
      const falta = faltaStock(actual?.stock ?? 0, b.unidades, prod.unidad_venta);
      if (falta) throw conflict(falta);
    }
    await db.query(
      "INSERT INTO ajuste_inventario (comerciante_id, producto_id, motivo, unidades, nota) VALUES ($1, $2, $3, $4, $5)",
      [me, b.producto_id, b.motivo, b.unidades, b.nota ?? null],
    );
    return (await stockDelSocio(me, b.producto_id, db))[0];
  });
  res.status(201).json(resultado);
}));

// ---------- Sugerencia de compra (ML con compras y ventas) ----------------------
comercianteRouter.get("/comerciante/sugerencias", soloComerciante, h(async (req, res) => {
  const me = req.user!.id;
  const inventario = await stockDelSocio(me);
  // Historial semanal de ventas de todos los socios: el modelo aprende de todos, pero solo responde lo de este socio.
  const historial = await query<{ serie: string; producto_id: string; semana: string; cantidad: number }>(
    `SELECT comerciante_id::text AS serie, producto_id::text AS producto_id,
            to_char(date_trunc('week', fecha AT TIME ZONE INTERVAL '-05:00'), 'YYYY-MM-DD') AS semana, SUM(unidades)::int AS cantidad
     FROM venta_minorista WHERE fecha >= now() - interval '16 weeks' GROUP BY 1, 2, 3`,
  );
  let modelo = "promedio-4-semanas", confianza: number | null = null;
  const prevision = new Map<string, number>();
  try {
    const r = await ml.predecirSeries(historial, 2, [me]);
    modelo = r.modelo; confianza = r.confianza;
    for (const x of r.predicciones) prevision.set(x.producto_id, (prevision.get(x.producto_id) ?? 0) + x.cantidad_estimada);
  } catch (err) {
    console.warn("[sugerencias] ML no disponible:", (err as Error).message);
    // Respaldo: lo vendido en las últimas 4 semanas, proyectado a 2.
    const desde = new Date(Date.now() - 28 * 86_400_000).toISOString().slice(0, 10);
    for (const h of historial.filter((x) => x.serie === me && x.semana >= desde)) {
      prevision.set(h.producto_id, (prevision.get(h.producto_id) ?? 0) + h.cantidad / 2);
    }
  }
  res.json({
    modelo, confianza, horizonte_semanas: 2,
    productos: inventario.map((p) => {
      const venta = Math.round(prevision.get(p.producto_id) ?? 0);
      return {
        ...p,
        stock_estimado: p.stock, venta_prevista: venta,
        paquetes_sugeridos: paquetesSugeridos(venta, p.stock, p.por_llegar, p.unidades_por_paquete),
      };
    }).sort((a, b) => b.paquetes_sugeridos - a.paquetes_sugeridos || b.venta_prevista - a.venta_prevista),
  });
}));