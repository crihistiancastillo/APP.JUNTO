import { Image, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Icon, s, type IconName } from "../../components/ui";
import { colors, fonts } from "../../theme";
import { Logo, PieSeguridad } from "./AuthLayout";

export const FOTO_MERCADO = "https://images.unsplash.com/photo-1678294077054-76966b0a6dac?auto=format&fit=crop&w=1200&q=85";

const BENEFICIOS: { icono: IconName; titulo: string; texto: string }[] = [
  { icono: "users", titulo: "Compras colectivas", texto: "Los socios del mercado suman sus pedidos y consiguen precio de mayorista." },
  { icono: "shield", titulo: "Pagos seguros", texto: "Yape, Plin, tarjeta o transferencia, con comprobante de la cooperativa." },
  { icono: "trending-up", titulo: "Tu negocio al día", texto: "Stock, ventas y el precio de reventa que te deja ganancia." },
];

/** Primera pantalla sin sesión: qué es Junto y dos caminos claros, crear cuenta o ingresar. */
export function WelcomeScreen({ navigation }: any) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <ScrollView bounces={false} contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ height: 330, backgroundColor: colors.brandDark }}>
          <Image source={{ uri: FOTO_MERCADO }} style={[StyleSheet.absoluteFill, { opacity: 0.32 }]} accessibilityIgnoresInvertColors />
          <SafeAreaView edges={["top"]} style={{ flex: 1, padding: 24, justifyContent: "space-between" }}>
            <Logo light />
            <View style={{ marginBottom: 28 }}>
              <Text style={{ fontFamily: fonts.bodyBold, fontSize: 12, color: colors.amberAccent, letterSpacing: 0.6, marginBottom: 8 }}>MERCADO UNICACHI · COMAS</Text>
              <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 31, lineHeight: 36, color: colors.white }}>La fuerza de comprar juntos.</Text>
            </View>
          </SafeAreaView>
        </View>
        <View style={{ flex: 1, padding: 24, marginTop: -24, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.canvas, width: "100%", maxWidth: 480, alignSelf: "center" }}>
          {BENEFICIOS.map((b) => (
            <View key={b.titulo} style={{ flexDirection: "row", gap: 14, alignItems: "flex-start", marginBottom: 16 }}>
              <View style={s.iconTile}><Icon name={b.icono} size={18} color={colors.brand} /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.h3}>{b.titulo}</Text>
                <Text style={[s.small, { fontSize: 13, lineHeight: 19, marginTop: 2 }]}>{b.texto}</Text>
              </View>
            </View>
          ))}
          <View style={{ gap: 10, marginTop: 12 }}>
            <Button title="Crear cuenta" icon="user-plus" onPress={() => navigation.navigate("Registro")} />
            <Button title="Ya tengo cuenta" variant="secondary" onPress={() => navigation.navigate("Login")} />
          </View>
          <Text style={[s.small, { textAlign: "center", marginTop: 14, lineHeight: 18 }]}>
            Socios del mercado y empresas mayoristas pueden registrarse. La gerencia valida cada RUC antes de activar la cuenta.
          </Text>
          <PieSeguridad />
        </View>
      </ScrollView>
    </View>
  );
}
