/**
 * Inventario del socio, en la unidad de venta (kg, botella, lata…).
 *
 *   stock = último conteo físico + lo recibido después − lo vendido después − la merma después
 *
 * «Recibido» es solo lo que ya llegó (pedido entregado): lo pagado que aún está en camino se
 * muestra aparte como «por llegar» y no se puede vender todavía. Sin conteo, se parte de cero.
 */
export type Movimientos = { conteo: number; recibido: number; vendido: number; merma: number };

export function calcularStock(m: Movimientos) {
  const saldo = m.conteo + m.recibido - m.vendido - m.merma;
  // Un saldo negativo significa que se vendió algo que no se registró como recibido:
  // se muestra 0 y la diferencia, para que el socio haga un conteo.
  return { stock: Math.max(0, saldo), descuadre: Math.max(0, -saldo) };
}

/** Unidades que salen del inventario con una venta por menor (unidades) o por mayor (paquetes completos). */
export const unidadesDeVenta = (modalidad: "MENOR" | "MAYOR", cantidad: number, unidadesPorPaquete: number) =>
  modalidad === "MAYOR" ? cantidad * unidadesPorPaquete : cantidad;

/** Mensaje cuando la venta supera el stock; null si alcanza. */
export function faltaStock(stock: number, pedidas: number, unidadVenta: string): string | null {
  if (pedidas <= stock) return null;
  return stock === 0
    ? `No tienes ${unidadVenta} de este producto en tu inventario. Si tienes mercadería, registra un conteo en «Ajustar inventario».`
    : `Solo tienes ${stock} ${unidadVenta} en tu inventario. Si contaste más, regístralo en «Ajustar inventario».`;
}

/** Paquetes que conviene pedir para cubrir la venta prevista con lo que hay y lo que está por llegar. */
export const paquetesSugeridos = (ventaPrevista: number, stock: number, porLlegar: number, unidadesPorPaquete: number) =>
  Math.ceil(Math.max(0, ventaPrevista - stock - porLlegar) / unidadesPorPaquete);
