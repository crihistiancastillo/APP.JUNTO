import { useState } from "react";
import { Text, View } from "react-native";
import { api } from "../../api/client";
import { Button, Field, Icon, s } from "../../components/ui";
import { emailValido } from "../../logic/cuentas";
import { colors, fonts } from "../../theme";
import { Aviso, AuthLayout } from "./AuthLayout";

const PASOS = [
  "Envías tu correo desde aquí.",
  "La gerencia confirma que eres tú y te da una contraseña temporal por llamada o WhatsApp a tu celular registrado.",
  "Ingresas con ella y la app te pide crear una nueva.",
];

/** «¿Olvidaste tu contraseña?»: la gerencia atiende la solicitud y entrega una clave temporal. */
export function RecoverScreen({ navigation, route }: any) {
  const [email, setEmail] = useState<string>(route.params?.email ?? "");
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const enviar = async () => {
    setEnviando(true);
    setError(null);
    try {
      const r = await api<{ mensaje: string }>("/auth/recuperar", { body: { email: email.trim().toLowerCase() } });
      setListo(r.mensaje);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  if (listo) {
    return (
      <AuthLayout onBack={() => navigation.goBack()} eyebrow="Solicitud enviada" titulo="Revisa tu celular">
        <View style={{ alignItems: "center", marginBottom: 20 }}>
          <View style={{ width: 64, height: 64, borderRadius: 22, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" }}>
            <Icon name="smartphone" size={28} color={colors.brand} />
          </View>
        </View>
        <Text style={[s.body, { textAlign: "center", marginBottom: 20 }]}>{listo}</Text>
        <Button title="Volver a iniciar sesión" icon="log-in" onPress={() => navigation.navigate("Login")} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout onBack={() => navigation.goBack()} eyebrow="Recupera tu acceso" titulo="¿Olvidaste tu contraseña?"
      subtitulo="Escribe el correo de tu cuenta. Por tu seguridad, la gerencia de la cooperativa verifica cada solicitud.">
      <Field label="Correo electrónico" placeholder="tucorreo@gmail.com" autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
        autoComplete="email" textContentType="emailAddress" value={email} onChangeText={setEmail} onSubmitEditing={() => emailValido(email) && enviar()} />
      {error && <Aviso icono="alert-circle" tono="error">{error}</Aviso>}
      <Button title="Enviar solicitud" icon="send" loading={enviando} disabled={!emailValido(email)} onPress={enviar} />
      <Text style={[s.label, { marginTop: 28 }]}>¿Qué pasa después?</Text>
      {PASOS.map((p, i) => (
        <View key={p} style={{ flexDirection: "row", gap: 12, marginBottom: 12 }}>
          <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" }}>
            <Text style={[s.small, { color: colors.brandDeep, fontFamily: fonts.bodyBold }]}>{i + 1}</Text>
          </View>
          <Text style={[s.body, { flex: 1, fontSize: 13, lineHeight: 19 }]}>{p}</Text>
        </View>
      ))}
    </AuthLayout>
  );
}
