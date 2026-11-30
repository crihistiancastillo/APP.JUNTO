import { randomBytes } from "node:crypto";
import "dotenv/config";

const enProduccion = process.env.NODE_ENV === "production";

// Las contraseñas legibles de las cuentas demo están desactivadas por defecto (también en local):
// cada cuenta recibe una contraseña aleatoria. Solo se activan a propósito con DEMO_CREDENCIALES=true.
const credencialesDemo = process.env.DEMO_CREDENCIALES === "true";

/**
 * En producción no se arranca con valores inseguros por defecto: la clave de sesión, la clave
 * interna del servicio de ML, los orígenes web permitidos y la contraseña de la gerencia
 * (ADMIN_PASSWORD) deben venir del entorno. Sin ella nadie podría entrar al panel.
 */
export function problemasDeProduccion(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];
  const p: string[] = [];
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) p.push("SESSION_SECRET (32 caracteres o más): sin él cualquiera podría falsificar sesiones.");
  if (!env.ML_INTERNAL_KEY || env.ML_INTERNAL_KEY === "dev-internal-key" || env.ML_INTERNAL_KEY.length < 16) {
    p.push("ML_INTERNAL_KEY (16 caracteres o más, la misma en el servicio de ML): la clave de desarrollo es pública.");
  }
  if (!env.CORS_ORIGINS?.trim()) p.push("CORS_ORIGINS: la dirección del panel web (p. ej. https://junto-panel.onrender.com).");
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12) {
    p.push("ADMIN_PASSWORD (12 caracteres o más): es la contraseña con la que la gerencia entra al panel; desde ahí crea las de los demás.");
  }
  return p;
}

const faltan = problemasDeProduccion();
if (faltan.length) throw new Error(`Configuración insegura para producción. Define:\n - ${faltan.join("\n - ")}`);

export const config = {
  port: Number(process.env.PORT ?? 3000),
  enProduccion,
  /** Si no se define, la API usa PostgreSQL embebido (PGlite) y no necesita Docker. */
  databaseUrl: process.env.DATABASE_URL || null,
  embeddedDir: process.env.EMBEDDED_DB_DIR ?? ".junto-db",
  sqlDir: process.env.SQL_DIR ?? "../database",
  /** Firma los tokens de sesión. En desarrollo, sin definirlo, las sesiones duran hasta reiniciar la API. */
  sessionSecret: process.env.SESSION_SECRET || randomBytes(32).toString("hex"),
  sessionDias: Number(process.env.SESSION_DAYS ?? 7),
  /** Orígenes web permitidos, separados por coma. Vacío en desarrollo: se permite cualquiera. */
  corsOrigins: (process.env.CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
  mlUrl: process.env.ML_URL ?? "http://localhost:8000",
  mlInternalKey: process.env.ML_INTERNAL_KEY ?? "dev-internal-key",
  paymentGateway: (process.env.PAYMENT_GATEWAY ?? "fake") as "fake" | "culqi",
  culqiSecretKey: process.env.CULQI_SECRET_KEY ?? "",
  /** Ruta al JSON de cuenta de servicio de Firebase (o GOOGLE_APPLICATION_CREDENTIALS). */
  firebaseServiceAccount: process.env.FIREBASE_SERVICE_ACCOUNT,
  jobIntervalMs: Number(process.env.JOB_INTERVAL_MS ?? 60_000),
  /** estricto: el administrador solo en el navegador; socios y mayoristas solo en la app. libre: todos en ambos. */
  accesoPorPlataforma: (process.env.ACCESO_POR_PLATAFORMA === "libre" ? "libre" : "estricto") as "estricto" | "libre",
  /** Contraseñas legibles de las cuentas demo. Desactivadas salvo DEMO_CREDENCIALES=true. */
  credencialesDemo,
  /** Contraseña privada de la gerencia en producción (reemplaza a la demo publicada). */
  adminPassword: process.env.ADMIN_PASSWORD || null,
  /** Saltos de proxy de confianza para leer la IP real (límites por IP). En local no hay proxy. */
  trustProxy: process.env.TRUST_PROXY != null ? Number(process.env.TRUST_PROXY) : enProduccion ? 1 : 0,
  /** Carga los datos demo al crear una base vacía (personas, compras y ventas ficticias). */
  datosDemo: process.env.DATOS_DEMO ? process.env.DATOS_DEMO === "true" : !enProduccion,
  /**
   * Cuenta de la cooperativa para transferencias. En producción se define con variables de entorno;
   * en desarrollo se muestra una cuenta de demostración que no existe.
   */
  cuentaCooperativa: process.env.COOP_CUENTA
    ? { banco: process.env.COOP_BANCO ?? "BCP", numero: process.env.COOP_CUENTA, cci: process.env.COOP_CCI ?? "", titular: process.env.COOP_TITULAR ?? "", demo: false }
    : enProduccion
      ? null
      : { banco: "BCP", numero: "000-0000000-0-00", cci: "000-000-000000000000-00", titular: "Cooperativa Junto (cuenta de demostración)", demo: true },
};
