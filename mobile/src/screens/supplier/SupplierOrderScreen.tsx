import { useRoute } from "@react-navigation/native";
import { Text, View } from "react-native";
import { useApi } from "../../api/client";
import type { EtapaCronograma, PedidoGrupal } from "../../api/types";
import { Cronograma } from "../../components/Cronograma";
import { Card, ErrorBox, Icon, Loading, PageTitle, Pill, Progress, s, Screen } from "../../components/ui";
import { colors, fechaHora, soles, tiempoRestante } from "../../theme";

type Detalle = PedidoGrupal & {
  fecha_cierre: string | null;
  cronograma: EtapaCronograma[];
  participaciones: { id: string; nombre_comercial: string; subtotal: number; estado_pago: string; fecha_union: string; fecha_pago: string | null;
    items: { cantidad: number }[] }[];
};

/** Compra grupal vista por su mayorista: el único rol que sabe quién participa. */
export function SupplierOrderScreen() {
  const { id } = useRoute<any>().params;
  const { data: p, error, loading, reload } = useApi<Detalle>(`/pedidos-grupales/${id}`);
  if (error) return <Screen><ErrorBox message={error} onRetry={reload} /></Screen>;
  if (!p) return <Screen><Loading /></Screen>;

  return (
    <Screen onRefresh={reload} refreshing={loading}>
      <PageTitle eyebrow={`${p.codigo} · ${p.zona}`} title={p.producto} subtitle={p.unidad_medida} right={<Pill>{p.etiqueta_estado}</Pill>} />
      <Card>
        <View style={s.row}>
          <Text style={s.strong}>{p.unidades} de {p.meta_unidades} unidades</Text>
          {p.estado === "ABIERTO" && <Text style={s.small}>{tiempoRestante(p.fecha_limite)}</Text>}
        </View>
        <View style={{ marginTop: 10 }}><Progress value={p.progreso} /></View>
        <Text style={[s.small, { marginTop: 12 }]}>Inició: {fechaHora(p.fecha_creacion)}</Text>
        <Text style={s.small}>{p.fecha_cierre ? `Cerró: ${fechaHora(p.fecha_cierre)}` : `Cierra: ${fechaHora(p.fecha_limite)}`}</Text>
      </Card>

      <View style={{ marginTop: 16 }}><Cronograma etapas={p.cronograma} /></View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 24, marginBottom: 4 }}>
        <Text style={s.h3}>Participantes</Text>
        <Icon name="lock" size={14} color={colors.muted} />
      </View>
      <Text style={[s.small, { marginBottom: 10 }]}>Información confidencial: solo tú la ves.</Text>
      {p.participaciones.length === 0 && <Card><Text style={s.small}>Todavía no se suma ningún comercio.</Text></Card>}
      {p.participaciones.map((pa) => (
        <Card key={pa.id} style={{ marginBottom: 10, padding: 14 }}>
          <View style={s.row}>
            <Text style={[s.strong, { flex: 1, paddingRight: 8 }]}>{pa.nombre_comercial}</Text>
            <Text style={s.strong}>{pa.items.reduce((suma, i) => suma + i.cantidad, 0)} u.</Text>
          </View>
          <View style={[s.row, { marginTop: 4 }]}>
            <Text style={s.small}>Se unió: {fechaHora(pa.fecha_union)}</Text>
            <Text style={s.small}>{soles(pa.subtotal)}</Text>
          </View>
          {pa.fecha_pago && <Text style={[s.small, { marginTop: 2 }]}>Pagó: {fechaHora(pa.fecha_pago)}</Text>}
        </Card>
      ))}
    </Screen>
  );
}
