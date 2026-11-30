import { config } from "./config.js";
import { crearApp } from "./app.js";
import { forzarPasswordGerencia, generarCredenciales, protegerGerencia } from "./credenciales.js";
import { pool, prepararBase } from "./db.js";
import { migrar } from "./migrate.js";
import { cerrarPedidosVencidos, consolidarDemanda, vencerOfertasSinRespuesta, vencerPagosPendientes } from "./services/flows.js";
import { prediccionSemanalSiFalta } from "./services/monitoreo.js";
import { depurarRegistroPredicciones } from "./services/registro-ml.js";

await prepararBase();
await migrar();
if (!config.enProduccion || config.credencialesDemo) {
  const r = await generarCredenciales({ demo: config.credencialesDemo, adminPassword: config.adminPassword });
  if (r) console.log(`[auth] ${r.total} contraseñas de prueba guardadas en ${r.ruta}`);
}
// Recuperación: con ADMIN_PASSWORD_FORZAR=true, la gerencia pasa a usar el valor actual de ADMIN_PASSWORD
// aunque ya tuviera otra contraseña. Quita la variable después de entrar.
if (config.adminPassword && process.env.ADMIN_PASSWORD_FORZAR === "true") {
  const n = await forzarPasswordGerencia(config.adminPassword);
  console.log(`[auth] ADMIN_PASSWORD_FORZAR: la gerencia entra con el ADMIN_PASSWORD actual (${n} cuenta). Quita la variable.`);
} else if (config.adminPassword) {
  const n = await protegerGerencia(config.adminPassword);
  if (n) console.log(`[auth] La gerencia entra con ADMIN_PASSWORD (${n} cuenta).`);
}

const app = crearApp();
const server = app.listen(config.port, () => {
  console.log(`Junto API escuchando en :${config.port}`);
});

/**
 * Job del sistema: cierra pedidos vencidos, consolida la demanda por zona y hace cumplir los plazos.
 * En producción conviene moverlo a Cloud Scheduler / cron para no duplicarlo
 * cuando haya varias réplicas de la API.
 */
let corriendo = false;
const job = setInterval(async () => {
  if (corriendo) return;
  corriendo = true;
  try {
    // Ninguna compra queda abierta para siempre: cada etapa tiene un plazo máximo.
    const cerrados = await cerrarPedidosVencidos();
    const consolidados = await consolidarDemanda();
    const sinRespuesta = await vencerOfertasSinRespuesta();
    const pagosVencidos = await vencerPagosPendientes();
    if (cerrados || consolidados.length || sinRespuesta || pagosVencidos) {
      console.log(`[job] cerrados=${cerrados} consolidados=${consolidados.length} sin_respuesta=${sinRespuesta} pagos_vencidos=${pagosVencidos}`);
    }
  } catch (err) {
    console.error("[job]", (err as Error).message);
  }
  try {
    // Monitoreo del modelo: la predicción semanal queda registrada para compararla con lo real al cerrar la semana.
    if (await prediccionSemanalSiFalta()) console.log("[job] predicción semanal registrada");
    await depurarRegistroPredicciones();
  } catch (err) {
    console.warn("[job] predicción semanal:", (err as Error).message);
  } finally {
    corriendo = false;
  }
}, config.jobIntervalMs);

const apagar = () => {
  clearInterval(job);
  server.close(() => pool.end().then(() => process.exit(0)));
};
process.on("SIGTERM", apagar);
process.on("SIGINT", apagar);
