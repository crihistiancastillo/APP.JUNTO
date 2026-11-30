import type { NextFunction, Request, Response } from "express";
import { HttpError } from "./errors.js";

/**
 * Límite de solicitudes por IP, en memoria (suficiente con una réplica de la API; con varias,
 * conviene Redis). Protege las rutas públicas que crean cosas: registro y recuperación de acceso.
 */
export function limitePorIp(max: number, ventanaMs: number, mensaje = "Demasiados intentos desde esta conexión. Espera unos minutos.") {
  const conteo = new Map<string, { n: number; desde: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const ahora = Date.now();
    if (conteo.size > 10_000) for (const [k, v] of conteo) if (ahora - v.desde > ventanaMs) conteo.delete(k);
    const clave = req.ip ?? "desconocida";
    const r = conteo.get(clave);
    if (!r || ahora - r.desde > ventanaMs) {
      conteo.set(clave, { n: 1, desde: ahora });
      return next();
    }
    r.n += 1;
    return r.n > max ? next(new HttpError(429, mensaje)) : next();
  };
}
