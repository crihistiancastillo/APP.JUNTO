import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { api, ApiError, useApi } from "../../api/client";
import type { ZonaRegistro } from "../../api/types";
import { Button, Card, Checkbox, Chips, Field, Icon, Loading, PasswordField, s, Stepper, type IconName } from "../../components/ui";
import { emailValido, fuerzaPassword, normalizarCelular, passwordValida, reglasPassword, rucValido } from "../../logic/cuentas";
import { colors, fonts } from "../../theme";
import { Aviso, AuthLayout } from "./AuthLayout";

type Rol = "COMERCIANTE" | "MAYORISTA";
type Regimen = "NRUS" | "RER" | "RMT" | "GENERAL";

const ROLES: { valor: Rol; icono: IconName; titulo: string; texto: string }[] = [
  { valor: "COMERCIANTE", icono: "shopping-bag", titulo: "Socio comerciante",
    texto: "Tienes un puesto o una bodega y quieres comprar en grupo a precio de mayorista." },
  { valor: "MAYORISTA", icono: "truck", titulo: "Mayorista o proveedor",
    texto: "Tu empresa vende al por mayor y quiere atender los pedidos consolidados de la cooperativa." },
];

const REGIMENES: { value: Regimen; label: string }[] = [
  { value: "NRUS", label: "Nuevo RUS" }, { value: "RER", label: "RER" }, { value: "RMT", label: "Régimen MYPE" }, { value: "GENERAL", label: "General" },
];
const AYUDA_REGIMEN: Record<Regimen, string> = {
  NRUS: "Recibirás boleta de la cooperativa. El Nuevo RUS tiene un tope de compras mensuales.",
  RER: "Recibirás factura: podrás usar el IGV como crédito fiscal.",
  RMT: "Recibirás factura: podrás usar el IGV como crédito fiscal.",
  GENERAL: "Recibirás factura: podrás usar el IGV como crédito fiscal.",
};

const TITULOS = ["¿Cómo participarás?", "Tus datos de contacto", "Datos de tu negocio", "Revisa y confirma"];

function Fuerza({ password }: { password: string }) {
  const nivel = fuerzaPassword(password);
  const etiqueta = ["", "Débil", "Aceptable", "Fuerte"][nivel];
  const color = [colors.track, colors.danger, colors.amber, colors.brand][nivel];
  if (!password) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: -8, marginBottom: 10 }}>
      <View style={{ flex: 1, flexDirection: "row", gap: 4 }}>
        {[1, 2, 3].map((i) => <View key={i} style={{ flex: 1, height: 4, borderRadius: 999, backgroundColor: i <= nivel ? color : colors.track }} />)}
      </View>
      <Text style={[s.small, { color, fontFamily: fonts.bodyBold }]}>{etiqueta}</Text>
    </View>
  );
}

export function ReglasPassword({ password, email }: { password: string; email?: string }) {
  return (
    <View style={{ gap: 4, marginTop: -6, marginBottom: 16 }}>
      {reglasPassword(password, email).map((r) => (
        <View key={r.texto} style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
          <Icon name={r.ok ? "check-circle" : "circle"} size={14} color={r.ok ? colors.brand : colors.muted} />
          <Text style={[s.small, r.ok && { color: colors.brandDeep }]}>{r.texto}</Text>
        </View>
      ))}
    </View>
  );
}

function Resumen({ filas, onEditar }: { filas: [string, string][]; onEditar: () => void }) {
  return (
    <Card style={{ marginBottom: 14, padding: 16 }}>
      {filas.map(([k, v]) => (
        <View key={k} style={{ flexDirection: "row", justifyContent: "space-between", gap: 12, paddingVertical: 5 }}>
          <Text style={s.small}>{k}</Text>
          <Text style={[s.body, { fontSize: 13, flexShrink: 1, textAlign: "right", fontFamily: fonts.bodyMedium }]}>{v}</Text>
        </View>
      ))}
      <Pressable onPress={onEditar} accessibilityRole="button" hitSlop={8} style={{ alignSelf: "flex-start", marginTop: 8, minHeight: 32, justifyContent: "center" }}>
        <Text style={s.textButton}>Editar</Text>
      </Pressable>
    </Card>
  );
}

export function RegisterScreen({ navigation }: any) {
  const [paso, setPaso] = useState(1);
  const [intento, setIntento] = useState(0); // paso en el que se pulsó Continuar con errores
  const [rol, setRol] = useState<Rol | null>(null);
  const [nombre, setNombre] = useState("");
  const [email, setEmail] = useState("");
  const [telefono, setTelefono] = useState("");
  const [password, setPassword] = useState("");
  const [confirmar, setConfirmar] = useState("");
  const [ruc, setRuc] = useState("");
  const [razon, setRazon] = useState("");
  const [comercial, setComercial] = useState("");
  const [tipo, setTipo] = useState<"PUESTO_MERCADO" | "BODEGA">("PUESTO_MERCADO");
  const [zona, setZona] = useState<string>("");
  const [direccion, setDireccion] = useState("");
  const [regimen, setRegimen] = useState<Regimen>("NRUS");
  const [categoria, setCategoria] = useState<"1" | "2">("1");
  const [acepta, setAcepta] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const zonas = useApi<ZonaRegistro[]>(rol === "COMERCIANTE" ? "/registro/zonas" : null);

  const socio = rol === "COMERCIANTE";
  const ver = (n: number) => intento >= n; // muestra errores del paso n solo tras intentar avanzar

  const e2 = {
    nombre: nombre.trim().split(/\s+/).length < 2 || nombre.trim().length < 5 ? "Escribe tu nombre y apellido." : null,
    email: !emailValido(email) ? "Escribe un correo válido, por ejemplo tunombre@gmail.com." : null,
    telefono: !normalizarCelular(telefono) ? "Escribe un celular de 9 dígitos que empiece en 9." : null,
    password: !passwordValida(password, email) ? "La contraseña no cumple las reglas." : null,
    confirmar: confirmar !== password ? "Las contraseñas no coinciden." : null,
  };
  const e3 = {
    ruc: !rucValido(ruc) ? "RUC inválido: revisa los 11 dígitos." : !socio && !/^(10|20)/.test(ruc) ? "El RUC debe empezar en 10 o 20." : null,
    razon: razon.trim().length < 2 ? "Escribe la razón social como figura en SUNAT." : null,
    comercial: socio && comercial.trim().length < 2 ? "Escribe el nombre de tu puesto o bodega." : null,
    zona: socio && !zona ? "Elige tu sector." : null,
    direccion: direccion.trim().length < 5 ? (socio ? "Indica tu puesto o dirección." : "Indica la dirección del almacén.") : null,
  };
  const valido = [
    !!rol,
    Object.values(e2).every((e) => !e),
    Object.values(e3).every((e) => !e),
    acepta,
  ];

  const continuar = () => {
    if (!valido[paso - 1]) return setIntento(paso);
    setPaso(paso + 1);
  };
  const atras = () => (paso === 1 ? navigation.goBack() : setPaso(paso - 1));

  const enviar = async () => {
    if (!acepta) return setIntento(4);
    setEnviando(true);
    setError(null);
    try {
      const base = { nombre: nombre.trim(), email: email.trim().toLowerCase(), telefono, password, acepta_politica_datos: true, ruc, razon_social: razon.trim() };
      const cuerpo = socio
        ? { ...base, rol, nombre_comercial: comercial.trim(), tipo_negocio: tipo, zona_id: zona, direccion: direccion.trim(),
            regimen_tributario: regimen, ...(regimen === "NRUS" ? { categoria_nrus: Number(categoria) } : {}) }
        : { ...base, rol, direccion_almacen: direccion.trim() };
      await api("/auth/registro-cuenta", { body: cuerpo });
      navigation.reset({ index: 1, routes: [{ name: "Login" }, { name: "EnRevision", params: { email: base.email, recien: true } }] });
    } catch (e) {
      setError(e instanceof ApiError ? e.mensajeCampos : (e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const nombreZona = zonas.data?.find((z) => z.id === zona)?.nombre ?? "";

  return (
    <AuthLayout onBack={atras} eyebrow="Crear cuenta" titulo="Únete a la cooperativa"
      subtitulo={paso === 1 ? "Toma unos 3 minutos. Ten a la mano tu RUC." : undefined}>
      <Stepper paso={paso} total={4} titulo={TITULOS[paso - 1]} />

      {paso === 1 && (
        <>
          {ROLES.map((r) => {
            const activo = rol === r.valor;
            return (
              <Pressable key={r.valor} onPress={() => setRol(r.valor)} accessibilityRole="radio" accessibilityState={{ selected: activo }}
                style={[s.card, { flexDirection: "row", gap: 14, alignItems: "flex-start", marginBottom: 12, padding: 16 },
                  activo && { borderColor: colors.brand, borderWidth: 2, backgroundColor: colors.brandTint }]}>
                <View style={s.iconTile}><Icon name={r.icono} size={19} color={colors.brand} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.h3}>{r.titulo}</Text>
                  <Text style={[s.small, { fontSize: 13, lineHeight: 19, marginTop: 3 }]}>{r.texto}</Text>
                </View>
                <Icon name={activo ? "check-circle" : "circle"} size={20} color={activo ? colors.brand : colors.line} />
              </Pressable>
            );
          })}
          <Aviso icono="info">La directiva y la gerencia no se eligen aquí: la cooperativa las asigna a socios ya registrados.</Aviso>
          {ver(1) && !rol && <Text style={[s.error, { marginTop: -8, marginBottom: 12 }]}>Elige una opción para continuar.</Text>}
        </>
      )}

      {paso === 2 && (
        <>
          <Field label="Nombre y apellidos" placeholder="Ej.: María Quispe Ramos" autoCapitalize="words" autoComplete="name" textContentType="name"
            value={nombre} onChangeText={setNombre} error={ver(2) ? e2.nombre : null} />
          <Field label="Correo electrónico" placeholder="tucorreo@gmail.com" autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
            autoComplete="email" textContentType="emailAddress" value={email} onChangeText={setEmail} error={ver(2) ? e2.email : null}
            hint="Será tu usuario para ingresar." />
          <Field label="Celular" placeholder="987 654 321" keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={15}
            value={telefono} onChangeText={setTelefono} error={ver(2) ? e2.telefono : null}
            hint="La gerencia te llamará a este número para validar tu cuenta." />
          <PasswordField label="Contraseña" autoComplete="new-password" textContentType="newPassword" value={password} onChangeText={setPassword}
            error={ver(2) ? e2.password : null} />
          <Fuerza password={password} />
          <ReglasPassword password={password} email={email} />
          <PasswordField label="Confirma tu contraseña" autoComplete="new-password" textContentType="newPassword" value={confirmar}
            onChangeText={setConfirmar} error={(ver(2) || confirmar.length >= password.length) && confirmar ? e2.confirmar : ver(2) && !confirmar ? "Repite la contraseña." : null} />
        </>
      )}

      {paso === 3 && (
        <>
          <Field label="RUC" placeholder="11 dígitos" keyboardType="number-pad" maxLength={11} value={ruc}
            onChangeText={(t) => setRuc(t.replace(/\D/g, ""))}
            error={(ver(3) || ruc.length === 11) ? e3.ruc : null}
            hint={ruc.length === 11 && !e3.ruc ? "RUC válido." : socio ? "Persona natural con negocio (10…) o empresa (20…)." : "El RUC de tu empresa."} />
          <Field label="Razón social" placeholder={socio ? "Como figura en SUNAT" : "Ej.: Distribuidora Andina S.A.C."}
            value={razon} onChangeText={setRazon} error={ver(3) ? e3.razon : null} />
          {socio ? (
            <>
              <Field label="Nombre comercial" placeholder="Ej.: Abarrotes Rosita" value={comercial} onChangeText={setComercial} error={ver(3) ? e3.comercial : null} />
              <Text style={s.label}>Tipo de negocio</Text>
              <Chips options={[{ value: "PUESTO_MERCADO", label: "Puesto de mercado" }, { value: "BODEGA", label: "Bodega" }]} value={tipo} onChange={setTipo} />
              <Text style={[s.label, { marginTop: 18 }]}>Sector del mercado</Text>
              {zonas.loading ? <Loading /> : zonas.error ? <Aviso icono="wifi-off" tono="error">{zonas.error}</Aviso> : (
                <Chips options={(zonas.data ?? []).map((z) => ({ value: z.id, label: z.nombre.replace(/^Mercado Unicachi · /, "") }))} value={zona} onChange={setZona} />
              )}
              {ver(3) && e3.zona && <Text style={s.error}>{e3.zona}</Text>}
              <View style={{ height: 18 }} />
              <Field label="Puesto o dirección" placeholder="Ej.: Mercado Unicachi, puesto 140" value={direccion} onChangeText={setDireccion}
                error={ver(3) ? e3.direccion : null} />
              <Text style={s.label}>Régimen tributario</Text>
              <Chips options={REGIMENES} value={regimen} onChange={setRegimen} />
              <Text style={[s.hint, { marginBottom: 12 }]}>{AYUDA_REGIMEN[regimen]}</Text>
              {regimen === "NRUS" && (
                <>
                  <Text style={s.label}>Categoría del Nuevo RUS</Text>
                  <Chips options={[{ value: "1", label: "Cat. 1 · hasta S/ 5 000 al mes" }, { value: "2", label: "Cat. 2 · hasta S/ 8 000" }]} value={categoria} onChange={setCategoria} />
                </>
              )}
            </>
          ) : (
            <Field label="Dirección del almacén" placeholder="Ej.: Av. Industrial 450, Ate" value={direccion} onChangeText={setDireccion}
              error={ver(3) ? e3.direccion : null} hint="Desde aquí despacharás los pedidos de la cooperativa." />
          )}
        </>
      )}

      {paso === 4 && (
        <>
          <Resumen onEditar={() => setPaso(2)} filas={[
            ["Perfil", socio ? "Socio comerciante" : "Mayorista"], ["Nombre", nombre.trim()], ["Correo", email.trim().toLowerCase()],
            ["Celular", normalizarCelular(telefono) ?? telefono],
          ]} />
          <Resumen onEditar={() => setPaso(3)} filas={socio ? [
            ["RUC", ruc], ["Razón social", razon.trim()], ["Negocio", comercial.trim()], ["Sector", nombreZona],
            ["Régimen", REGIMENES.find((r) => r.value === regimen)!.label + (regimen === "NRUS" ? ` · cat. ${categoria}` : "")],
          ] : [["RUC", ruc], ["Razón social", razon.trim()], ["Almacén", direccion.trim()]]} />
          <Checkbox checked={acepta} onChange={setAcepta} etiqueta="Acepto el tratamiento de mis datos según la Ley N.º 29733">
            <Text style={[s.body, { fontSize: 13, lineHeight: 19 }]}>
              Acepto que la cooperativa trate mis datos para gestionar compras colectivas, pagos y avisos, según la{" "}
              <Text style={{ fontFamily: fonts.bodyBold }}>Ley N.º 29733 de Protección de Datos Personales</Text>. Puedo revocarlo desde mi cuenta.
            </Text>
          </Checkbox>
          {ver(4) && !acepta && <Text style={s.error}>Debes aceptar para crear tu cuenta.</Text>}
          <View style={{ height: 12 }} />
          <Aviso icono="clock">Tu cuenta quedará en revisión mientras la gerencia valida tu RUC (máximo 2 días hábiles).</Aviso>
          {error && <Aviso icono="alert-circle" tono="error">{error}</Aviso>}
        </>
      )}

      <View style={{ marginTop: 8 }}>
        {paso < 4
          ? <Button title="Continuar" icon="arrow-right" onPress={continuar} />
          : <Button title="Crear mi cuenta" icon="check" loading={enviando} onPress={enviar} />}
      </View>
      {paso === 1 && (
        <Pressable onPress={() => navigation.navigate("Login")} accessibilityRole="link" style={{ alignItems: "center", marginTop: 16, minHeight: 44, justifyContent: "center" }}>
          <Text style={s.small}>¿Ya tienes cuenta? <Text style={s.textButton}>Inicia sesión</Text></Text>
        </Pressable>
      )}
    </AuthLayout>
  );
}
