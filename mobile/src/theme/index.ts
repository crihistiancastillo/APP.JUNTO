/**
 * Paleta de Junto (coolors 264653-2a9d8f-e9c46a-f4a261-e76f51).
 * brand y danger son tonos oscurecidos del original para que el texto cumpla contraste AA;
 * chart conserva el turquesa original en barras y gráficos.
 */
export const colors = {
  brand: "#1f7a6f",
  brandDeep: "#1a6a60",
  brandDark: "#264653",
  brandSoft: "#e4f3f0",
  brandTint: "#eef8f6",
  chart: "#2a9d8f",
  chart2: "#e76f51", // segunda serie de los gráficos (coral de la paleta): pasa la validación de daltonismo con chart
  ink: "#264653",
  muted: "#5a6f78",
  line: "#dce4e6",
  canvas: "#fbfaf6",
  white: "#ffffff",
  amber: "#8a5a12",
  amberSoft: "#fdf3e7",
  amberAccent: "#e9c46a",
  orange: "#f4a261",
  coral: "#e76f51",
  danger: "#b8452a",
  dangerSoft: "#fceae5",
  dangerLine: "#f0c7bc",
  track: "#e8eeef",
};

export const fonts = {
  body: "DMSans_400Regular",
  bodyMedium: "DMSans_500Medium",
  bodyBold: "DMSans_700Bold",
  display: "Manrope_700Bold",
  displayHeavy: "Manrope_800ExtraBold",
};

export const radius = { sm: 12, md: 16, lg: 22, xl: 28 };

export const shadow = {
  shadowColor: "#264653",
  shadowOpacity: 0.07,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 8 },
  elevation: 3,
};

export const soles = (n: number | null | undefined) =>
  n == null ? "—" : `S/ ${Number(n).toLocaleString("es-PE", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Fecha y hora de una compra, siempre en horario de Lima. */
export const fechaHora = (fecha: string) =>
  new Date(fecha).toLocaleString("es-PE", { timeZone: "America/Lima", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function tiempoRestante(fecha: string) {
  const ms = new Date(fecha).getTime() - Date.now();
  if (ms <= 0) return "Cerrado";
  const h = Math.floor(ms / 3600_000);
  if (h < 1) return `Cierra en ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (h < 24) return `Cierra en ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "Cierra mañana" : `Quedan ${d} días`;
}
