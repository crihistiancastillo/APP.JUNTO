import { useState } from "react";
import { Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError, useApi } from "../../api/client";
import type { Cooperativa } from "../../api/types";
import { Button, Card, Checkbox, Field, Icon, PasswordField, s } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { emailValido } from "../../logic/cuentas";
import { esPanelWeb, useEscritorio } from "../../platform";
import { colors, fonts } from "../../theme";
import { Aviso, Logo, PieSeguridad } from "./AuthLayout";
import { FOTO_MERCADO } from "./WelcomeScreen";

// «Web» aquí es el panel en un ordenador; en el navegador del celular la pantalla se comporta como la app.
const esWeb = esPanelWeb;
/** Enlaces de descarga de la app y del panel web (se configuran al publicar). */
const URL_ANDROID = process.env.EXPO_PUBLIC_URL_ANDROID;
const URL_IOS = process.env.EXPO_PUBLIC_URL_IOS;
const URL_PANEL = process.env.EXPO_PUBLIC_URL_PANEL;

/** La cuenta se usa en otra plataforma: socios y mayoristas en la app; la gerencia en el navegador. */
function OtraPlataforma({ mensaje }: { mensaje: string }) {
  return (
    <Card style={{ backgroundColor: colors.amberSoft, borderColor: colors.amberSoft, marginBottom: 16 }}>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "center", marginBottom: 6 }}>
        <Icon name={esWeb ? "smartphone" : "monitor"} color={colors.amber} />
        <Text style={s.h3}>{esWeb ? "Usa la app Junto" : "Abre el panel en el navegador"}</Text>
      </View>
      <Text style={[s.small, { color: colors.ink, lineHeight: 18 }]}>{mensaje}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        {esWeb && URL_ANDROID && <Button title="Descargar para Android" icon="download" small onPress={() => Linking.openURL(URL_ANDROID)} />}
        {esWeb && URL_IOS && <Button title="Descargar para iPhone" icon="download" small variant="secondary" onPress={() => Linking.openURL(URL_IOS)} />}
        {!esWeb && URL_PANEL && <Button title="Abrir el panel" icon="external-link" small onPress={() => Linking.openURL(URL_PANEL)} />}
      </View>
      {esWeb && !URL_ANDROID && !URL_IOS && <Text style={[s.small, { marginTop: 8 }]}>Abre esta misma dirección desde el navegador de tu celular.</Text>}
    </Card>
  );
}

function Portada({ panel }: { panel: boolean }) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.brandDark }}>
      <Image source={{ uri: FOTO_MERCADO }} style={[StyleSheet.absoluteFill, { opacity: 0.3 }]} />
      <SafeAreaView edges={["top"]} style={{ flex: 1, padding: 56, justifyContent: "space-between" }}>
        <Logo light />
        <View>
          <Text style={{ fontFamily: fonts.bodyBold, fontSize: 13, color: colors.amberAccent, letterSpacing: 0.6, marginBottom: 10 }}>
            {panel ? "PANEL DE GERENCIA" : "MERCADO UNICACHI · COMAS"}
          </Text>
          <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 44, lineHeight: 50, color: colors.white, maxWidth: 560 }}>
            {panel ? "Gestiona la cooperativa: socios, ventas y reglas." : "La fuerza de comprar juntos."}
          </Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

export function LoginScreen({ navigation }: any) {
  const { iniciarSesion, correoRecordado } = useAuth();
  const escritorio = useEscritorio();
  const [email, setEmail] = useState(correoRecordado ?? "");
  const [password, setPassword] = useState("");
  const [recordar, setRecordar] = useState(!!correoRecordado);
  const [error, setError] = useState<string | null>(null);
  const [suspendida, setSuspendida] = useState<string | null>(null);
  const [plataforma, setPlataforma] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const coop = useApi<Cooperativa>("/cooperativa");
  // En modo estricto el navegador es solo para el panel de la gerencia: ahí no se crean cuentas.
  const panel = esWeb && coop.data?.acceso_por_plataforma !== "libre";
  const correoMal = email.length > 3 && !emailValido(email);

  const ingresar = async () => {
    if (!emailValido(email) || !password) return;
    setCargando(true);
    setError(null);
    setSuspendida(null);
    setPlataforma(null);
    try {
      await iniciarSesion(email, password, recordar);
    } catch (e) {
      if (e instanceof ApiError && e.codigo === "PLATAFORMA") setPlataforma(e.message);
      else if (e instanceof ApiError && e.codigo === "EN_REVISION") navigation.navigate("EnRevision", { email: email.trim().toLowerCase() });
      else if (e instanceof ApiError && e.codigo === "SUSPENDIDA") setSuspendida(e.message);
      else setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  };

  const formulario = (
    <>
      {plataforma && <OtraPlataforma mensaje={plataforma} />}
      {suspendida && <Aviso icono="slash" tono="error">{suspendida}</Aviso>}
      <Field label="Correo electrónico" placeholder="tucorreo@gmail.com" autoCapitalize="none" autoCorrect={false}
        autoComplete="email" textContentType="emailAddress" keyboardType="email-address" returnKeyType="next"
        value={email} onChangeText={setEmail} error={correoMal ? "Revisa el correo: falta algo como @gmail.com." : null} />
      <PasswordField label="Contraseña" autoComplete="current-password" textContentType="password" returnKeyType="go"
        value={password} onChangeText={setPassword} onSubmitEditing={ingresar} error={error} />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: -6, marginBottom: 18 }}>
        <View style={{ flex: 1 }}>
          <Checkbox checked={recordar} onChange={setRecordar} etiqueta="Recordar mi correo"><Text style={[s.body, { fontSize: 13 }]}>Recordar mi correo</Text></Checkbox>
        </View>
        <Pressable onPress={() => navigation.navigate("Recuperar", { email: emailValido(email) ? email.trim() : "" })}
          accessibilityRole="link" accessibilityLabel="¿Olvidaste tu contraseña?" hitSlop={10} style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={s.textButton}>¿Olvidaste tu contraseña?</Text>
        </Pressable>
      </View>
      <Button title="Iniciar sesión" icon="log-in" loading={cargando} disabled={!emailValido(email) || !password} onPress={ingresar} />
      {!panel && (
        <>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 22 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
            <Text style={s.small}>¿Eres nuevo en Junto?</Text>
            <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
          </View>
          <Button title="Crear una cuenta" variant="secondary" icon="user-plus" onPress={() => navigation.navigate("Registro")} />
        </>
      )}
    </>
  );

  if (escritorio) {
    return (
      <View style={{ flex: 1, flexDirection: "row", backgroundColor: colors.canvas }}>
        <Portada panel={panel} />
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 40 }}>
          <View style={{ width: "100%", maxWidth: 420 }}>
            <Text style={s.eyebrow}>{panel ? "Panel de administración" : "Cooperativa Junto"}</Text>
            <Text style={s.h1}>{panel ? "Ingresa al panel" : "Inicia sesión"}</Text>
            <Text style={[s.subtitle, { marginBottom: 24 }]}>{panel
              ? "Solo para la gerencia de la cooperativa. Socios y mayoristas usan la app Junto en el celular."
              : "Socios y mayoristas de la cooperativa."}</Text>
            {formulario}
            <PieSeguridad />
          </View>
        </View>
      </View>
    );
  }
  // En el celular: el diseño de la app, con la foto del mercado arriba y el formulario en una hoja redondeada.
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: colors.canvas }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
          <View style={{ height: 270, backgroundColor: colors.brandDark }}>
            <Image source={{ uri: FOTO_MERCADO }} style={[StyleSheet.absoluteFill, { opacity: 0.32 }]} accessibilityIgnoresInvertColors />
            <SafeAreaView edges={["top"]} style={{ flex: 1, padding: 24, justifyContent: "space-between" }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Logo light />
                {navigation.canGoBack() && (
                  <Pressable onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Volver" hitSlop={8} style={s.iconButton}>
                    <Icon name="chevron-left" size={20} />
                  </Pressable>
                )}
              </View>
              <View style={{ marginBottom: 28 }}>
                <Text style={{ fontFamily: fonts.bodyBold, fontSize: 12, color: colors.amberAccent, letterSpacing: 0.6, marginBottom: 8 }}>
                  {panel ? "PANEL DE GERENCIA" : "BIENVENIDO DE NUEVO"}
                </Text>
                <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 30, lineHeight: 35, color: colors.white }}>
                  {panel ? "Gestiona la cooperativa." : "La fuerza de comprar juntos."}
                </Text>
              </View>
            </SafeAreaView>
          </View>
          <View style={{ flex: 1, padding: 24, marginTop: -24, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.canvas, width: "100%", maxWidth: 480, alignSelf: "center" }}>
            <Text style={s.h1}>{panel ? "Ingresa al panel" : "Inicia sesión"}</Text>
            <Text style={[s.subtitle, { marginBottom: 22 }]}>{panel
              ? "Solo para la gerencia de la cooperativa. Socios y mayoristas usan la app Junto en el celular."
              : "Usa el correo y la contraseña de tu cuenta de socio o de mayorista."}</Text>
            {formulario}
            <PieSeguridad />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
