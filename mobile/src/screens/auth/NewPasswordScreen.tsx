import { useState } from "react";
import { Pressable, Text } from "react-native";
import { ApiError } from "../../api/client";
import { Button, PasswordField, s } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { passwordValida } from "../../logic/cuentas";
import { Aviso, AuthLayout } from "./AuthLayout";
import { ReglasPassword } from "./RegisterScreen";

/**
 * Tras entrar con la contraseña temporal que dio la gerencia, nadie sigue sin crear la suya:
 * la API bloquea el resto de rutas hasta entonces.
 */
export function NewPasswordScreen() {
  const { usuario, tieneTemporal, crearPasswordPropia, cerrarSesion } = useAuth();
  const [temporal, setTemporal] = useState("");
  const [nueva, setNueva] = useState("");
  const [confirmar, setConfirmar] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listo = passwordValida(nueva, usuario?.email) && nueva === confirmar && (tieneTemporal || !!temporal);

  const guardar = async () => {
    setGuardando(true);
    setError(null);
    try {
      await crearPasswordPropia(nueva, tieneTemporal ? undefined : temporal);
    } catch (e) {
      setError(e instanceof ApiError ? e.mensajeCampos : (e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <AuthLayout eyebrow="Seguridad de tu cuenta" titulo="Crea tu nueva contraseña"
      subtitulo={`Hola, ${usuario?.nombre.split(" ")[0] ?? ""}. Ingresaste con una contraseña temporal de la gerencia: crea una que solo tú conozcas.`}>
      {!tieneTemporal && (
        <PasswordField label="Contraseña temporal" autoComplete="current-password" value={temporal} onChangeText={setTemporal}
          hint="La que te dio la gerencia por llamada o WhatsApp." />
      )}
      <PasswordField label="Nueva contraseña" autoComplete="new-password" textContentType="newPassword" value={nueva} onChangeText={setNueva} />
      <ReglasPassword password={nueva} email={usuario?.email} />
      <PasswordField label="Confirma la nueva contraseña" autoComplete="new-password" textContentType="newPassword" value={confirmar}
        onChangeText={setConfirmar} error={confirmar && confirmar !== nueva ? "Las contraseñas no coinciden." : null} />
      {error && <Aviso icono="alert-circle" tono="error">{error}</Aviso>}
      <Button title="Guardar y continuar" icon="check" loading={guardando} disabled={!listo} onPress={guardar} />
      <Pressable onPress={cerrarSesion} accessibilityRole="button" style={{ alignItems: "center", marginTop: 16, minHeight: 44, justifyContent: "center" }}>
        <Text style={s.textButton}>Cerrar sesión</Text>
      </Pressable>
    </AuthLayout>
  );
}
