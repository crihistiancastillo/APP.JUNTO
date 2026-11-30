import { useNavigation, useRoute } from "@react-navigation/native";
import { useState } from "react";
import { Pressable, ScrollView, Switch, Text, View } from "react-native";
import { Alert, elegirFoto, puedeSubirFoto } from "../../platform";
import { api } from "../../api/client";
import type { Producto } from "../../api/types";
import { FotoProducto } from "../../components/FotoProducto";
import { Button, Card, Field, Icon, PageTitle, s, Screen } from "../../components/ui";
import { colors, fonts, soles } from "../../theme";

type TramoForm = { min: string; pct: string };

const unsplash = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&q=85`;
/** Fotos de referencia (Unsplash, uso libre) para los productos más comunes del mercado. */
const SUGERIDAS = [
  { nombre: "Arroz", url: unsplash("photo-1586201375761-83865001e31c") },
  { nombre: "Aceite", url: unsplash("photo-1474979266404-7eaacbcd87c5") },
  { nombre: "Azúcar", url: unsplash("photo-1610725664285-7c57e6eeac3f") },
  { nombre: "Leche", url: unsplash("photo-1550583724-b2692b85b150") },
  { nombre: "Menestras", url: unsplash("photo-1612257416648-ee7a6c533b4f") },
  { nombre: "Papa", url: unsplash("photo-1644761749152-f5d7371b1561") },
  { nombre: "Naranja", url: unsplash("photo-1659356413086-b98e1b07f16e") },
  { nombre: "Cebolla", url: unsplash("photo-1678294076687-adbfd71176e8") },
];

export function ProductEditScreen() {
  const nav = useNavigation<any>();
  const original: Producto | undefined = useRoute<any>().params?.producto;
  const [f, setF] = useState({
    sku: original?.sku ?? "", nombre: original?.nombre ?? "", categoria: original?.categoria ?? "Abarrotes",
    unidad_medida: original?.unidad_medida ?? "", precio: original ? String(original.precio_unitario) : "",
    stock: original ? String(original.stock) : "0", activo: original?.activo ?? true,
    unidades: original ? String(original.unidades_por_paquete) : "1", unidad_venta: original?.unidad_venta ?? "unidad",
  });
  const [tramos, setTramos] = useState<TramoForm[]>(
    original?.tramos.map((t) => ({ min: String(t.cantidad_minima), pct: String(t.porcentaje) })) ?? [{ min: "10", pct: "5" }],
  );
  const [guardando, setGuardando] = useState(false);
  // Foto: la actual, una sugerida, un enlace https o (en la web) un archivo aún sin subir («data:image/…»).
  const [foto, setFoto] = useState<string | null>(original?.imagen_url ?? null);
  const [cambioFoto, setCambioFoto] = useState(false);
  const [enlace, setEnlace] = useState("");
  const [errorEnlace, setErrorEnlace] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const precio = Number(f.precio);
  const elegir = (url: string | null) => { setFoto(url); setCambioFoto(true); };

  const usarEnlace = () => {
    const url = enlace.trim();
    if (!/^https:\/\/\S+$/.test(url)) return setErrorEnlace("El enlace debe empezar con https://");
    setErrorEnlace(null);
    setEnlace("");
    elegir(url);
  };
  const subirDesdeEquipo = async () => {
    try {
      const datos = await elegirFoto();
      if (datos) elegir(datos);
    } catch (e) {
      Alert.alert("No se pudo usar esa foto", (e as Error).message);
    }
  };

  const guardar = async () => {
    setGuardando(true);
    try {
      const archivo = cambioFoto && foto?.startsWith("data:") ? foto : null;
      const body = { sku: f.sku, nombre: f.nombre, categoria: f.categoria, unidad_medida: f.unidad_medida,
        precio_unitario: precio, stock: Number(f.stock), activo: f.activo,
        unidades_por_paquete: Number(f.unidades), unidad_venta: f.unidad_venta,
        // Sin cambios, la foto no se toca; un archivo se sube aparte, una vez creado el producto.
        ...(cambioFoto && !archivo ? { imagen_url: foto } : {}) };
      const prod = original
        ? await api<Producto>(`/mayorista/productos/${original.id}`, { method: "PATCH", body })
        : await api<Producto>("/mayorista/productos", { body });
      let avisoFoto = "";
      if (archivo) {
        try {
          await api(`/mayorista/productos/${prod.id}/foto`, { body: { datos: archivo } });
        } catch (e) {
          avisoFoto = (e as Error).message; // el producto ya quedó guardado: se avisa y se sigue
        }
      }
      // Cada tramo termina donde empieza el siguiente; el último no tiene tope.
      const ordenados = tramos.filter((t) => Number(t.min) > 0 && Number(t.pct) > 0).sort((a, b) => Number(a.min) - Number(b.min));
      await api(`/mayorista/productos/${prod.id}/descuentos`, {
        method: "PUT",
        body: ordenados.map((t, i) => ({
          cantidad_minima: Number(t.min),
          cantidad_maxima: ordenados[i + 1] ? Number(ordenados[i + 1].min) - 1 : null,
          porcentaje: Number(t.pct),
        })),
      });
      if (avisoFoto) Alert.alert("Producto guardado sin la foto nueva", avisoFoto);
      nav.goBack();
    } catch (e) {
      Alert.alert("No se pudo guardar", (e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Screen>
      <PageTitle eyebrow="Catálogo" title={original ? "Editar producto" : "Nuevo producto"} />
      <Card>
        <Field label="Nombre" value={f.nombre} onChangeText={set("nombre")} placeholder="Arroz superior" />
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1 }}><Field label="SKU" autoCapitalize="characters" value={f.sku} onChangeText={set("sku")} /></View>
          <View style={{ flex: 1 }}><Field label="Categoría" value={f.categoria} onChangeText={set("categoria")} /></View>
        </View>
        <Field label="Presentación" value={f.unidad_medida} onChangeText={set("unidad_medida")} placeholder="saco 50 kg" />
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1 }}><Field label="Precio de lista (S/)" keyboardType="decimal-pad" value={f.precio} onChangeText={set("precio")} /></View>
          <View style={{ flex: 1 }}><Field label="Stock" keyboardType="number-pad" value={f.stock} onChangeText={set("stock")} /></View>
        </View>
        <Text style={[s.small, { marginTop: -6, marginBottom: 14 }]}>Con compras grupales en curso no podrás cambiar el precio ni los descuentos.</Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1 }}><Field label="Unidades por paquete" keyboardType="number-pad" hint="Ej.: 24 latas en una caja" value={f.unidades} onChangeText={set("unidades")} /></View>
          <View style={{ flex: 1 }}><Field label="Unidad de venta" value={f.unidad_venta} onChangeText={set("unidad_venta")} placeholder="lata" /></View>
        </View>
        <View style={s.row}>
          <Text style={s.body}>Visible para las comunidades</Text>
          <Switch value={f.activo} onValueChange={(activo) => setF({ ...f, activo })} trackColor={{ true: colors.brand }} />
        </View>
      </Card>

      <Text style={[s.h3, { marginTop: 24 }]}>Foto del producto</Text>
      <Text style={[s.small, { marginBottom: 12 }]}>Los socios la ven en el catálogo y en cada compra grupal.</Text>
      <Card>
        <FotoProducto url={foto} nombre={f.nombre || "producto"} alto={180} radio={18} icono={40} />
        <View style={[s.row, { marginTop: 10 }]}>
          <Text style={s.small}>{foto ? (cambioFoto ? "Foto nueva: se guarda al tocar Guardar" : "Foto actual") : "Sin foto"}</Text>
          {foto && <Pressable accessibilityRole="button" onPress={() => elegir(null)} hitSlop={10}><Text style={s.textButton}>Quitar foto</Text></Pressable>}
        </View>

        <Text style={[s.label, { marginTop: 16 }]}>Fotos sugeridas</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 4 }}>
          {SUGERIDAS.map((x) => {
            const activa = foto === x.url;
            return (
              <Pressable key={x.nombre} onPress={() => elegir(x.url)} accessibilityRole="radio" accessibilityState={{ selected: activa }}
                accessibilityLabel={`Usar foto de ${x.nombre}`} style={{ alignItems: "center", gap: 4 }}>
                <View style={{ borderRadius: 16, borderWidth: 2, borderColor: activa ? colors.brand : "transparent", padding: 2 }}>
                  <FotoProducto url={x.url} tamano={64} radio={12} />
                </View>
                <Text style={{ fontFamily: activa ? fonts.bodyBold : fonts.body, fontSize: 12, color: activa ? colors.brand : colors.muted }}>{x.nombre}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start", marginTop: 16 }}>
          <View style={{ flex: 1 }}>
            <Field label="O pega el enlace de una foto" value={enlace} onChangeText={(t) => { setEnlace(t); setErrorEnlace(null); }}
              placeholder="https://…" autoCapitalize="none" autoCorrect={false} keyboardType="url" error={errorEnlace} />
          </View>
          <Button title="Usar" small variant="secondary" style={{ marginTop: 29 }} disabled={!enlace.trim()} onPress={usarEnlace} />
        </View>
        {puedeSubirFoto && (
          <Button title="Subir foto desde la computadora" icon="upload" variant="secondary" small style={{ alignSelf: "flex-start" }} onPress={subirDesdeEquipo} />
        )}
        <Text style={[s.small, { marginTop: 10 }]}>JPG, PNG o WebP. La foto se ajusta sola para que pese menos de 1 MB.</Text>
      </Card>

      <Text style={[s.h3, { marginTop: 24 }]}>Descuentos por volumen</Text>
      <Text style={[s.small, { marginBottom: 12 }]}>Se aplican sobre el volumen combinado de todos los comercios del pedido.</Text>
      <Card>
        {tramos.map((t, i) => (
          <View key={i} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
            <View style={{ flex: 1 }}><Field label="Desde (unid.)" keyboardType="number-pad" value={t.min}
              onChangeText={(min) => setTramos(tramos.map((x, j) => (j === i ? { ...x, min } : x)))} /></View>
            <View style={{ flex: 1 }}><Field label="Descuento %" keyboardType="decimal-pad" value={t.pct}
              hint={precio ? `= ${soles(precio * (1 - Number(t.pct) / 100))}` : undefined}
              onChangeText={(pct) => setTramos(tramos.map((x, j) => (j === i ? { ...x, pct } : x)))} /></View>
            <Pressable accessibilityLabel="Quitar tramo" onPress={() => setTramos(tramos.filter((_, j) => j !== i))} style={{ marginTop: 38 }}>
              <Icon name="trash-2" size={18} color={colors.muted} />
            </Pressable>
          </View>
        ))}
        {tramos.length < 6 && (
          <Button title="Agregar tramo" icon="plus" variant="secondary" small
            onPress={() => setTramos([...tramos, { min: String((Number(tramos.at(-1)?.min) || 0) + 20), pct: String((Number(tramos.at(-1)?.pct) || 0) + 5) }])} />
        )}
      </Card>
      <Button title="Guardar" icon="check" style={{ marginTop: 20 }} loading={guardando}
        disabled={!f.nombre || !f.sku || !f.unidad_medida || !(precio > 0) || !(Number(f.unidades) > 0) || !f.unidad_venta} onPress={guardar} />
    </Screen>
  );
}
