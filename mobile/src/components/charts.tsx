/**
 * Gráficos del panel, sin librerías: barras verticales (una serie o apiladas) y rankings.
 * Colores validados para daltonismo: chart (turquesa) y chart2 (coral). El detalle de
 * cada barra aparece en la línea superior al pasar el cursor o tocarla.
 */
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { colors, soles } from "../theme";
import { Card, s } from "./ui";

export type Serie = { nombre: string; color: string };
export type Punto = { clave: string; etiqueta: string; valores: number[]; detalle: string; proyectado?: boolean };

export function Leyenda({ series, conProyeccion }: { series: Serie[]; conProyeccion?: boolean }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14, marginBottom: 8 }}>
      {series.map((x) => (
        <View key={x.nombre} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: x.color }} />
          <Text style={s.small}>{x.nombre}</Text>
        </View>
      ))}
      {conProyeccion && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ width: 12, height: 12, borderRadius: 3, borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.chart }} />
          <Text style={s.small}>Proyección (ML)</Text>
        </View>
      )}
    </View>
  );
}

/** Barras verticales: una serie o varias apiladas; una barra proyectada se dibuja punteada. */
export function Barras({ puntos, series = [{ nombre: "", color: colors.chart }], altura = 180, detalleInicial, seleccionado, onSeleccionar }: {
  puntos: Punto[]; series?: Serie[]; altura?: number; detalleInicial: string; seleccionado?: string; onSeleccionar?: (clave: string) => void;
}) {
  const [foco, setFoco] = useState<string | null>(null);
  const total = (p: Punto) => p.valores.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...puntos.map(total));
  const activo = puntos.find((p) => p.clave === foco);
  const paso = puntos.length > 16 ? 5 : 1; // no se rotula cada barra si no caben
  return (
    <View>
      <Text style={[s.small, { minHeight: 18, marginBottom: 10, color: activo ? colors.ink : colors.muted }]}>{activo?.detalle ?? detalleInicial}</Text>
      <View style={{ height: altura, flexDirection: "row", alignItems: "flex-end", gap: 2, borderBottomWidth: 1, borderBottomColor: colors.line }}>
        {puntos.map((p) => {
          const enfocado = p.clave === foco || p.clave === seleccionado;
          const alto = total(p) > 0 ? `${Math.max(2, (total(p) / max) * 100)}%` as const : 0;
          return (
            <Pressable key={p.clave} accessibilityLabel={p.detalle} onHoverIn={() => setFoco(p.clave)} onHoverOut={() => setFoco(null)}
              onPressIn={() => setFoco(p.clave)} onPress={onSeleccionar ? () => onSeleccionar(p.clave) : undefined}
              style={{ flex: 1, height: "100%", justifyContent: "flex-end" }}>
              {p.proyectado ? (
                <View style={{ height: alto, borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.chart, borderTopLeftRadius: 4, borderTopRightRadius: 4,
                  backgroundColor: enfocado ? colors.brandSoft : colors.brandTint }} />
              ) : (
                // Segmentos apilados de abajo arriba, separados por 2 px del color del fondo.
                <View style={{ height: alto, flexDirection: "column-reverse", gap: 2, opacity: foco && !enfocado ? 0.55 : 1 }}>
                  {p.valores.map((v, i) => v > 0 && (
                    <View key={i} style={{
                      flex: v, minHeight: 2, backgroundColor: enfocado && series.length === 1 ? colors.brandDark : series[i]?.color ?? colors.chart,
                      ...(i === p.valores.length - 1 || p.valores.slice(i + 1).every((x) => x <= 0) ? { borderTopLeftRadius: 4, borderTopRightRadius: 4 } : {}),
                    }} />
                  ))}
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: "row", gap: 2, marginTop: 6 }}>
        {puntos.map((p, i) => (
          <Text key={p.clave} numberOfLines={1} style={[s.small, { flex: 1, fontSize: 11, textAlign: "center" }]}>
            {i === 0 || (i + 1) % paso === 0 ? p.etiqueta : ""}
          </Text>
        ))}
      </View>
    </View>
  );
}

export type Fila = { nombre: string; total: number; detalle?: string };

/** Ranking: barra horizontal proporcional con el valor siempre escrito. */
export function Ranking({ titulo, filas, limite = 6, etiquetas, vacio = "Sin ventas en este período." }: {
  titulo: string; filas: Fila[]; limite?: number; etiquetas?: Record<string, string>; vacio?: string;
}) {
  const max = Math.max(1, ...filas.map((f) => Number(f.total)));
  return (
    <Card style={{ flex: 1, minWidth: 280 }}>
      <Text style={[s.h3, { marginBottom: 12 }]}>{titulo}</Text>
      {filas.length === 0 && <Text style={s.small}>{vacio}</Text>}
      {filas.slice(0, limite).map((f) => (
        <View key={f.nombre} style={{ marginBottom: 12 }}>
          <View style={[s.row, { gap: 12, marginBottom: 5 }]}>
            <Text numberOfLines={1} style={[s.body, { flex: 1, fontSize: 13 }]}>{etiquetas?.[f.nombre] ?? f.nombre}</Text>
            <Text style={[s.strong, { fontSize: 13 }]}>{soles(Number(f.total))}</Text>
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.track }}>
            <View style={{ width: `${(Number(f.total) / max) * 100}%`, height: "100%", borderRadius: 3, backgroundColor: colors.chart }} />
          </View>
          {f.detalle && <Text style={[s.small, { marginTop: 4 }]}>{f.detalle}</Text>}
        </View>
      ))}
    </Card>
  );
}
