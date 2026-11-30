import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useCallback } from "react";
import { Pressable, Text, View } from "react-native";
import { useApi } from "../../api/client";
import type { PedidoGrupal, Producto } from "../../api/types";
import { Barras, type Punto } from "../../components/charts";
import { FotoProducto } from "../../components/FotoProducto";
import { Button, Card, Icon, Pill, Progress, s, Screen, SectionHeading, Stat, type IconName } from "../../components/ui";
import { colors, fechaHora, fonts, soles } from "../../theme";

type Resumen = {
  ventas_mes: number; pedidos_abiertos: number; ofertas_por_responder: number; comerciantes: number; entregas_a_tiempo: number | null;
  entregas_por_programar: number; entregas_en_curso: number; productos_publicados: number;
  empresa: { razon_social: string; ruc: string; direccion_almacen: string | null } | null;
  ventas_meses: { mes: string; monto: number }[];
};

const nombreMes = (mes: string, formato: "short" | "long") => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(a, m - 1, 1).toLocaleDateString("es-PE", { month: formato }).replace(".", "");
};
const hoy = () => {
  const t = new Date().toLocaleDateString("es-PE", { timeZone: "America/Lima", weekday: "long", day: "numeric", month: "long" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Panel de inicio del mayorista: la empresa, sus indicadores y lo que espera respuesta. */
export function DashboardScreen() {
  const nav = useNavigation<any>();
  const resumen = useApi<Resumen>("/mayorista/resumen");
  const consolidados = useApi<any[]>("/mayorista/consolidados");
  const productos = useApi<Producto[]>("/mayorista/productos");
  const compras = useApi<PedidoGrupal[]>("/pedidos-grupales?estado=ABIERTO");
  const recargar = () => { resumen.reload(); consolidados.reload(); productos.reload(); compras.reload(); };
  useFocusEffect(useCallback(recargar, []));

  const r = resumen.data;
  const pendientes = consolidados.data?.filter((c) => c.estado_oferta === "PENDIENTE") ?? [];
  const proxima = consolidados.data?.find((c) => c.entrega_id && ["PROGRAMADA", "EN_CAMINO"].includes(c.estado_entrega));
  const puntos: Punto[] = (r?.ventas_meses ?? []).map((m) => ({
    clave: m.mes, etiqueta: nombreMes(m.mes, "short"), valores: [m.monto],
    detalle: `${nombreMes(m.mes, "long")} ${m.mes.slice(0, 4)}: ${soles(m.monto)}`,
  }));
  const semestre = puntos.reduce((t, p) => t + p.valores[0], 0);

  const acciones: { icon: IconName; texto: string; n: number; destino: string }[] = r ? [
    { icon: "inbox", texto: "Ofertas por responder", n: r.ofertas_por_responder, destino: "Consolidados" },
    { icon: "calendar", texto: "Entregas por programar", n: r.entregas_por_programar, destino: "Consolidados" },
    { icon: "truck", texto: "Entregas en curso", n: r.entregas_en_curso, destino: "Consolidados" },
    { icon: "package", texto: "Productos publicados", n: r.productos_publicados, destino: "Catalogo" },
  ] : [];

  return (
    <Screen onRefresh={recargar} refreshing={resumen.loading}>
      {/* Cabecera de la empresa */}
      <View style={{ borderRadius: 28, padding: 22, backgroundColor: colors.brandDark, marginBottom: 16 }}>
        <View style={[s.row, { alignItems: "flex-start" }]}>
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: "rgba(255,255,255,.12)", alignItems: "center", justifyContent: "center" }}>
            <Icon name="briefcase" color={colors.white} />
          </View>
          <Text style={{ fontFamily: fonts.bodyMedium, fontSize: 12, color: "rgba(255,255,255,.8)" }}>{hoy()}</Text>
        </View>
        <Text style={{ fontFamily: fonts.bodyBold, fontSize: 12, color: colors.amberAccent, marginTop: 18, letterSpacing: 0.6 }}>PANEL DEL PROVEEDOR</Text>
        <Text accessibilityRole="header" style={{ fontFamily: fonts.displayHeavy, fontSize: 24, color: colors.white, marginTop: 4 }}>
          {r?.empresa?.razon_social ?? " "}
        </Text>
        {r?.empresa && (
          <View style={{ marginTop: 10, gap: 4 }}>
            <Text style={{ fontFamily: fonts.body, fontSize: 13, color: "rgba(255,255,255,.85)" }}>RUC {r.empresa.ruc}</Text>
            {r.empresa.direccion_almacen && (
              <Text style={{ fontFamily: fonts.body, fontSize: 13, color: "rgba(255,255,255,.85)" }}>Almacén: {r.empresa.direccion_almacen}</Text>
            )}
          </View>
        )}
      </View>

      {/* Indicadores */}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Stat value={r ? soles(r.ventas_mes) : "—"} label="Ventas del mes" icon="bar-chart-2" />
        <Stat value={r ? String(r.comerciantes) : "—"} label="Comercios atendidos" icon="users" />
      </View>
      <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
        <Stat value={r ? String(r.pedidos_abiertos) : "—"} label="Compras armándose" icon="shopping-cart" />
        <Stat value={r?.entregas_a_tiempo != null ? `${r.entregas_a_tiempo}%` : "—"} label="Entregas a tiempo" icon="check-circle" />
      </View>

      {/* Ventas de los últimos 6 meses */}
      <Card style={{ marginTop: 16 }}>
        <Text style={s.h3}>Ventas aceptadas</Text>
        <Text style={[s.small, { marginBottom: 12 }]}>Últimos 6 meses · pedidos consolidados que aceptaste</Text>
        {puntos.length > 0
          ? <Barras puntos={puntos} altura={140} detalleInicial={`Total del semestre: ${soles(semestre)}`} />
          : <Text style={s.small}>Cargando…</Text>}
      </Card>

      {/* Lo que espera una acción */}
      <SectionHeading eyebrow="Requiere tu atención" title="Pendientes" />
      <Card style={{ paddingVertical: 4 }}>
        {acciones.map((a, i) => (
          <Pressable key={a.texto} accessibilityRole="button" accessibilityLabel={`${a.texto}: ${a.n}`} onPress={() => nav.navigate(a.destino)}
            style={[s.row, { paddingVertical: 14, gap: 12 }, i > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}>
            <View style={[s.iconTile, { width: 36, height: 36, borderRadius: 12 }]}><Icon name={a.icon} size={17} color={colors.brand} /></View>
            <Text style={[s.body, { flex: 1 }]}>{a.texto}</Text>
            {a.icon !== "package" && a.n > 0 ? <Pill tone="amber">{String(a.n)}</Pill> : <Text style={[s.strong, { minWidth: 20, textAlign: "right" }]}>{a.n}</Text>}
            <Icon name="chevron-right" size={18} color={colors.muted} />
          </Pressable>
        ))}
      </Card>

      {pendientes.length > 0 && (
        <>
          <SectionHeading eyebrow="Por responder" title="Pedidos consolidados" action="Ver todos" onAction={() => nav.navigate("Consolidados")} />
          {pendientes.map((c) => (
            <Card key={c.id} style={{ marginBottom: 12 }} onPress={() => nav.navigate("DetalleConsolidado", { id: c.id })}>
              <View style={[s.row, { alignItems: "flex-start" }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.strong}>{c.total_unidades} unidades · {c.pedidos} {c.pedidos === 1 ? "compra grupal" : "compras grupales"}</Text>
                  <Text style={s.small}>{c.zonas}</Text>
                </View>
                <Pill tone="amber">Responder</Pill>
              </View>
              <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 22, color: colors.ink, marginTop: 12 }}>{soles(c.monto_neto)}</Text>
              <Text style={s.small}>Descuento por volumen: {c.porcentaje_descuento}%</Text>
            </Card>
          ))}
        </>
      )}

      {proxima && (
        <View style={{ marginTop: 16, borderRadius: 28, padding: 22, backgroundColor: colors.brandTint, borderWidth: 1, borderColor: colors.brandSoft }}>
          <View style={[s.row, { justifyContent: "flex-start", gap: 10 }]}>
            <Icon name="truck" color={colors.brand} />
            <Text style={[s.strong, { color: colors.brandDeep }]}>Próxima entrega</Text>
          </View>
          <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 20, color: colors.ink, marginTop: 10 }}>{proxima.zonas}</Text>
          <Text style={[s.body, { marginTop: 4 }]}>
            {new Date(proxima.fecha_programada).toLocaleDateString("es-PE", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" })} · {proxima.total_unidades} unidades
          </Text>
          <Button title="Gestionar entrega" variant="secondary" small style={{ marginTop: 14, alignSelf: "flex-start" }}
            onPress={() => nav.navigate("DetalleConsolidado", { id: proxima.id })} />
        </View>
      )}

      <SectionHeading eyebrow="En curso" title="Compras grupales abiertas" />
      {compras.data?.length === 0 && <Card><Text style={s.small}>No hay compras abiertas de tus productos.</Text></Card>}
      {compras.data?.map((p) => (
        <Card key={p.id} style={{ marginBottom: 10 }} onPress={() => nav.navigate("CompraMayorista", { id: p.id })}>
          <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
            <FotoProducto url={p.imagen_url} nombre={p.producto} tamano={48} />
            <View style={{ flex: 1 }}>
              <Text style={s.strong}>{p.producto}</Text>
              <Text style={s.small}>{p.zona} · {p.participantes} {p.participantes === 1 ? "comercio" : "comercios"}</Text>
              <Text style={s.small}>Cierra: {fechaHora(p.fecha_limite)}</Text>
            </View>
            <Text style={[s.small, { color: colors.brandDeep }]}>{p.unidades} de {p.meta_unidades}</Text>
          </View>
          <View style={{ marginTop: 10 }}><Progress value={p.progreso} /></View>
        </Card>
      ))}

      <SectionHeading eyebrow="Demanda en curso" title="Tus productos" action="Catálogo" onAction={() => nav.navigate("Catalogo")} />
      <Card>
        {productos.data?.filter((p) => p.activo).slice(0, 4).map((p, i) => {
          const meta = p.tramos.at(-1)?.cantidad_minima ?? 1;
          return (
            <View key={p.id} style={[{ paddingVertical: 12, flexDirection: "row", gap: 12, alignItems: "center" }, i > 0 && { borderTopWidth: 1, borderTopColor: colors.line }]}>
              <FotoProducto url={p.imagen_url} nombre={p.nombre} tamano={44} radio={12} icono={18} />
              <View style={{ flex: 1 }}>
                <View style={s.row}>
                  <Text style={[s.strong, { flex: 1 }]} numberOfLines={1}>{p.nombre}</Text>
                  <Text style={[s.small, { color: colors.brand }]}>{p.comprometidas} comprometidas</Text>
                </View>
                <View style={{ marginTop: 8 }}><Progress value={((p.comprometidas ?? 0) / meta) * 100} /></View>
              </View>
            </View>
          );
        })}
      </Card>
    </Screen>
  );
}
