/** Datos y plazos de la cooperativa (una sola fila), con una caché corta. */
import { one, type Db } from "../db.js";
import { duracionMaximaDias, type Plazos } from "../domain/cooperativa.js";

export type Cooperativa = Plazos & { razon_social: string; nombre_corto: string; ruc: string; direccion: string; aporte_pct: number };

let cache: { datos: Cooperativa; hasta: number } | null = null;

export async function obtenerCooperativa(db?: Db): Promise<Cooperativa> {
  if (cache && cache.hasta > Date.now()) return cache.datos;
  const datos = await one<Cooperativa>("SELECT * FROM cooperativa", [], db);
  if (!datos) throw new Error("Falta la fila de la tabla cooperativa.");
  cache = { datos: { ...datos, ruc: datos.ruc.trim() }, hasta: Date.now() + 30_000 };
  return cache.datos;
}

export const olvidarCooperativa = () => { cache = null; };

/** Lo que cualquier usuario puede saber de la cooperativa y sus reglas. */
export async function cooperativaPublica() {
  const c = await obtenerCooperativa();
  const { id, ...resto } = c as Cooperativa & { id?: boolean };
  return { ...resto, duracion_max_dias: duracionMaximaDias(c) };
}
