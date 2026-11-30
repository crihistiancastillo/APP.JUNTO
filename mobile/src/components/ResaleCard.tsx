import { useState } from "react";
import { Text, View } from "react-native";
import { FotoProducto } from "./FotoProducto";
import { calcularReventa, delEmpaque, elEmpaque, empaque, margenPorMayor, plural } from "../logic/reventa";
import { colors, fonts, soles } from "../theme";
import { Card, Field, Icon, s } from "./ui";

export type Recomendacion = {
  producto_id: string; producto: string; unidad_medida: string; unidades_por_paquete: number; unidad_venta: string;
  imagen_url?: string | null;
  /** Monto de compra del paquete: lo último que pagó el socio o, si nunca compró, el precio de lista. */
  costo_paquete: number; origen_costo: "MI_COMPRA" | "LISTA";
  /** Aporte al fondo de la cooperativa sobre cada compra (2 %). */
  aporte_pct?: number;
  recargo_pct: number; confianza: number | null; modelo: string;
  precio_venta_unidad: number; precio_venta_paquete?: number; margen_mayor_pct?: number;
  fuente?: "ventas_reales" | "simulado" | "regla"; observaciones?: number;
};

const dinero = (n: number) => soles(Math.round(n * 100) / 100);

function Linea({ etiqueta, valor, signo, fuerte }: { etiqueta: string; valor: number; signo?: "+"; fuerte?: boolean }) {
  return (
    <View style={[s.row, { paddingVertical: 6 }]}>
      <Text style={[fuerte ? s.strong : s.body, { fontSize: 13, flexShrink: 1 }]}>{etiqueta}</Text>
      <Text style={{ fontFamily: fuerte ? fonts.bodyBold : fonts.body, fontSize: 13, color: colors.ink }}>{signo ? `${signo} ` : ""}{dinero(valor)}</Text>
    </View>
  );
}

function Cifra({ etiqueta, valor, fuerte }: { etiqueta: string; valor: string; fuerte?: boolean }) {
  return (
    <View style={{ flex: 1, minWidth: 110 }}>
      <Text style={s.small}>{etiqueta}</Text>
      <Text style={{ fontFamily: fonts.display, fontSize: fuerte ? 22 : 16, color: fuerte ? colors.brandDeep : colors.ink, marginTop: 2 }}>{valor}</Text>
    </View>
  );
}

/**
 * Convierte una compra por mayor en precio de venta. El costo real incluye el aporte a la
 * cooperativa: un socio que lo olvida vende por debajo de lo que de verdad le costó.
 * Con `porMayor` (directiva) muestra además el precio para revender el paquete cerrado.
 */
export function ResaleCard({ r, compacta, porMayor }: { r: Recomendacion; compacta?: boolean; porMayor?: boolean }) {
  const [monto, setMonto] = useState(String(r.costo_paquete));
  const [margen, setMargen] = useState(String(r.margen_mayor_pct ?? margenPorMayor(r.recargo_pct)));
  const montoNum = Number(monto.replace(",", "."));
  const margenNum = Number(margen.replace(",", "."));
  const montoValido = montoNum > 0 && montoNum <= 100_000;
  const margenValido = margen !== "" && margenNum >= 0 && margenNum <= 100;
  const aportePct = r.aporte_pct ?? 0;
  const upp = r.unidades_por_paquete;
  const v = calcularReventa(montoValido ? montoNum : r.costo_paquete, upp, r.recargo_pct, aportePct, margenValido ? margenNum : undefined);
  const paq = empaque(r.unidad_medida);
  const uv = r.unidad_venta;

  const confianza = `confianza ${Math.round((r.confianza ?? 0) * 100)} %`;
  const fuente = r.modelo === "regla" || r.fuente === "regla"
    ? "Estimación por categoría: el servicio de predicción no está disponible."
    : r.fuente === "ventas_reales"
      ? `Machine learning con ${r.observaciones} ventas reales de los socios (${confianza}).`
      : `Machine learning (${confianza}). Aún hay pocas ventas de esta categoría.`;

  return (
    <Card style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        {compacta ? (
          <View style={s.iconTile}><Icon name="trending-up" color={colors.brand} /></View>
        ) : (
          <FotoProducto url={r.imagen_url} nombre={r.producto} tamano={48} />
        )}
        <View style={{ flex: 1 }}>
          <Text style={s.h3}>{compacta ? "¿A cuánto venderlo?" : r.producto}</Text>
          <Text style={s.small}>{r.unidad_medida} · rinde {upp} {plural(upp, uv)}</Text>
        </View>
      </View>

      <View style={{ marginTop: 14 }}>
        <Field label={`Monto de compra ${delEmpaque(paq)} (S/)`} keyboardType="decimal-pad" value={monto} onChangeText={setMonto}
          hint={r.origen_costo === "MI_COMPRA" ? "Lo que pagaste en tu última compra. Puedes cambiarlo." : "Precio de lista. Escribe lo que pagaste."}
          error={montoValido ? null : "Escribe un monto mayor que cero."} />
      </View>

      {/* Desglose: el socio ve de dónde sale el costo real antes de ver el precio. */}
      <View style={{ padding: 12, borderRadius: 14, backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.line }}
        accessibilityLabel={`Costo real ${delEmpaque(paq)}: ${dinero(v.costo_real_paquete)}, que incluye ${dinero(v.aporte_paquete)} de aporte a la cooperativa`}>
        <Linea etiqueta="Monto de compra" valor={v.monto_compra} />
        <Linea etiqueta={`Aporte a la cooperativa (${aportePct} %)`} valor={v.aporte_paquete} signo="+" />
        <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 4 }} />
        <Linea etiqueta={`Costo real ${delEmpaque(paq)}`} valor={v.costo_real_paquete} fuerte />
        <Linea etiqueta={`Costo por ${uv}`} valor={v.costo_unidad} />
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 14 }}>
        <Cifra etiqueta={`Véndelo por ${uv}`} valor={dinero(v.precio_venta_unidad)} fuerte />
        <Cifra etiqueta={`Ganas por ${uv}`} valor={dinero(v.ganancia_unidad)} />
      </View>
      <View style={s.divider} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Cifra etiqueta={`Vendes ${elEmpaque(paq)} en`} valor={dinero(v.ingreso_paquete)} />
        <Cifra etiqueta={`Ganas por ${paq}`} valor={dinero(v.ganancia_paquete)} />
      </View>

      {porMayor && (
        <View style={{ marginTop: 16, padding: 14, borderRadius: 16, backgroundColor: colors.amberSoft }}>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center", marginBottom: 10 }}>
            <Icon name="layers" size={16} color={colors.amber} />
            <Text style={s.strong}>Venta por mayor (por {paq})</Text>
          </View>
          <Field label="Margen por mayor (%)" keyboardType="decimal-pad" value={margen} onChangeText={setMargen}
            hint={`Sugerido: ${margenPorMayor(r.recargo_pct)} %. Ganas menos por ${uv}, pero vendes todo de una vez.`}
            error={margenValido ? null : "Escribe un margen entre 0 y 100."} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
            <Cifra etiqueta={`Precio ${delEmpaque(paq)}`} valor={dinero(v.precio_venta_paquete)} fuerte />
            <Cifra etiqueta={`Ganas por ${paq}`} valor={dinero(v.ganancia_paquete_mayor)} />
          </View>
        </View>
      )}

      <Text style={[s.small, { marginTop: 12, lineHeight: 18 }]}>Recargo por menor de {r.recargo_pct} %. {fuente}</Text>
    </Card>
  );
}
