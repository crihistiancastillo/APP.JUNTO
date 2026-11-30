import type { NextFunction, Request, Response } from "express";
import { esTokenPropio, leerToken } from "../auth/session.js";
import { config } from "../config.js";
import { one } from "../db.js";
import { leerCliente, motivoBloqueo } from "../domain/plataforma.js";
import { firebase } from "../firebase.js";
import { HttpError, forbidden } from "./errors.js";

export type Rol = "COMERCIANTE" | "MAYORISTA" | "ADMINISTRADOR";
export type UsuarioSesion = { id: string; nombre: string; email: string; rol: Rol; zona_id: string | null; es_directiva: boolean };

declare global {
  namespace Express {
    interface Request {
      user?: UsuarioSesion;
      firebaseUid?: string;
    }
  }
}

const SQL_USUARIO = `
  SELECT u.id, u.nombre, u.email, u.rol, u.estado, u.token_version, u.debe_cambiar_password,
         c.zona_id, COALESCE(c.es_directiva, false) AS es_directiva
  FROM usuario u LEFT JOIN comerciante c ON c.usuario_id = u.id
  WHERE `;

const SESION_INVALIDA = "Sesión expirada. Vuelve a iniciar sesión.";
const PERMITIDO_CON_TEMPORAL = new Set(["GET /api/me", "POST /api/me/password", "POST /api/me/dispositivos"]);

async function resolverToken(token: string): Promise<{ user: any; firebaseUid?: string; cli?: string }> {
  if (esTokenPropio(token)) {
    const datos = leerToken(token);
    if (!datos) throw new HttpError(401, SESION_INVALIDA);
    const user = await one(SQL_USUARIO + "u.id = $1", [datos.sub]);
    // Cambiar la contraseña sube token_version y cierra las sesiones anteriores.
    if (!user || user.token_version !== datos.v) throw new HttpError(401, SESION_INVALIDA);
    return { user, cli: datos.cli };
  }
  const fb = firebase();
  if (!fb) throw new HttpError(401, SESION_INVALIDA);
  const decoded = await fb.auth().verifyIdToken(token).catch(() => {
    throw new HttpError(401, SESION_INVALIDA);
  });
  return { user: await one(SQL_USUARIO + "u.firebase_uid = $1", [decoded.uid]), firebaseUid: decoded.uid };
}

/** Verifica el token (de sesión o Firebase ID token) y carga el usuario. */
export function autenticar(opts: { permitirSinRegistro?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
      if (!token) throw new HttpError(401, "Inicia sesión para continuar.");
      const { user, firebaseUid, cli } = await resolverToken(token);
      req.firebaseUid = firebaseUid;
      if (!user) {
        if (opts.permitirSinRegistro && firebaseUid) return next();
        throw new HttpError(401, "Tu cuenta no está registrada en Junto.");
      }
      if (user.estado === "SUSPENDIDA") throw new HttpError(403, "Tu cuenta está suspendida. Comunícate con la gerencia de la cooperativa.", "SUSPENDIDA");
      if (user.estado === "PENDIENTE_VERIFICACION") throw new HttpError(403, "Tu cuenta está en revisión. Te avisaremos cuando esté activa.", "EN_REVISION");
      // Una sesión abierta en el navegador por un socio no sirve aunque se haya iniciado antes de la regla.
      const bloqueo = motivoBloqueo(user.rol, leerCliente(cli ?? req.headers["x-junto-cliente"]), config.accesoPorPlataforma);
      if (bloqueo) throw forbidden(bloqueo);
      // Con una contraseña temporal (la dio la gerencia) solo puede crear la suya y ver su perfil.
      if (user.debe_cambiar_password && !PERMITIDO_CON_TEMPORAL.has(`${req.method} ${req.originalUrl.split("?")[0]}`)) {
        throw new HttpError(403, "Crea tu nueva contraseña para continuar.", "CAMBIAR_PASSWORD");
      }
      req.user = { id: user.id, nombre: user.nombre, email: user.email, rol: user.rol, zona_id: user.zona_id, es_directiva: user.es_directiva };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requiereRol =
  (...roles: Rol[]) =>
  (req: Request, _res: Response, next: NextFunction) =>
    req.user && roles.includes(req.user.rol) ? next() : next(forbidden());
