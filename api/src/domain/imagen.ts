/**
 * Fotos de producto: qué se acepta y cómo se reconoce.
 *
 * El tipo se decide por los primeros bytes del archivo («firma»), no por lo que declara el cliente:
 * así no se puede guardar un HTML o un script con la etiqueta image/png y servirlo después.
 */
export type TipoImagen = "image/jpeg" | "image/png" | "image/webp";

/** Tamaño máximo de una foto ya decodificada (1 MB): la app la reduce antes de subirla. */
export const MAX_BYTES_FOTO = 1_000_000;

export function detectarTipoImagen(b: Uint8Array): TipoImagen | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return "image/png";
  const ascii = (desde: number, n: number) => String.fromCharCode(...b.slice(desde, desde + n));
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  return null;
}

/** Enlace de imagen permitido: solo https (una foto por http se bloquea en la app y expone al usuario). */
export const esUrlSegura = (u: string) => {
  try {
    return new URL(u).protocol === "https:";
  } catch {
    return false;
  }
};

/** Ruta interna de una foto subida a Junto. La versión evita que el celular muestre la foto anterior en caché. */
export const rutaFotoProducto = (productoId: string, version: number) => `/api/productos/${productoId}/foto?v=${version}`;
export const RUTA_FOTO_INTERNA = /^\/api\/productos\/[0-9a-f-]{36}\/foto\?v=\d{1,15}$/;
