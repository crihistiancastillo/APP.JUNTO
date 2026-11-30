import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { FotoProducto } from "../../components/FotoProducto";
import { useApi } from "../../api/client";
import type { PedidoGrupal } from "../../api/types";
import { Button, Card, Empty, ErrorBox, Icon, Loading, PageTitle, Pill, Progress, s, Screen, SectionHeading, type IconName } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { empaque, plural } from "../../logic/reventa";
import { colors, fechaHora, soles, tiempoRestante } from "../../theme";

type MiPedido = PedidoGrupal & {
  entrega: { fecha_programada: string; fecha_entrega: string | null; estado: string } | null;
};
type Grupo = "pagar" | "curso" | "terminado";
/** Terminados que se muestran de entrada: lo reciente primero, el resto a un toque. */
const VISIBLES = 4;
type Tono = "green" | "amber" | "danger" | "gray";

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-PE", { day: "numeric", month: "short" });

function grupoDe(p: MiPedido): Grupo {
  const pago = p.mi_participacion?.estado_pago;
  if (p.estado === "ENTREGADO" || p.estado === "CANCELADO" || pago === "VENCIDO") return "terminado";
  if (p.estado === "OFERTA_ACEPTADA" && pago !== "APROBADO") return "pagar";
  return "curso";
}

/** Qué pasa ahora con el pedido y qué tiene que hacer el socio, en una línea. */
function siguientePaso(p: MiPedido): { icono: IconName; texto: string; tono: Tono } {
  const mia = p.mi_participacion;
  const total = mia?.total_a_pagar ?? mia?.subtotal ?? 0;
  // Sin punto final tras una fecha: «15 nov.» ya termina en punto.
  if (mia?.estado_pago === "VENCIDO") return { icono: "x-circle", texto: "Venció el plazo de pago: no se te cobró nada", tono: "danger" };
  switch (p.estado) {
    case "ABIERTO":
      return { icono: "clock", texto: `Sumando socios · ${tiempoRestante(p.fecha_limite)}`, tono: "green" };
    case "CERRADO":
    case "CONSOLIDADO":
      return { icono: "message-circle", texto: "La cooperativa negocia el precio con el mayorista", tono: "gray" };
    case "OFERTA_ACEPTADA":
      return mia?.estado_pago === "APROBADO"
        ? { icono: "check-circle", texto: "Pagado · esperando que todos paguen para programar la entrega", tono: "green" }
        : { icono: "credit-card", texto: `Paga ${soles(total)}${p.fecha_limite_pago ? ` hasta el ${fechaHora(p.fecha_limite_pago)}` : ""}`, tono: "amber" };
    case "PAGADO":
      return { icono: "calendar", texto: p.entrega ? `Entrega programada: ${fecha(p.entrega.fecha_programada)}` : "El mayorista está programando la entrega", tono: "green" };
    case "EN_REPARTO":
      return { icono: "truck", texto: p.entrega ? `En camino · llega el ${fecha(p.entrega.fecha_programada)}` : "En camino a tu zona", tono: "green" };
    case "ENTREGADO":
      return { icono: "package", texto: `Entregado${p.entrega ? ` el ${fecha(p.entrega.fecha_entrega ?? p.entrega.fecha_programada)}` : ""} · ya está en tu inventario`, tono: "gray" };
    default:
      return { icono: "slash", texto: "Compra cancelada: no se te cobró nada", tono: "danger" };
  }
}

const COLOR: Record<Tono, string> = { green: colors.brand, amber: colors.amber, danger: colors.danger, gray: colors.muted };

function TarjetaPedido({ p, onAbrir, onPagar }: { p: MiPedido; onAbrir: () => void; onPagar: () => void }) {
  const mia = p.mi_participacion;
  const n = mia?.mis_unidades ?? 0;
  const paso = siguientePaso(p);
  const porPagar = grupoDe(p) === "pagar";
  const total = mia?.total_a_pagar ?? mia?.subtotal;

  return (
    <Card style={[{ marginBottom: 12 }, porPagar && { borderColor: colors.amber }]} onPress={onAbrir}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <FotoProducto url={p.imagen_url} nombre={p.producto} tamano={52} />
        <View style={{ flex: 1 }}>
          <View style={[s.row, { alignItems: "flex-start", gap: 8 }]}>
            <Text style={[s.strong, { flex: 1 }]} numberOfLines={2}>{p.producto} · {n} {plural(n, empaque(p.unidad_medida))}</Text>
            {total != null && <Text style={s.strong}>{soles(total)}</Text>}
          </View>
          <Text style={s.small} numberOfLines={1}>{p.mayorista} · {p.codigo}</Text>
          <View style={{ flexDirection: "row", marginTop: 6 }}>
            <Pill tone={porPagar ? "amber" : p.estado === "CANCELADO" || mia?.estado_pago === "VENCIDO" ? "danger" : "green"}>
              {porPagar ? "Por pagar" : mia?.estado_pago === "VENCIDO" ? "Plazo vencido" : p.etiqueta_estado}
            </Pill>
          </View>
        </View>
      </View>

      <View style={{ flexDirection: "row", gap: 8, alignItems: "center", marginTop: 12 }}>
        <Icon name={paso.icono} size={15} color={COLOR[paso.tono]} />
        <Text style={[s.small, { flex: 1, color: paso.tono === "gray" ? colors.muted : colors.ink }]}>{paso.texto}</Text>
      </View>
      {p.estado === "ABIERTO" && (
        <View style={{ marginTop: 10 }}>
          <Progress value={p.progreso} />
          <Text style={[s.small, { marginTop: 4 }]}>{p.unidades} de {p.meta_unidades} {plural(p.meta_unidades, empaque(p.unidad_medida))} para la meta</Text>
        </View>
      )}
      {porPagar && mia && <Button title={`Pagar ${soles(total)}`} icon="credit-card" small style={{ marginTop: 12 }} onPress={onPagar} />}
    </Card>
  );
}

/** Mis pedidos: solo lo reciente (en curso y lo terminado en los últimos 30 días), ordenado por lo que pide acción. */
export function OrdersScreen() {
  const nav = useNavigation<any>();
  const { usuario } = useAuth();
  const { data, error, loading, reload } = useApi<MiPedido[]>("/pedidos-grupales/mios");
  const [todos, setTodos] = useState(false);
  useFocusEffect(useCallback(() => { reload(); }, [reload]));

  const grupos: Record<Grupo, MiPedido[]> = { pagar: [], curso: [], terminado: [] };
  for (const p of data ?? []) grupos[grupoDe(p)].push(p);

  const tarjeta = (p: MiPedido) => (
    <TarjetaPedido key={p.id} p={p}
      onAbrir={() => nav.navigate("DetallePedido", { id: p.id })}
      onPagar={() => nav.navigate("Pago", {
        participacionId: p.mi_participacion!.id, monto: p.mi_participacion!.total_a_pagar, subtotal: p.mi_participacion!.subtotal,
        aporte: p.mi_participacion!.aporte, codigo: p.codigo, limite: p.fecha_limite_pago,
      })} />
  );

  return (
    <Screen onRefresh={reload} refreshing={loading}>
      <PageTitle eyebrow="Compras grupales" title="Mis pedidos" subtitle="Tus compras en curso y las de los últimos 30 días."
        right={usuario?.es_directiva ? <Button title="Iniciar" icon="plus" small onPress={() => nav.navigate("CrearPedido")} /> : undefined} />
      {error && <ErrorBox message={error} onRetry={reload} />}
      {loading && !data && <Loading />}
      {data?.length === 0 && (
        <Empty icon="package" title="No tienes pedidos recientes" text="Únete a una compra abierta por la directiva de tu zona desde Inicio."
          action="Ver compras abiertas" onAction={() => nav.navigate("Inicio")} />
      )}

      {grupos.pagar.length > 0 && (
        <>
          <SectionHeading eyebrow="Requiere tu acción" title={`Por pagar (${grupos.pagar.length})`} />
          {grupos.pagar.map(tarjeta)}
        </>
      )}
      {grupos.curso.length > 0 && (
        <>
          <SectionHeading eyebrow="Seguimiento" title={`En curso (${grupos.curso.length})`} />
          {grupos.curso.map(tarjeta)}
        </>
      )}
      {grupos.terminado.length > 0 && (
        <>
          <SectionHeading eyebrow="Últimos 30 días" title={`Terminados (${grupos.terminado.length})`}
            action={grupos.terminado.length > VISIBLES ? (todos ? "Ver menos" : "Ver todos") : undefined} onAction={() => setTodos(!todos)} />
          {(todos ? grupos.terminado : grupos.terminado.slice(0, VISIBLES)).map(tarjeta)}
        </>
      )}
    </Screen>
  );
}
