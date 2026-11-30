/** Contraseñas (scrypt) y tokens de sesión firmados (HMAC-SHA256), sin dependencias externas. */
import { createHmac, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { config } from "../config.js";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const PREFIJO = "jnt.";

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

// Hash descartable: el login tarda lo mismo exista o no el correo.
const HASH_FICTICIO = hashPassword(randomBytes(16).toString("hex"));

export async function verificarPassword(password: string, guardado: string | null | undefined) {
  const [, salt, hash] = (guardado ?? (await HASH_FICTICIO)).split("$");
  const esperado = Buffer.from(hash, "base64");
  const calculado = await scrypt(password, Buffer.from(salt, "base64"), esperado.length);
  return timingSafeEqual(esperado, calculado) && !!guardado;
}

/** Contraseña legible para entregar a una persona; sin caracteres que se confundan. */
export function generarPassword() {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 12 }, () => abc[randomInt(abc.length)]).join("");
}

const firmar = (datos: string) => createHmac("sha256", config.sessionSecret).update(datos).digest("base64url");

/** cli: plataforma desde la que se inició sesión ("web" o "app"), si la indicó. */
export function crearToken(usuarioId: string, version: number, cli?: string | null) {
  const exp = Date.now() + config.sessionDias * 86_400_000;
  const datos = Buffer.from(JSON.stringify({ sub: usuarioId, v: version, exp, ...(cli ? { cli } : {}) })).toString("base64url");
  return `${PREFIJO}${datos}.${firmar(datos)}`;
}

export const esTokenPropio = (token: string) => token.startsWith(PREFIJO);

export function leerToken(token: string): { sub: string; v: number; cli?: string } | null {
  const [datos, firma] = token.slice(PREFIJO.length).split(".");
  if (!datos || !firma) return null;
  const a = Buffer.from(firma), b = Buffer.from(firmar(datos));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(datos, "base64url").toString());
    return p.exp > Date.now() ? { sub: p.sub, v: p.v, cli: p.cli } : null;
  } catch {
    return null;
  }
}

/** Límite de intentos de login por correo + IP, en memoria (suficiente con una réplica). */
const intentos = new Map<string, { n: number; hasta: number }>();
const MAX_INTENTOS = 5, VENTANA_MS = 15 * 60_000;

export function loginBloqueado(clave: string) {
  const i = intentos.get(clave);
  if (i && i.hasta < Date.now()) intentos.delete(clave);
  return (intentos.get(clave)?.n ?? 0) >= MAX_INTENTOS;
}
export function registrarFallo(clave: string) {
  // Acota la memoria: quien prueba miles de correos distintos no hace crecer el mapa sin fin.
  if (intentos.size > 20_000) for (const [k, v] of intentos) if (v.hasta < Date.now()) intentos.delete(k);
  const i = intentos.get(clave);
  intentos.set(clave, { n: (i?.n ?? 0) + 1, hasta: Date.now() + VENTANA_MS });
}
export const limpiarFallos = (clave: string) => intentos.delete(clave);
