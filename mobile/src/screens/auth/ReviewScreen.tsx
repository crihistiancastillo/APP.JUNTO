import { Text, View } from "react-native";
import { Button, Icon, s, type IconName } from "../../components/ui";
import { colors } from "../../theme";
import { Aviso, AuthLayout } from "./AuthLayout";

type Etapa = { icono: IconName; titulo: string; texto: string; estado: "hecho" | "actual" | "pendiente" };

const ETAPAS: Etapa[] = [
  { icono: "check", titulo: "Solicitud recibida", texto: "Tus datos y tu consentimiento quedaron registrados.", estado: "hecho" },
  { icono: "search", titulo: "Validación del RUC", texto: "La gerencia revisa tu RUC en SUNAT y puede llamarte para confirmar.", estado: "actual" },
  { icono: "unlock", titulo: "Cuenta activa", texto: "Te avisamos y ya puedes ingresar con tu correo y contraseña.", estado: "pendiente" },
];

/** Cuenta creada o en espera: qué falta y cuánto demora, para que nadie se quede sin saber qué pasa. */
export function ReviewScreen({ navigation, route }: any) {
  const recien = !!route.params?.recien;
  const email: string | undefined = route.params?.email;
  return (
    <AuthLayout
      onBack={() => navigation.navigate("Login")}
      eyebrow={recien ? "¡Listo!" : "Cuenta en revisión"}
      titulo={recien ? "Recibimos tu solicitud" : "Tu cuenta aún está en revisión"}
      subtitulo={email ? `Cuenta: ${email}` : undefined}
    >
      <View style={{ marginBottom: 12 }}>
        {ETAPAS.map((e, i) => {
          const color = e.estado === "hecho" ? colors.brand : e.estado === "actual" ? colors.amber : colors.muted;
          const fondo = e.estado === "hecho" ? colors.brandSoft : e.estado === "actual" ? colors.amberSoft : colors.track;
          return (
            <View key={e.titulo} style={{ flexDirection: "row", gap: 14 }}>
              <View style={{ alignItems: "center" }}>
                <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: fondo, alignItems: "center", justifyContent: "center" }}>
                  <Icon name={e.icono} size={17} color={color} />
                </View>
                {i < ETAPAS.length - 1 && <View style={{ width: 2, flex: 1, minHeight: 18, backgroundColor: colors.line, marginVertical: 4 }} />}
              </View>
              <View style={{ flex: 1, paddingBottom: 18 }}>
                <Text style={[s.h3, { fontSize: 15 }]}>{e.titulo}{e.estado === "actual" ? " · en curso" : ""}</Text>
                <Text style={[s.small, { fontSize: 13, lineHeight: 19, marginTop: 2 }]}>{e.texto}</Text>
              </View>
            </View>
          );
        })}
      </View>
      <Aviso icono="clock">Demora como máximo 2 días hábiles. Si te urge, acércate a la oficina de la cooperativa en el mercado.</Aviso>
      <Button title="Ir a iniciar sesión" icon="log-in" onPress={() => navigation.navigate("Login")} />
    </AuthLayout>
  );
}
