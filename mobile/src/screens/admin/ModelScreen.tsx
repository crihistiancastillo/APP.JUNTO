import { useState } from "react";
import { Text, View } from "react-native";
import { api, descargarDeApi, useApi } from "../../api/client";
import { Button, Card, Chips, ErrorBox, Field, Loading, PageTitle, Pill, s, Screen, SectionHeading, Stat } from "../../components/ui";
import { Alert, useEscritorio } from "../../platform";
import { colors, fechaHora, fonts } from "../../theme";

type Config = { umbral: number | null; timeout_ms: number; forzar_respaldo: boolean; actualizado: string | null };
type Modelo = {
  servicio: "disponible" | "no disponible"; error: string | null;
  info: { version: string; algoritmo: string; entrenado_hasta: string; umbral_por_defecto: number; metricas: Record<string, number>; linea_base: Record<string, number> } | null;
  config: Config;
  uso_30_dias: { consultas: number; en_respaldo: number; abrir: number; ajustar: number; escalar: number; compras_publicadas: number;
                 latencia_p50_ms: number | null; latencia_p95_ms: number | null };
  monitoreo: { semanas: { semana: string; mae_modelo: number; mae_regla: number; modelo_mejor: boolean }[]; mae_modelo: number | null; mae_regla: number | null;
               racha_peor_que_regla: number; semanas_deriva: number; alertas: { tipo: string; mensaje: string }[] };
  datos: { registros_reales: number; registros_simulados: number; compras_reales_cuaderno: number; socios_con_compras_reales: number; minimo_consigna: number };
};
type Prediccion = { id: string; fecha: string; tipo: string; fuente: string; motivo_respaldo: string | null; semana: string; decision: string | null;
                    cantidad_estimada: number | null; probabilidad: number | null; modelo_version: string; latencia_ms: number | null;
                    producto: string | null; zona: string | null; usuario: string | null; compra: string | null; meta: number | null; nivel: string | null };
type Solicitud = { id: string; tipo: string; detalle: string | null; estado: string; fecha: string; nombre: string | null; dias_transcurridos: number; respuesta: string | null };
type Timeout = "2000" | "4000" | "8000" | "15000";

const pct = (p: number | null) => (p == null ? "—" : `${Math.round(p * 100)} %`);
const TONO: Record<string, "green" | "amber" | "danger" | "neutral"> = { ABRIR: "green", AJUSTAR: "amber", ESCALAR: "danger" };

function Configuracion({ c, porDefecto, onGuardado }: { c: Config; porDefecto: number | null; onGuardado: () => void }) {
  const [umbral, setUmbral] = useState(c.umbral == null ? "" : String(c.umbral));
  const [timeout, setTimeout_] = useState<Timeout>((["2000", "4000", "8000", "15000"].includes(String(c.timeout_ms)) ? String(c.timeout_ms) : "4000") as Timeout);
  const [guardando, setGuardando] = useState(false);
  const valor = umbral.trim() === "" ? null : Number(umbral.replace(",", "."));
  const error = valor != null && (Number.isNaN(valor) || valor < 0.05 || valor > 0.99) ? "Escribe un número entre 0.05 y 0.99, o déjalo vacío para usar el del modelo." : null;

  const guardar = async (cambios: Partial<Config>, ok: string) => {
    setGuardando(true);
    try {
      await api("/admin/modelo/config", { method: "PATCH", body: cambios });
      Alert.alert("Listo", ok);
      onGuardado();
    } catch (e) {
      Alert.alert("No se pudo guardar", (e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Card>
      <Text style={s.h3}>Configuración</Text>
      <Text style={[s.small, { marginTop: 4, marginBottom: 14 }]}>
        Umbral: probabilidad mínima de que la compra no se cancele para recomendar «abrir». Más alto = más alertas y menos cancelaciones.
      </Text>
      <Field label="Umbral de decisión" value={umbral} onChangeText={setUmbral} keyboardType="decimal-pad" error={error}
        placeholder={porDefecto != null ? `${porDefecto} (el del modelo)` : "el del modelo"} hint="Vacío = el umbral óptimo calculado con el costo de los errores." />
      <Text style={s.label}>Tiempo límite para esperar al modelo</Text>
      <Chips<Timeout> value={timeout} onChange={setTimeout_}
        options={[{ value: "2000", label: "2 s" }, { value: "4000", label: "4 s" }, { value: "8000", label: "8 s" }, { value: "15000", label: "15 s" }]} />
      <Button title="Guardar configuración" small style={{ marginTop: 14, alignSelf: "flex-start" }} disabled={!!error} loading={guardando}
        onPress={() => guardar({ umbral: valor, timeout_ms: Number(timeout) }, "La configuración del modelo se actualizó.")} />
      <View style={s.divider} />
      <Text style={s.strong}>Prueba de degradación</Text>
      <Text style={[s.small, { marginTop: 4, marginBottom: 10 }]}>
        Simula que el modelo no responde: la directiva verá el «modo respaldo» con la regla del promedio de 4 semanas.
      </Text>
      {c.forzar_respaldo
        ? <Button title="Restablecer el modelo" icon="refresh-cw" small style={{ alignSelf: "flex-start" }} loading={guardando}
            onPress={() => guardar({ forzar_respaldo: false }, "El modelo vuelve a responder.")} />
        : <Button title="Simular caída del modelo" icon="power" variant="danger" small style={{ alignSelf: "flex-start" }} loading={guardando}
            onPress={() => guardar({ forzar_respaldo: true }, "Modo respaldo activado. Restablécelo al terminar la prueba.")} />}
    </Card>
  );
}

function SolicitudArco({ x, onListo }: { x: Solicitud; onListo: () => void }) {
  const [respuesta, setRespuesta] = useState("");
  const atender = async (estado: "ATENDIDA" | "RECHAZADA") => {
    try {
      await api(`/admin/solicitudes-arco/${x.id}`, { method: "PATCH", body: { estado, respuesta } });
      onListo();
    } catch (e) {
      Alert.alert("No se pudo responder", (e as Error).message);
    }
  };
  return (
    <Card style={{ marginBottom: 10 }}>
      <View style={s.row}>
        <Text style={s.strong}>{x.tipo.charAt(0) + x.tipo.slice(1).toLowerCase()} · {x.nombre ?? "—"}</Text>
        <Pill tone={x.estado === "PENDIENTE" ? (x.dias_transcurridos > 10 ? "danger" : "amber") : "neutral"}>
          {x.estado === "PENDIENTE" ? `Pendiente · ${x.dias_transcurridos} días` : x.estado.toLowerCase()}
        </Pill>
      </View>
      {!!x.detalle && <Text style={[s.small, { marginTop: 6 }]}>{x.detalle}</Text>}
      {x.estado === "PENDIENTE" ? (
        <>
          <Field label="" placeholder="Respuesta a la persona" value={respuesta} onChangeText={setRespuesta} multiline />
          {x.tipo === "CANCELACION" && <Text style={[s.small, { marginTop: -8, marginBottom: 10 }]}>Al atenderla se borran sus datos de contacto y se cierra la cuenta. Las compras y el RUC se conservan por obligación tributaria.</Text>}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button title="Atender" small disabled={respuesta.trim().length < 5} onPress={() => atender("ATENDIDA")} />
            <Button title="Rechazar" small variant="secondary" disabled={respuesta.trim().length < 5} onPress={() => atender("RECHAZADA")} />
          </View>
        </>
      ) : !!x.respuesta && <Text style={[s.small, { marginTop: 6 }]}>Respuesta: {x.respuesta}</Text>}
    </Card>
  );
}

/** Gerencia: el modelo servido, su configuración, el registro de cada predicción, el monitoreo y los datos personales. */
export function ModelScreen() {
  const escritorio = useEscritorio();
  const modelo = useApi<Modelo>("/admin/modelo");
  const registro = useApi<Prediccion[]>("/admin/predicciones?limite=25");
  const arco = useApi<Solicitud[]>("/admin/solicitudes-arco");
  const recargar = () => { modelo.reload(); registro.reload(); arco.reload(); };
  const m = modelo.data;

  const descargar = async (ruta: string, nombre: string) => {
    try {
      if (!(await descargarDeApi(ruta, nombre))) Alert.alert("Descarga", "Descárgalo desde el panel en un ordenador.");
    } catch (e) {
      Alert.alert("No se pudo descargar", (e as Error).message);
    }
  };

  if (modelo.error && !m) return <Screen><ErrorBox message={modelo.error} onRetry={modelo.reload} /></Screen>;
  if (!m) return <Screen><Loading /></Screen>;
  const u = m.uso_30_dias;
  return (
    <Screen ancho onRefresh={recargar} refreshing={modelo.loading}>
      <PageTitle eyebrow="Machine learning en producción" title="Modelo de demanda"
        subtitle="Cada predicción queda registrada con su entrada, salida, probabilidad, versión y fecha." />

      <View style={{ flexDirection: escritorio ? "row" : "column", gap: 16 }}>
        <View style={{ flex: 1, gap: 16 }}>
          <Card>
            <View style={s.row}>
              <Text style={s.h3}>Servicio de predicción</Text>
              <Pill tone={m.config.forzar_respaldo ? "danger" : m.servicio === "disponible" ? "green" : "danger"}>
                {m.config.forzar_respaldo ? "Modo respaldo (prueba)" : m.servicio}
              </Pill>
            </View>
            {m.info ? (
              <>
                <Text style={[s.body, { marginTop: 10 }]}>Versión <Text style={s.strong}>{m.info.version}</Text></Text>
                <Text style={s.small}>{m.info.algoritmo} · entrenado con datos hasta el {m.info.entrenado_hasta}</Text>
                <Text style={[s.small, { marginTop: 6 }]}>
                  Prueba: MAE {m.info.metricas.MAE} paquetes (regla del promedio de 4 semanas: {m.info.linea_base.promedio_4_MAE}) · MAPE {m.info.metricas["MAPE_%"]} %
                </Text>
              </>
            ) : <Text style={[s.small, { marginTop: 10, color: colors.danger }]}>{m.error ?? "Sin respuesta"}. La app usa la regla de respaldo.</Text>}
          </Card>
          <Configuracion key={m.config.actualizado ?? "inicial"} c={m.config} porDefecto={m.info?.umbral_por_defecto ?? null} onGuardado={modelo.reload} />
        </View>

        <View style={{ flex: 1, gap: 16 }}>
          <Card>
            <Text style={s.h3}>Uso en los últimos 30 días</Text>
            <View style={{ flexDirection: "row", gap: 10, marginTop: 12 }}>
              <Stat value={String(u.consultas)} label="Evaluaciones de la directiva" icon="cpu" />
              <Stat value={u.consultas ? `${Math.round((u.en_respaldo / u.consultas) * 100)} %` : "—"} label="En modo respaldo" icon="life-buoy" />
              <Stat value={u.latencia_p95_ms != null ? `${Math.round(u.latencia_p95_ms)} ms` : "—"} label="Latencia (p95)" icon="clock" />
            </View>
            <Text style={[s.small, { marginTop: 10 }]}>Abrir {u.abrir} · Ajustar {u.ajustar} · Escalar {u.escalar} · {u.compras_publicadas} compras publicadas tras evaluarlas</Text>
          </Card>
          <Card>
            <Text style={s.h3}>Monitoreo semanal (modelo vs. regla)</Text>
            {m.monitoreo.alertas.length === 0 && <Text style={[s.small, { marginTop: 8 }]}>Sin alertas.</Text>}
            {m.monitoreo.alertas.map((a) => (
              <View key={a.tipo} style={{ marginTop: 10, padding: 10, borderRadius: 12, backgroundColor: a.tipo === "DERIVA" ? colors.dangerSoft : colors.amberSoft }}>
                <Text style={[s.small, { color: colors.ink, fontFamily: fonts.bodyBold }]}>{a.tipo.replace("_", " ")}</Text>
                <Text style={[s.small, { color: colors.ink }]}>{a.mensaje}</Text>
              </View>
            ))}
            {m.monitoreo.semanas.slice(-6).map((w) => (
              <View key={w.semana} style={[s.row, { paddingVertical: 6 }]}>
                <Text style={s.small}>Semana del {w.semana}</Text>
                <Text style={[s.small, { color: w.modelo_mejor ? colors.brandDeep : colors.danger }]}>MAE {w.mae_modelo} vs. regla {w.mae_regla}</Text>
              </View>
            ))}
            <Text style={[s.small, { marginTop: 8 }]}>Si el modelo es peor que la regla {m.monitoreo.semanas_deriva} semanas seguidas, activa el modo respaldo y reentrena.</Text>
          </Card>
          <Card>
            <Text style={s.h3}>Datos reales</Text>
            <Text style={[s.body, { marginTop: 8 }]}>
              Compras reales del cuaderno: <Text style={s.strong}>{m.datos.compras_reales_cuaderno}</Text> de {m.datos.minimo_consigna} ({m.datos.socios_con_compras_reales} socios).
              Transacciones registradas en la app: {m.datos.registros_reales} reales y {m.datos.registros_simulados} simuladas (demo).
            </Text>
            <Button title="Descargar compras reales (CSV)" icon="download" small variant="secondary" style={{ marginTop: 12, alignSelf: "flex-start" }}
              onPress={() => descargar("/admin/dataset/registros-reales", "registros_reales_mipyme.csv")} />
          </Card>
        </View>
      </View>

      <SectionHeading eyebrow="Trazabilidad" title="Registro de predicciones" action="Descargar CSV"
        onAction={() => descargar("/admin/predicciones-exportar", "registro_predicciones.csv")} />
      {registro.data?.length === 0 && <Text style={s.small}>Aún no hay predicciones registradas.</Text>}
      {registro.data?.map((p) => (
        <Card key={p.id} style={{ marginBottom: 8, paddingVertical: 12 }}>
          <View style={[s.row, { alignItems: "flex-start" }]}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={s.strong}>{p.tipo === "EVALUAR_META" ? `${p.producto} · ${p.zona} · meta ${p.meta}` : "Predicción semanal del mercado"}</Text>
              <Text style={s.small}>{fechaHora(p.fecha)} · {p.usuario ?? "sistema"} · {p.modelo_version}{p.latencia_ms != null ? ` · ${p.latencia_ms} ms` : ""}</Text>
              {p.fuente === "respaldo" && <Text style={[s.small, { color: colors.danger }]}>Respaldo: {p.motivo_respaldo}</Text>}
              {!!p.compra && <Text style={s.small}>Compra publicada: {p.compra}</Text>}
            </View>
            <View style={{ alignItems: "flex-end", gap: 4 }}>
              {p.decision && <Pill tone={TONO[p.decision] ?? "neutral"}>{p.decision}</Pill>}
              <Text style={s.small}>P(éxito) {pct(p.probabilidad)}</Text>
            </View>
          </View>
        </Card>
      ))}

      <SectionHeading eyebrow="Ley N.º 29733" title="Solicitudes sobre datos personales" />
      {arco.data?.length === 0 && <Text style={s.small}>No hay solicitudes de acceso, rectificación, cancelación u oposición.</Text>}
      {arco.data?.map((x) => <SolicitudArco key={x.id} x={x} onListo={arco.reload} />)}
    </Screen>
  );
}
