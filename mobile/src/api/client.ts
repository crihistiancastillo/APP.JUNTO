import { useCallback, useEffect, useState } from "react";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { descargarArchivo, esPanelWeb } from "../platform";

/**
 * Dirección de la API:
 *  1. EXPO_PUBLIC_API_URL, si tiene una dirección (app compilada o API publicada en internet).
 *  2. Si vale "auto" o no existe: el mismo servidor que entrega la app. En desarrollo, Metro reenvía
 *     /api a la API de la computadora (metro.config.js), así que al escanear el QR con Expo Go no hay
 *     que escribir ninguna IP: funciona por Wi-Fi (--lan) y por túnel (--tunnel).
 */
function resolverApiUrl(): string {
  const fija = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (fija && fija !== "auto") {
    // Acepta la dirección de la API con o sin «/api» al final (https://junto-api.onrender.com o …/api).
    const base = fija.replace(/\/+$/, "");
    return base.endsWith("/api") ? base : `${base}/api`;
  }
  if (Platform.OS === "web") return typeof window !== "undefined" ? `${window.location.origin}/api` : "http://localhost:3000/api";
  // Servidor de desarrollo desde el que Expo Go bajó la app: "192.168.1.5:8081" o "abc-8081.exp.direct".
  const servidor = Constants.expoConfig?.hostUri ?? (Constants as any).expoGoConfig?.debuggerHost;
  if (servidor) return `${/exp\.direct|ngrok/.test(servidor) ? "https" : "http"}://${servidor}/api`;
  // En el emulador de Android, el localhost del PC es 10.0.2.2.
  return Platform.OS === "android" ? "http://10.0.2.2:3000/api" : "http://localhost:3000/api";
}
export const API_URL = resolverApiUrl();

let tokenProvider: () => Promise<string | null> = async () => null;
/** AuthContext registra aquí cómo obtener el token vigente (demo o Firebase). */
export const setTokenProvider = (fn: () => Promise<string | null>) => {
  tokenProvider = fn;
};

export class ApiError extends Error {
  /**
   * codigo: "PLATAFORMA" (la cuenta se usa en otra plataforma), "EN_REVISION", "SUSPENDIDA"
   * o "CAMBIAR_PASSWORD". detalles: errores por campo cuando la API rechaza un formulario.
   */
  constructor(public status: number, message: string, public codigo?: string, public detalles?: Record<string, string[]>) {
    super(message);
  }
  /** Primer error de cada campo, o el mensaje general. */
  get mensajeCampos() {
    const primero = this.detalles && Object.values(this.detalles).flat()[0];
    return primero ?? this.message;
  }
}

/** La API decide qué cuentas se usan en el navegador (administrador) y cuáles en la app (socios y mayoristas). */
export const CLIENTE = esPanelWeb ? "web" : "app";

export async function api<T = any>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const token = init.token ?? (await tokenProvider());
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers: {
        "Content-Type": "application/json",
        "X-Junto-Cliente": CLIENTE,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    // En desarrollo se muestra a qué servidor se intentó llegar, para encontrar el problema rápido.
    throw new ApiError(0, `Sin conexión con el servidor. Revisa tu internet.${__DEV__ ? ` (${API_URL})` : ""}`);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "Algo salió mal.", data.codigo, data.detalles);
  return data as T;
}

/** Descarga el CSV de ventas de un mes. Devuelve false si la plataforma no permite descargas. */
export async function descargarVentas(mes: string) {
  if (Platform.OS !== "web") return false;
  const token = await tokenProvider();
  const res = await fetch(`${API_URL}/admin/ventas/exportar?mes=${mes}`, { headers: { Authorization: `Bearer ${token}`, "X-Junto-Cliente": CLIENTE } });
  if (!res.ok) throw new ApiError(res.status, "No se pudo generar el archivo.");
  return descargarArchivo(await res.blob(), `ventas-junto-${mes}.csv`);
}

/** Descarga el dataset del Contrato de Datos (seudonimizado, con la columna origen). Solo en el navegador. */
export async function descargarDataset() {
  if (Platform.OS !== "web") return false;
  const token = await tokenProvider();
  const res = await fetch(`${API_URL}/admin/dataset`, { headers: { Authorization: `Bearer ${token}`, "X-Junto-Cliente": CLIENTE } });
  if (!res.ok) throw new ApiError(res.status, "No se pudo generar el archivo.");
  return descargarArchivo(await res.blob(), "dataset_transacciones.csv");
}

/** Descarga un archivo que genera la API (registro de predicciones, compras reales, mis datos). Solo en el navegador. */
export async function descargarDeApi(ruta: string, nombre: string) {
  if (Platform.OS !== "web") return false;
  const token = await tokenProvider();
  const res = await fetch(API_URL + ruta, { headers: { Authorization: `Bearer ${token}`, "X-Junto-Cliente": CLIENTE } });
  if (!res.ok) throw new ApiError(res.status, "No se pudo generar el archivo.");
  return descargarArchivo(await res.blob(), nombre);
}

/** Carga datos de la API con estados de carga/error y recarga manual. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);

  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { data, error, loading, reload, setData };
}
