import { Feather } from "@expo/vector-icons";
import { useState, type ComponentProps, type ReactNode } from "react";
import {
  ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextInputProps, type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, fonts, radius, shadow } from "../theme";

export type IconName = ComponentProps<typeof Feather>["name"];
export const Icon = ({ name, size = 20, color = colors.ink }: { name: IconName; size?: number; color?: string }) => (
  <Feather name={name} size={size} color={color} />
);

/** Contenedor de pantalla con scroll y "jalar para actualizar". */
export function Screen({ children, onRefresh, refreshing = false, padded = true, ancho = false }: {
  children: ReactNode; onRefresh?: () => void; refreshing?: boolean; padded?: boolean;
  /** Aprovecha el ancho del ordenador (paneles); si no, el contenido queda en una columna legible. */
  ancho?: boolean;
}) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={["top"]}>
      <ScrollView
        contentContainerStyle={[padded && { padding: 20 }, { paddingBottom: 40, width: "100%", maxWidth: ancho ? 1320 : 720, alignSelf: "center" }]}
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand} /> : undefined}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function PageTitle({ eyebrow, title, subtitle, right }: { eyebrow?: string; title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 12, marginBottom: 20 }}>
      <View style={{ flex: 1 }}>
        {eyebrow && <Text style={s.eyebrow}>{eyebrow}</Text>}
        <Text style={s.h1}>{title}</Text>
        {subtitle && <Text style={s.subtitle}>{subtitle}</Text>}
      </View>
      {right}
    </View>
  );
}

export function SectionHeading({ eyebrow, title, action, onAction }: { eyebrow?: string; title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", marginTop: 28, marginBottom: 14 }}>
      <View>
        {eyebrow && <Text style={s.eyebrow}>{eyebrow}</Text>}
        <Text style={s.h2}>{title}</Text>
      </View>
      {action && (
        <Pressable onPress={onAction} hitSlop={10}>
          <Text style={s.textButton}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const content = <View style={[s.card, style]}>{children}</View>;
  return onPress ? <Pressable onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.85 }}>{content}</Pressable> : content;
}

type Tone = "green" | "amber" | "danger" | "neutral";
const toneStyles: Record<Tone, { bg: string; fg: string }> = {
  green: { bg: colors.brandSoft, fg: colors.brandDeep },
  amber: { bg: colors.amberSoft, fg: colors.amber },
  danger: { bg: colors.dangerSoft, fg: colors.danger },
  neutral: { bg: colors.track, fg: colors.muted },
};
export function Pill({ children, tone = "green" }: { children: ReactNode; tone?: Tone }) {
  const t = toneStyles[tone];
  return (
    <View style={{ alignSelf: "flex-start", backgroundColor: t.bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
      <Text style={{ color: t.fg, fontFamily: fonts.bodyBold, fontSize: 11 }}>{children}</Text>
    </View>
  );
}

export function Progress({ value, color = colors.brand }: { value: number; color?: string }) {
  return (
    <View style={{ height: 8, borderRadius: 999, backgroundColor: colors.track, overflow: "hidden" }}>
      <View style={{ width: `${Math.min(100, Math.max(0, value))}%`, height: "100%", borderRadius: 999, backgroundColor: color }} />
    </View>
  );
}

export function Button({ title, onPress, variant = "primary", icon, loading, disabled, small, style }: {
  title: string; onPress?: () => void; variant?: "primary" | "secondary" | "danger" | "light";
  icon?: IconName; loading?: boolean; disabled?: boolean; small?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const palette = {
    primary: { bg: colors.brand, fg: colors.white, border: colors.brand },
    secondary: { bg: colors.white, fg: colors.ink, border: colors.line },
    danger: { bg: colors.white, fg: colors.danger, border: colors.dangerLine },
    light: { bg: colors.white, fg: colors.brandDark, border: colors.white },
  }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        s.button, small && s.buttonSmall,
        { backgroundColor: palette.bg, borderColor: palette.border, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={palette.fg} /> : (
        <>
          {icon && <Icon name={icon} size={small ? 15 : 17} color={palette.fg} />}
          <Text style={[s.buttonText, small && { fontSize: 13 }, { color: palette.fg }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

export function Field({ label, hint, error, ...props }: TextInputProps & { label: string; hint?: string; error?: string | null }) {
  return (
    <View style={{ marginBottom: 16 }}>
      {!!label && <Text style={s.label}>{label}</Text>}
      <TextInput placeholderTextColor={colors.muted} accessibilityLabel={label || props.placeholder} style={[s.input, error && { borderColor: colors.danger }]} {...props} />
      {error ? <Text style={s.error}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

/** Contraseña con botón para mostrarla u ocultarla. */
export function PasswordField({ label, hint, error, ...props }: TextInputProps & { label: string; hint?: string; error?: string | null }) {
  const [visible, setVisible] = useState(false);
  return (
    <View style={{ marginBottom: 16 }}>
      <Text style={s.label}>{label}</Text>
      <View style={[s.input, { flexDirection: "row", alignItems: "center", paddingVertical: 0, paddingRight: 4 }, error && { borderColor: colors.danger }]}>
        <TextInput
          placeholderTextColor={colors.muted}
          accessibilityLabel={label}
          secureTextEntry={!visible}
          autoCapitalize="none"
          autoCorrect={false}
          style={{ flex: 1, paddingVertical: 13, fontFamily: fonts.body, fontSize: 15, color: colors.ink }}
          {...props}
        />
        <Pressable
          onPress={() => setVisible((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
          hitSlop={8}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name={visible ? "eye-off" : "eye"} size={19} color={colors.muted} />
        </Pressable>
      </View>
      {error ? <Text style={s.error}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

/** Casilla de verificación con su texto (toda la fila responde al toque). */
export function Checkbox({ checked, onChange, children, etiqueta }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; etiqueta?: string }) {
  return (
    <Pressable
      onPress={() => onChange(!checked)}
      accessibilityRole="checkbox"
      accessibilityLabel={etiqueta ?? (typeof children === "string" ? children : undefined)}
      accessibilityState={{ checked }}
      style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", minHeight: 44, paddingVertical: 4 }}
    >
      <View style={{
        width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, marginTop: 1,
        borderColor: checked ? colors.brand : colors.muted, backgroundColor: checked ? colors.brand : colors.white,
        alignItems: "center", justifyContent: "center",
      }}>
        {checked && <Icon name="check" size={14} color={colors.white} />}
      </View>
      {/* flexShrink y no flex: 1. En Android, flex: 1 dentro de una fila sin ancho fijo deja la etiqueta en 0 px:
          el texto se parte letra por letra, la fila crece cientos de píxeles y empuja el resto de la pantalla. */}
      <View style={{ flexShrink: 1 }}>{typeof children === "string" ? <Text style={s.body}>{children}</Text> : children}</View>
    </Pressable>
  );
}

/** Pasos de un formulario largo: «Paso 2 de 4» con barra segmentada. */
export function Stepper({ paso, total, titulo }: { paso: number; total: number; titulo: string }) {
  return (
    <View style={{ marginBottom: 18 }} accessibilityLabel={`Paso ${paso} de ${total}: ${titulo}`}>
      <View style={{ flexDirection: "row", gap: 6, marginBottom: 10 }}>
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={{ flex: 1, height: 4, borderRadius: 999, backgroundColor: i < paso ? colors.brand : colors.track }} />
        ))}
      </View>
      <Text style={s.eyebrow}>Paso {paso} de {total}</Text>
      <Text style={s.h2}>{titulo}</Text>
    </View>
  );
}

export function Chips<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="radio" accessibilityLabel={o.label} accessibilityState={{ selected: active }}
            style={[s.chip, active && { backgroundColor: colors.brand, borderColor: colors.brand }]}>
            <Text style={[s.chipText, active && { color: colors.white }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Stat({ value, label, icon }: { value: string; label: string; icon: IconName }) {
  return (
    <View style={[s.card, { flex: 1, padding: 14, gap: 8 }]}>
      <View style={s.iconTile}><Icon name={icon} size={17} color={colors.brand} /></View>
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontFamily: fonts.display, fontSize: 18, color: colors.ink }}>{value}</Text>
      <Text style={{ fontFamily: fonts.body, fontSize: 11, color: colors.muted, lineHeight: 15 }}>{label}</Text>
    </View>
  );
}

export function Loading() {
  return <View style={{ padding: 40, alignItems: "center" }}><ActivityIndicator color={colors.brand} /></View>;
}

export function Empty({ icon, title, text, action, onAction }: { icon: IconName; title: string; text: string; action?: string; onAction?: () => void }) {
  return (
    <View style={[s.card, { alignItems: "center", padding: 28, borderStyle: "dashed", backgroundColor: "transparent" }]}>
      <View style={s.iconTile}><Icon name={icon} color={colors.brand} /></View>
      <Text style={[s.h3, { marginTop: 14, textAlign: "center" }]}>{title}</Text>
      <Text style={[s.subtitle, { textAlign: "center" }]}>{text}</Text>
      {action && <Button title={action} onPress={onAction} small style={{ marginTop: 16 }} />}
    </View>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={[s.card, { backgroundColor: colors.dangerSoft, borderColor: colors.dangerLine }]}>
      <Text style={{ fontFamily: fonts.bodyMedium, color: colors.danger }}>{message}</Text>
      {onRetry && <Pressable onPress={onRetry}><Text style={[s.textButton, { marginTop: 8, color: colors.danger }]}>Reintentar</Text></Pressable>}
    </View>
  );
}

export const s = StyleSheet.create({
  eyebrow: { fontFamily: fonts.bodyBold, fontSize: 12, color: colors.brand, marginBottom: 4 },
  h1: { fontFamily: fonts.displayHeavy, fontSize: 28, color: colors.ink, letterSpacing: -0.5 },
  h2: { fontFamily: fonts.display, fontSize: 20, color: colors.ink },
  h3: { fontFamily: fonts.display, fontSize: 17, color: colors.ink },
  subtitle: { fontFamily: fonts.body, fontSize: 14, color: colors.muted, marginTop: 6, lineHeight: 21 },
  body: { fontFamily: fonts.body, fontSize: 14, color: colors.ink, lineHeight: 21 },
  small: { fontFamily: fonts.body, fontSize: 12, color: colors.muted },
  strong: { fontFamily: fonts.bodyBold, color: colors.ink },
  textButton: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.brand },
  card: { backgroundColor: colors.white, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.line, padding: 18, ...shadow },
  iconTile: { width: 40, height: 40, borderRadius: 14, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" },
  iconButton: { width: 38, height: 38, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  button: { minHeight: 50, borderRadius: radius.md, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 18 },
  buttonSmall: { minHeight: 38, borderRadius: 12, paddingHorizontal: 14 },
  buttonText: { fontFamily: fonts.bodyBold, fontSize: 15 },
  label: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.ink, marginBottom: 8 },
  input: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 13, fontFamily: fonts.body, fontSize: 15, color: colors.ink },
  hint: { fontFamily: fonts.body, fontSize: 12, color: colors.muted, marginTop: 6 },
  error: { fontFamily: fonts.bodyMedium, fontSize: 12, color: colors.danger, marginTop: 6 },
  chip: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  chipText: { fontFamily: fonts.bodyBold, fontSize: 13, color: colors.muted },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  divider: { height: 1, backgroundColor: colors.line, marginVertical: 16 },
});
