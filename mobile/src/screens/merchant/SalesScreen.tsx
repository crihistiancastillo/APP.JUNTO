import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { FotoProducto } from "../../components/FotoProducto";
import { api, useApi } from "../../api/client";
import type { Recomendacion } from "../../components/ResaleCard";
import { Button, Card, Chips, Empty, Field, Icon, Loading, PageTitle, Pill, s, Screen, SectionHeading, Stat } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { empaque, plural } from "../../logic/reventa";
import { Alert } from "../../platform";
import { colors, fechaHora, fonts, soles } from "../../theme";

type Modalidad = "MENOR" | "MAYOR";
type Ventas = {
  hoy: number; semana: number; mes: number; mes_por_mayor: number; registros_semana: number;
  registros: {
    id: string; fecha: string; modalidad: Modalidad; unidades: number; paquetes: number | null;
    precio_unitario: number; precio_paquete: number | null; total: number; producto: string; unidad_venta: string; unidad_medida: string;
  }[];
};
type Producto = {
  producto_id: string; producto: string; unidad_medida: string; unidad_venta: string; unidades_por_paquete: number; imagen_url: string | null;
  /** Stock en el almacén del socio (lo recibido y contado, menos lo vendido y la merma). */
  stock: number; descuadre: number; por_llegar: number; fecha_conteo: string | null;
  venta_prevista: number; paquetes_sugeridos: number;
};
type Sugerencias = { modelo: string; confianza: number | null; horizonte_semanas: number; productos: Producto[] };

const entero = (t: string) => (/^\d+$/.test(t) ? Number(t) : NaN);
const decimal = (t: string) => Number(t.replace(",", "."));
const fechaCorta = (iso: string) => new Date(iso).toLocaleDateString("es-PE", { day: "numeric", month: "short" });

/** Conteo físico (fija el stock) o merma (lo descuenta). La API valida que la merma no supere el stock. */
function AjusteInventario({ p, onListo, onCancelar }: { p: Producto; onListo: () => void; onCancelar: () => void }) {
  const [motivo, setMotivo] = useState<"CONTEO" | "MERMA">("CONTEO");
  const [cantidad, setCantidad] = useState("");
  const [nota, setNota] = useState("");
  const [guardando, setGuardando] = useState(false);
  const n = entero(cantidad);
  const error = !cantidad ? null
    : Number.isNaN(n) ? "Escribe un número entero."
    : motivo === "MERMA" && n === 0 ? "Indica cuántas se perdieron."
    : motivo === "MERMA" && n > p.stock ? `Solo tienes ${p.stock} ${plural(p.stock, p.unidad_venta)}.`
    : null;

  const guardar = async () => {
    setGuardando(true);
    try {
      const r = await api<{ stock: number }>("/comerciante/inventario", {
        body: { producto_id: p.producto_id, motivo, unidades: n, nota: nota.trim() || undefined },
      });
      Alert.alert("Inventario actualizado", `Ahora tienes ${r.stock} ${plural(r.stock, p.unidad_venta)} de ${p.producto}.`);
      onListo();
    } catch (e) {
      Alert.alert("No se pudo ajustar", (e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <View style={{ marginTop: 12, padding: 14, borderRadius: 14, backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.line }}>
      <Chips<"CONTEO" | "MERMA"> value={motivo} onChange={setMotivo}
        options={[{ value: "CONTEO", label: "Conté mi stock" }, { value: "MERMA", label: "Merma o pérdida" }]} />
      <View style={{ marginTop: 12 }}>
        <Field label={motivo === "CONTEO" ? `Stock contado (${plural(2, p.unidad_venta)})` : `Cantidad perdida (${plural(2, p.unidad_venta)})`}
          hint={motivo === "CONTEO" ? "Ese número pasa a ser tu stock." : "Se descuentan de tu stock (producto malogrado, roto o vencido)."}
          keyboardType="number-pad" value={cantidad} onChangeText={setCantidad} error={error} />
        <Field label="Nota (opcional)" placeholder={motivo === "CONTEO" ? "Ej. conteo de fin de semana" : "Ej. 2 botellas rotas"} maxLength={200}
          value={nota} onChangeText={setNota} />
      </View>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button title="Cancelar" variant="secondary" small style={{ flex: 1 }} onPress={onCancelar} />
        <Button title="Guardar" icon="check" small style={{ flex: 1 }} loading={guardando} disabled={!cantidad || !!error} onPress={guardar} />
      </View>
    </View>
  );
}

/**
 * Ventas e inventario del socio. Cada venta descuenta del stock; lo que aún no llega no se puede vender.
 * La directiva además registra ventas por mayor (paquetes cerrados).
 */
export function SalesScreen() {
  const nav = useNavigation<any>();
  const { usuario } = useAuth();
  const directiva = !!usuario?.es_directiva;
  const ventas = useApi<Ventas>("/comerciante/ventas");
  const sug = useApi<Sugerencias>("/comerciante/sugerencias");
  const precios = useApi<Recomendacion[]>("/comerciante/recomendaciones");
  const [modalidad, setModalidad] = useState<Modalidad>("MENOR");
  const [productoId, setProductoId] = useState<string | null>(null);
  const [cantidad, setCantidad] = useState("");
  const [precio, setPrecio] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [ajustando, setAjustando] = useState<string | null>(null);

  useFocusEffect(useCallback(() => { ventas.reload(); sug.reload(); }, []));
  const refrescar = () => { ventas.reload(); sug.reload(); precios.reload(); };
  const productos = sug.data?.productos ?? [];
  const elegido = productos.find((p) => p.producto_id === productoId);
  const mayor = directiva && modalidad === "MAYOR";

  const sugerirPrecio = (id: string, m: Modalidad) => {
    const r = precios.data?.find((x) => x.producto_id === id);
    const sugerido = m === "MAYOR" ? r?.precio_venta_paquete : r?.precio_venta_unidad;
    setPrecio(sugerido ? String(sugerido) : "");
  };
  const elegir = (id: string) => { setProductoId(id); setCantidad(""); sugerirPrecio(id, modalidad); };
  const cambiarModalidad = (m: Modalidad) => { setModalidad(m); setCantidad(""); if (productoId) sugerirPrecio(productoId, m); };

  // Validación local con el stock; la API vuelve a validarlo con un candado (dos ventas a la vez no gastan el mismo stock).
  const n = entero(cantidad);
  const pu = decimal(precio);
  const upp = elegido?.unidades_por_paquete ?? 1;
  const salen = mayor ? n * upp : n;
  const paquetesCompletos = elegido ? Math.floor(elegido.stock / upp) : 0;
  const errores = {
    cantidad: !cantidad || !elegido ? null
      : Number.isNaN(n) || n <= 0 ? "Escribe un número entero mayor que cero."
      : salen > elegido.stock
        ? mayor
          ? `Tu stock alcanza para ${paquetesCompletos} ${plural(paquetesCompletos, empaque(elegido.unidad_medida))}.`
          : `Solo tienes ${elegido.stock} ${plural(elegido.stock, elegido.unidad_venta)} en tu almacén.`
        : null,
    precio: !precio || pu > 0 ? null : "Escribe un precio mayor que cero.",
  };
  const valido = !!elegido && !!cantidad && !!precio && !errores.cantidad && !errores.precio;

  const registrar = async () => {
    if (!elegido) return;
    setGuardando(true);
    try {
      await api("/comerciante/ventas", {
        body: mayor
          ? { modalidad: "MAYOR", producto_id: elegido.producto_id, paquetes: n, precio_paquete: pu }
          : { modalidad: "MENOR", producto_id: elegido.producto_id, unidades: n, precio_unitario: pu },
      });
      const detalle = mayor
        ? `${n} ${plural(n, empaque(elegido.unidad_medida))} de ${elegido.producto} a ${soles(pu)} c/u`
        : `${n} ${plural(n, elegido.unidad_venta)} de ${elegido.producto} a ${soles(pu)}`;
      setCantidad("");
      refrescar();
      Alert.alert("Venta registrada", `${detalle}. Total ${soles(n * pu)}.`);
    } catch (e) {
      // 409: el stock cambió (otra venta o un ajuste); refrescamos para mostrar el stock real.
      sug.reload();
      Alert.alert("No se pudo registrar", (e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  const v = ventas.data;
  return (
    <Screen onRefresh={refrescar} refreshing={ventas.loading}>
      <PageTitle eyebrow={directiva ? "Ventas por menor y por mayor" : "Ventas al público"} title="Mis ventas"
        subtitle="Registra lo que vendes: tu stock se descuenta solo y el modelo te dice cuánto volver a comprar." />
      <Button title="Registrar compra de mi cuaderno" icon="book-open" small variant="secondary" style={{ alignSelf: "flex-start", marginBottom: 16 }}
        onPress={() => nav.navigate("ComprasCuaderno")} />

      <View style={{ flexDirection: "row", gap: 10 }}>
        <Stat value={v ? soles(Math.round(v.hoy)) : "—"} label="Hoy" icon="sun" />
        <Stat value={v ? soles(Math.round(v.semana)) : "—"} label="Últimos 7 días" icon="calendar" />
        <Stat value={v ? soles(Math.round(v.mes)) : "—"} label="Últimos 30 días" icon="bar-chart-2" />
      </View>
      {directiva && v && (
        <Text style={[s.small, { marginTop: 8 }]}>De los últimos 30 días, <Text style={s.strong}>{soles(Math.round(v.mes_por_mayor))}</Text> fueron ventas por mayor.</Text>
      )}

      <Card style={{ marginTop: 18 }}>
        <Text style={s.h3}>Registrar una venta</Text>
        <Text style={[s.small, { marginTop: 4, marginBottom: 14 }]}>La fecha y la hora se guardan solas. Una venta registrada no se puede editar.</Text>
        {directiva && (
          <View style={{ marginBottom: 14 }}>
            <Chips<Modalidad> value={modalidad} onChange={cambiarModalidad}
              options={[{ value: "MENOR", label: "Por menor" }, { value: "MAYOR", label: "Por mayor" }]} />
            <Text style={[s.small, { marginTop: 6 }]}>
              {mayor ? "Paquetes cerrados (saco, caja, jaba) a otro comercio." : "Unidades sueltas (kg, botella, lata) al público."}
            </Text>
          </View>
        )}
        {sug.loading && !sug.data && <Loading />}
        {sug.data && productos.length === 0 && (
          <Text style={[s.small, { marginBottom: 12 }]}>Todavía no tienes productos: aparecerán cuando recibas tu primera compra de la cooperativa.</Text>
        )}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
          {productos.map((p) => {
            const activo = p.producto_id === productoId;
            return (
              <Pressable key={p.producto_id} onPress={() => elegir(p.producto_id)} accessibilityRole="radio" accessibilityState={{ selected: activo }}
                accessibilityLabel={`${p.producto}, ${p.stock} ${plural(p.stock, p.unidad_venta)} en stock`}
                style={[s.chip, { borderRadius: 14, alignItems: "center", minHeight: 44 }, activo && { backgroundColor: colors.brand, borderColor: colors.brand }]}>
                <Text style={[s.chipText, activo && { color: colors.white }]}>{p.producto}</Text>
                <Text style={[s.small, { fontSize: 11 }, activo && { color: "rgba(255,255,255,.85)" }, p.stock === 0 && !activo && { color: colors.danger }]}>
                  {p.stock} {plural(p.stock, p.unidad_venta)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {elegido && (
          <>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center", marginBottom: 14 }}>
              <Icon name="archive" size={15} color={elegido.stock > 0 ? colors.brand : colors.danger} />
              <Text style={[s.small, { flex: 1, color: colors.ink }]}>
                En tu almacén: <Text style={s.strong}>{elegido.stock} {plural(elegido.stock, elegido.unidad_venta)}</Text>
                {mayor ? ` (alcanza para ${paquetesCompletos} ${plural(paquetesCompletos, empaque(elegido.unidad_medida))})` : ""}
                {elegido.por_llegar > 0 ? ` · ${elegido.por_llegar} por llegar (aún no se pueden vender)` : ""}
              </Text>
            </View>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Field label={mayor ? `Cantidad (${plural(2, empaque(elegido.unidad_medida))})` : `Cantidad (${plural(2, elegido.unidad_venta)})`}
                  keyboardType="number-pad" value={cantidad} onChangeText={setCantidad} error={errores.cantidad} />
              </View>
              <View style={{ flex: 1 }}>
                <Field label={mayor ? `Precio por ${empaque(elegido.unidad_medida)} (S/)` : `Precio por ${elegido.unidad_venta} (S/)`}
                  keyboardType="decimal-pad" value={precio} onChangeText={setPrecio} error={errores.precio}
                  hint={precios.data?.some((x) => x.producto_id === elegido.producto_id) ? "Sugerido con tu costo + aporte" : undefined} />
              </View>
            </View>
            {valido && (
              <Text style={[s.small, { marginBottom: 12 }]}>
                Total: <Text style={s.strong}>{soles(n * pu)}</Text> · te quedarán {elegido.stock - salen} {plural(elegido.stock - salen, elegido.unidad_venta)}
              </Text>
            )}
          </>
        )}
        <Button title={mayor ? "Registrar venta por mayor" : "Registrar venta"} icon="plus" disabled={!valido} loading={guardando} onPress={registrar} />
      </Card>

      <SectionHeading eyebrow={sug.data ? `Inventario · ${sug.data.modelo}` : "Inventario"} title="Tu stock y cuánto comprar" />
      <Text style={[s.small, { marginTop: -8, marginBottom: 12, lineHeight: 18 }]}>
        Stock = lo que contaste + lo que recibiste de la cooperativa − lo vendido − la merma. Lo pagado que aún no llega figura aparte.
        {sug.data?.confianza != null ? ` Previsión de ventas a ${sug.data.horizonte_semanas} semanas (confianza ${Math.round(sug.data.confianza * 100)} %).` : ""}
      </Text>
      {sug.data && productos.length === 0 && <Empty icon="archive" title="Sin inventario todavía" text="Cuando recibas una compra de la cooperativa, tu stock aparecerá aquí." />}
      {productos.map((p) => (
        <Card key={p.producto_id} style={{ marginBottom: 10, padding: 14 }}>
          <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
            <FotoProducto url={p.imagen_url} nombre={p.producto} tamano={44} radio={12} icono={18} />
            <View style={{ flex: 1 }}>
              <Text style={s.strong}>{p.producto}</Text>
              <Text style={s.small}>
                {p.fecha_conteo ? `Último conteo: ${fechaCorta(p.fecha_conteo)}` : "Sin conteo registrado"}
                {p.por_llegar > 0 ? ` · ${p.por_llegar} por llegar` : ""}
              </Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Text style={{ fontFamily: fonts.displayHeavy, fontSize: 20, color: p.stock > 0 ? colors.ink : colors.danger }}>{p.stock}</Text>
              <Text style={s.small}>{plural(p.stock, p.unidad_venta)}</Text>
            </View>
          </View>

          {p.descuadre > 0 && (
            <View style={{ flexDirection: "row", gap: 8, marginTop: 10, padding: 10, borderRadius: 12, backgroundColor: colors.amberSoft }}>
              <Icon name="alert-triangle" size={15} color={colors.amber} />
              <Text style={[s.small, { flex: 1, color: colors.ink }]}>
                Vendiste {p.descuadre} {plural(p.descuadre, p.unidad_venta)} más de lo registrado. Cuenta tu mercadería para corregir el stock.
              </Text>
            </View>
          )}

          <View style={[s.row, { marginTop: 10, gap: 10 }]}>
            <Text style={[s.small, { flex: 1 }]}>Venderías ~{p.venta_prevista} {plural(p.venta_prevista, p.unidad_venta)} en 2 semanas</Text>
            {p.paquetes_sugeridos > 0
              ? <Pill tone="amber">Pide {p.paquetes_sugeridos} {plural(p.paquetes_sugeridos, empaque(p.unidad_medida))}</Pill>
              : <Pill>Tienes suficiente</Pill>}
          </View>

          {ajustando === p.producto_id
            ? <AjusteInventario p={p} onCancelar={() => setAjustando(null)} onListo={() => { setAjustando(null); sug.reload(); }} />
            : <Button title="Ajustar inventario" icon="edit-3" variant="secondary" small style={{ marginTop: 12, alignSelf: "flex-start" }}
                onPress={() => setAjustando(p.producto_id)} />}
        </Card>
      ))}

      <SectionHeading title="Últimas ventas" />
      {v?.registros.length === 0 && <Text style={s.small}>Todavía no registras ventas.</Text>}
      {!!v?.registros.length && (
        <Card style={{ padding: 6 }}>
          {v.registros.slice(0, 15).map((r, i) => {
            const porMayor = r.modalidad === "MAYOR" && r.paquetes != null;
            return (
              <View key={r.id} style={[s.row, { padding: 10, gap: 10 }, i > 0 && { borderTopWidth: 1, borderTopColor: colors.track }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.body, { fontSize: 13 }]}>
                    {porMayor
                      ? `${r.paquetes} ${plural(r.paquetes!, empaque(r.unidad_medida))} de ${r.producto}`
                      : `${r.unidades} ${plural(r.unidades, r.unidad_venta)} de ${r.producto}`}
                  </Text>
                  <Text style={s.small}>
                    {fechaHora(r.fecha)} · {porMayor ? `${soles(Number(r.precio_paquete))} por ${empaque(r.unidad_medida)}` : `${soles(Number(r.precio_unitario))} c/u`}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Text style={{ fontFamily: fonts.bodyBold, color: colors.ink }}>{soles(Number(r.total))}</Text>
                  {porMayor && <Pill tone="amber">Por mayor</Pill>}
                </View>
              </View>
            );
          })}
        </Card>
      )}
      <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
        <Icon name="lock" size={15} color={colors.brand} />
        <Text style={[s.small, { flex: 1, lineHeight: 18 }]}>Tus ventas e inventario son confidenciales: ningún otro socio ni mayorista los ve.</Text>
      </View>
    </Screen>
  );
}
