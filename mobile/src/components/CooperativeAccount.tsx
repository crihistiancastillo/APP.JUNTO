import { useNavigation } from "@react-navigation/native";
import { Text, View } from "react-native";
import { useApi } from "../api/client";
import { colors, fonts, soles } from "../theme";
import { Button, Card, Loading, Pill, Progress, s } from "./ui";

type Socio = {
  cooperativa: { razon_social: string; nombre_corto: string; ruc: string; aporte_pct: number };
  socio: { nombre_comercial: string; ruc: string; es_directiva: boolean };
  tributario: {
    regimen: string; categoria_nrus: number | null; nombre: string; emite: string; comprobante_que_recibe: string; detalle: string;
    compras_mes: number; tope_mensual: number | null; uso_tope_pct: number | null;
  };
  anio: { mis_compras: number; mis_aportes: number; compras_grupales: number; fondo_cooperativa: number; participacion_pct: number };
  zona: { nombre: string; distrito: string; socios: number; directiva: string | null } | null;
};

function Cifra({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <View style={{ flex: 1, minWidth: 120 }}>
      <Text style={s.small}>{etiqueta}</Text>
      <Text style={{ fontFamily: fonts.display, fontSize: 17, color: colors.ink, marginTop: 2 }}>{valor}</Text>
    </View>
  );
}

/** Lo que el socio tiene en la cooperativa: régimen tributario, tope del Nuevo RUS, aportes y su zona. */
export function CooperativeAccount() {
  const nav = useNavigation<any>();
  const { data: d } = useApi<Socio>("/comerciante/socio");
  if (!d) return <Card style={{ marginTop: 16 }}><Loading /></Card>;
  const t = d.tributario;
  const alto = (t.uso_tope_pct ?? 0) >= 85;

  return (
    <>
      <Card style={{ marginTop: 16 }}>
        <View style={[s.row, { alignItems: "flex-start" }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.eyebrow}>{d.cooperativa.nombre_corto} · RUC {d.cooperativa.ruc}</Text>
            <Text style={s.h3}>Tu cuenta de socio</Text>
          </View>
          {d.socio.es_directiva && <Pill tone="amber">Directiva</Pill>}
        </View>

        <View style={{ marginTop: 14, padding: 14, borderRadius: 16, backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.line }}>
          <View style={s.row}>
            <Text style={s.strong}>RUC {d.socio.ruc}</Text>
            <Pill tone={t.regimen === "NRUS" ? "amber" : "green"}>{t.nombre}{t.categoria_nrus ? ` · cat. ${t.categoria_nrus}` : ""}</Pill>
          </View>
          <Text style={[s.small, { marginTop: 6, lineHeight: 18 }]}>
            La cooperativa te entrega {t.comprobante_que_recibe === "FACTURA" ? "factura" : "boleta"}; tú emites {t.emite}. {t.detalle}
          </Text>
          {t.tope_mensual != null && (
            <View style={{ marginTop: 12 }}>
              <View style={[s.row, { marginBottom: 6 }]}>
                <Text style={s.small}>Compras de este mes</Text>
                <Text style={[s.strong, { fontSize: 13, color: alto ? colors.danger : colors.ink }]}>{soles(t.compras_mes)} de {soles(t.tope_mensual)}</Text>
              </View>
              <Progress value={t.uso_tope_pct ?? 0} color={alto ? colors.danger : colors.brand} />
              {alto && <Text style={[s.small, { marginTop: 6, color: colors.danger }]}>Estás cerca de tu tope del Nuevo RUS. Consulta con tu contador antes de comprar más.</Text>}
            </View>
          )}
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 16 }}>
          <Cifra etiqueta="Compraste este año" valor={soles(Math.round(d.anio.mis_compras))} />
          <Cifra etiqueta={`Aportes al fondo (${d.cooperativa.aporte_pct} %)`} valor={soles(d.anio.mis_aportes)} />
          <Cifra etiqueta="Tu parte de las compras" valor={`${d.anio.participacion_pct}%`} />
        </View>
        <Text style={[s.small, { marginTop: 10, lineHeight: 18 }]}>
          Si al cierre del año sobra fondo, la asamblea lo devuelve según lo que compró cada socio: a ti te tocaría el {d.anio.participacion_pct}%.
        </Text>
        {d.socio.es_directiva && (
          <Button title="¿Quién le compra a quién?" icon="help-circle" variant="secondary" small style={{ marginTop: 14, alignSelf: "flex-start" }}
            onPress={() => nav.navigate("ComoFunciona")} />
        )}
      </Card>

      {d.zona && (
        <Card style={{ marginTop: 12 }}>
          <Text style={s.eyebrow}>Tu zona</Text>
          <Text style={s.h3}>{d.zona.nombre}</Text>
          <Text style={s.small}>{d.zona.distrito} · {d.zona.socios} socios{d.zona.directiva ? ` · Directiva: ${d.zona.directiva}` : ""}</Text>
          <Text style={[s.small, { marginTop: 6 }]}>Por confidencialidad no mostramos quiénes son los demás socios ni cuánto compran.</Text>
        </Card>
      )}
    </>
  );
}
