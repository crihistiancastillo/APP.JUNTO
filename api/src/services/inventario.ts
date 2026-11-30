/** Stock de cada producto de un socio, calculado con sus movimientos (ver domain/inventario.ts). */
import { query, type Db } from "../db.js";
import { calcularStock } from "../domain/inventario.js";

export type StockProducto = {
  producto_id: string; producto: string; unidad_medida: string; unidad_venta: string; unidades_por_paquete: number; imagen_url: string | null;
  stock: number; descuadre: number; por_llegar: number; fecha_conteo: string | null;
};

/** Total de una venta: por mayor se cobra el paquete; por menor, la unidad. */
export const TOTAL_VENTA = "(CASE WHEN v.modalidad = 'MAYOR' THEN v.paquetes * v.precio_paquete ELSE v.unidades * v.precio_unitario END)";

/**
 * Productos que el socio compró, vendió o contó, con su stock actual.
 * Con `productoId` devuelve solo ese producto (aunque nunca lo haya movido).
 */
export async function stockDelSocio(comercianteId: string, productoId?: string, db?: Db): Promise<StockProducto[]> {
  const filas = await query(
    `WITH conteo AS (
       SELECT DISTINCT ON (producto_id) producto_id, unidades, fecha FROM ajuste_inventario
       WHERE comerciante_id = $1 AND motivo = 'CONTEO' ORDER BY producto_id, fecha DESC),
     mios AS (
       SELECT i.producto_id FROM participacion pa JOIN item_pedido i ON i.participacion_id = pa.id WHERE pa.comerciante_id = $1
       UNION SELECT producto_id FROM venta_minorista WHERE comerciante_id = $1
       UNION SELECT producto_id FROM ajuste_inventario WHERE comerciante_id = $1)
     SELECT p.id AS producto_id, p.nombre AS producto, p.unidad_medida, p.unidad_venta, p.unidades_por_paquete, p.imagen_url,
            c.unidades AS conteo, c.fecha AS fecha_conteo,
            (SELECT COALESCE(SUM(i.cantidad), 0) FROM participacion pa
               JOIN item_pedido i ON i.participacion_id = pa.id
               JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
               LEFT JOIN entrega e ON e.pedido_consolidado_id = pg.pedido_consolidado_id
             WHERE pa.comerciante_id = $1 AND i.producto_id = p.id AND pa.estado_pago = 'APROBADO' AND pg.estado = 'ENTREGADO'
               AND (c.fecha IS NULL OR COALESCE(e.fecha_entrega, e.fecha_programada::timestamptz, pg.fecha_cierre, pa.fecha_union) > c.fecha))::int AS paquetes_recibidos,
            (SELECT COALESCE(SUM(i.cantidad), 0) FROM participacion pa
               JOIN item_pedido i ON i.participacion_id = pa.id
               JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id
             WHERE pa.comerciante_id = $1 AND i.producto_id = p.id AND pa.estado_pago = 'APROBADO'
               AND pg.estado IN ('OFERTA_ACEPTADA', 'PAGADO', 'EN_REPARTO'))::int AS paquetes_por_llegar,
            (SELECT COALESCE(SUM(v.unidades), 0) FROM venta_minorista v
             WHERE v.comerciante_id = $1 AND v.producto_id = p.id AND (c.fecha IS NULL OR v.fecha > c.fecha))::int AS vendido,
            (SELECT COALESCE(SUM(a.unidades), 0) FROM ajuste_inventario a
             WHERE a.comerciante_id = $1 AND a.producto_id = p.id AND a.motivo = 'MERMA' AND (c.fecha IS NULL OR a.fecha > c.fecha))::int AS merma
     FROM producto p LEFT JOIN conteo c ON c.producto_id = p.id
     WHERE ${productoId ? "p.id = $2" : "p.id IN (SELECT producto_id FROM mios)"}
     ORDER BY p.nombre`,
    productoId ? [comercianteId, productoId] : [comercianteId],
    db,
  );
  return filas.map((f) => {
    const upp = f.unidades_por_paquete;
    const { stock, descuadre } = calcularStock({
      conteo: f.conteo ?? 0, recibido: f.paquetes_recibidos * upp, vendido: f.vendido, merma: f.merma,
    });
    return {
      producto_id: f.producto_id, producto: f.producto, unidad_medida: f.unidad_medida, unidad_venta: f.unidad_venta,
      unidades_por_paquete: upp, imagen_url: f.imagen_url,
      stock, descuadre, por_llegar: f.paquetes_por_llegar * upp, fecha_conteo: f.fecha_conteo,
    };
  });
}
