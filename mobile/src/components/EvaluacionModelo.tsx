import { ActivityIndicator, Text, View } from "react-native";
import { colors, fonts } from "../theme";
import { Checkbox, Icon, Pill, s, type IconName } from "./ui";

/** Respuesta de POST /demanda/evaluar (ver api/src/services/demanda.ts). */
export type Evaluacion = {
  id: string;
  fuente: "modelo" | "respaldo";
  motivo_respaldo: string | null;
  modelo_version: string;
  semana: string;
  meta: number;
  tramo_minimo: number | null;
  descuento_tramo_minimo: number | null;
  prob_exito: number | null;
  prob_meta: number | null;
  umbral: number | null;
  mercado: { cantidad_estimada: number; rango: [number, number] | null; promedio_4_semanas: number };
  zona: { cantidad_estimada: number; rango: [number, number] | null; parte: number };
  decision: "ABRIR" | "AJUSTAR" | "ESCALAR";
  nivel: "verde" | "ambar" | "rojo" | "gris";
  requiere_confirmacion: boolean;
  explicacion: { titulo: string; significado: string; accion: string };
  aviso_ia: string;
  motivos_fuera_de_rango: string[];
};

const ESTILO: Record<Evaluacion["nivel"], { fondo: string; borde: string; texto: string; icono: IconName }> = {
  verde: { fondo: colors.brandSoft, borde: colors.brand, texto: colors.brandDeep, icono: "check-circle" },
  ambar: { fondo: colors.amberSoft, borde: colors.amber, texto: colors.amber, icono: "alert-triangle" },
  rojo: { fondo: colors.dangerSoft, borde: colors.danger, texto: colors.danger, icono: "alert-octagon" },
  gris: { fondo: colors.track, borde: colors.muted, texto: colors.ink, icono: "life-buoy" },
};

const pct = (p: number) => `${Math.round(p * 100)} %`;

/**
 * El resultado del modelo explicado en lenguaje de negocio: qué significa y qué hacer.
 * Muestra también de dónde sale (modelo con su versión o la regla de respaldo) y, si el riesgo es alto,
 * pide a la directiva que confirme antes de publicar (la decisión final es suya).
 */
export function EvaluacionModelo({ evaluacion: e, cargando, error, confirmado, onConfirmar }: {
  evaluacion: Evaluacion | null; cargando: boolean; error: string | null; confirmado: boolean; onConfirmar: (v: boolean) => void;
}) {
  if (cargando && !e) {
    return (
      <View style={[s.card, { flexDirection: "row", gap: 10, alignItems: "center", marginBottom: 16 }]} accessibilityLiveRegion="polite">
        <ActivityIndicator color={colors.brand} />
        <Text style={s.small}>Consultando el modelo de demanda…</Text>
      </View>
    );
  }
  if (error) {
    return (
      <View style={[s.card, { backgroundColor: colors.dangerSoft, borderColor: colors.dangerLine, marginBottom: 16 }]} accessibilityLiveRegion="polite">
        <Text style={[s.strong, { color: colors.danger }]}>No pudimos evaluar esta meta</Text>
        <Text style={[s.small, { color: colors.danger, marginTop: 4 }]}>{error}</Text>
      </View>
    );
  }
  if (!e) return null;
  const st = ESTILO[e.nivel];
  return (
    <View style={[s.card, { backgroundColor: st.fondo, borderColor: st.borde, marginBottom: 16, opacity: cargando ? 0.6 : 1 }]}
      accessibilityLiveRegion="polite" accessibilityLabel={`${e.explicacion.titulo}. ${e.explicacion.significado} ${e.explicacion.accion}`}>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
        <Icon name={st.icono} color={st.texto} size={22} />
        <View style={{ flex: 1 }}>
          <Text style={[s.h3, { color: st.texto }]}>{e.explicacion.titulo}</Text>
          {e.prob_exito != null && (
            <Text style={{ fontFamily: fonts.display, fontSize: 26, color: st.texto, marginTop: 6 }}>
              {pct(e.prob_exito)} <Text style={[s.small, { color: st.texto }]}>de que la compra no se cancele</Text>
            </Text>
          )}
        </View>
      </View>

      <Text style={[s.small, { fontFamily: fonts.bodyBold, color: colors.ink, marginTop: 12 }]}>Qué significa</Text>
      <Text style={[s.body, { marginTop: 2 }]}>{e.explicacion.significado}</Text>
      <Text style={[s.small, { fontFamily: fonts.bodyBold, color: colors.ink, marginTop: 10 }]}>Qué hacer</Text>
      <Text style={[s.body, { marginTop: 2 }]}>{e.explicacion.accion}</Text>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        <Pill tone="neutral">Mercado: ~{e.mercado.cantidad_estimada}{e.mercado.rango ? ` (${e.mercado.rango[0]}–${e.mercado.rango[1]})` : ""}</Pill>
        <Pill tone="neutral">Tu zona: ~{e.zona.cantidad_estimada}</Pill>
        {e.prob_meta != null && <Pill tone="neutral">Llegar a tu meta: {pct(e.prob_meta)}</Pill>}
        {e.tramo_minimo != null && <Pill tone="neutral">Mínimo para −{e.descuento_tramo_minimo} %: {e.tramo_minimo}</Pill>}
      </View>

      {e.requiere_confirmacion && (
        <View style={{ marginTop: 14, padding: 12, borderRadius: 12, backgroundColor: colors.white }}>
          <Checkbox checked={confirmado} onChange={onConfirmar} etiqueta="Entiendo el riesgo y quiero publicar la compra igual">
            <Text style={s.body}>Entiendo el riesgo y quiero publicar la compra igual. <Text style={s.small}>La decisión es de la directiva.</Text></Text>
          </Checkbox>
        </View>
      )}

      <Text style={[s.small, { marginTop: 12, fontSize: 11 }]}>
        {e.fuente === "modelo"
          ? `${e.aviso_ia} Modelo ${e.modelo_version}${e.umbral != null ? ` · umbral ${pct(e.umbral)}` : ""}.`
          : "Modo respaldo: regla del promedio de 4 semanas, sin modelo. La decisión final es de la directiva."}
      </Text>
    </View>
  );
}
