import { useRoute } from "@react-navigation/native";
import { useState } from "react";
import { Text, View } from "react-native";
import { Alert } from "../../platform";
import { api, useApi } from "../../api/client";
import { Button, Card, Chips, ErrorBox, Field, Loading, PageTitle, Pill, Progress, s, Screen } from "../../components/ui";
import { colors, fechaHora, fonts, soles } from "../../theme";

type Detalle = {
  id: string; estado: string; total_unidades: number; monto_bruto: number; monto_neto: number; porcentaje_descuento: number;
  productos: { id: string; nombre: string; unidad_medida: string; precio_lista: number; cantidad: number;
    desglose: { zona: string; comercio?: string; cantidad: number }[] }[];
  oferta: { id: string; estado: string; motivo_rechazo: string | null } | null;
  entrega: { id: string; estado: string; fecha_programada: string; direccion: string } | null;
  pagos: { total: number; pagados: number; vencidos: number };
  cliente: { razon_social: string; ruc: string; direccion: string; comprobante: string };
  plazos: { responder_hasta: string | null; pago_hasta: string | null; dias_max_entrega: number };
};

/** Fechas de entrega permitidas: de hoy al plazo máximo (hora de Lima). */
const diasEntrega = (max: number) => Array.from({ length: max + 1 }, (_, i) => new Date(Date.now() - 5 * 3600_000 + i * 86_400_000).toISOString().slice(0, 10));
const etiquetaDia = (d: string, i: number) => i === 0 ? "Hoy" : i === 1 ? "Mañana" : new Date(`${d}T12:00:00`).toLocaleDateString("es-PE", { weekday: "short", day: "numeric" });

const MOTIVOS = ["Sin stock suficiente", "Fuera de mi zona de reparto", "Precio no rentable"];

export function ConsolidatedDetailScreen() {
  const { id } = useRoute<any>().params;
  const { data: c, error, reload } = useApi<Detalle>(`/mayorista/consolidados/${id}`);
  const [motivo, setMotivo] = useState(MOTIVOS[0]);
  const [rechazando, setRechazando] = useState(false);
  const [fecha, setFecha] = useState(new Date(Date.now() - 5 * 3600_000 + 86_400_000).toISOString().slice(0, 10));
  const [direccion, setDireccion] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const ejecutar = async (fn: () => Promise<unknown>) => {
    setOcupado(true);
    try {
      await fn();
      await reload();
    } catch (e) {
      Alert.alert("No se pudo completar", (e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  if (error) return <Screen><ErrorBox message={error} onRetry={reload} /></Screen>;
  if (!c) return <Screen><Loading /></Screen>;
  const pendiente = c.oferta?.estado === "PENDIENTE";
  const zonas = [...new Set(c.productos.flatMap((p) => p.desglose.map((d) => d.zona)))];

  return (
    <Screen onRefresh={reload}>
      <PageTitle eyebrow="Pedido consolidado" title={`${c.total_unidades} unidades`} subtitle={zonas.join(" + ")} />

      <Card style={{ marginBottom: 12, backgroundColor: colors.brandTint, borderColor: colors.brandTint }}>
        <Text style={s.eyebrow}>Quién te compra</Text>
        <Text style={s.h3}>{c.cliente.razon_social}</Text>
        <Text style={s.small}>RUC {c.cliente.ruc} · {c.cliente.direccion}</Text>
        <Text style={[s.small, { marginTop: 6, color: colors.ink }]}>
          Emite una sola {c.cliente.comprobante.toLowerCase()} a la cooperativa por el total. Los socios solo reciben la mercadería; la cooperativa te paga con lo que ellos juntan.
        </Text>
      </Card>

      <Card>
        <View style={s.row}>
          <Text style={s.small}>Precio de lista</Text>
          <Text style={[s.body, { textDecorationLine: "line-through" }]}>{soles(c.monto_bruto)}</Text>
        </View>
        <View style={[s.row, { marginTop: 6 }]}>
          <Text style={s.small}>Descuento por volumen</Text>
          <Text style={[s.strong, { color: colors.brand }]}>−{c.porcentaje_descuento}%</Text>
        </View>
        <View style={s.divider} />
        <View style={s.row}>
          <Text style={s.strong}>Total a cobrar</Text>
          <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 24, color: colors.ink }}>{soles(c.monto_neto)}</Text>
        </View>
      </Card>

      <Text style={[s.h3, { marginTop: 24, marginBottom: 10 }]}>Productos</Text>
      {c.productos.map((p) => (
        <Card key={p.id} style={{ marginBottom: 10 }}>
          <View style={s.row}>
            <Text style={[s.strong, { flex: 1 }]}>{p.nombre}</Text>
            <Text style={s.strong}>{p.cantidad} × {p.unidad_medida}</Text>
          </View>
          {p.desglose.map((d, i) => (
            <View key={i} style={[s.row, { marginTop: 8 }]}>
              <Text style={s.small}>{d.comercio ? `${d.comercio} · ${d.zona}` : d.zona}</Text>
              <Text style={s.small}>{d.cantidad}</Text>
            </View>
          ))}
        </Card>
      ))}

      {/* Aceptar o rechazar oferta */}
      {pendiente && c.oferta && (
        <Card style={{ marginTop: 14 }}>
          {!rechazando ? (
            <>
              <Text style={s.h3}>¿Aceptas este pedido?</Text>
              <Text style={s.small}>Al aceptar, cada socio paga su parte a la cooperativa y luego verás el detalle por comercio para programar la entrega.</Text>
              {c.plazos.responder_hasta && (
                <Text style={[s.small, { marginTop: 8, color: colors.amber, fontFamily: fonts.bodyBold }]}>
                  Responde antes del {fechaHora(c.plazos.responder_hasta)}: si no, la compra se cancela.
                </Text>
              )}
              <Button title={`Aceptar por ${soles(c.monto_neto)}`} icon="check" style={{ marginTop: 16 }} loading={ocupado}
                onPress={() => ejecutar(() => api(`/mayorista/ofertas/${c.oferta!.id}/aceptar`, { method: "POST" }))} />
              <Button title="Rechazar" variant="danger" small style={{ marginTop: 10 }} onPress={() => setRechazando(true)} />
            </>
          ) : (
            <>
              <Text style={[s.h3, { marginBottom: 12 }]}>Motivo del rechazo</Text>
              <Chips value={motivo} onChange={setMotivo} options={MOTIVOS.map((m) => ({ value: m, label: m }))} />
              <Text style={[s.small, { marginTop: 12 }]}>Los comercios verán este motivo y no se les cobrará nada.</Text>
              <Button title="Confirmar rechazo" variant="danger" style={{ marginTop: 16 }} loading={ocupado}
                onPress={() => ejecutar(() => api(`/mayorista/ofertas/${c.oferta!.id}/rechazar`, { body: { motivo } }))} />
              <Button title="Volver" variant="secondary" small style={{ marginTop: 10 }} onPress={() => setRechazando(false)} />
            </>
          )}
        </Card>
      )}

      {c.oferta?.estado === "RECHAZADA" && (
        <Card style={{ marginTop: 14 }}><Pill tone="danger">Rechazado</Pill><Text style={[s.small, { marginTop: 8 }]}>{c.oferta.motivo_rechazo}</Text></Card>
      )}

      {/* Gestionar entregas */}
      {c.estado === "ACEPTADO" && (
        <Card style={{ marginTop: 14 }}>
          <View style={s.row}>
            <Text style={s.h3}>Pagos de los socios</Text>
            <Text style={s.strong}>{c.pagos.pagados}/{c.pagos.total}</Text>
          </View>
          <View style={{ marginTop: 10 }}><Progress value={(c.pagos.pagados / Math.max(1, c.pagos.total)) * 100} /></View>
          {c.plazos.pago_hasta && c.pagos.pagados < c.pagos.total && (
            <Text style={[s.small, { marginTop: 8 }]}>Plazo de pago: hasta el {fechaHora(c.plazos.pago_hasta)}{"\n"}Quien no pague queda fuera y entregas solo lo pagado.</Text>
          )}
          {c.pagos.vencidos > 0 && <Text style={[s.small, { marginTop: 8 }]}>{c.pagos.vencidos} socio(s) no pagaron a tiempo: no se incluyen en la entrega.</Text>}
          <View style={s.divider} />
          {!c.entrega ? (
            <>
              <Text style={[s.h3, { marginBottom: 12 }]}>Programar entrega</Text>
              <Text style={s.label}>Fecha (máximo {c.plazos.dias_max_entrega} días)</Text>
              <View style={{ marginBottom: 16 }}>
                <Chips value={fecha} onChange={setFecha}
                  options={diasEntrega(c.plazos.dias_max_entrega).map((d, i) => ({ value: d, label: etiquetaDia(d, i) }))} />
              </View>
              <Field label="Punto de entrega" value={direccion} onChangeText={setDireccion} placeholder="Mercado N.º 1, puerta principal" />
              <Button title="Programar entrega" icon="calendar" loading={ocupado} disabled={direccion.length < 5}
                onPress={() => ejecutar(() => api(`/mayorista/consolidados/${c.id}/entrega`, { body: { fecha_programada: fecha, direccion } }))} />
            </>
          ) : (
            <>
              <View style={s.row}>
                <Text style={s.h3}>Entrega</Text>
                <Pill tone={c.entrega.estado === "ENTREGADA" ? "green" : "amber"}>{c.entrega.estado.replace("_", " ").toLowerCase()}</Pill>
              </View>
              <Text style={[s.small, { marginTop: 6 }]}>
                {new Date(c.entrega.fecha_programada).toLocaleDateString("es-PE")} · {c.entrega.direccion}
              </Text>
              {c.entrega.estado === "PROGRAMADA" && (
                <Button title="Salió a reparto" icon="truck" style={{ marginTop: 14 }} loading={ocupado}
                  disabled={c.pagos.pagados < c.pagos.total}
                  onPress={() => ejecutar(() => api(`/mayorista/entregas/${c.entrega!.id}`, { method: "PATCH", body: { estado: "EN_CAMINO" } }))} />
              )}
              {c.entrega.estado === "EN_CAMINO" && (
                <Button title="Marcar como entregado" icon="check" style={{ marginTop: 14 }} loading={ocupado}
                  onPress={() => ejecutar(() => api(`/mayorista/entregas/${c.entrega!.id}`, { method: "PATCH", body: { estado: "ENTREGADA" } }))} />
              )}
              {c.pagos.pagados < c.pagos.total && c.entrega.estado === "PROGRAMADA" && (
                <Text style={[s.small, { marginTop: 8 }]}>Podrás despachar cuando todos los comercios hayan pagado.</Text>
              )}
            </>
          )}
        </Card>
      )}
    </Screen>
  );
}
