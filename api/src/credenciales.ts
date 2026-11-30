/**
 * Contraseñas de las cuentas que aún no tienen una.
 *  - Por defecto: una contraseña aleatoria distinta por cuenta.
 *  - Solo con DEMO_CREDENCIALES=true (desactivado por defecto): contraseñas legibles de la demo.
 * Quedan en un archivo fuera de git (credenciales-locales.txt) para entregarlas a cada persona.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { generarPassword, hashPassword, verificarPassword } from "./auth/session.js";
import { query } from "./db.js";

/**
 * Cuentas de la demo (personas y negocios ficticios) con correos de proveedores comunes.
 * `anterior` es el correo que tenían en versiones previas: la migración lo reemplaza sin tocar
 * la contraseña ni los datos de la cuenta. La app nunca envía correos a estas direcciones.
 */
export const CUENTAS_DEMO = [
  { id: "aaaaaaaa-0000-0000-0000-000000000001", email: "gerencia.cooperativajunto@gmail.com", anterior: "gerencia@junto.pe", password: "Gerencia@2026" },
  { id: "cccccccc-0000-0000-0000-000000000001", email: "zahid.paredes@gmail.com", anterior: "rosa.mendoza@abarrotesrosita.pe", password: "Zahid@2026" },
  { id: "cccccccc-0000-0000-0000-000000000002", email: "geremy.gutarra@gmail.com", anterior: "luis.quispe@bodegadonluis.pe", password: "Geremy@2026" },
  { id: "cccccccc-0000-0000-0000-000000000003", email: "carmenhuaman.rios@outlook.com", anterior: "carmen.huaman@fruteriacarmen.pe", password: "Carmen@2026" },
  { id: "cccccccc-0000-0000-0000-000000000004", email: "josetorres.leon@gmail.com", anterior: "jose.torres@bodegatorres.pe", password: "Jose@2026" },
  { id: "cccccccc-0000-0000-0000-000000000005", email: "anaflores.cardenas@hotmail.com", anterior: "ana.flores@minimarketana.pe", password: "Ana@2026" },
  { id: "cccccccc-0000-0000-0000-000000000006", email: "pedrorojas.silva@gmail.com", anterior: "pedro.rojas@bodegarojas.pe", password: "Pedro@2026" },
  { id: "dddddddd-0000-0000-0000-000000000001", email: "distribuidorasol.ventas@gmail.com", anterior: "diego.salazar@distribuidorasol.pe", password: "Julio@2026" },
  { id: "dddddddd-0000-0000-0000-000000000002", email: "agroandes.pedidos@hotmail.com", anterior: "marta.ccori@agroandes.pe", password: "Marta@2026" },
  { id: "dddddddd-0000-0000-0000-000000000003", email: "vallefresco.ventas@outlook.com", anterior: "julio.paredes@vallefresco.pe", password: "Jorge@2026" },
] as const;

export const CREDENCIALES_DEMO: Record<string, string> = Object.fromEntries(CUENTAS_DEMO.map((c) => [c.email, c.password]));

const ROL: Record<string, string> = { ADMINISTRADOR: "Administrador", COMERCIANTE: "Socio", MAYORISTA: "Mayorista" };

/**
 * Con ADMIN_PASSWORD definida, la gerencia entra con ella:
 *  - la recibe la cuenta de administrador que aún no tiene contraseña (despliegue nuevo);
 *  - reemplaza a la contraseña demo si una versión anterior la dejó puesta.
 * Una contraseña que la gerencia ya cambió desde la app no se toca.
 */
export async function protegerGerencia(adminPassword: string) {
  const admins = await query<{ id: string; email: string; password_hash: string | null; firebase_uid: string | null }>(
    "SELECT id, email, password_hash, firebase_uid FROM usuario WHERE rol = 'ADMINISTRADOR' AND estado <> 'SUSPENDIDA'");
  let cambiadas = 0;
  for (const a of admins) {
    const demo = CREDENCIALES_DEMO[a.email.toLowerCase()];
    const sinContrasena = !a.password_hash && !a.firebase_uid;
    const conLaDemo = !!a.password_hash && !!demo && (await verificarPassword(demo, a.password_hash));
    if (!sinContrasena && !conLaDemo) continue;
    await query("UPDATE usuario SET password_hash = $2, token_version = token_version + 1 WHERE id = $1", [a.id, await hashPassword(adminPassword)]);
    cambiadas++;
  }
  return cambiadas;
}

/** Recuperación de la gerencia: pone ADMIN_PASSWORD en las cuentas de administrador activas y cierra sus sesiones. */
export async function forzarPasswordGerencia(adminPassword: string) {
  const r = await query<{ id: string }>(
    "UPDATE usuario SET password_hash = $1, token_version = token_version + 1, debe_cambiar_password = false WHERE rol = 'ADMINISTRADOR' AND estado <> 'SUSPENDIDA' RETURNING id",
    [await hashPassword(adminPassword)]);
  return r.length;
}

/** Los puestos simulados (…@simulado.junto.pe) no reciben contraseña: solo aportan historial, nadie entra con ellos. */
export async function generarCredenciales({ todas = false, demo = false, archivo = "credenciales-locales.txt", adminPassword = null as string | null } = {}) {
  const usuarios = await query<{ id: string; nombre: string; email: string; rol: string; es_directiva: boolean | null }>(
    `SELECT u.id, u.nombre, u.email, u.rol, c.es_directiva FROM usuario u LEFT JOIN comerciante c ON c.usuario_id = u.id
     WHERE u.email NOT LIKE '%@simulado.junto.pe' ${todas ? "" : "AND u.password_hash IS NULL AND u.firebase_uid IS NULL"}
     ORDER BY u.rol, u.email`,
  );
  if (!usuarios.length) return null;
  const lineas = [
    "Credenciales de Junto. Confidencial: entrega a cada persona solo la suya y no subas este archivo a ningún lado.",
    demo ? "Modo demo: contraseñas legibles. No uses este modo con datos reales." : "",
    "",
  ];
  for (const u of usuarios) {
    const privada = u.rol === "ADMINISTRADOR" && adminPassword ? adminPassword : null;
    const password = privada ?? ((demo && CREDENCIALES_DEMO[u.email.toLowerCase()]) || generarPassword());
    await query("UPDATE usuario SET password_hash = $2, token_version = token_version + 1 WHERE id = $1", [u.id, await hashPassword(password)]);
    const rol = u.es_directiva ? "Socio (directiva)" : ROL[u.rol] ?? u.rol;
    // La de la gerencia no se escribe en el archivo: está en la variable ADMIN_PASSWORD del hosting.
    lineas.push(`${rol.padEnd(18)} ${u.nombre.padEnd(22)} ${u.email.padEnd(38)} ${privada ? "(la de ADMIN_PASSWORD)" : password}`);
  }
  const ruta = path.resolve(archivo);
  writeFileSync(ruta, lineas.join("\n") + "\n", { mode: 0o600 });
  return { ruta, total: usuarios.length };
}
