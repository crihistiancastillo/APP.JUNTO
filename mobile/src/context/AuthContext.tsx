import { signInWithEmailAndPassword, signOut } from "firebase/auth";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, setTokenProvider } from "../api/client";
import type { Usuario } from "../api/types";
import { auth, firebaseConfigurado } from "../firebase";
import { registrarDispositivo } from "../notifications";
import { almacen } from "../platform";

type AuthState = {
  usuario: Usuario | null;
  cargando: boolean;
  /** Correo guardado con «Recordar mi correo» (no se guarda la contraseña). */
  correoRecordado: string | null;
  iniciarSesion: (email: string, password: string, recordar?: boolean) => Promise<void>;
  cerrarSesion: () => Promise<void>;
  /** Guarda el token nuevo que entrega la API al cambiar la contraseña. */
  actualizarToken: (token: string) => Promise<void>;
  /**
   * Crea la contraseña propia tras entrar con una temporal. Si la app se reinició y ya no
   * tiene la temporal en memoria, la pide (actual).
   */
  crearPasswordPropia: (nueva: string, actual?: string) => Promise<void>;
  /** true si la app aún recuerda la contraseña temporal con la que se entró. */
  tieneTemporal: boolean;
};

const AuthContext = createContext<AuthState | null>(null);
const CLAVE_TOKEN = "junto.sesion";
const CLAVE_CORREO = "junto.correo";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [correoRecordado, setCorreoRecordado] = useState<string | null>(null);
  const tokenSesion = useRef<string | null>(null);
  // La temporal solo vive en memoria, nunca en el almacenamiento del teléfono.
  const temporal = useRef<string | null>(null);
  const [cargando, setCargando] = useState(true);

  // El cliente HTTP pide el token aquí: de sesión o Firebase ID token (se renueva solo).
  // Se registra durante el render y no en un efecto: los efectos de las pantallas
  // hijas corren antes que los del provider y pedirían datos sin token.
  setTokenProvider(async () => tokenSesion.current ?? (await auth?.currentUser?.getIdToken()) ?? null);

  // Restaurar sesión al abrir la app.
  useEffect(() => {
    (async () => {
      try {
        setCorreoRecordado(await almacen.leer(CLAVE_CORREO));
        const guardado = await almacen.leer(CLAVE_TOKEN);
        if (guardado) {
          tokenSesion.current = guardado;
          setUsuario(await api<Usuario>("/me"));
        } else if (auth) {
          await auth.authStateReady();
          if (auth.currentUser) setUsuario(await api<Usuario>("/me"));
        }
      } catch {
        tokenSesion.current = null;
        await almacen.borrar(CLAVE_TOKEN);
      } finally {
        setCargando(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (usuario && !usuario.debe_cambiar_password) registrarDispositivo();
  }, [usuario?.id, usuario?.debe_cambiar_password]);

  const value = useMemo<AuthState>(() => ({
    usuario,
    cargando,
    correoRecordado,
    tieneTemporal: !!temporal.current,
    async iniciarSesion(email, password, recordar = false) {
      const correo = email.trim().toLowerCase();
      if (recordar) await almacen.guardar(CLAVE_CORREO, correo);
      else await almacen.borrar(CLAVE_CORREO);
      setCorreoRecordado(recordar ? correo : null);
      if (firebaseConfigurado && auth) {
        const ok = await signInWithEmailAndPassword(auth, correo, password).then(() => true, () => false);
        if (ok) {
          setUsuario(await api<Usuario>("/me"));
          return;
        }
        // Las cuentas creadas desde la app tienen contraseña en la API: se intenta ahí.
      }
      const { token, usuario } = await api<{ token: string; usuario: Usuario }>("/auth/login", {
        body: { email: correo, password },
      });
      tokenSesion.current = token;
      temporal.current = usuario.debe_cambiar_password ? password : null;
      await almacen.guardar(CLAVE_TOKEN, token);
      setUsuario(usuario);
    },
    async cerrarSesion() {
      tokenSesion.current = null;
      temporal.current = null;
      await almacen.borrar(CLAVE_TOKEN);
      if (auth?.currentUser) await signOut(auth);
      setUsuario(null);
    },
    async actualizarToken(token) {
      tokenSesion.current = token;
      await almacen.guardar(CLAVE_TOKEN, token);
    },
    async crearPasswordPropia(nueva, actual) {
      const { token } = await api<{ token: string }>("/me/password", { body: { actual: actual ?? temporal.current, nueva } });
      temporal.current = null;
      tokenSesion.current = token;
      await almacen.guardar(CLAVE_TOKEN, token);
      setUsuario(await api<Usuario>("/me"));
    },
  }), [usuario, cargando, correoRecordado]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de AuthProvider");
  return ctx;
}
