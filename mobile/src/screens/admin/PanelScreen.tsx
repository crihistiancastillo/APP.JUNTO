import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api, descargarDataset, useApi } from "../../api/client";
import type { Cooperativa } from "../../api/types";
import { Barras, Leyenda, Ranking, type Fila } from "../../components/charts";
import { Button, Card, ErrorBox, Icon, Loading, PageTitle, s, Screen } from "../../components/ui";
import { Alert } from "../../platform";
import { colors, fonts, soles } from "../../theme";

type Panel = {
  cooperativa: Cooperativa;
  mes: string;
  kpis: {
    ventas_mes: number; fondo_mes: number; fondo_anio: number; socios: number; socios_nrus: number; socios_compraron_mes: number;
    compras_en_curso: number; ofertas_por_responder: number; ahorro_total: number; descuento_promedio: number | null;
    dias_ciclo_promedio: number | null; pagos_a_tiempo_pct: number | null; pagos_vencidos: number;
  };
  mensual: { mes: string; compras: number; aporte: number; pagos: number; socios: number }[];
  proyeccion: { mes: string; monto: number; modelo: string; confianza: number | null };
  por_categoria: Fila[]; por_zona: Fila[]; por_mayorista: Fila[];
  por_regimen: { regimen: string; socios: number; total: number }[];
  datos: { registros_reales: number; registros_simulados: number; precios: { semanas: number; desde: string | null; hasta: string | null; fuente: string | null } };
  modelo_demanda: { modelo_version: string; semana: string; paquetes: number; confianza_pct: number } | null;
};
const fecha = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");

const REGIMEN: Record<string, string> = { NRUS: "Nuevo RUS", RER: "Régimen Especial", RMT: "Régimen MYPE", GENERAL: "Régimen General" };
const SERIES = [{ nombre: "Pagado a mayoristas", color: colors.chart }, { nombre: "Fondo cooperativo", color: colors.chart2 }];
const nombreMes = (mes: string, corto = false) => {
  const t = new Date(`${mes}-15T12:00:00`).toLocaleDateString("es-PE", corto ? { month: "short" } : { month: "long", year: "numeric" });
  return (t[0].toUpperCase() + t.slice(1)).replace(".", "");
};
const entero = (n: number) => soles(Math.round(n));
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function Kpi({ etiqueta, valor, nota, icono }: { etiqueta: string; valor: string; nota?: string; icono: "users" | "package" | "clock" | "shield" }) {
  return (
    <Card style={{ flex: 1, minWidth: 170 }}>
      <View style={[s.row, { marginBottom: 6 }]}>
        <Text style={s.small}>{etiqueta}</Text>
        <Icon name={icono} size={16} color={colors.muted} />
      </View>
      <Text style={{ fontFamily: fonts.display, fontSize: 22, color: colors.ink }}>{valor}</Text>
      {nota && <Text style={[s.small, { marginTop: 4 }]}>{nota}</Text>}
    </Card>
  );
}

function Regla({ texto, valor }: { texto: string; valor: string }) {
  return (
    <View style={[s.row, { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.track, gap: 12 }]}>
      <Text style={[s.body, { flex: 1, fontSize: 13 }]}>{texto}</Text>
      <Text style={s.strong}>{valor}</Text>
    </View>
  );
}

/** Panel del administrador: los montos de la cooperativa en gráficos. Pensado para un ordenador. */
export function PanelScreen() {
  const { data: p, error, loading, reload } = useApi<Panel>("/admin/panel");
  const [tabla, setTabla] = useState(false);

  const actualizarPrediccion = async () => {
    try {
      const r = await api<{ confianza: number; guardadas: number; modelo: string; algoritmo?: string }>("/admin/ml/entrenar", { method: "POST" });
      Alert.alert("Predicción actualizada", `Modelo ${r.modelo}${r.algoritmo ? ` (${r.algoritmo})` : ""}. ${r.guardadas} predicciones por sector. Acierto aproximado: ${Math.round(r.confianza * 100)} %.`);
      reload();
    } catch (e) {
      Alert.alert("No se pudo actualizar", (e as Error).message);
    }
  };

  if (error) return <Screen ancho><ErrorBox message={error} onRetry={reload} /></Screen>;
  if (!p) return <Screen ancho><Loading /></Screen>;
  const k = p.kpis, c = p.cooperativa;
  const fila = { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 12, marginTop: 12 };
  const puntos = [
    ...p.mensual.map((m) => ({
      clave: m.mes, etiqueta: nombreMes(m.mes, true), valores: [Number(m.compras), Number(m.aporte)],
      detalle: `${nombreMes(m.mes)}: ${entero(Number(m.compras) + Number(m.aporte))} · mayoristas ${entero(Number(m.compras))} · fondo ${soles(Number(m.aporte))} · ${m.socios} socios`,
    })),
    {
      clave: p.proyeccion.mes, etiqueta: nombreMes(p.proyeccion.mes, true), valores: [p.proyeccion.monto], proyectado: true,
      detalle: `Proyección de ${nombreMes(p.proyeccion.mes)}: ${entero(p.proyeccion.monto)}${p.proyeccion.confianza != null ? ` · confianza ${Math.round(p.proyeccion.confianza * 100)}%` : " · promedio de 3 meses"}`,
    },
  ];

  return (
    <Screen ancho onRefresh={reload} refreshing={loading}>
      <PageTitle eyebrow={c.razon_social} title="Panel de la cooperativa" subtitle={`RUC ${c.ruc}. Montos de los últimos 12 meses y proyección del próximo con machine learning.`} />

      <View style={fila}>
        <View style={{ flex: 2, minWidth: 260, backgroundColor: colors.brandDark, borderRadius: 28, padding: 22, gap: 8 }}>
          <Text style={[s.small, { color: "rgba(255,255,255,.8)" }]}>Ventas de {nombreMes(p.mes).toLowerCase()}</Text>
          <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 32, color: colors.white }}>{entero(k.ventas_mes)}</Text>
          <Text style={[s.small, { color: "rgba(255,255,255,.8)" }]}>
            Fondo cooperativo: {soles(k.fondo_mes)} este mes · {entero(k.fondo_anio)} en el año
          </Text>
        </View>
        <Kpi etiqueta="Socios activos" valor={String(k.socios)} nota={`${k.socios_nrus} en el Nuevo RUS · ${k.socios_compraron_mes} compraron este mes`} icono="users" />
        <Kpi etiqueta="Compras en curso" valor={String(k.compras_en_curso)}
          nota={`${plural(k.ofertas_por_responder, "espera", "esperan")} respuesta del mayorista`} icono="package" />
        <Kpi etiqueta="Pagos a tiempo" valor={k.pagos_a_tiempo_pct != null ? `${k.pagos_a_tiempo_pct}%` : "—"}
          nota={`${plural(k.pagos_vencidos, "parte no se pagó", "partes no se pagaron")} a tiempo (90 días)`} icono="clock" />
      </View>

      <View style={fila}>
        <Card style={{ flex: 2, minWidth: 320 }}>
          <View style={[s.row, { marginBottom: 4 }]}>
            <Text style={s.h3}>Montos por mes</Text>
            <Pressable onPress={() => setTabla(!tabla)} accessibilityRole="button" hitSlop={8}>
              <Text style={s.textButton}>{tabla ? "Ver gráfico" : "Ver tabla"}</Text>
            </Pressable>
          </View>
          <Leyenda series={SERIES} conProyeccion />
          {tabla ? (
            <View>
              {[["Mes", "Mayoristas", "Fondo", "Total"], ...p.mensual.map((m) => [nombreMes(m.mes), entero(m.compras), soles(m.aporte), entero(m.compras + m.aporte)]),
                [`${nombreMes(p.proyeccion.mes)} (proyección)`, "—", "—", entero(p.proyeccion.monto)]].map((f, i) => (
                <View key={i} style={{ flexDirection: "row", paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: colors.track }}>
                  {f.map((v, j) => (
                    <Text key={j} style={[i === 0 ? [s.small, { fontFamily: fonts.bodyBold }] : [s.body, { fontSize: 13 }], { flex: j === 0 ? 1.6 : 1, textAlign: j === 0 ? "left" : "right" }]}>{v}</Text>
                  ))}
                </View>
              ))}
            </View>
          ) : (
            <Barras series={SERIES} altura={220} detalleInicial="Pasa sobre una barra para ver el mes." puntos={puntos} />
          )}
        </Card>
        <Card style={{ flex: 1, minWidth: 280 }}>
          <Text style={[s.h3, { marginBottom: 6 }]}>Reglas de la cooperativa</Text>
          <Text style={[s.small, { marginBottom: 6 }]}>Ninguna compra queda abierta para siempre.</Text>
          <Regla texto="Una compra está abierta como máximo" valor={`${c.dias_max_abierta} días`} />
          <Regla texto="El mayorista responde en" valor={`${c.horas_respuesta} h`} />
          <Regla texto="Cada socio paga su parte en" valor={`${c.horas_pago} h`} />
          <Regla texto="La entrega llega en" valor={`${c.dias_max_entrega} días`} />
          <Regla texto="Duración máxima de una compra" valor={`${c.duracion_max_dias} días`} />
          <Regla texto="Aporte al fondo cooperativo" valor={`${c.aporte_pct} %`} />
          <Text style={[s.small, { marginTop: 10 }]}>Acceso: {c.acceso_por_plataforma === "estricto" ? "socios y mayoristas solo desde la app" : "todas las cuentas también en el navegador"}.</Text>
        </Card>
      </View>

      <View style={fila}>
        <Ranking titulo="Por categoría (90 días)" filas={p.por_categoria} />
        <Ranking titulo="Por zona (90 días)" filas={p.por_zona} />
        <Ranking titulo="Pagado a cada mayorista (90 días)" filas={p.por_mayorista} />
      </View>

      <View style={fila}>
        <Ranking titulo="Socios por régimen tributario" etiquetas={REGIMEN}
          filas={p.por_regimen.map((r) => ({ nombre: r.regimen, total: Number(r.total), detalle: `${plural(r.socios, "socio", "socios")} · compras de 90 días` }))} />
        <Card style={{ flex: 1, minWidth: 280 }}>
          <Text style={[s.h3, { marginBottom: 6 }]}>¿Comprar juntos está funcionando?</Text>
          <Regla texto="Descuento promedio por volumen" valor={k.descuento_promedio != null ? `${k.descuento_promedio}%` : "—"} />
          <Regla texto="Ahorro total de los socios" valor={entero(k.ahorro_total)} />
          <Regla texto="Días de la apertura a la entrega" valor={k.dias_ciclo_promedio != null ? `${k.dias_ciclo_promedio}` : "—"} />
          <Button title="Actualizar predicción de demanda" icon="cpu" variant="secondary" small style={{ marginTop: 14, alignSelf: "flex-start" }} onPress={actualizarPrediccion} />
        </Card>
        <Card style={{ flex: 1, minWidth: 280 }}>
          <Text style={[s.h3, { marginBottom: 6 }]}>Datos del modelo de demanda</Text>
          <Text style={[s.small, { marginBottom: 6 }]}>Lo simulado siempre va rotulado: nunca se presenta como real.</Text>
          <Regla texto={`Precios mayoristas reales (${p.datos.precios.fuente ?? "sin cargar"})`} valor={`${p.datos.precios.semanas} semanas`} />
          <Regla texto="Último precio real cargado, semana del" valor={fecha(p.datos.precios.hasta)} />
          <Regla texto="Compras registradas en la app (reales)" valor={String(p.datos.registros_reales)} />
          <Regla texto="Compras de la base demo (simuladas)" valor={p.datos.registros_simulados.toLocaleString("es-PE")} />
          <Regla texto="Modelo de la última predicción" valor={p.modelo_demanda ? `${p.modelo_demanda.modelo_version} · ${p.modelo_demanda.confianza_pct} %` : "Sin calcular"} />
          <Button title="Descargar dataset (CSV)" icon="download" variant="secondary" small style={{ marginTop: 14, alignSelf: "flex-start" }}
            onPress={async () => {
              try {
                if (!(await descargarDataset())) Alert.alert("Disponible en el navegador", "Abre el panel en una computadora para descargar el archivo.");
              } catch (e) {
                Alert.alert("No se pudo descargar", (e as Error).message);
              }
            }} />
        </Card>
      </View>
    </Screen>
  );
}
