/**
 * Validaciones del registro y de la contraseña. Son las mismas reglas que aplica la API
 * (api/src/domain/cuentas.ts y rucValido): la app avisa antes de enviar, la API decide.
 */

export const emailValido = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

/** RUC de SUNAT: 11 dígitos, empieza en 10, 15, 17 o 20 y cumple el dígito verificador (módulo 11). */
export function rucValido(ruc: string) {
  if (!/^(10|15|17|20)\d{9}$/.test(ruc)) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((s, p, i) => s + p * Number(ruc[i]), 0);
  return (11 - (suma % 11)) % 10 === Number(ruc[10]);
}

/** Celular peruano de 9 dígitos que empieza en 9, con o sin +51. Devuelve «+51 987 654 321» o null. */
export function normalizarCelular(texto: string): string | null {
  let d = texto.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("51")) d = d.slice(2);
  if (!/^9\d{8}$/.test(d)) return null;
  return `+51 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
}

export type ReglaPassword = { texto: string; ok: boolean };

/** Reglas visibles mientras la persona escribe su contraseña. */
export function reglasPassword(password: string, email = ""): ReglaPassword[] {
  const usuario = email.split("@")[0]?.toLowerCase() ?? "";
  return [
    { texto: "Al menos 8 caracteres", ok: password.length >= 8 },
    { texto: "Letras y números", ok: /\p{L}/u.test(password) && /\d/.test(password) },
    { texto: "Sin tu correo dentro", ok: !(usuario.length >= 4 && password.toLowerCase().includes(usuario)) },
  ];
}

export const passwordValida = (password: string, email = "") => reglasPassword(password, email).every((r) => r.ok);

/** Fuerza aproximada de 0 a 3 para la barra: largo, variedad de caracteres y reglas cumplidas. */
export function fuerzaPassword(password: string): 0 | 1 | 2 | 3 {
  if (password.length < 8) return password ? 1 : 0;
  const tipos = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (password.length >= 12 && tipos >= 3) return 3;
  return tipos >= 2 ? 2 : 1;
}
