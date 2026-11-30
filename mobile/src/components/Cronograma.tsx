import { Text, View } from "react-native";
import type { EtapaCronograma } from "../api/types";
import { colors, fechaHora, fonts } from "../theme";
import { Card, Icon, s, type IconName } from "./ui";

const ICONO: Record<EtapaCronograma["estado"], IconName> = { hecho: "check", actual: "clock", pendiente: "circle", cancelado: "x" };
const COLOR: Record<EtapaCronograma["estado"], { fondo: string; icono: string }> = {
  hecho: { fondo: colors.brand, icono: colors.white },
  actual: { fondo: colors.amberSoft, icono: colors.amber },
  pendiente: { fondo: colors.track, icono: colors.muted },
  cancelado: { fondo: colors.dangerSoft, icono: colors.danger },
};
const ESTADO: Record<EtapaCronograma["estado"], string> = { hecho: "Cumplido", actual: "En curso", pendiente: "Pendiente", cancelado: "Cancelado" };

/** Cronograma de la compra: lo que ya pasó y el plazo máximo de lo que falta. */
export function Cronograma({ etapas, duracionMaxima }: { etapas: EtapaCronograma[]; duracionMaxima?: number }) {
  return (
    <Card>
      <View style={[s.row, { marginBottom: 14 }]}>
        <Text style={s.h3}>Cronograma</Text>
        {duracionMaxima != null && <Text style={s.small}>Máximo {duracionMaxima} días en total</Text>}
      </View>
      {etapas.map((e, i) => {
        const c = COLOR[e.estado];
        const ultima = i === etapas.length - 1;
        return (
          <View key={e.clave} style={{ flexDirection: "row", gap: 12 }} accessibilityLabel={`${e.titulo}: ${ESTADO[e.estado]}`}>
            <View style={{ alignItems: "center" }}>
              <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: c.fondo, alignItems: "center", justifyContent: "center" }}>
                <Icon name={ICONO[e.estado]} size={14} color={c.icono} />
              </View>
              {!ultima && <View style={{ width: 2, flex: 1, minHeight: 18, backgroundColor: e.estado === "hecho" ? colors.brand : colors.line }} />}
            </View>
            <View style={{ flex: 1, paddingBottom: ultima ? 0 : 16 }}>
              <View style={[s.row, { alignItems: "flex-start", gap: 8 }]}>
                <Text style={[s.strong, { flex: 1, color: e.estado === "pendiente" ? colors.muted : colors.ink }]}>{e.titulo}</Text>
                {e.fecha && (
                  <Text style={{ fontFamily: fonts.bodyBold, fontSize: 12, color: e.estado === "actual" ? colors.amber : colors.muted }}>
                    {e.es_plazo && e.estado !== "hecho" ? "hasta " : ""}{fechaHora(e.fecha)}
                  </Text>
                )}
              </View>
              <Text style={[s.small, { marginTop: 2, lineHeight: 17 }]}>{e.detalle}</Text>
            </View>
          </View>
        );
      })}
    </Card>
  );
}
