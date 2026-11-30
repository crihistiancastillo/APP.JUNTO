import { Router } from "express";
import { z } from "zod";
import { one } from "../db.js";
import { h, notFound } from "../middleware/errors.js";

/**
 * Fotos de producto subidas por los mayoristas. Son públicas (igual que el catálogo) para que la
 * etiqueta <Image> de la app las cargue sin token. Se sirven con el tipo detectado al subirlas y
 * con una política que impide que el navegador las interprete como otra cosa que una imagen.
 */
export const fotosRouter = Router();

fotosRouter.get("/productos/:id/foto", h(async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) throw notFound("La foto");
  const foto = await one<{ tipo: string; datos: string }>("SELECT tipo, datos FROM producto_foto WHERE producto_id = $1", [id.data]);
  if (!foto) throw notFound("La foto");
  const bytes = Buffer.from(foto.datos, "base64");
  res.set({
    "Content-Type": foto.tipo,
    "Content-Length": String(bytes.length),
    // La URL lleva ?v=<versión>: si el mayorista cambia la foto, cambia la URL. Se puede cachear.
    "Cache-Control": "public, max-age=604800, immutable",
    // La app web corre en otro origen que la API: se permite mostrarla allí.
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(bytes);
}));
