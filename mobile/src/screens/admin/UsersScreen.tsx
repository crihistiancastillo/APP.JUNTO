import { useEffect, useState } from "react";
import { Linking, Text, View } from "react-native";
import { api, useApi } from "../../api/client";
import { Button, Card, Chips, Empty, ErrorBox, Field, Loading, PageTitle, Pill, s, Screen, SectionHeading } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { Alert, useEscritorio } from "../../platform";
import { colors, fonts } from "../../theme";

type Rol = "COMERCIANTE" | "MAYORISTA" | "ADMINISTRADOR";
type Usuario = {
  id: string; nombre: string; email: string; telefono: string | null; rol: Rol; estado: string; ultimo_acceso: string | null;
  negocio: string | null; ruc: string | null; zona: string | null; zona_id: string | null; es_mype: boolean | null; es_directiva: boolean;
  regimen_tributario: Regimen | null; categoria_nrus: number | null; fecha_registro: string; pide_acceso?: boolean;
};
type Regimen = "NRUS" | "RER" | "RMT" | "GENERAL";
const REGIMENES: { value: Regimen; label: string }[] = [
  { value: "NRUS", label: "Nuevo RUS" }, { value: "RER", label: "RER" }, { value: "RMT", label: "MYPE Tributario" }, { value: "GENERAL", label: "General" },
];
const nombreRegimen = (u: Pick<Usuario, "regimen_tributario" | "categoria_nrus">) =>
  u.regimen_tributario === "NRUS" ? `Nuevo RUS cat. ${u.categoria_nrus ?? 2}` : REGIMENES.find((r) => r.value === u.regimen_tributario)?.label ?? "";

/** Régimen tributario del socio: define el comprobante que recibe y, en el Nuevo RUS, su tope de compras. */
function SelectorRegimen({ regimen, categoria, onCambio }: { regimen: Regimen; categoria: string; onCambio: (r: Regimen, c: string) => void }) {
  return (
    <View style={{ marginBottom: 16, gap: 10 }}>
      <Text style={s.label}>Régimen tributario</Text>
      <Chips value={regimen} onChange={(r) => onCambio(r, categoria)} options={REGIMENES} />
      {regimen === "NRUS" && (
        <Chips value={categoria} onChange={(c) => onCambio(regimen, c)}
          options={[{ value: "1", label: "Categoría 1 (hasta S/ 5,000 al mes)" }, { value: "2", label: "Categoría 2 (hasta S/ 8,000 al mes)" }]} />
      )}
    </View>
  );
}
type Zona = { id: string; nombre: string };
type Registro = { id: string; accion: string; detalle: string | null; fecha: string; admin: string | null; usuario: string | null };
type Temporal = { nombre: string; email: string; telefono?: string | null; password_temporal: string };
type Solicitud = { id: string; fecha: string; usuario_id: string; nombre: string; email: string; telefono: string | null; rol: Rol; negocio: string | null };

const ROLES: Record<Rol, string> = { COMERCIANTE: "Socio", MAYORISTA: "Mayorista", ADMINISTRADOR: "Administrador" };
const ESTADOS: Record<string, { texto: string; tono: "green" | "amber" | "danger" }> = {
  ACTIVA: { texto: "Activa", tono: "green" },
  SUSPENDIDA: { texto: "Suspendida", tono: "danger" },
  PENDIENTE_VERIFICACION: { texto: "Por verificar", tono: "amber" },
};
const ACCIONES: Record<string, string> = {
  CREAR_USUARIO: "Creó la cuenta", EDITAR_USUARIO: "Editó los datos", CUENTA_ACTIVA: "Activó la cuenta",
  CUENTA_SUSPENDIDA: "Suspendió la cuenta", RESTABLECER_PASSWORD: "Restableció la contraseña", ASIGNAR_DIRECTIVA: "Asignó como directiva", QUITAR_DIRECTIVA: "Quitó de la directiva", EXPORTAR_VENTAS: "Exportó las ventas",
  CAMBIAR_REGIMEN: "Cambió el régimen tributario", EDITAR_COOPERATIVA: "Cambió las reglas de la cooperativa",
  APROBAR_CUENTA: "Aprobó la cuenta", RECHAZAR_CUENTA: "Rechazó la solicitud de cuenta", DESCARTAR_SOLICITUD: "Descartó la solicitud de acceso",
};
const fechaCorta = (f: string | null) => (f ? new Date(f).toLocaleDateString("es-PE", { day: "2-digit", month: "short", year: "numeric" }) : "Nunca");

function ContrasenaTemporal({ t, onCerrar }: { t: Temporal; onCerrar: () => void }) {
  return (
    <Card style={{ backgroundColor: colors.amberSoft, borderColor: colors.amberAccent, marginBottom: 14 }}>
      <Text style={s.h3}>Contraseña temporal de {t.nombre}</Text>
      <Text selectable style={{ fontFamily: fonts.displayHeavy, fontSize: 22, color: colors.ink, marginTop: 8 }}>{t.password_temporal}</Text>
      <Text style={[s.small, { marginTop: 8, color: colors.ink, lineHeight: 18 }]}>
        Comunícasela solo a esta persona ({t.email}){t.telefono ? ` por llamada o WhatsApp al ${t.telefono}` : ""}. No volverá a mostrarse:
        al ingresar, la app le pedirá crear una contraseña propia.
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        {t.telefono && <Button title="Abrir WhatsApp" icon="message-circle" small onPress={() => Linking.openURL(enlaceWhatsapp(t.telefono!))} />}
        <Button title="Ya se la comuniqué" small variant="secondary" onPress={onCerrar} />
      </View>
    </Card>
  );
}

/** wa.me sin el mensaje: la clave nunca viaja en la URL. */
const enlaceWhatsapp = (telefono: string) => `https://wa.me/${telefono.replace(/\D/g, "")}`;

/**
 * Bandeja de la gerencia: cuentas nuevas por aprobar (validar el RUC) y personas que
 * olvidaron su contraseña. Es lo primero que ve la gerencia en esta pantalla.
 */
function Bandeja({ pendientes, onTemporal, onCambio }: { pendientes: Usuario[]; onTemporal: (t: Temporal) => void; onCambio: () => void }) {
  const solicitudes = useApi<Solicitud[]>("/admin/solicitudes");
  const [ocupado, setOcupado] = useState<string | null>(null);
  const hacer = async (id: string, fn: () => Promise<unknown>) => {
    setOcupado(id);
    try {
      await fn();
      solicitudes.reload();
      onCambio();
    } catch (e) {
      Alert.alert("No se pudo completar", (e as Error).message);
    } finally {
      setOcupado(null);
    }
  };
  const aprobar = (u: Usuario) => hacer(u.id, () => api(`/admin/usuarios/${u.id}`, { method: "PATCH", body: { estado: "ACTIVA" } }));
  const rechazar = (u: Usuario) => Alert.alert(`¿Rechazar la solicitud de ${u.negocio ?? u.nombre}?`,
    "La cuenta quedará suspendida y no podrá ingresar. Puedes reactivarla después si fue un error.",
    [{ text: "Cancelar", style: "cancel" },
     { text: "Rechazar", style: "destructive", onPress: () => hacer(u.id, () => api(`/admin/usuarios/${u.id}`, { method: "PATCH", body: { estado: "SUSPENDIDA" } })) }]);
  const lista = solicitudes.data ?? [];
  if (!pendientes.length && !lista.length) return null;

  return (
    <Card style={{ marginBottom: 18, borderColor: colors.amberAccent }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 6 }}>
        <View style={[s.iconTile, { backgroundColor: colors.amberSoft }]}><Text style={{ fontFamily: fonts.displayHeavy, color: colors.amber }}>{pendientes.length + lista.length}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={s.h3}>Pendientes de la gerencia</Text>
          <Text style={s.small}>Cuentas nuevas por validar y personas que pidieron recuperar su acceso.</Text>
        </View>
      </View>
      {pendientes.map((u) => (
        <View key={u.id} style={{ paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.track, marginTop: 8 }}>
          <View style={[s.row, { gap: 8, alignItems: "flex-start" }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.strong}>{u.negocio ?? u.nombre}</Text>
              <Text style={s.small}>{ROLES[u.rol]} nuevo · {u.nombre} · {u.email}{u.telefono ? ` · ${u.telefono}` : ""}</Text>
              <Text style={s.small}>RUC {u.ruc}{u.regimen_tributario ? ` · ${nombreRegimen(u)}` : ""}{u.zona ? ` · ${u.zona}` : ""} · solicitó el {fechaCorta(u.fecha_registro)}</Text>
            </View>
            <Pill tone="amber">Cuenta nueva</Pill>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
            <Button title="Consultar RUC en SUNAT" icon="external-link" small variant="secondary" onPress={() => Linking.openURL("https://e-consultaruc.sunat.gob.pe/")} />
            <Button title="Aprobar" icon="check" small loading={ocupado === u.id} onPress={() => aprobar(u)} />
            <Button title="Rechazar" small variant="danger" onPress={() => rechazar(u)} />
          </View>
        </View>
      ))}
      {lista.map((sol) => (
        <View key={sol.id} style={{ paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.track, marginTop: 8 }}>
          <View style={[s.row, { gap: 8, alignItems: "flex-start" }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.strong}>{sol.negocio ?? sol.nombre}</Text>
              <Text style={s.small}>{ROLES[sol.rol]} · {sol.nombre} · {sol.email}{sol.telefono ? ` · ${sol.telefono}` : ""}</Text>
              <Text style={s.small}>Olvidó su contraseña · {fechaCorta(sol.fecha)}. Confirma su identidad antes de darle una clave.</Text>
            </View>
            <Pill tone="neutral">Recuperar acceso</Pill>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
            <Button title="Generar clave temporal" icon="key" small loading={ocupado === sol.id}
              onPress={() => hacer(sol.id, async () => onTemporal(await api<Temporal>(`/admin/solicitudes/${sol.id}/atender`, { method: "POST" })))} />
            <Button title="Descartar" small variant="secondary" onPress={() => hacer(sol.id, () => api(`/admin/solicitudes/${sol.id}/descartar`, { method: "POST" }))} />
          </View>
        </View>
      ))}
    </Card>
  );
}

function SelectorZona({ zonas, valor, onCambio }: { zonas: Zona[]; valor: string; onCambio: (id: string) => void }) {
  return (
    <View style={{ marginBottom: 16 }}>
      <Text style={s.label}>Zona</Text>
      <Chips value={valor} onChange={onCambio} options={zonas.map((z) => ({ value: z.id, label: z.nombre }))} />
    </View>
  );
}

const VACIO = { rol: "COMERCIANTE" as Rol, nombre: "", email: "", telefono: "", ruc: "", razon_social: "", nombre_comercial: "",
  tipo_negocio: "BODEGA", direccion: "", direccion_almacen: "", zona_id: "", regimen_tributario: "NRUS" as Regimen, categoria_nrus: "2" };

function FormularioNuevo({ zonas, onCreado, onCancelar }: { zonas: Zona[]; onCreado: (t: Temporal) => void; onCancelar: () => void }) {
  const [f, setF] = useState(VACIO);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const campo = (k: Exclude<keyof typeof VACIO, "rol" | "regimen_tributario">) => ({ value: f[k], onChangeText: (v: string) => setF({ ...f, [k]: v }) });

  const crear = async () => {
    setGuardando(true);
    setError(null);
    const base = { rol: f.rol, nombre: f.nombre, email: f.email.trim(), ...(f.telefono ? { telefono: f.telefono } : {}) };
    const extra = f.rol === "COMERCIANTE"
      ? { ruc: f.ruc, razon_social: f.razon_social, nombre_comercial: f.nombre_comercial, tipo_negocio: f.tipo_negocio, direccion: f.direccion, zona_id: f.zona_id,
          regimen_tributario: f.regimen_tributario, ...(f.regimen_tributario === "NRUS" ? { categoria_nrus: Number(f.categoria_nrus) } : {}) }
      : f.rol === "MAYORISTA" ? { ruc: f.ruc, razon_social: f.razon_social, direccion_almacen: f.direccion_almacen } : {};
    try {
      onCreado(await api<Temporal>("/admin/usuarios", { body: { ...base, ...extra } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  const fila = { flexDirection: "row" as const, flexWrap: "wrap" as const, columnGap: 12 };
  const col = { flex: 1, minWidth: 220 };
  return (
    <Card style={{ marginBottom: 14 }}>
      <Text style={[s.h3, { marginBottom: 12 }]}>Nuevo usuario</Text>
      <View style={{ marginBottom: 16 }}>
        <Chips value={f.rol} onChange={(rol) => setF({ ...f, rol })} options={(Object.keys(ROLES) as Rol[]).map((r) => ({ value: r, label: ROLES[r] }))} />
      </View>
      <View style={fila}>
        <View style={col}><Field label="Nombre de la persona" {...campo("nombre")} /></View>
        <View style={col}><Field label="Correo" autoCapitalize="none" keyboardType="email-address" {...campo("email")} /></View>
        <View style={col}><Field label="Teléfono (opcional)" {...campo("telefono")} /></View>
      </View>
      {f.rol !== "ADMINISTRADOR" && (
        <View style={fila}>
          <View style={col}><Field label="RUC" keyboardType="number-pad" maxLength={11} {...campo("ruc")} /></View>
          <View style={col}><Field label="Razón social" {...campo("razon_social")} /></View>
          {f.rol === "COMERCIANTE"
            ? <View style={col}><Field label="Nombre comercial" {...campo("nombre_comercial")} /></View>
            : <View style={col}><Field label="Dirección del almacén" {...campo("direccion_almacen")} /></View>}
        </View>
      )}
      {f.rol === "COMERCIANTE" && (
        <>
          <Field label="Dirección del negocio" {...campo("direccion")} />
          <View style={{ marginBottom: 16 }}>
            <Text style={s.label}>Tipo de negocio</Text>
            <Chips value={f.tipo_negocio} onChange={(tipo_negocio) => setF({ ...f, tipo_negocio })}
              options={[{ value: "BODEGA", label: "Bodega" }, { value: "PUESTO_MERCADO", label: "Puesto de mercado" }]} />
          </View>
          <SelectorZona zonas={zonas} valor={f.zona_id} onCambio={(zona_id) => setF({ ...f, zona_id })} />
          <SelectorRegimen regimen={f.regimen_tributario} categoria={f.categoria_nrus}
            onCambio={(regimen_tributario, categoria_nrus) => setF({ ...f, regimen_tributario, categoria_nrus })} />
        </>
      )}
      {error && <Text style={[s.error, { marginBottom: 10 }]}>{error}</Text>}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button title="Crear usuario" icon="user-plus" small loading={guardando} onPress={crear}
          disabled={!f.nombre || !f.email || (f.rol === "COMERCIANTE" && !f.zona_id)} />
        <Button title="Cancelar" variant="secondary" small onPress={onCancelar} />
      </View>
    </Card>
  );
}

function FormularioEdicion({ u, zonas, onGuardado, onCancelar }: { u: Usuario; zonas: Zona[]; onGuardado: () => void; onCancelar: () => void }) {
  const [f, setF] = useState({ nombre: u.nombre, email: u.email, telefono: u.telefono ?? "", nombre_comercial: u.negocio ?? "", zona_id: u.zona_id ?? "",
    regimen_tributario: (u.regimen_tributario ?? "NRUS") as Regimen, categoria_nrus: String(u.categoria_nrus ?? 2) });
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const guardar = async () => {
    setGuardando(true);
    setError(null);
    const body = { nombre: f.nombre, email: f.email.trim(), ...(f.telefono ? { telefono: f.telefono } : {}),
      ...(u.rol === "COMERCIANTE" ? { nombre_comercial: f.nombre_comercial, zona_id: f.zona_id, regimen_tributario: f.regimen_tributario,
        ...(f.regimen_tributario === "NRUS" ? { categoria_nrus: Number(f.categoria_nrus) } : {}) } : {}) };
    try {
      await api(`/admin/usuarios/${u.id}`, { method: "PATCH", body });
      onGuardado();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  const col = { flex: 1, minWidth: 220 };
  return (
    <View style={{ marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.line }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 12 }}>
        <View style={col}><Field label="Nombre" value={f.nombre} onChangeText={(nombre) => setF({ ...f, nombre })} /></View>
        <View style={col}><Field label="Correo" autoCapitalize="none" value={f.email} onChangeText={(email) => setF({ ...f, email })} /></View>
        <View style={col}><Field label="Teléfono" value={f.telefono} onChangeText={(telefono) => setF({ ...f, telefono })} /></View>
        {u.rol === "COMERCIANTE" && <View style={col}><Field label="Nombre comercial" value={f.nombre_comercial} onChangeText={(nombre_comercial) => setF({ ...f, nombre_comercial })} /></View>}
      </View>
      {u.rol === "COMERCIANTE" && <SelectorZona zonas={zonas} valor={f.zona_id} onCambio={(zona_id) => setF({ ...f, zona_id })} />}
      {u.rol === "COMERCIANTE" && <SelectorRegimen regimen={f.regimen_tributario} categoria={f.categoria_nrus}
        onCambio={(regimen_tributario, categoria_nrus) => setF({ ...f, regimen_tributario, categoria_nrus })} />}
      {error && <Text style={[s.error, { marginBottom: 10 }]}>{error}</Text>}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button title="Guardar cambios" small loading={guardando} onPress={guardar} />
        <Button title="Cancelar" variant="secondary" small onPress={onCancelar} />
      </View>
    </View>
  );
}

/** Gestionar todos los usuarios: datos, acceso, contraseñas y registro de cambios. */
export function UsersScreen() {
  const { usuario: yo } = useAuth();
  const escritorio = useEscritorio();
  const [rol, setRol] = useState<"TODOS" | Rol>("TODOS");
  const [estado, setEstado] = useState("TODOS");
  const [busqueda, setBusqueda] = useState("");
  const [q, setQ] = useState("");
  const [creando, setCreando] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  const [temporal, setTemporal] = useState<Temporal | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQ(busqueda), 300);
    return () => clearTimeout(t);
  }, [busqueda]);

  const params = [rol !== "TODOS" && `rol=${rol}`, estado !== "TODOS" && `estado=${estado}`, q && `q=${encodeURIComponent(q)}`].filter(Boolean).join("&");
  const { data, error, loading, reload } = useApi<Usuario[]>(`/admin/usuarios${params ? `?${params}` : ""}`);
  const zonas = useApi<Zona[]>("/zonas");
  const registro = useApi<Registro[]>("/admin/auditoria");
  const pendientes = useApi<Usuario[]>("/admin/usuarios?estado=PENDIENTE_VERIFICACION");
  const refrescar = () => { reload(); registro.reload(); pendientes.reload(); };

  const ejecutar = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      refrescar();
    } catch (e) {
      Alert.alert("No se pudo completar", (e as Error).message);
    }
  };

  const cambiarEstado = (u: Usuario) => {
    const suspender = u.estado === "ACTIVA";
    const destino = suspender ? "SUSPENDIDA" : "ACTIVA";
    Alert.alert(suspender ? `¿Suspender a ${u.negocio ?? u.nombre}?` : `¿Activar a ${u.negocio ?? u.nombre}?`,
      suspender ? "Perderá el acceso de inmediato. Sus datos se conservan." : "Podrá volver a operar en la plataforma.",
      [{ text: "Cancelar", style: "cancel" },
       { text: suspender ? "Suspender" : "Activar", style: suspender ? "destructive" : "default",
         onPress: () => ejecutar(() => api(`/admin/usuarios/${u.id}`, { method: "PATCH", body: { estado: destino } })) }]);
  };

  const restablecer = (u: Usuario) => Alert.alert(`¿Restablecer la contraseña de ${u.nombre}?`,
    "Se generará una contraseña temporal y se cerrarán sus sesiones abiertas.",
    [{ text: "Cancelar", style: "cancel" },
     { text: "Restablecer", onPress: () => ejecutar(async () => setTemporal(await api<Temporal>(`/admin/usuarios/${u.id}/restablecer-password`, { method: "POST" }))) }]);

  return (
    <Screen ancho onRefresh={refrescar} refreshing={loading}>
      <PageTitle eyebrow="Administración" title="Socios y usuarios" subtitle="Controla quién accede a Junto, su RUC y su régimen tributario."
        right={!creando ? <Button title="Nuevo usuario" icon="user-plus" small onPress={() => setCreando(true)} /> : undefined} />

      {temporal && <ContrasenaTemporal t={temporal} onCerrar={() => setTemporal(null)} />}
      <Bandeja pendientes={pendientes.data ?? []} onTemporal={setTemporal} onCambio={refrescar} />
      {creando && <FormularioNuevo zonas={zonas.data ?? []} onCancelar={() => setCreando(false)}
        onCreado={(t) => { setTemporal(t); setCreando(false); refrescar(); }} />}

      <Field label="" placeholder="Buscar por nombre, correo, negocio o RUC" value={busqueda} onChangeText={setBusqueda} accessibilityLabel="Buscar usuarios" />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginBottom: 16 }}>
        <Chips value={rol} onChange={setRol} options={[{ value: "TODOS", label: "Todos" }, { value: "COMERCIANTE", label: "Socios" }, { value: "MAYORISTA", label: "Mayoristas" }, { value: "ADMINISTRADOR", label: "Administradores" }]} />
        <Chips value={estado} onChange={setEstado} options={[{ value: "TODOS", label: "Cualquier estado" }, { value: "ACTIVA", label: "Activas" }, { value: "SUSPENDIDA", label: "Suspendidas" }, { value: "PENDIENTE_VERIFICACION", label: "Por verificar" }]} />
      </View>

      {error && <ErrorBox message={error} onRetry={reload} />}
      {loading && !data && <Loading />}
      {data?.length === 0 && <Empty icon="search" title="Sin resultados" text="Prueba con otra búsqueda o quita los filtros." />}
      {data?.map((u) => {
        const est = ESTADOS[u.estado];
        const soyYo = u.id === yo?.id;
        const titulo = (
          <View style={escritorio ? { flexGrow: 1.4, flexBasis: 240, minWidth: 200 } : undefined}>
            <Text style={s.strong}>{u.negocio ?? u.nombre}{soyYo ? " (tú)" : ""}{u.es_directiva ? " · Directiva" : ""}</Text>
            <Text style={s.small}>{u.nombre} · {u.email}</Text>
          </View>
        );
        const detalle = (
          <View style={escritorio ? { flexGrow: 1, flexBasis: 200, minWidth: 180 } : { marginTop: 6 }}>
            <Text style={s.small}>{ROLES[u.rol]}{u.zona ? ` · ${u.zona}` : ""}{u.ruc ? ` · RUC ${u.ruc}` : ""}</Text>
            {u.regimen_tributario && <Text style={s.small}>{nombreRegimen(u)}</Text>}
            <Text style={s.small}>Último acceso: {fechaCorta(u.ultimo_acceso)}</Text>
          </View>
        );
        const acciones = (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: escritorio ? 0 : 12 }}>
            <Button title="Editar" small variant="secondary" onPress={() => setEditando(editando === u.id ? null : u.id)} />
            <Button title="Contraseña" small variant="secondary" onPress={() => restablecer(u)} />
            {u.rol === "COMERCIANTE" && (
              <Button title={u.es_directiva ? "Quitar directiva" : "Hacer directiva"} small variant="secondary"
                onPress={() => ejecutar(() => api(`/admin/usuarios/${u.id}`, { method: "PATCH", body: { es_directiva: !u.es_directiva } }))} />
            )}
            {!soyYo && (
              <Button small variant={u.estado === "ACTIVA" ? "danger" : "primary"} onPress={() => cambiarEstado(u)}
                title={u.estado === "ACTIVA" ? "Suspender" : u.estado === "PENDIENTE_VERIFICACION" ? "Verificar" : "Reactivar"} />
            )}
          </View>
        );
        return (
          <Card key={u.id} style={{ marginBottom: 10, padding: 14 }}>
            {escritorio ? (
              // Si el ancho no alcanza, las acciones bajan a otra línea en vez de aplastar el nombre.
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 14 }}>
                {titulo}{detalle}
                <View style={{ width: 96 }}><Pill tone={est.tono}>{est.texto}</Pill></View>
                {acciones}
              </View>
            ) : (
              <>
                <View style={[s.row, { alignItems: "flex-start", gap: 8 }]}>
                  <View style={{ flex: 1 }}>{titulo}</View>
                  <Pill tone={est.tono}>{est.texto}</Pill>
                </View>
                {detalle}{acciones}
              </>
            )}
            {editando === u.id && (
              <FormularioEdicion u={u} zonas={zonas.data ?? []} onCancelar={() => setEditando(null)}
                onGuardado={() => { setEditando(null); refrescar(); }} />
            )}
          </Card>
        );
      })}

      <SectionHeading eyebrow="Trazabilidad" title="Registro de cambios" />
      <Card>
        {!registro.data?.length && <Text style={s.small}>Aún no hay cambios registrados.</Text>}
        {registro.data?.slice(0, 20).map((r, i) => (
          <View key={r.id} style={[s.row, { paddingVertical: 9, gap: 12 }, i > 0 && { borderTopWidth: 1, borderTopColor: colors.track }]}>
            <Text style={[s.body, { flex: 1, fontSize: 13 }]}>
              {r.admin ?? "Administrador"}: {ACCIONES[r.accion] ?? r.accion}{r.usuario ? ` de ${r.usuario}` : r.detalle ? ` (${r.detalle})` : ""}
            </Text>
            <Text style={s.small}>{fechaCorta(r.fecha)}</Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
