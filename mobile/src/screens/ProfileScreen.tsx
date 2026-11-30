import { useNavigation } from "@react-navigation/native";
import { Platform, Share, Text, View } from "react-native";
import { Alert } from "../platform";
import { useState } from "react";
import { api, descargarDeApi, useApi } from "../api/client";
import { CooperativeAccount } from "../components/CooperativeAccount";
import { Button, Card, Chips, Field, Icon, Loading, PageTitle, Pill, s, Screen } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { colors, fonts } from "../theme";

type TipoArco = "ACCESO" | "RECTIFICACION" | "CANCELACION" | "OPOSICION";
type SolicitudArco = { id: string; tipo: TipoArco; detalle: string | null; estado: string; fecha: string; respuesta: string | null };
const TEXTO_ARCO: Record<TipoArco, string> = {
  ACCESO: "Quiero saber qué datos tienen de mí y para qué los usan.",
  RECTIFICACION: "Quiero corregir un dato mío que está mal.",
  CANCELACION: "Quiero que borren mis datos de contacto y cierren mi cuenta.",
  OPOSICION: "No quiero que usen mis datos para una finalidad (por ejemplo, validar el modelo).",
};

/** Ley N.º 29733: derechos de acceso, rectificación, cancelación y oposición (ARCO), desde la propia app. */
function MisDatos() {
  const solicitudes = useApi<SolicitudArco[]>("/me/solicitudes-arco");
  const [tipo, setTipo] = useState<TipoArco>("ACCESO");
  const [detalle, setDetalle] = useState("");
  const [enviando, setEnviando] = useState(false);

  const descargar = async () => {
    try {
      if (Platform.OS === "web") {
        await descargarDeApi("/me/datos", "mis-datos-junto.json");
      } else {
        const datos = await api("/me/datos");
        await Share.share({ title: "Mis datos en Junto", message: JSON.stringify(datos, null, 2) });
      }
    } catch (e) {
      Alert.alert("No se pudo obtener tus datos", (e as Error).message);
    }
  };

  const enviar = async () => {
    setEnviando(true);
    try {
      await api("/me/solicitudes-arco", { body: { tipo, detalle: detalle.trim() || undefined } });
      setDetalle("");
      solicitudes.reload();
      Alert.alert("Solicitud enviada", "La gerencia la responde dentro del plazo de la Ley N.º 29733 y te avisa por la app.");
    } catch (e) {
      Alert.alert("No se pudo enviar", (e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Card style={{ marginTop: 16 }}>
      <Text style={s.h3}>Tus derechos sobre tus datos</Text>
      <Text style={[s.small, { marginTop: 4, marginBottom: 12 }]}>Acceso, rectificación, cancelación y oposición (Ley N.º 29733).</Text>
      <Button title="Descargar todos mis datos" icon="download" small variant="secondary" style={{ alignSelf: "flex-start" }} onPress={descargar} />
      <View style={s.divider} />
      <Text style={s.label}>Hacer una solicitud</Text>
      <Chips<TipoArco> value={tipo} onChange={setTipo} options={[
        { value: "ACCESO", label: "Acceso" }, { value: "RECTIFICACION", label: "Rectificación" },
        { value: "CANCELACION", label: "Cancelación" }, { value: "OPOSICION", label: "Oposición" }]} />
      <Text style={[s.small, { marginTop: 8, marginBottom: 8 }]}>{TEXTO_ARCO[tipo]}</Text>
      <Field label="Detalle (opcional)" value={detalle} onChangeText={setDetalle} multiline maxLength={1000} />
      <Button title="Enviar solicitud" small style={{ alignSelf: "flex-start" }} loading={enviando} onPress={enviar} />
      {solicitudes.data?.map((x) => (
        <View key={x.id} style={[s.row, { paddingTop: 10 }]}>
          <Text style={[s.small, { flex: 1 }]}>{x.tipo.toLowerCase()} · {new Date(x.fecha).toLocaleDateString("es-PE")}{x.respuesta ? ` · ${x.respuesta}` : ""}</Text>
          <Pill tone={x.estado === "PENDIENTE" ? "amber" : x.estado === "ATENDIDA" ? "green" : "neutral"}>{x.estado.toLowerCase()}</Pill>
        </View>
      ))}
    </Card>
  );
}

type Perfil = {
  nombre: string; email: string; telefono: string; rol: string; ruc: string | null; razon_social: string | null;
  nombre_comercial: string | null; tipo_negocio: string | null; es_mype: boolean | null; direccion: string | null;
  zona: string | null; direccion_almacen: string | null; es_directiva?: boolean;
};
type Consentimiento = { id: string; finalidad: string; version_politica: string; fecha_aceptacion: string; revocado: boolean };

/**
 * Lo que cada persona puede cambiar por sí misma; el resto de los datos los gestiona el administrador.
 * Socios: solo el teléfono (si olvidan la contraseña, la recuperan desde el inicio de sesión).
 * Gerencia: teléfono y contraseña.
 */
function CambiosPersonales({ telefono, onGuardado, conPassword }: { telefono: string; onGuardado: () => void; conPassword: boolean }) {
  const { actualizarToken } = useAuth();
  const [tel, setTel] = useState(telefono);
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const ejecutar = async (fn: () => Promise<void>, ok: string) => {
    setOcupado(true);
    setError(null);
    try {
      await fn();
      Alert.alert("Listo", ok);
    } catch (e) {
      // Si la API dice qué campo falló (p. ej. «Escribe un celular de 9 dígitos…»), se muestra eso.
      const detalle = Object.values((e as { detalles?: Record<string, string[]> }).detalles ?? {})[0]?.[0];
      setError(detalle ?? (e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Card style={{ marginTop: 16 }}>
      <Text style={s.h3}>{conPassword ? "Tus datos" : "Teléfono de contacto"}</Text>
      <Text style={[s.small, { marginTop: 4, marginBottom: 14 }]}>
        {conPassword ? "Para cambiar tu correo, contacta a otro administrador." : "Lo usamos para avisarte de tus compras y entregas. Para cambiar tu correo, nombre comercial o zona, contacta a la gerencia."}
      </Text>
      <Field label="Teléfono" value={tel} onChangeText={setTel} keyboardType="phone-pad" autoComplete="tel" />
      {!conPassword && error && <Text style={[s.error, { marginBottom: 10 }]}>{error}</Text>}
      <Button title="Guardar teléfono" small variant="secondary" style={{ alignSelf: "flex-start" }} disabled={ocupado || tel === telefono || tel.length < 6}
        onPress={() => ejecutar(async () => { await api("/me", { method: "PATCH", body: { telefono: tel } }); onGuardado(); }, "Actualizamos tu teléfono.")} />
      {conPassword && (
        <>
          <View style={s.divider} />
          <Field label="Contraseña actual" secureTextEntry autoComplete="current-password" value={actual} onChangeText={setActual} />
          <Field label="Contraseña nueva" hint="Al menos 8 caracteres, con letras y números." secureTextEntry autoComplete="new-password" value={nueva} onChangeText={setNueva} />
          {error && <Text style={[s.error, { marginBottom: 10 }]}>{error}</Text>}
          <Button title="Cambiar contraseña" small variant="secondary" style={{ alignSelf: "flex-start" }} disabled={ocupado || !actual || nueva.length < 8}
            onPress={() => ejecutar(async () => {
              const { token } = await api<{ token: string }>("/me/password", { body: { actual, nueva } });
              await actualizarToken(token);
              setActual(""); setNueva("");
            }, "Cambiamos tu contraseña y cerramos tus otras sesiones.")} />
        </>
      )}
    </Card>
  );
}

export function ProfileScreen() {
  const nav = useNavigation<any>();
  const { cerrarSesion } = useAuth();
  const perfil = useApi<Perfil>("/me");
  const consent = useApi<Consentimiento[]>("/me/consentimientos");
  const p = perfil.data;

  const revocar = (c: Consentimiento) => Alert.alert(
    "¿Revocar consentimiento?",
    "Dejaremos de usar tus datos para esta finalidad. Sin él no podrás participar en compras colectivas.",
    [{ text: "Cancelar", style: "cancel" },
     { text: "Revocar", style: "destructive", onPress: async () => { await api(`/me/consentimientos/${c.id}/revocar`, { method: "POST" }); consent.reload(); } }],
  );

  if (!p) return <Screen><Loading /></Screen>;
  const negocio = p.nombre_comercial ?? p.razon_social ?? p.nombre;
  const datos: [string, string | null][] = [
    ["RUC", p.ruc], ["Razón social", p.razon_social], ["Teléfono", p.telefono],
    ["Dirección", p.direccion ?? p.direccion_almacen], ["Zona", p.zona],
    ["Tipo", p.tipo_negocio === "PUESTO_MERCADO" ? "Puesto de mercado" : p.tipo_negocio === "BODEGA" ? "Bodega" : null],
  ];

  return (
    <Screen onRefresh={perfil.reload} refreshing={perfil.loading}>
      <PageTitle eyebrow={p.rol === "MAYORISTA" ? "Cuenta comercial" : p.rol === "ADMINISTRADOR" ? "Gerencia" : "Socio de la cooperativa"}
        title={p.rol === "MAYORISTA" ? "Mi empresa" : p.rol === "ADMINISTRADOR" ? "Mi cuenta" : "Mi negocio"} />
      <Card>
        <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
          <View style={{ width: 60, height: 60, borderRadius: 20, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 20, color: colors.brand }}>{negocio.split(" ").map((w) => w[0]).join("").slice(0, 2)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.h3}>{negocio}</Text>
            <Text style={s.small}>{p.nombre} · {p.email}</Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          {p.es_directiva && <Pill tone="amber">Directiva de la zona</Pill>}
          {p.es_mype && <Pill>Registrada como MYPE</Pill>}
        </View>
        <View style={s.divider} />
        {datos.filter(([, v]) => v).map(([k, v]) => (
          <View key={k} style={[s.row, { paddingVertical: 8 }]}>
            <Text style={s.small}>{k}</Text>
            <Text style={[s.body, { flexShrink: 1, textAlign: "right", marginLeft: 16 }]}>{v}</Text>
          </View>
        ))}
      </Card>

      {p.rol === "COMERCIANTE" && <CooperativeAccount />}

      {p.rol === "COMERCIANTE" && (
        <Card style={{ marginTop: 16 }} onPress={() => nav.navigate("ComprasCuaderno")}>
          <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
            <View style={s.iconTile}><Icon name="book-open" color={colors.brand} /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.strong}>Compras de mi cuaderno</Text>
              <Text style={s.small}>Registra tus compras reales para comprobar si el modelo acierta en tu puesto.</Text>
            </View>
            <Icon name="chevron-right" color={colors.muted} />
          </View>
        </Card>
      )}

      {/* El mayorista no gestiona aquí sus datos: los mantiene la gerencia de la cooperativa. */}
      {p.rol !== "MAYORISTA" && (
        <CambiosPersonales key={p.telefono ?? ""} telefono={p.telefono ?? ""} onGuardado={perfil.reload} conPassword={p.rol === "ADMINISTRADOR"} />
      )}

      <Text style={[s.h3, { marginTop: 24, marginBottom: 6 }]}>Privacidad de tus datos</Text>
      <Text style={[s.small, { marginBottom: 12 }]}>Ley N.º 29733: puedes revisar y revocar los permisos que nos diste.</Text>
      {consent.data?.map((c) => (
        <Card key={c.id} style={{ marginBottom: 10 }}>
          <Text style={s.strong}>{c.finalidad}</Text>
          <Text style={s.small}>Política {c.version_politica} · aceptada el {new Date(c.fecha_aceptacion).toLocaleDateString("es-PE")}</Text>
          {c.revocado ? <View style={{ marginTop: 10 }}><Pill tone="neutral">Revocado</Pill></View>
            : <Button title="Revocar" variant="danger" small style={{ marginTop: 12, alignSelf: "flex-start" }} onPress={() => revocar(c)} />}
        </Card>
      ))}

      {p.rol !== "ADMINISTRADOR" && <MisDatos />}

      <Button title="Cerrar sesión" icon="log-out" variant="secondary" style={{ marginTop: 24 }} onPress={cerrarSesion} />
    </Screen>
  );
}
