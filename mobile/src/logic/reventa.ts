/**
 * Precio de reventa con el aporte a la cooperativa. Es el mismo cálculo que api/src/domain/reventa.ts:
 * la app lo repite para recalcular al instante cuando el socio cambia el monto de compra o el margen.
 *
 *   costo real del paquete = monto de compra + aporte (aporte_pct % del monto)
 *   precio por unidad      = costo real / unidades × (1 + recargo), redondeado hacia arriba a 10 céntimos
 *   precio por mayor       = costo real × (1 + margen por mayor), redondeado igual
 */

/** Margen por mayor sugerido: un tercio del recargo por menor, al menos 5 %. */
export const margenPorMayor = (recargoPct: number) => Math.max(5, Math.round(recargoPct / 3));

const dos = (n: number) => Math.round(n * 100) / 100;
const precioComodo = (n: number) => Math.ceil(Math.round(n * 100) / 10) / 10;

export type Reventa = {
  monto_compra: number; aporte_paquete: number; costo_real_paquete: number; costo_unidad: number;
  precio_venta_unidad: number; ganancia_unidad: number; ingreso_paquete: number; ganancia_paquete: number;
  margen_mayor_pct: number; precio_venta_paquete: number; ganancia_paquete_mayor: number;
};

export function calcularReventa(montoCompra: number, unidades: number, recargoPct: number, aportePct = 0, margenMayorPct?: number): Reventa {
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

/** Plural de unidades y empaques: «botella» → «botellas», «unidad» → «unidades»; «kg» no cambia. */
export function plural(n: number, u: string) {
  if (n === 1 || /^(kg|g|ml|l|lt)$/i.test(u)) return u;
  return /[aeiou]$/i.test(u) ? `${u}s` : `${u}es`;
}

/** Nombre del empaque a partir de la unidad de medida: «saco 50 kg» → «saco». */
export const empaque = (unidadMedida: string) => unidadMedida.split(" ")[0];

/** Artículo según el género del empaque: «del saco», «de la caja» (caja, jaba y malla son femeninos). */
export const delEmpaque = (e: string) => (/a$/i.test(e) ? `de la ${e}` : `del ${e}`);
export const elEmpaque = (e: string) => (/a$/i.test(e) ? `la ${e}` : `el ${e}`);
