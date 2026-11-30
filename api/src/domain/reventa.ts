/**
 * Cuánto ganar al revender lo comprado en la cooperativa (ej.: una caja de 24 latas).
 * El costo real del socio es el monto de compra más su aporte al fondo de la cooperativa:
 * ese aporte también sale de su bolsillo, así que el precio de venta debe cubrirlo.
 */

/** Recargo de respaldo, por categoría, cuando el servicio de ML no responde. */
const RECARGO_REGLA: Record<string, number> = { Abarrotes: 28, "Frutas y verduras": 50, "Lácteos y huevos": 25 };
export const recargoPorRegla = (categoria: string) => RECARGO_REGLA[categoria] ?? 30;

/**
 * Margen de referencia para revender el paquete completo (venta por mayor de la directiva):
 * un tercio del recargo por menor, al menos 5 %. Quien vende por mayor gana menos por kilo,
 * pero vende todo de una vez y sin merma. La directiva puede ajustarlo en la app.
 */
export const margenPorMayor = (recargoPct: number) => Math.max(5, Math.round(recargoPct / 3));

const dos = (n: number) => Math.round(n * 100) / 100;
/** Redondea hacia arriba a 10 céntimos: es un precio cómodo y nunca reduce el margen. */
const precioComodo = (n: number) => Math.ceil(Math.round(n * 100) / 10) / 10;

export function calcularReventa(montoCompra: number, unidades: number, recargoPct: number, aportePct = 0, margenMayorPct?: number) {
  const aporte = dos(montoCompra * aportePct / 100);
  const costoReal = montoCompra + aporte;
  const costoUnidad = costoReal / unidades;
  const precioUnidad = precioComodo(costoUnidad * (1 + recargoPct / 100));
  const margenMayor = margenMayorPct ?? margenPorMayor(recargoPct);
  const precioPaquete = precioComodo(costoReal * (1 + margenMayor / 100));
  return {
    monto_compra: dos(montoCompra),
    aporte_paquete: aporte,
    costo_real_paquete: dos(costoReal),
    costo_unidad: dos(costoUnidad),
    precio_venta_unidad: dos(precioUnidad),
    ganancia_unidad: dos(precioUnidad - costoUnidad),
    ingreso_paquete: dos(precioUnidad * unidades),
    ganancia_paquete: dos(precioUnidad * unidades - costoReal),
    margen_mayor_pct: margenMayor,
    precio_venta_paquete: dos(precioPaquete),
    ganancia_paquete_mayor: dos(precioPaquete - costoReal),
  };
}
