import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";

export class HttpError extends Error {
  /** codigo: indica a la app qué hacer (p. ej. "CAMBIAR_PASSWORD" o "PLATAFORMA"). */
  constructor(public status: number, message: string, public codigo?: string) {
    super(message);
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} no existe.`);
export const forbidden = (msg = "No tienes permiso para esta acción.") => new HttpError(403, msg);
export const conflict = (msg: string) => new HttpError(409, msg);

/** Envuelve handlers async para que los errores lleguen al middleware de errores. */
export const h =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    fn(req, res, next).catch(next);

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: "Datos inválidos.", detalles: err.flatten().fieldErrors });
  }
  // body-parser: cuerpo demasiado grande o JSON mal formado.
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "El archivo o los datos son demasiado grandes." });
  if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Datos inválidos." });
  if (err?.type === "encoding.unsupported") return res.status(415).json({ error: "Envía los datos sin comprimir." });
  // PostgreSQL: un id que no es UUID, un número o fecha fuera de rango → datos inválidos, no error interno.
  if (["22P02", "22003", "22007", "22008"].includes(err?.code)) return res.status(400).json({ error: "Datos inválidos." });
  if (err?.code === "23505") return res.status(409).json({ error: "Ya existe un registro con esos datos." });
  const status = err.status ?? 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 ? "Error interno. Intenta de nuevo." : err.message,
    ...(err instanceof HttpError && err.codigo ? { codigo: err.codigo } : {}),
  });
}
