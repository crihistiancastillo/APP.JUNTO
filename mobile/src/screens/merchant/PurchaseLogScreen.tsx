import { useState } from "react";
import { Text, View } from "react-native";
import { api, useApi } from "../../api/client";
import type { Producto } from "../../api/types";
import { Button, Card, Chips, Empty, Field, Loading, PageTitle, Pill, s, Screen } from "../../components/ui";
import { Alert } from "../../platform";
import { colors, soles } from "../../theme";

type Fuente = "CUADERNO" | "BOLETA" | "FACTURA";
type Compra = { id: string; fecha: string; paquetes: number; precio_paquete: number; fuente: Fuente; producto: string; unidad_medida: string };
type Respuesta = { consentimiento: boolean; finalidad: string; compras: Compra[] };

const hoyLima = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);

/**
 * Compras REALES del puesto copiadas de su cuaderno, boletas o facturas (condición 5 de la consigna).
 * Sirven para comprobar si los datos simulados se parecen a la realidad. Se exportan sin nombre ni RUC,
 * solo con el consentimiento del socio para esta finalidad (Ley N.º 29733), y se pueden borrar.
 */
export function PurchaseLogScreen() {
  const datos = useApi<Respuesta>("/comerciante/compras-externas");
  const productos = useApi<Producto[]>("/productos");
  const [productoId, setProductoId] = useState<string | null>(null);
  const [fecha, setFecha] = useState(hoyLima());
  const [paquetes, setPaquetes] = useState("");
  const [precio, setPrecio] = useState("");
  const [fuente, setFuente] = useState<Fuente>("CUADERNO");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const d = datos.data;

  const aceptar = async () => {
    try {
      await api("/me/consentimientos", { body: { finalidad: "VALIDACION_MODELO" } });
      datos.reload();
    } catch (e) {
      Alert.alert("No se pudo guardar tu permiso", (e as Error).message);
    }
  };

  const errores = {
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? (fecha > hoyLima() ? "La fecha no puede ser futura." : null) : "Escribe la fecha como AAAA-MM-DD.",
    paquetes: !paquetes || (/^\d+$/.test(paquetes) && Number(paquetes) >= 1) ? null : "Escribe cuántos paquetes, en número entero.",
    precio: !precio || Number(precio.replace(",", ".")) > 0 ? null : "Escribe el precio por paquete (por ejemplo 118.50).",
  };
  const valido = !!productoId && !!paquetes && !!precio && !errores.fecha && !errores.paquetes && !errores.precio;

  const guardar = async () => {
    setGuardando(true);
    setError(null);
    try {
      await api("/comerciante/compras-externas", {
        body: { producto_id: productoId, fecha, paquetes: Number(paquetes), precio_paquete: Number(precio.replace(",", ".")), fuente },
      });
      setPaquetes("");
      setPrecio("");
      datos.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  const borrar = (c: Compra) => Alert.alert("¿Borrar este registro?", `${c.producto} del ${c.fecha}. Hazlo si lo copiaste mal.`, [
    { text: "Cancelar", style: "cancel" },
    { text: "Borrar", style: "destructive", onPress: async () => { await api(`/comerciante/compras-externas/${c.id}`, { method: "DELETE" }); datos.reload(); } },
  ]);

  if (!d) return <Screen><Loading /></Screen>;
  return (
    <Screen onRefresh={datos.reload} refreshing={datos.loading}>
      <PageTitle eyebrow="Datos reales de tu puesto" title="Compras de mi cuaderno"
        subtitle="Copia aquí lo que compraste fuera de la cooperativa. Con tus compras reales comprobamos si el modelo acierta en tu puesto." />

      {!d.consentimiento ? (
        <Card>
          <Text style={s.h3}>Antes de empezar</Text>
          <Text style={[s.body, { marginTop: 8 }]}>
            Usaremos estas compras solo para {d.finalidad.toLowerCase()}. Salen sin tu nombre, RUC ni teléfono, y puedes borrarlas
            o retirar este permiso cuando quieras desde «Mi negocio».
          </Text>
          <Button title="Acepto que se usen así" icon="check" style={{ marginTop: 14 }} onPress={aceptar} />
        </Card>
      ) : (
        <Card>
          <Text style={s.label}>Producto</Text>
          <Chips value={productoId ?? ""} onChange={setProductoId}
            options={(productos.data ?? []).map((p) => ({ value: p.id, label: p.nombre }))} />
          <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
            <View style={{ flex: 1 }}><Field label="Fecha" value={fecha} onChangeText={setFecha} placeholder="AAAA-MM-DD" error={errores.fecha} /></View>
            <View style={{ flex: 1 }}><Field label="Paquetes" keyboardType="number-pad" value={paquetes} onChangeText={setPaquetes} error={errores.paquetes} /></View>
          </View>
          <Field label="Precio por paquete (S/)" keyboardType="decimal-pad" value={precio} onChangeText={setPrecio} error={errores.precio}
            hint="Lo que pagaste por cada saco, caja o jaba." />
          <Text style={s.label}>¿De dónde lo copias?</Text>
          <Chips<Fuente> value={fuente} onChange={setFuente}
            options={[{ value: "CUADERNO", label: "Cuaderno" }, { value: "BOLETA", label: "Boleta" }, { value: "FACTURA", label: "Factura" }]} />
          {error && <Text style={[s.error, { marginTop: 10 }]}>{error}</Text>}
          <Button title="Guardar compra" icon="save" style={{ marginTop: 16 }} disabled={!valido} loading={guardando} onPress={guardar} />
        </Card>
      )}

      <View style={[s.row, { marginTop: 24, marginBottom: 10 }]}>
        <Text style={s.h3}>Registradas</Text>
        <Pill tone={d.compras.length >= 30 ? "green" : "amber"}>{d.compras.length} de 30 para validar el modelo</Pill>
      </View>
      {d.compras.length === 0 && (
        <Empty icon="book-open" title="Aún no hay compras" text="Empieza por las compras de las últimas semanas: fecha, producto, paquetes y precio." />
      )}
      {d.compras.map((c) => (
        <Card key={c.id} style={{ marginBottom: 8, paddingVertical: 12 }}>
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Text style={s.strong}>{c.producto}</Text>
              <Text style={s.small}>{c.fecha} · {c.paquetes} × {soles(c.precio_paquete)} · {c.fuente.toLowerCase()}</Text>
            </View>
            <Button title="Borrar" variant="danger" small onPress={() => borrar(c)} />
          </View>
        </Card>
      ))}
      <Text style={[s.small, { marginTop: 12, color: colors.muted }]}>Estas compras se rotulan como «real». Nunca se mezclan con las simuladas de la demo.</Text>
    </Screen>
  );
}
