import { Text, View } from "react-native";
import type { Cadena } from "../api/types";
import { colors, fonts } from "../theme";
import { Card, Icon, s, type IconName } from "./ui";

type Eslabon = { icono: IconName; rol: string; nombre: string; detalle?: string; resaltado?: boolean };

function Nodo({ e }: { e: Eslabon }) {
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "center", padding: 12, borderRadius: 16,
      backgroundColor: e.resaltado ? colors.brandSoft : colors.canvas, borderWidth: 1, borderColor: e.resaltado ? colors.brandSoft : colors.line }}>
      <View style={[s.iconTile, { backgroundColor: colors.white }]}><Icon name={e.icono} size={18} color={colors.brand} /></View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: fonts.bodyBold, fontSize: 11, color: colors.brand }}>{e.rol}</Text>
        <Text style={s.strong}>{e.nombre}</Text>
        {e.detalle && <Text style={s.small}>{e.detalle}</Text>}
      </View>
    </View>
  );
}

/** Flecha entre eslabones: qué se entrega y con qué comprobante. */
function Flecha({ texto }: { texto: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 30, paddingVertical: 6 }}>
      <Icon name="arrow-down" size={16} color={colors.muted} />
      <Text style={[s.small, { flex: 1 }]}>{texto}</Text>
    </View>
  );
}

/** ¿Quién le compra a quién? Mayorista → cooperativa → socio → vecinos. */
export function CadenaCompra({ cadena, compacta }: { cadena: Cadena; compacta?: boolean }) {
  const { mayorista, cooperativa, socio } = cadena;
  return (
    <Card>
      <Text style={s.h3}>¿Quién le compra a quién?</Text>
      {!compacta && (
        <Text style={[s.small, { marginTop: 4, marginBottom: 12, lineHeight: 18 }]}>
          La cooperativa compra todo el volumen con una sola factura y entrega a cada socio su parte al costo.
        </Text>
      )}
      <View style={{ marginTop: compacta ? 12 : 0 }}>
        <Nodo e={{ icono: "truck", rol: "Vende", nombre: mayorista.razon_social, detalle: mayorista.ruc ? `RUC ${mayorista.ruc}` : "Distribuidoras del catálogo" }} />
        <Flecha texto={`Emite una ${mayorista.comprobante.toLowerCase()} a la cooperativa por todo el volumen`} />
        <Nodo e={{ icono: "briefcase", rol: "Compra", nombre: cooperativa.nombre_corto, detalle: `RUC ${cooperativa.ruc}`, resaltado: true }} />
        <Flecha texto={`Entrega a cada socio su parte al costo, más ${cooperativa.aporte_pct} % de aporte al fondo común`} />
        <Nodo e={{
          icono: "shopping-bag", rol: socio ? "Recibe (tú)" : "Recibe", nombre: socio?.nombre_comercial ?? "Cada socio de la zona",
          detalle: socio ? `RUC ${socio.ruc} · ${socio.regimen} · recibes ${socio.comprobante.toLowerCase()}` : undefined,
        }} />
        <Flecha texto={socio ? `Vende por unidad a sus clientes y emite ${socio.emite}` : "Vende por unidad a sus clientes"} />
        <Nodo e={{ icono: "users", rol: "Compra al final", nombre: "Vecinos de la zona" }} />
      </View>
    </Card>
  );
}
