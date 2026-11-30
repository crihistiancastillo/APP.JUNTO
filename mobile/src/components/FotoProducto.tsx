import { useState } from "react";
import { Image, View, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import { API_URL } from "../api/client";
import { colors } from "../theme";
import { Icon } from "./ui";

/**
 * Dirección de la foto de un producto. Las que sube el mayorista llegan como «/api/productos/…»
 * y se completan con la dirección de la API; las externas solo se aceptan por https.
 */
export function urlImagen(u: string | null | undefined): string | null {
  if (!u) return null;
  if (u.startsWith("/api/")) return API_URL.replace(/\/api\/?$/, "") + u;
  // data:image/… solo aparece en la vista previa de una foto elegida que aún no se sube.
  return u.startsWith("https://") || u.startsWith("data:image/") ? u : null;
}

/**
 * Foto del producto con respaldo: si no hay foto o no carga (sin internet, enlace roto),
 * se ve el ícono del paquete en el mismo espacio, sin saltos en la pantalla.
 */
export function FotoProducto({ url, nombre, tamano, alto, radio = 14, icono = 20, style }: {
  url: string | null | undefined;
  /** Para lectores de pantalla: «Foto de Arroz superior». */
  nombre?: string;
  /** Lado del cuadrado; sin él ocupa todo el contenedor. */
  tamano?: number;
  alto?: DimensionValue;
  radio?: number;
  icono?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const uri = urlImagen(url);
  const [fallida, setFallida] = useState<string | null>(null);
  const caja: ViewStyle = {
    width: tamano ?? "100%", height: alto ?? tamano ?? "100%", borderRadius: radio,
    backgroundColor: colors.brandSoft, overflow: "hidden", alignItems: "center", justifyContent: "center",
  };
  return (
    <View style={[caja, style]} accessibilityRole={uri ? "image" : undefined} accessibilityLabel={nombre ? `Foto de ${nombre}` : undefined}>
      {uri && fallida !== uri ? (
        <Image source={{ uri }} onError={() => setFallida(uri)} resizeMode="cover" accessibilityIgnoresInvertColors
          style={{ width: "100%", height: "100%" }} />
      ) : (
        <Icon name="package" size={icono} color={colors.brand} />
      )}
    </View>
  );
}
