/**
 * Monitoreo del modelo en producción (PROY, Paso 4: reentrenamiento y criterios de degradación).
 *
 * Cada semana cerrada se compara lo que predijo el modelo con lo que realmente pidieron los socios, y con lo
 * que habría dicho la regla de siempre (promedio de 4 semanas). Alertas:
 *  - deriva: el modelo fue peor que la regla 3 semanas seguidas → la gerencia activa el modo respaldo y se reentrena;
 *  - sin captura: una semana cerrada sin ningún pedido en el MVP → el modelo leería demanda 0 y subestimaría la siguiente;
 *  - sin predicción: no se generó la predicción semanal (el servicio estuvo caído o nadie la pidió).
 */
import { one, query } from "../db.js";
import { demandaSemanalDelMvp, prediccionesDemandaZona } from "./ml.js";

export const SEMANAS_DERIVA = 3;

export type SemanaMonitoreo = { semana: string; productos: number; mae_modelo: number; mae_regla: number; modelo_mejor: boolean; demanda_real: number };
export type Alerta = { tipo: "DERIVA" | "SIN_CAPTURA" | "SIN_PREDICCION"; mensaje: string };

const LUNES_LIMA = "date_trunc('week', now() AT TIME ZONE 'America/Lima')::date";

export async function monitoreoModelo(semanas = 12) {
  const [logs, reales, hoy, primera] = await Promise.all([
    query<{ semana: string; salida: any; modelo_version: string }>(
      `SELECT DISTINCT ON (semana) to_char(semana, 'YYYY-MM-DD') AS semana, salida, modelo_version
       FROM prediccion_log
       WHERE tipo = 'DEMANDA_SEMANAL' AND fuente = 'modelo' AND semana < ${LUNES_LIMA} AND semana >= ${LUNES_LIMA} - make_interval(weeks => $1::int)
       ORDER BY semana, fecha DESC`, [semanas]),
    demandaSemanalDelMvp(semanas + 1),
    one<{ lunes: string; anterior: string }>(`SELECT to_char(${LUNES_LIMA}, 'YYYY-MM-DD') AS lunes, to_char(${LUNES_LIMA} - 7, 'YYYY-MM-DD') AS anterior`),
    one<{ desde: string | null }>("SELECT to_char(min(semana), 'YYYY-MM-DD') AS desde FROM prediccion_log WHERE tipo = 'DEMANDA_SEMANAL'"),
  ]);
  const real = new Map(reales.map((r) => [`${r.id_producto}|${r.semana}`, Number(r.demanda)]));
  const tabla: SemanaMonitoreo[] = logs.map((l) => {
    const preds: any[] = l.salida?.predicciones ?? [];
    let em = 0, er = 0, total = 0;
    for (const p of preds) {
      const y = real.get(`${p.id_producto}|${l.semana}`) ?? 0;
      em += Math.abs(p.cantidad_estimada - y);
      er += Math.abs(p.promedio_4_semanas - y);
      total += y;
    }
    const n = Math.max(1, preds.length);
    return { semana: l.semana, productos: preds.length, mae_modelo: Math.round((em / n) * 100) / 100, mae_regla: Math.round((er / n) * 100) / 100,
             modelo_mejor: em <= er, demanda_real: total };
  });
  let racha = 0;
  for (let i = tabla.length - 1; i >= 0 && !tabla[i].modelo_mejor; i--) racha++;
  const alertas: Alerta[] = [];
  if (racha >= SEMANAS_DERIVA) {
    alertas.push({ tipo: "DERIVA", mensaje: `El modelo fue peor que la regla del promedio de 4 semanas ${racha} semanas seguidas. ` +
      "Activa el modo respaldo y reentrena el modelo con los datos nuevos." });
  }
  const capturadaAnterior = reales.filter((r) => r.semana === hoy!.anterior).reduce((s, r) => s + Number(r.demanda), 0);
  if (capturadaAnterior === 0) {
    alertas.push({ tipo: "SIN_CAPTURA", mensaje: `La semana del ${hoy!.anterior} el MVP no registró pedidos. El modelo la leerá como demanda 0 ` +
      "y subestimará la siguiente: confirma si la app se usó antes de confiar en la predicción." });
  }
  // Solo si el sistema ya registraba predicciones antes de esa semana (en una base recién creada no es una falla).
  if (primera?.desde && primera.desde < hoy!.anterior && !logs.some((l) => l.semana === hoy!.anterior)) {
    alertas.push({ tipo: "SIN_PREDICCION", mensaje: `No hay predicción semanal registrada para la semana del ${hoy!.anterior}.` });
  }
  const mae = (k: "mae_modelo" | "mae_regla") => tabla.length ? Math.round((tabla.reduce((s, t) => s + t[k], 0) / tabla.length) * 100) / 100 : null;
  return { semanas: tabla, mae_modelo: mae("mae_modelo"), mae_regla: mae("mae_regla"), racha_peor_que_regla: racha, semanas_deriva: SEMANAS_DERIVA, alertas };
}

let ultimoIntento = 0;

/** Una vez por semana (el job corre cada minuto): genera y registra la predicción semanal para monitorearla.
 * Si el servicio de ML está caído, no lo reintenta en cada vuelta del job sino cada 30 minutos. */
export async function prediccionSemanalSiFalta(ahora = Date.now()) {
  const ya = await one(
    `SELECT 1 AS si FROM prediccion_log WHERE tipo = 'DEMANDA_SEMANAL'
       AND fecha >= (date_trunc('week', now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima')`);
  if (ya || ahora - ultimoIntento < 30 * 60_000) return false;
  ultimoIntento = ahora;
  await prediccionesDemandaZona();
  return true;
}
