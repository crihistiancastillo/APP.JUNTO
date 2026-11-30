import { useFocusEffect, useNavigation, useRoute } from "@react-navigation/native";
import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { FotoProducto } from "../../components/FotoProducto";
import { Alert } from "../../platform";
import { api, useApi } from "../../api/client";
import type { Cadena, EtapaCronograma, PedidoGrupal, ReferenciaPrecio } from "../../api/types";
import { CadenaCompra } from "../../components/CadenaCompra";
import { Cronograma } from "../../components/Cronograma";
import { Button, Card, ErrorBox, Icon, Loading, Pill, Progress, s, Screen } from "../../components/ui";
import { ResaleCard, type Recomendacion } from "../../components/ResaleCard";
import { useAuth } from "../../context/AuthContext";
import { colors, fechaHora, fonts, soles, tiempoRestante } from "../../theme";

type Detalle = PedidoGrupal & {
  mi_participacion: { id: string; subtotal: number; aporte: number; total_a_pagar: number; estado_pago: string; fecha_union: string; fecha_pago: string | null;
    items: { producto_id: string; cantidad: number; precio_unitario: number }[] } | null;
  entrega: { fecha_programada: string; estado: string; direccion: string } | null;
  cronograma: EtapaCronograma[];
  cadena: Cadena;
  referencia_precio: ReferenciaPrecio | null;
};
type Sugerencia = { producto_id: string; paquetes_sugeridos: number; venta_prevista: number; stock_estimado: number; unidad_venta: string; unidad_medida: string };

/** Escalera de descuentos: muestra en qué tramo está el pedido y el siguiente. */
function Tramos({ pedido, extra }: { pedido: Detalle; extra: number }) {
  const total = pedido.unidades + extra;
  return (
    <View style={{ gap: 8, marginTop: 14 }}>
      {pedido.tramos.map((t) => {
        const alcanzado = total >= t.cantidad_minima;
        return (
          <View key={t.cantidad_minima} style={[s.row, { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 14,
            backgroundColor: alcanzado ? colors.brandSoft : colors.canvas, borderWidth: 1, borderColor: alcanzado ? colors.brandSoft : colors.line }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Icon name={alcanzado ? "check-circle" : "circle"} size={17} color={alcanzado ? colors.brand : colors.muted} />
              <Text style={[s.body, alcanzado && s.strong]}>Desde {t.cantidad_minima} unidades</Text>
            </View>
            <Text style={{ fontFamily: fonts.bodyBold, color: alcanzado ? colors.brand : colors.muted }}>
              {soles(pedido.precio_lista * (1 - t.porcentaje / 100))} · −{t.porcentaje}%
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function Stepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const btn = (icon: "minus" | "plus", d: number) => (
    <Pressable accessibilityLabel={icon === "plus" ? "Aumentar" : "Disminuir"} onPress={() => onChange(Math.max(1, value + d))}
      style={{ width: 46, height: 46, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" }}>
      <Icon name={icon} />
    </Pressable>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
      {btn("minus", -1)}
      <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 26, minWidth: 44, textAlign: "center", color: colors.ink }}>{value}</Text>
      {btn("plus", 1)}
    </View>
  );
}

export function OrderDetailScreen() {
  const nav = useNavigation<any>();
  const { usuario } = useAuth();
  const { id } = useRoute<any>().params;
  const { data: p, error, loading, reload } = useApi<Detalle>(`/pedidos-grupales/${id}`);
  const reventa = useApi<Recomendacion[]>(p?.producto_id ? `/comerciante/recomendaciones?producto_id=${p.producto_id}` : null);
  const sugerencias = useApi<{ productos: Sugerencia[] }>(p?.estado === "ABIERTO" ? "/comerciante/sugerencias" : null);
  const sugerida = sugerencias.data?.productos.find((x) => x.producto_id === p?.producto_id);
  const [cantidad, setCantidad] = useState(1);
  const [enviando, setEnviando] = useState(false);

  useFocusEffect(useCallback(() => { reload(); }, [reload]));
  const mia = p?.mi_participacion;
  const misUnidades = mia?.items.reduce((sum, i) => sum + i.cantidad, 0) ?? 0;
  useEffect(() => { if (misUnidades) setCantidad(misUnidades); }, [misUnidades]);

  if (error) return <Screen><ErrorBox message={error} onRetry={reload} /></Screen>;
  if (!p) return <Screen><Loading /></Screen>;

  const abierto = p.estado === "ABIERTO";
  const delta = abierto ? cantidad - misUnidades : 0;
  const estimado = cantidad * p.precio_lista;

  const accion = async (fn: () => Promise<unknown>, ok: string) => {
    setEnviando(true);
    try {
      await fn();
      await reload();
      Alert.alert("Listo", ok);
    } catch (e) {
      Alert.alert("No se pudo completar", (e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const unirse = async () => {
    setEnviando(true);
    try {
      const r = await api<{ aviso_tributario: string | null }>(`/pedidos-grupales/${p.id}/unirse`, { body: { items: [{ producto_id: p.producto_id, cantidad }] } });
      await reload();
      const ok = mia ? "Actualizamos tu cantidad." : "Te uniste a la compra. Te avisaremos cuando cierre.";
      // El aviso del Nuevo RUS no bloquea: el socio decide con su contador.
      Alert.alert(r.aviso_tributario ? "Revisa tu tope del Nuevo RUS" : "Listo", r.aviso_tributario ? `${ok}\n\n${r.aviso_tributario}` : ok);
    } catch (e) {
      Alert.alert("No se pudo completar", (e as Error).message);
    } finally {
      setEnviando(false);
    }
  };
  const salir = () => Alert.alert("¿Salir del pedido?", "Tus unidades dejarán de contar para la meta.", [
    { text: "Cancelar", style: "cancel" },
    { text: "Salir", style: "destructive", onPress: () => accion(() => api(`/pedidos-grupales/${p.id}/participacion`, { method: "DELETE" }), "Saliste del pedido.") },
  ]);
  const cerrar = () => Alert.alert("¿Cerrar el pedido ahora?", "Nadie más podrá unirse y lo enviaremos a negociar con el mayorista.", [
    { text: "Cancelar", style: "cancel" },
    { text: "Cerrar pedido", onPress: () => accion(() => api(`/pedidos-grupales/${p.id}/cerrar`, { method: "POST" }), "Pedido cerrado.") },
  ]);

  return (
    <Screen padded={false} onRefresh={reload} refreshing={loading}>
      <View style={{ height: 210, backgroundColor: colors.brandSoft }}>
        <FotoProducto url={p.imagen_url} nombre={p.producto} radio={0} icono={44} />
        <Pressable accessibilityLabel="Volver" onPress={() => nav.goBack()}
          style={{ position: "absolute", top: 14, left: 16, width: 42, height: 42, borderRadius: 14, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" }}>
          <Icon name="arrow-left" />
        </Pressable>
      </View>

      <View style={{ padding: 20 }}>
        <View style={[s.row, { alignItems: "flex-start" }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: fonts.bodyBold, fontSize: 12, color: colors.brand }}>{p.mayorista} · {p.codigo}</Text>
            <Text style={[s.h1, { fontSize: 24, marginTop: 4 }]}>{p.producto}</Text>
            <Text style={s.small}>{p.unidad_medida} · {p.zona}</Text>
          </View>
          <Pill tone={p.estado === "OFERTA_ACEPTADA" ? "amber" : p.estado === "CANCELADO" ? "danger" : "green"}>{p.etiqueta_estado}</Pill>
        </View>

        <Card style={{ marginTop: 18 }}>
          <View style={s.row}>
            <Text style={s.strong}>{p.unidades} de {p.meta_unidades} unidades</Text>
            {abierto && <Text style={s.small}>{tiempoRestante(p.fecha_limite)}</Text>}
          </View>
          <View style={{ marginTop: 10 }}><Progress value={p.progreso} /></View>
          <View style={{ marginTop: 12, gap: 2 }}>
            <Text style={s.small}>Inició: {fechaHora(p.fecha_creacion)}</Text>
            <Text style={s.small}>{p.fecha_cierre ? `Cerró: ${fechaHora(p.fecha_cierre)}` : `Cierra: ${fechaHora(p.fecha_limite)}`}</Text>
            {mia?.fecha_union && <Text style={s.small}>Te uniste: {fechaHora(mia.fecha_union)}</Text>}
            {mia?.fecha_pago && <Text style={s.small}>Pagaste: {fechaHora(mia.fecha_pago)}</Text>}
          </View>
          <View style={[s.row, { marginTop: 14 }]}>
            <Text style={s.small}>{p.participantes} comercios participan</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <Icon name="lock" size={12} color={colors.muted} />
              <Text style={s.small}>Identidades protegidas</Text>
            </View>
          </View>
          {p.tramos.length > 0 && <Tramos pedido={p} extra={delta} />}
        </Card>

        {/* Acción principal según el estado del pedido */}
        {abierto && (
          <Card style={{ marginTop: 16 }}>
            <Text style={s.h3}>{mia ? "Tu parte del pedido" : "¿Cuántas unidades necesitas?"}</Text>
            <Text style={s.small}>Precio de lista {soles(p.precio_lista)}. El descuento final se aplica cuando el mayorista acepte.</Text>
            {p.referencia_precio && (
              <Text style={[s.small, { marginTop: 4, fontSize: 11 }]}>
                Referencia real: {soles(p.referencia_precio.precio)} por {p.referencia_precio.unidad} en el {p.referencia_precio.mercado}
                {" "}({p.referencia_precio.fuente}, semana del {p.referencia_precio.semana.split("-").reverse().join("/")}).
              </Text>
            )}
            {sugerida && sugerida.paquetes_sugeridos > 0 && (
              <Pressable onPress={() => setCantidad(sugerida.paquetes_sugeridos)} accessibilityRole="button"
                style={{ flexDirection: "row", gap: 10, alignItems: "center", marginTop: 12, padding: 12, borderRadius: 14, backgroundColor: colors.brandTint }}>
                <Icon name="cpu" size={16} color={colors.brand} />
                <Text style={[s.small, { flex: 1, color: colors.ink }]}>
                  Según tus ventas y lo que te queda, te convienen{" "}
                  <Text style={s.strong}>{sugerida.paquetes_sugeridos} {sugerida.unidad_medida.split(" ")[0]}{sugerida.paquetes_sugeridos === 1 ? "" : "s"}</Text>. Toca para usar esa cantidad.
                </Text>
              </Pressable>
            )}
            <View style={[s.row, { marginTop: 18 }]}>
              <Stepper value={cantidad} onChange={setCantidad} />
              <View style={{ alignItems: "flex-end" }}>
                <Text style={s.small}>Pagarías como máximo</Text>
                <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 20, color: colors.ink }}>{soles(estimado)}</Text>
                <Text style={s.small}>+ {p.cadena.cooperativa.aporte_pct} % de aporte</Text>
              </View>
            </View>
            <Button title={mia ? "Actualizar cantidad" : "Unirme a la compra"} icon="check" style={{ marginTop: 18 }}
              loading={enviando} disabled={!!mia && delta === 0} onPress={unirse} />
            {mia && <Button title="Salir de la compra" variant="danger" small style={{ marginTop: 10 }} onPress={salir} />}
            {p.puedo_cerrar && <Button title="Cerrar compra ahora" variant="secondary" small style={{ marginTop: 10 }} onPress={cerrar} />}
          </Card>
        )}

        {mia && p.estado === "OFERTA_ACEPTADA" && mia.estado_pago !== "APROBADO" && mia.estado_pago !== "VENCIDO" && (
          <Card style={{ marginTop: 16, backgroundColor: colors.amberSoft, borderColor: colors.amberSoft }}>
            <Text style={s.h3}>¡Descuento conseguido!</Text>
            <Text style={[s.body, { marginTop: 6 }]}>
              Tu parte: {misUnidades} × {soles(mia.items[0]?.precio_unitario)} = {soles(mia.subtotal)}, más {soles(mia.aporte)} de aporte al fondo de la cooperativa.
            </Text>
            {p.fecha_limite_pago && (
              <Text style={[s.strong, { marginTop: 8, color: colors.amber }]}>Paga antes del {fechaHora(p.fecha_limite_pago)} o perderás tu lugar.</Text>
            )}
            <Button title={`Pagar ${soles(mia.total_a_pagar)}`} icon="credit-card" style={{ marginTop: 16 }}
              onPress={() => nav.navigate("Pago", { participacionId: mia.id, monto: mia.total_a_pagar, subtotal: mia.subtotal, aporte: mia.aporte,
                codigo: p.codigo, limite: p.fecha_limite_pago, cooperativa: p.cadena.cooperativa.nombre_corto })} />
          </Card>
        )}

        {mia?.estado_pago === "VENCIDO" && (
          <Card style={{ marginTop: 16, backgroundColor: colors.dangerSoft, borderColor: colors.dangerLine }}>
            <Text style={[s.h3, { color: colors.danger }]}>Perdiste tu lugar en esta compra</Text>
            <Text style={[s.small, { marginTop: 6, color: colors.ink }]}>El plazo de pago venció. No se te cobró nada y la compra siguió con quienes pagaron.</Text>
          </Card>
        )}

        {mia?.estado_pago === "APROBADO" && (
          <Card style={{ marginTop: 16 }}>
            <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
              <View style={s.iconTile}><Icon name={p.entrega ? "truck" : "check"} color={colors.brand} /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.strong}>Pagaste {soles(mia.total_a_pagar)} a la cooperativa</Text>
                <Text style={s.small}>
                  {p.entrega
                    ? `Entrega ${p.entrega.estado === "ENTREGADA" ? "realizada" : `el ${new Date(p.entrega.fecha_programada).toLocaleDateString("es-PE")}`} · ${p.entrega.direccion}`
                    : "El mayorista programará la entrega cuando todos paguen."}
                </Text>
              </View>
            </View>
          </Card>
        )}

        {["CERRADO", "CONSOLIDADO"].includes(p.estado) && (
          <Card style={{ marginTop: 16 }}>
            <Text style={s.strong}>Estamos negociando con {p.mayorista}</Text>
            <Text style={s.small}>La cooperativa junta tu pedido con otros de zonas cercanas para conseguir un mejor tramo. El mayorista tiene un plazo para responder; si no lo hace, la compra se cancela sin cobrarte.</Text>
          </Card>
        )}

        <View style={{ marginTop: 16 }}><Cronograma etapas={p.cronograma} /></View>
        {usuario?.es_directiva && <View style={{ marginTop: 16 }}><CadenaCompra cadena={p.cadena} compacta /></View>}

        {reventa.data?.[0] && <View style={{ marginTop: 16 }}><ResaleCard r={reventa.data[0]} compacta porMayor={usuario?.es_directiva} /></View>}

        <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
          <Icon name="shield" size={17} color={colors.brand} />
          <Text style={[s.small, { flex: 1, lineHeight: 18 }]}>Tu compra es confidencial: solo el mayorista de este pedido ve quién participa y cuánto compra. El precio y las fechas no se pueden cambiar.</Text>
        </View>
      </View>
    </Screen>
  );
}
