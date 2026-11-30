import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon, s } from "../../components/ui";
import { colors, fonts } from "../../theme";

export function Logo({ light, compacto }: { light?: boolean; compacto?: boolean }) {
  const lado = compacto ? 34 : 42;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }} accessibilityRole="header" accessibilityLabel="Junto, cooperativa de compras">
      <View style={{ width: lado, height: lado, borderRadius: compacto ? 11 : 14, backgroundColor: colors.brand, alignItems: "center", justifyContent: "center" }}>
        <Icon name="box" color={colors.white} size={compacto ? 18 : 22} />
      </View>
      <View>
        <Text style={{ fontFamily: fonts.displayHeavy, fontSize: compacto ? 18 : 21, color: light ? colors.white : colors.ink }}>Junto</Text>
        {!compacto && <Text style={{ fontFamily: fonts.bodyBold, fontSize: 11, color: light ? "rgba(255,255,255,.75)" : colors.muted }}>Cooperativa de compras</Text>}
      </View>
    </View>
  );
}

/** Pie de confianza: el usuario debe saber que sus datos viajan cifrados y con qué ley se protegen. */
export function PieSeguridad() {
  return (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", marginTop: 28, opacity: 0.9 }}>
      <Icon name="lock" size={13} color={colors.muted} />
      <Text style={[s.small, { textAlign: "center", flexShrink: 1 }]}>Conexión cifrada · Ley N.º 29733 de datos personales</Text>
    </View>
  );
}

/** Estructura común de las pantallas de acceso: barra con volver, título y formulario centrado. */
export function AuthLayout({ children, onBack, eyebrow, titulo, subtitulo, sinPie }: {
  children: ReactNode; onBack?: () => void; eyebrow?: string; titulo: string; subtitulo?: string; sinPie?: boolean;
}) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, padding: 24, paddingTop: 12, width: "100%", maxWidth: 480, alignSelf: "center" }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 48, marginBottom: 20 }}>
            {onBack ? (
              <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Volver" hitSlop={8} style={s.iconButton}>
                <Icon name="chevron-left" size={20} />
              </Pressable>
            ) : <Logo compacto />}
            {onBack && <Logo compacto />}
          </View>
          {eyebrow && <Text style={s.eyebrow}>{eyebrow}</Text>}
          <Text style={s.h1}>{titulo}</Text>
          {subtitulo && <Text style={s.subtitle}>{subtitulo}</Text>}
          <View style={{ marginTop: 24, flexGrow: 1 }}>{children}</View>
          {!sinPie && <PieSeguridad />}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Aviso con icono (información, advertencia o éxito) para explicar el siguiente paso. */
export function Aviso({ icono, tono = "info", children }: { icono: Parameters<typeof Icon>[0]["name"]; tono?: "info" | "alerta" | "error"; children: ReactNode }) {
  const t = { info: [colors.brandTint, colors.brandSoft, colors.brand], alerta: [colors.amberSoft, colors.amberSoft, colors.amber], error: [colors.dangerSoft, colors.dangerLine, colors.danger] }[tono];
  return (
    <View style={{ flexDirection: "row", gap: 10, padding: 14, borderRadius: 16, backgroundColor: t[0], borderWidth: 1, borderColor: t[1], marginBottom: 16 }}
      accessibilityRole={tono === "error" ? "alert" : undefined}>
      <Icon name={icono} size={18} color={t[2]} />
      <View style={{ flex: 1 }}>{typeof children === "string" ? <Text style={[s.body, { fontSize: 13, lineHeight: 19 }]}>{children}</Text> : children}</View>
    </View>
  );
}
