import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { descargarVentas, useApi } from "../../api/client";
import { Barras, Ranking, type Fila } from "../../components/charts";
import { Button, Card, Empty, ErrorBox, Icon, Loading, PageTitle, s, Screen } from "../../components/ui";
import { Alert, useEscritorio } from "../../platform";
import { colors, fonts, soles } from "../../theme";

type Ventas = {
  mes: string; total: number; transacciones: number; comercios: number; ticket_promedio: number; fondo: number; a_mayoristas: number;
  mes_anterior: number; variacion_pct: number | null; acumulado: { total: number; transacciones: number };
  por_dia: { dia: string; total: number; transacciones: number }[];
  historico: { mes: string; total: number; transacciones: number }[];
  por_mayorista: Fila[]; por_zona: Fila[]; por_comercio: Fila[]; por_producto: Fila[]; por_metodo: Fila[];
  movimientos: { id: string; fecha: string; monto: number; metodo: string; codigo: string; comercio: string; mayorista: string; zona: string }[];
};

const METODOS: Record<string, string> = { YAPE: "Yape", PLIN: "Plin", TARJETA: "Tarjeta", TRANSFERENCIA: "Transferencia" };
const nombreMes = (mes: string, corto = false) => {
  const texto = new Date(`${mes}-15T12:00:00`).toLocaleDateString("es-PE", corto ? { month: "short" } : { month: "long", year: "numeric" });
  return texto[0].toUpperCase() + texto.slice(1);
};
const mesHoy = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 7);
function moverMes(mes: string, delta: number) {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1 + delta, 1)).toISOString().slice(0, 7);
}
const entero = (n: number) => soles(Math.round(n));

function Dato({ etiqueta, valor, nota }: { etiqueta: string; valor: string; nota?: string }) {
  return (
    <Card style={{ flex: 1, minWidth: 150 }}>
      <Text style={s.small}>{etiqueta}</Text>
      <Text style={{ fontFamily: fonts.display, fontSize: 19, color: colors.ink, marginTop: 6 }}>{valor}</Text>
      {nota && <Text style={[s.small, { marginTop: 4 }]}>{nota}</Text>}
    </Card>
  );
}

function Variacion({ pct }: { pct: number | null }) {
  if (pct == null) return <Text style={[s.small, { color: "rgba(255,255,255,.8)" }]}>Sin ventas el mes anterior para comparar</Text>;
  const sube = pct >= 0;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Icon name={sube ? "trending-up" : "trending-down"} size={15} color={colors.white} />
      <Text style={[s.small, { color: colors.white }]}>{sube ? "+" : ""}{pct}% respecto al mes anterior</Text>
    </View>
  );
}

const COLUMNAS = [
  { titulo: "Fecha", ancho: 92 }, { titulo: "Pedido", ancho: 82 }, { titulo: "Comercio", flex: 1.3 }, { titulo: "Mayorista", flex: 1.3 },
  { titulo: "Zona", flex: 1.4 }, { titulo: "Método", ancho: 106 }, { titulo: "Monto", ancho: 98, derecha: true },
];
const estiloColumna = (c: (typeof COLUMNAS)[number]) => ({
  ...(c.ancho ? { width: c.ancho } : { flex: c.flex, minWidth: 96 }), paddingHorizontal: 8,
  ...(c.derecha ? { textAlign: "right" as const } : {}),
});

function TablaMovimientos({ filas }: { filas: Ventas["movimientos"] }) {
  const fecha = (f: string) => new Date(f).toLocaleDateString("es-PE", { day: "2-digit", month: "2-digit", year: "numeric" });
  const escritorio = useEscritorio();
  const tabla = (
      <View style={escritorio ? undefined : { width: 680 }}>
        <View style={{ flexDirection: "row", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.line }}>
          {COLUMNAS.map((c) => <Text key={c.titulo} style={[s.small, { fontFamily: fonts.bodyBold }, estiloColumna(c)]}>{c.titulo}</Text>)}
        </View>
        {filas.map((m) => {
          const celdas = [fecha(m.fecha), m.codigo, m.comercio, m.mayorista, m.zona, METODOS[m.metodo] ?? m.metodo, soles(Number(m.monto))];
          return (
            <View key={m.id} style={{ flexDirection: "row", paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.track }}>
              {celdas.map((v, i) => <Text key={i} numberOfLines={1} style={[s.body, { fontSize: 13 }, i === 6 && s.strong, estiloColumna(COLUMNAS[i])]}>{v}</Text>)}
            </View>
          );
        })}
      </View>
  );
  // En el celular la tabla se desplaza de lado; en el ordenador cabe completa.
  return escritorio ? tabla : <ScrollView horizontal>{tabla}</ScrollView>;
}

/** Registro de ventas: pensado para verse en un ordenador, y se adapta al celular. */
export function SalesScreen() {
  const escritorio = useEscritorio();
  const [mes, setMes] = useState(mesHoy());
  const { data: v, error, loading, reload } = useApi<Ventas>(`/admin/ventas?mes=${mes}`);
  const [exportando, setExportando] = useState(false);

  const exportar = async () => {
    setExportando(true);
    try {
      if (!(await descargarVentas(mes))) Alert.alert("Exporta desde un ordenador", "La descarga en CSV está disponible en la versión web.");
    } catch (e) {
      Alert.alert("No se pudo exportar", (e as Error).message);
    } finally {
      setExportando(false);
    }
  };

  const fila = { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 12, marginTop: 12 };
  return (
    <Screen ancho onRefresh={reload} refreshing={loading}>
      <PageTitle eyebrow="Administración" title="Ventas" subtitle="Pagos aprobados de los socios a la cooperativa: su parte al mayorista más el aporte al fondo. Información confidencial." right={escritorio ? (
        <Button title="Exportar CSV" icon="download" variant="secondary" small loading={exportando} onPress={exportar} />
      ) : undefined} />

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Pressable accessibilityLabel="Mes anterior" onPress={() => setMes(moverMes(mes, -1))} style={s.iconButton}><Icon name="chevron-left" size={18} /></Pressable>
        <Text style={[s.h3, { minWidth: 170, textAlign: "center" }]}>{nombreMes(mes)}</Text>
        <Pressable accessibilityLabel="Mes siguiente" disabled={mes >= mesHoy()} onPress={() => setMes(moverMes(mes, 1))}
          style={[s.iconButton, mes >= mesHoy() && { opacity: 0.35 }]}><Icon name="chevron-right" size={18} /></Pressable>
      </View>

      {error && <ErrorBox message={error} onRetry={reload} />}
      {!v && !error && <Loading />}
      {v && (
        <>
          <View style={fila}>
            <View style={{ flex: 2, minWidth: 260, backgroundColor: colors.brandDark, borderRadius: 28, padding: 22, justifyContent: "space-between", gap: 10 }}>
              <Text style={[s.small, { color: "rgba(255,255,255,.8)" }]}>Ventas totales del mes</Text>
              <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 32, color: colors.white }}>{soles(Number(v.total))}</Text>
              <Variacion pct={v.variacion_pct} />
            </View>
            <Dato etiqueta="Pagado a mayoristas" valor={entero(Number(v.a_mayoristas))} nota={`Fondo cooperativo: ${soles(Number(v.fondo))}`} />
            <Dato etiqueta="Transacciones" valor={String(v.transacciones)} nota={`${v.comercios} socios compraron`} />
            <Dato etiqueta="Pago promedio" valor={soles(Number(v.ticket_promedio))} nota="por transacción" />
            <Dato etiqueta="Ventas acumuladas" valor={entero(Number(v.acumulado.total))} nota={`${v.acumulado.transacciones} transacciones en total`} />
          </View>

          {v.transacciones === 0 ? (
            <View style={{ marginTop: 12 }}>
              <Empty icon="bar-chart-2" title="Sin ventas en este mes" text="Elige otro mes o revisa el histórico." action={mes !== mesHoy() ? "Ir al mes actual" : undefined} onAction={() => setMes(mesHoy())} />
            </View>
          ) : (
            <>
              <View style={fila}>
                <Card style={{ flex: 2, minWidth: 300 }}>
                  <Text style={[s.h3, { marginBottom: 4 }]}>Ventas por día</Text>
                  <Barras detalleInicial="Pasa sobre una barra para ver el día." puntos={v.por_dia.map((d) => ({
                    clave: d.dia, etiqueta: String(Number(d.dia.slice(8))), valores: [Number(d.total)],
                    detalle: `${Number(d.dia.slice(8))} de ${nombreMes(mes, true)}: ${soles(Number(d.total))} · ${d.transacciones} pagos`,
                  }))} />
                </Card>
                <Card style={{ flex: 1, minWidth: 280 }}>
                  <Text style={[s.h3, { marginBottom: 4 }]}>Últimos meses</Text>
                  <Barras detalleInicial="Elige un mes para verlo." seleccionado={mes} onSeleccionar={setMes} puntos={v.historico.map((h) => ({
                    clave: h.mes, etiqueta: nombreMes(h.mes, true).replace(".", ""), valores: [Number(h.total)],
                    detalle: `${nombreMes(h.mes)}: ${soles(Number(h.total))} · ${h.transacciones} pagos`,
                  }))} />
                </Card>
              </View>

              <View style={fila}>
                <Ranking titulo="Por mayorista" filas={v.por_mayorista} />
                <Ranking titulo="Por zona" filas={v.por_zona} />
                <Ranking titulo="Por producto" filas={v.por_producto} />
              </View>
              <View style={fila}>
                <Ranking titulo="Socios que más compraron" filas={v.por_comercio} />
                <Ranking titulo="Por método de pago" filas={v.por_metodo} etiquetas={METODOS} />
              </View>

              <Card style={{ marginTop: 12 }}>
                <View style={[s.row, { marginBottom: 8 }]}>
                  <Text style={s.h3}>Registro de ventas</Text>
                  <Text style={s.small}>{v.movimientos.length < v.transacciones ? `Últimas ${v.movimientos.length} de ${v.transacciones}; el CSV las incluye todas` : `${v.transacciones} pagos`}</Text>
                </View>
                <TablaMovimientos filas={v.movimientos} />
              </Card>
            </>
          )}
        </>
      )}
    </Screen>
  );
}
