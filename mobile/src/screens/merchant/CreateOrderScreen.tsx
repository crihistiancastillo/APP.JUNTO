import { useNavigation } from "@react-navigation/native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Alert } from "../../platform";
import { api, ApiError, useApi } from "../../api/client";
import type { Cooperativa, Producto } from "../../api/types";
import { EvaluacionModelo, type Evaluacion } from "../../components/EvaluacionModelo";
import { Button, Card, Chips, Field, Icon, Loading, PageTitle, s, Screen } from "../../components/ui";
import { colors, fechaHora, fonts, soles } from "../../theme";

type Sugerencia = { producto_id: string; producto: string; unidad_medida: string; mayorista: string; cantidad_estimada: number; confianza: number };
type Plazo = "1" | "2" | "3" | "5" | "7";
type Hora = "12" | "18" | "20";

/** Iniciar compra grupal: solo la directiva de la zona (con «extend» Ver demanda sugerida por zona). */
export function CreateOrderScreen() {
  const nav = useNavigation<any>();
  const productos = useApi<Producto[]>("/productos");
  const sugerida = useApi<Sugerencia[]>("/demanda/sugerida");
  const coop = useApi<Cooperativa>("/cooperativa");
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState("Todas");
  const [productoId, setProductoId] = useState<string | null>(null);
  const [cantidad, setCantidad] = useState("");
  const [meta, setMeta] = useState("");
  const [plazo, setPlazo] = useState<Plazo>("2");
  const [hora, setHora] = useState<Hora>("18");
  const [nota, setNota] = useState("");
  const [publicando, setPublicando] = useState(false);

  const categorias = useMemo(() => ["Todas", ...new Set((productos.data ?? []).map((p) => p.categoria))], [productos.data]);
  const visibles = (productos.data ?? []).filter((p) =>
    (categoria === "Todas" || p.categoria === categoria) && p.nombre.toLowerCase().includes(busqueda.toLowerCase()));
  const producto = productos.data?.find((p) => p.id === productoId);
  const tramoMax = producto?.tramos.at(-1);

  const elegir = (p: Producto, metaSugerida?: number) => {
    setProductoId(p.id);
    // La meta por defecto es el tramo de mayor descuento (o la demanda estimada si es mayor).
    setMeta(String(Math.max(metaSugerida ?? 0, p.tramos.at(-1)?.cantidad_minima ?? 10)));
  };

  const entero = (t: string) => /^\d+$/.test(t.trim());
  const errores = {
    cantidad: !cantidad || (entero(cantidad) && Number(cantidad) > 0) ? null : "Escribe un número entero mayor que cero o déjalo vacío.",
    meta: !entero(meta) || Number(meta) < 1 ? "Escribe la meta como un número entero de paquetes (1 o más)."
      : Number(meta) > 100_000 ? "La meta no puede pasar de 100,000 paquetes."
      : Number(meta) < Number(cantidad || 0) ? "El volumen meta debe cubrir al menos tu compra." : null,
  };
  // La hora de cierre es de Lima, sin importar dónde esté quien usa la app.
  const diaLima = new Date(Date.now() - 5 * 3600_000 + Number(plazo) * 86_400_000).toISOString().slice(0, 10);
  const limite = new Date(diaLima + "T" + hora + ":00:00-05:00");

  // PROY: cada vez que cambian el producto o la meta, el modelo la evalúa (con una pausa para no consultar en cada tecla).
  const [evaluacion, setEvaluacion] = useState<Evaluacion | null>(null);
  const [evaluando, setEvaluando] = useState(false);
  const [errorEval, setErrorEval] = useState<string | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const turno = useRef(0);
  useEffect(() => {
    setConfirmado(false);
    if (!producto || errores.meta && !/cubrir/.test(errores.meta)) {
      setEvaluacion(null);
      setErrorEval(null);
      return;
    }
    const mio = ++turno.current;
    setEvaluando(true);
    const t = setTimeout(async () => {
      try {
        const r = await api<Evaluacion>("/demanda/evaluar", { body: { producto_id: producto.id, meta: Number(meta) } });
        if (mio === turno.current) { setEvaluacion(r); setErrorEval(null); }
      } catch (e) {
        if (mio === turno.current) { setEvaluacion(null); setErrorEval((e as Error).message); }
      } finally {
        if (mio === turno.current) setEvaluando(false);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [producto?.id, meta]);

  const evaluada = !!evaluacion && evaluacion.meta === Number(meta) && !evaluando;
  const valido = !!producto && !errores.cantidad && !errores.meta && evaluada && (!evaluacion!.requiere_confirmacion || confirmado);

  const publicar = async () => {
    if (!producto) return;
    setPublicando(true);
    try {
      const creado = await api<{ id: string; codigo: string }>("/pedidos-grupales", {
        body: { producto_id: producto.id, mi_cantidad: cantidad ? Number(cantidad) : undefined, meta_unidades: Number(meta), fecha_limite: limite.toISOString(),
                nota: nota || undefined, prediccion_id: evaluacion?.id, confirmo_riesgo: confirmado || undefined },
      });
      nav.replace("DetallePedido", { id: creado.id });
    } catch (e) {
      const err = e as ApiError;
      Alert.alert(err.codigo === "CONFIRMAR_RIESGO" ? "Confirma el riesgo" : "No se pudo iniciar la compra", err.message);
    } finally {
      setPublicando(false);
    }
  };

  return (
    <Screen>
      <PageTitle eyebrow="Directiva de la zona" title="¿Qué volumen comprará la zona?" subtitle="Elige cualquier producto y el volumen meta. Avisaremos a los comercios para que se sumen." />

      {!!sugerida.data?.length && (
        <>
          <Text style={[s.label, { marginBottom: 10 }]}>Demanda estimada en tu zona esta semana</Text>
          {sugerida.data.slice(0, 3).map((sug) => {
            const p = productos.data?.find((x) => x.id === sug.producto_id);
            return (
              <Pressable key={sug.producto_id} disabled={!p} onPress={() => p && elegir(p, sug.cantidad_estimada)}
                style={[s.row, { padding: 14, borderRadius: 16, marginBottom: 8, backgroundColor: productoId === sug.producto_id ? colors.brandSoft : colors.white, borderWidth: 1, borderColor: colors.line }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.strong}>{sug.producto}</Text>
                  <Text style={s.small}>{sug.mayorista} · confianza {Math.round(sug.confianza * 100)}%</Text>
                </View>
                <Text style={{ fontFamily: fonts.display, color: colors.brand }}>~{sug.cantidad_estimada}</Text>
              </Pressable>
            );
          })}
        </>
      )}

      <Text style={[s.label, { marginTop: 16 }]}>Producto del catálogo</Text>
      <Field label="" placeholder="Buscar producto" value={busqueda} onChangeText={setBusqueda} />
      <Chips value={categoria} onChange={setCategoria} options={categorias.map((c) => ({ value: c, label: c }))} />
      <View style={{ marginTop: 12 }}>
        {productos.loading && <Loading />}
        {visibles.map((p) => {
          const activo = p.id === productoId;
          return (
            <Pressable key={p.id} onPress={() => elegir(p)}
              style={[s.row, { padding: 14, borderRadius: 16, marginBottom: 8, borderWidth: 1.5, backgroundColor: colors.white, borderColor: activo ? colors.brand : colors.line }]}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={s.strong}>{p.nombre}</Text>
                <Text style={s.small}>{p.mayorista} · {p.unidad_medida}</Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Text style={s.strong}>{soles(p.precio_unitario)}</Text>
                {p.tramos.length > 0 && <Text style={[s.small, { color: colors.brand }]}>hasta −{p.tramos.at(-1)!.porcentaje}%</Text>}
              </View>
              {activo && <View style={{ marginLeft: 10 }}><Icon name="check-circle" color={colors.brand} /></View>}
            </Pressable>
          );
        })}
      </View>

      {producto && (
        <Card style={{ marginTop: 16 }}>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}><Field label="Volumen meta (unidades)" keyboardType="number-pad" value={meta} onChangeText={setMeta} error={errores.meta} /></View>
            <View style={{ flex: 1 }}><Field label="Tu compra (opcional)" keyboardType="number-pad" value={cantidad} onChangeText={setCantidad} error={errores.cantidad} /></View>
          </View>
          {tramoMax && (
            <Text style={[s.small, { marginTop: -6, marginBottom: 14 }]}>
              Con {tramoMax.cantidad_minima} unidades el precio baja a {soles(producto.precio_unitario * (1 - tramoMax.porcentaje / 100))}.
            </Text>
          )}
          <EvaluacionModelo evaluacion={evaluacion} cargando={evaluando} error={errorEval} confirmado={confirmado} onConfirmar={setConfirmado} />
          <Text style={s.label}>Cierra en</Text>
          <Chips<Plazo> value={plazo} onChange={setPlazo}
            options={(["1", "2", "3", "5", "7"] as Plazo[]).filter((d) => Number(d) <= (coop.data?.dias_max_abierta ?? 7))
              .map((d) => ({ value: d, label: d === "1" ? "1 día" : `${d} días` }))} />
          <Text style={[s.label, { marginTop: 14 }]}>Hora de cierre</Text>
          <Chips<Hora> value={hora} onChange={setHora}
            options={[{ value: "12", label: "12:00 m." }, { value: "18", label: "6:00 p. m." }, { value: "20", label: "8:00 p. m." }]} />
          <Text style={[s.small, { marginTop: 10, marginBottom: 6 }]}>Cierre automático: {fechaHora(limite.toISOString())}{"\n"}El precio queda fijo hasta terminar la compra.</Text>
          {coop.data && (
            <View style={{ padding: 12, borderRadius: 14, backgroundColor: colors.brandTint, marginBottom: 16, gap: 3 }}>
              <Text style={[s.small, { fontFamily: fonts.bodyBold, color: colors.ink }]}>Cronograma máximo de esta compra</Text>
              <Text style={s.small}>Respuesta del mayorista: hasta {fechaHora(new Date(limite.getTime() + coop.data.horas_respuesta * 3600_000).toISOString())}</Text>
              <Text style={s.small}>Pago de los socios: hasta {fechaHora(new Date(limite.getTime() + (coop.data.horas_respuesta + coop.data.horas_pago) * 3600_000).toISOString())}</Text>
              <Text style={s.small}>Entrega: hasta {fechaHora(new Date(limite.getTime() + (coop.data.horas_respuesta + coop.data.horas_pago) * 3600_000 + coop.data.dias_max_entrega * 86_400_000).toISOString())}</Text>
            </View>
          )}
          <Field label="Detalles (opcional)" placeholder="Calidad, presentación o condiciones de entrega…" multiline value={nota} onChangeText={setNota} />
          <Button title={evaluacion?.requiere_confirmacion && !confirmado ? "Confirma el riesgo para publicar" : "Iniciar compra grupal"}
            icon="check" disabled={!valido} loading={publicando} onPress={publicar} />
        </Card>
      )}
    </Screen>
  );
}
