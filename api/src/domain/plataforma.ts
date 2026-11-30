/**
 * Dónde se usa cada cuenta: el panel del administrador en el navegador; socios y
 * mayoristas en la app del celular. La app indica su plataforma en la cabecera
 * X-Junto-Cliente. Es una regla de producto, no una barrera de seguridad: la
 * confidencialidad la garantizan los permisos por rol de cada ruta.
 */
export type Cliente = "web" | "app";
export type ModoAcceso = "estricto" | "libre";

export const leerCliente = (valor: unknown): Cliente | null => (valor === "web" || valor === "app" ? valor : null);

export function motivoBloqueo(rol: string, cliente: Cliente | null, modo: ModoAcceso): string | null {
  if (modo === "libre" || !cliente) return null;
  if (cliente === "web" && rol !== "ADMINISTRADOR") {
    return "Las cuentas de socios y mayoristas se usan desde la app Junto en el celular. En el navegador solo se abre el panel de administración.";
  }
  if (cliente === "app" && rol === "ADMINISTRADOR") {
    return "El panel de administración se abre en el navegador de un ordenador.";
  }
  return null;
}
