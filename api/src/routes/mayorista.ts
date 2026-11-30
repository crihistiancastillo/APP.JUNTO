import express, { Router } from "express";
import { z } from "zod";
import { one, query, tx } from "../db.js";
import { detectarTipoImagen, esUrlSegura, MAX_BYTES_FOTO, RUTA_FOTO_INTERNA, rutaFotoProducto } from "../domain/imagen.js";
import { requiereRol } from "../middleware/auth.js";
import { conflict, forbidden, h, HttpError, notFound } from "../middleware/errors.js";
import { obtenerCooperativa } from "../services/cooperativa.js";
import { actualizarEntrega, consolidarDemanda, programarEntrega, responderOferta } from "../services/flows.js";

export const mayoristaRouter = Router();
mayoristaRouter.use("/mayorista", requiereRol("MAYORISTA"));

/** Una compra en curso se paga al precio con que se abrió: así la compra se mantiene estable. */
async function exigirSinCompraEnCurso(productoId: string, db?: any) {
  const fila = await one(
    `SELECT count(*)::int AS n FROM pedido_grupal
     WHERE producto_id = $1 AND estado IN ('ABIERTO', 'CERRADO', 'CONSOLIDADO', 'OFERTA_ACEPTADA')`,
    [productoId], db);
  if (fila.n > 0) throw conflict("Este producto tiene compras grupales en curso. Podrás cambiar el precio o los descuentos cuando terminen.");
}

// ---------- Panel ("Resumen" del prototipo) --------------------------------
mayoristaRouter.get("/mayorista/resumen", h(async (req, res) => {
  const id = req.user!.id;
  const indicadores = await one(
    `SELECT
       (SELECT COALESCE(SUM(monto_neto), 0) FROM pedido_consolidado
         WHERE mayorista_id = $1 AND estado = 'ACEPTADO' AND fecha_consolidacion >= date_trunc('month', now())) AS ventas_mes,
       (SELECT count(*) FROM pedido_grupal WHERE mayorista_id = $1 AND estado = 'ABIERTO')::int AS pedidos_abiertos,
       (SELECT count(*) FROM oferta WHERE mayorista_id = $1 AND estado = 'PENDIENTE')::int AS ofertas_por_responder,
       (SELECT count(DISTINCT pa.comerciante_id) FROM participacion pa
          JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id WHERE pg.mayorista_id = $1)::int AS comerciantes,
       (SELECT round(100.0 * count(*) FILTER (WHERE e.fecha_entrega::date <= e.fecha_programada)
                     / NULLIF(count(*) FILTER (WHERE e.estado = 'ENTREGADA'), 0))
          FROM entrega e JOIN pedido_consolidado pc ON pc.id = e.pedido_consolidado_id
         WHERE pc.mayorista_id = $1) AS entregas_a_tiempo,
       -- Aceptados que aún no tienen fecha de entrega, y entregas programadas o en camino.
       (SELECT count(*) FROM pedido_consolidado pc WHERE pc.mayorista_id = $1 AND pc.estado = 'ACEPTADO'
          AND NOT EXISTS (SELECT 1 FROM entrega e WHERE e.pedido_consolidado_id = pc.id))::int AS entregas_por_programar,
       (SELECT count(*) FROM entrega e JOIN pedido_consolidado pc ON pc.id = e.pedido_consolidado_id
         WHERE pc.mayorista_id = $1 AND e.estado IN ('PROGRAMADA', 'EN_CAMINO'))::int AS entregas_en_curso,
       (SELECT count(*) FROM producto WHERE mayorista_id = $1 AND activo)::int AS productos_publicados`,
    [id],
  );
  const empresa = await one("SELECT razon_social, ruc, direccion_almacen FROM mayorista WHERE usuario_id = $1", [id]);
  // Ventas aceptadas de los últimos 6 meses (con ceros en los meses sin ventas) para el gráfico.
  const ventasMeses = await query(
    `SELECT to_char(m, 'YYYY-MM') AS mes, COALESCE(SUM(pc.monto_neto), 0)::float AS monto
     FROM generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') AS m
     LEFT JOIN pedido_consolidado pc ON pc.mayorista_id = $1 AND pc.estado = 'ACEPTADO'
          AND date_trunc('month', pc.fecha_consolidacion) = m
     GROUP BY m ORDER BY m`,
    [id],
  );
  res.json({ ...indicadores, empresa, ventas_meses: ventasMeses });
}));

// ---------- Publicar productos y precios -----------------------------------
const productoSchema = z.object({
  sku: z.string().min(2).max(40),
  nombre: z.string().min(2).max(120),
  categoria: z.string().min(2),
  unidad_medida: z.string().min(1),
  precio_unitario: z.number().positive(),
  stock: z.number().int().min(0),
  // Solo enlaces https o la foto que el mayorista subió a Junto (POST /mayorista/productos/:id/foto).
  imagen_url: z.string().max(500)
    .refine((u) => esUrlSegura(u) || RUTA_FOTO_INTERNA.test(u), "La foto debe ser un enlace https.").optional().nullable(),
  unidades_por_paquete: z.number().int().positive().max(10_000).optional(),
  unidad_venta: z.string().min(1).max(30).optional(),
  activo: z.boolean().optional(),
});

mayoristaRouter.get("/mayorista/productos", h(async (req, res) => {
  res.json(await query(
    `SELECT p.*, COALESCE(json_agg(d ORDER BY d.cantidad_minima) FILTER (WHERE d.id IS NOT NULL), '[]') AS tramos,
       (SELECT COALESCE(SUM(i.cantidad), 0) FROM item_pedido i JOIN participacion pa ON pa.id = i.participacion_id
          JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
         WHERE i.producto_id = p.id AND pg.estado = 'ABIERTO')::int AS comprometidas
     FROM producto p LEFT JOIN descuento_volumen d ON d.producto_id = p.id
     WHERE p.mayorista_id = $1 GROUP BY p.id ORDER BY p.activo DESC, p.nombre`,
    [req.user!.id],
  ));
}));

mayoristaRouter.post("/mayorista/productos", h(async (req, res) => {
  const b = productoSchema.parse(req.body);
  // Un producto nuevo aún no tiene foto subida: no puede apuntar a la de otro producto.
  if (b.imagen_url && !esUrlSegura(b.imagen_url)) throw new HttpError(400, "La foto debe ser un enlace https.");
  res.status(201).json(await one(
    `INSERT INTO producto (mayorista_id, sku, nombre, categoria, unidad_medida, precio_unitario, stock, imagen_url, activo, unidades_por_paquete, unidad_venta)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, true), COALESCE($10, 1), COALESCE($11, 'unidad')) RETURNING *`,
    [req.user!.id, b.sku, b.nombre, b.categoria, b.unidad_medida, b.precio_unitario, b.stock, b.imagen_url ?? null, b.activo ?? null, b.unidades_por_paquete ?? null, b.unidad_venta ?? null],
  ));
}));

mayoristaRouter.patch("/mayorista/productos/:id", h(async (req, res) => {
  const b = productoSchema.partial().parse(req.body);
  const actual = await one("SELECT * FROM producto WHERE id = $1", [req.params.id]);
  if (!actual) throw notFound("El producto");
  if (actual.mayorista_id !== req.user!.id) throw forbidden();
  if (b.precio_unitario != null && b.precio_unitario !== Number(actual.precio_unitario)) await exigirSinCompraEnCurso(req.params.id);
  // Una ruta interna solo puede ser la foto de este mismo producto.
  if (b.imagen_url && !esUrlSegura(b.imagen_url) && !b.imagen_url.startsWith(`/api/productos/${req.params.id}/`)) {
    throw new HttpError(400, "La foto debe ser un enlace https.");
  }
  const m = { ...actual, ...b };
  const producto = await tx(async (db) => {
    // Si deja de usar la foto que subió, se borra: no quedan archivos huérfanos en la base.
    if (b.imagen_url !== undefined && !(b.imagen_url ?? "").startsWith("/api/productos/")) {
      await db.query("DELETE FROM producto_foto WHERE producto_id = $1", [req.params.id]);
    }
    return one(
      `UPDATE producto SET sku=$2, nombre=$3, categoria=$4, unidad_medida=$5, precio_unitario=$6, stock=$7, imagen_url=$8, activo=$9,
         unidades_por_paquete=$10, unidad_venta=$11
       WHERE id = $1 RETURNING *`,
      [req.params.id, m.sku, m.nombre, m.categoria, m.unidad_medida, m.precio_unitario, m.stock, m.imagen_url, m.activo, m.unidades_por_paquete, m.unidad_venta],
      db,
    );
  });
  res.json(producto);
}));

// ---------- Foto del producto (la sube el mayorista) ------------------------
// Llega en base64 dentro de JSON (máx. 1 MB ya decodificada). El tipo se decide por la firma del
// archivo, no por lo que diga el cliente, y se sirve sin autenticación en GET /api/productos/:id/foto.
export const RUTA_SUBIR_FOTO = /^\/api\/mayorista\/productos\/[^/]+\/foto\/?$/;
const jsonFoto = express.json({ limit: "1500kb", inflate: false }); // 1 MB en base64 ocupa ~1,34 MB

mayoristaRouter.post("/mayorista/productos/:id/foto", jsonFoto, h(async (req, res) => {
  const productoId = z.string().uuid().parse(req.params.id);
  const { datos } = z.object({ datos: z.string().min(16) }).parse(req.body);
  const base64 = datos.replace(/^data:image\/[a-z]+;base64,/, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new HttpError(400, "La foto no es válida.");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > MAX_BYTES_FOTO) throw new HttpError(413, "La foto pesa más de 1 MB. Elige una más liviana.");
  const tipo = detectarTipoImagen(bytes);
  if (!tipo) throw new HttpError(415, "Solo se aceptan fotos JPG, PNG o WebP.");

  const p = await one("SELECT mayorista_id FROM producto WHERE id = $1", [productoId]);
  if (!p) throw notFound("El producto");
  if (p.mayorista_id !== req.user!.id) throw forbidden();
  const ruta = rutaFotoProducto(productoId, Date.now());
  await tx(async (db) => {
    await db.query(
      `INSERT INTO producto_foto (producto_id, tipo, datos) VALUES ($1, $2, $3)
       ON CONFLICT (producto_id) DO UPDATE SET tipo = EXCLUDED.tipo, datos = EXCLUDED.datos, actualizado = now()`,
      [productoId, tipo, bytes.toString("base64")],
    );
    await db.query("UPDATE producto SET imagen_url = $2 WHERE id = $1", [productoId, ruta]);
  });
  res.status(201).json({ imagen_url: ruta, tipo, bytes: bytes.length });
}));

// ---------- Definir descuentos por volumen ---------------------------------
mayoristaRouter.put("/mayorista/productos/:id/descuentos", h(async (req, res) => {
  const tramos = z.array(z.object({
    cantidad_minima: z.number().int().positive(),
    cantidad_maxima: z.number().int().positive().nullable(),
    porcentaje: z.number().gt(0).lt(100),
    vigente_hasta: z.string().date().optional().nullable(),
  })).max(6).parse(req.body)
    .sort((a, b) => a.cantidad_minima - b.cantidad_minima);

  // Los tramos no deben solaparse y el descuento debe crecer con el volumen.
  for (let i = 1; i < tramos.length; i++) {
    const prev = tramos[i - 1];
    if (prev.cantidad_maxima == null || prev.cantidad_maxima >= tramos[i].cantidad_minima) {
      return res.status(400).json({ error: "Los tramos se superponen. Revisa las cantidades mínimas y máximas." });
    }
    if (tramos[i].porcentaje <= prev.porcentaje) {
      return res.status(400).json({ error: "Cada tramo debe dar más descuento que el anterior." });
    }
  }

  const resultado = await tx(async (db) => {
    const p = await one("SELECT mayorista_id FROM producto WHERE id = $1", [req.params.id], db);
    if (!p) throw notFound("El producto");
    if (p.mayorista_id !== req.user!.id) throw forbidden();
    const actuales = await query("SELECT cantidad_minima, cantidad_maxima, porcentaje FROM descuento_volumen WHERE producto_id = $1 ORDER BY cantidad_minima", [req.params.id], db);
    const firma = (t: any[]) => JSON.stringify(t.map((x) => [x.cantidad_minima, x.cantidad_maxima, Number(x.porcentaje)]));
    if (firma(actuales) !== firma(tramos)) await exigirSinCompraEnCurso(req.params.id, db);
    await db.query("DELETE FROM descuento_volumen WHERE producto_id = $1", [req.params.id]);
    for (const t of tramos) {
      await db.query(
        `INSERT INTO descuento_volumen (producto_id, cantidad_minima, cantidad_maxima, porcentaje, vigente_hasta)
         VALUES ($1, $2, $3, $4, $5)`,
        [req.params.id, t.cantidad_minima, t.cantidad_maxima, t.porcentaje, t.vigente_hasta ?? null],
      );
    }
    return query("SELECT * FROM descuento_volumen WHERE producto_id = $1 ORDER BY cantidad_minima", [req.params.id], db);
  });
  res.json(resultado);
}));

// ---------- Revisar pedido consolidado («include» Consolidar demanda) -------
mayoristaRouter.get("/mayorista/consolidados", h(async (req, res) => {
  res.json(await query(
    `SELECT pc.*, o.id AS oferta_id, o.estado AS estado_oferta, o.motivo_rechazo,
            COALESCE(string_agg(DISTINCT z.nombre, ', '), '') AS zonas,
            count(DISTINCT pg.id)::int AS pedidos, e.id AS entrega_id, e.estado AS estado_entrega, e.fecha_programada
     FROM pedido_consolidado pc
     LEFT JOIN oferta o ON o.pedido_consolidado_id = pc.id
     LEFT JOIN pedido_grupal pg ON pg.pedido_consolidado_id = pc.id
     LEFT JOIN zona z ON z.id = pg.zona_id
     LEFT JOIN entrega e ON e.pedido_consolidado_id = pc.id
     WHERE pc.mayorista_id = $1
     GROUP BY pc.id, o.id, e.id
     -- Primero lo que pide acción: ofertas por responder, luego entregas pendientes, al final el historial.
     -- (Con «(o.estado = 'PENDIENTE') DESC» los consolidados sin oferta, NULL, quedaban antes que los pendientes.)
     ORDER BY CASE WHEN o.estado = 'PENDIENTE' THEN 0
                   WHEN pc.estado = 'ACEPTADO' AND (e.id IS NULL OR e.estado IN ('PROGRAMADA', 'EN_CAMINO')) THEN 1
                   ELSE 2 END,
              pc.fecha_consolidacion DESC`,
    [req.user!.id],
  ));
}));

mayoristaRouter.get("/mayorista/consolidados/:id", h(async (req, res) => {
  const pc = await one("SELECT * FROM pedido_consolidado WHERE id = $1", [req.params.id]);
  if (!pc) throw notFound("El pedido consolidado");
  if (pc.mayorista_id !== req.user!.id) throw forbidden();
  const productos = await query(
    `SELECT pr.id, pr.nombre, pr.unidad_medida, pr.precio_unitario AS precio_lista, SUM(i.cantidad)::int AS cantidad,
            json_agg(json_build_object('zona', z.nombre, 'comercio', c.nombre_comercial, 'cantidad', i.cantidad)) AS desglose
     FROM pedido_grupal pg JOIN zona z ON z.id = pg.zona_id
     JOIN participacion pa ON pa.pedido_grupal_id = pg.id AND pa.estado_pago <> 'VENCIDO'
     JOIN comerciante c ON c.usuario_id = pa.comerciante_id
     JOIN item_pedido i ON i.participacion_id = pa.id
     JOIN producto pr ON pr.id = i.producto_id
     WHERE pg.pedido_consolidado_id = $1 AND pg.estado <> 'CANCELADO' GROUP BY pr.id`,
    [req.params.id],
  );
  const oferta = await one("SELECT * FROM oferta WHERE pedido_consolidado_id = $1 ORDER BY fecha_creacion DESC", [req.params.id]);
  const entrega = await one("SELECT * FROM entrega WHERE pedido_consolidado_id = $1", [req.params.id]);
  const pagos = await one(
    `SELECT count(*) FILTER (WHERE pa.estado_pago <> 'VENCIDO')::int AS total,
            count(*) FILTER (WHERE pa.estado_pago = 'APROBADO')::int AS pagados,
            count(*) FILTER (WHERE pa.estado_pago = 'VENCIDO')::int AS vencidos,
            max(pg.fecha_limite_pago) AS fecha_limite_pago
     FROM participacion pa JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id WHERE pg.pedido_consolidado_id = $1`,
    [req.params.id],
  );
  // Quién compra: la cooperativa, con una sola factura a su RUC. Los socios solo reciben la mercadería.
  const coop = await obtenerCooperativa();
  const hora = 3600_000;
  res.json({
    ...pc, productos, oferta, entrega, pagos,
    cliente: { razon_social: coop.razon_social, ruc: coop.ruc, direccion: coop.direccion, comprobante: "FACTURA" },
    plazos: {
      responder_hasta: oferta ? new Date(new Date(oferta.fecha_creacion).getTime() + coop.horas_respuesta * hora).toISOString() : null,
      pago_hasta: pagos.fecha_limite_pago,
      dias_max_entrega: coop.dias_max_entrega,
    },
  });
}));

/** Permite al mayorista disparar la consolidación sin esperar al job del sistema. */
mayoristaRouter.post("/mayorista/consolidar", h(async (req, res) => {
  res.json(await consolidarDemanda(req.user!.id));
}));

// ---------- Aceptar o rechazar oferta --------------------------------------
mayoristaRouter.post("/mayorista/ofertas/:id/aceptar", h(async (req, res) => {
  res.json(await responderOferta(req.params.id, req.user!.id, true));
}));

mayoristaRouter.post("/mayorista/ofertas/:id/rechazar", h(async (req, res) => {
  const { motivo } = z.object({ motivo: z.string().min(3).max(300) }).parse(req.body);
  res.json(await responderOferta(req.params.id, req.user!.id, false, motivo));
}));

// ---------- Gestionar entregas ---------------------------------------------
mayoristaRouter.post("/mayorista/consolidados/:id/entrega", h(async (req, res) => {
  const b = z.object({ fecha_programada: z.string().date(), direccion: z.string().min(5) }).parse(req.body);
  res.status(201).json(await programarEntrega(req.params.id, req.user!.id, b.fecha_programada, b.direccion));
}));

mayoristaRouter.patch("/mayorista/entregas/:id", h(async (req, res) => {
  const b = z.object({
    estado: z.enum(["EN_CAMINO", "ENTREGADA", "FALLIDA"]),
    evidencia_url: z.string().url().optional(),
  }).parse(req.body);
  res.json(await actualizarEntrega(req.params.id, req.user!.id, b.estado, b.evidencia_url));
}));
