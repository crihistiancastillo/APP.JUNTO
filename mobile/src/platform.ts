/** Lo que cambia entre la web y el celular, en un solo lugar. */
import * as SecureStore from "expo-secure-store";
import { Alert as AlertNativo, Platform, useWindowDimensions, type AlertButton } from "react-native";

const esWeb = Platform.OS === "web";

/** La versión web abierta desde el navegador de un celular cuenta como «app»: ahí entran socios, directivas y mayoristas. */
export const esCelularWeb = esWeb && typeof navigator !== "undefined" && /Android|iPhone|iPod|Mobile/i.test(navigator.userAgent ?? "");
/** El panel de la gerencia: la versión web en un ordenador. */
export const esPanelWeb = esWeb && !esCelularWeb;

/** Alert.alert de react-native no hace nada en la web: ahí se usan los diálogos del navegador. */
export const Alert = {
  alert(titulo: string, mensaje?: string, botones?: AlertButton[]) {
    if (!esWeb) return AlertNativo.alert(titulo, mensaje, botones);
    const texto = mensaje ? `${titulo}\n\n${mensaje}` : titulo;
    const accion = botones?.find((b) => b.style !== "cancel");
    if (!accion) return window.alert(texto);
    if (window.confirm(texto)) accion.onPress?.();
  },
};

/** SecureStore no existe en la web; ahí la sesión vive en el almacenamiento del navegador. */
export const almacen = {
  leer: async (clave: string) => (esWeb ? localStorage.getItem(clave) : SecureStore.getItemAsync(clave)),
  guardar: async (clave: string, valor: string) => {
    if (esWeb) localStorage.setItem(clave, valor);
    else await SecureStore.setItemAsync(clave, valor);
  },
  borrar: async (clave: string) => {
    if (esWeb) localStorage.removeItem(clave);
    else await SecureStore.deleteItemAsync(clave);
  },
};

/** Descarga un archivo en la web. En el celular no hay exportación: se devuelve false. */
export function descargarArchivo(contenido: Blob, nombre: string) {
  if (!esWeb) return false;
  const url = URL.createObjectURL(contenido);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  enlace.click();
  URL.revokeObjectURL(url);
  return true;
}

/**
 * Subir una foto desde el equipo. En la web se abre el selector de archivos del navegador y la foto
 * se reduce a 1024 px como máximo (JPG) antes de enviarla, para no pasar el límite de 1 MB.
 * En el celular hace falta el selector de galería (expo-image-picker), que aún no está instalado.
 */
export const puedeSubirFoto = esWeb;

export function elegirFoto(): Promise<string | null> {
  if (!esWeb) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png,image/webp";
    input.onchange = () => {
      const archivo = input.files?.[0];
      if (!archivo) return resolve(null);
      const lector = new FileReader();
      lector.onerror = () => reject(new Error("No se pudo leer la foto."));
      lector.onload = () => {
        const img = new window.Image();
        img.onerror = () => reject(new Error("Ese archivo no es una foto JPG, PNG o WebP."));
        img.onload = () => {
          const escala = Math.min(1, 1024 / Math.max(img.width, img.height));
          const lienzo = document.createElement("canvas");
          lienzo.width = Math.max(1, Math.round(img.width * escala));
          lienzo.height = Math.max(1, Math.round(img.height * escala));
          lienzo.getContext("2d")?.drawImage(img, 0, 0, lienzo.width, lienzo.height);
          resolve(lienzo.toDataURL("image/jpeg", 0.82));
        };
        img.src = String(lector.result);
      };
      lector.readAsDataURL(archivo);
    };
    input.click();
  });
}

/** Ordenador: pantalla ancha con menú lateral y contenido a varias columnas. */
export function useEscritorio() {
  return useWindowDimensions().width >= 1024;
}
