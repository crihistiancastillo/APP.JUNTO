/** Reglas de las cuentas que crea cada persona desde la app (registro y cambio de contraseña). */

/**
 * Celular peruano: 9 dígitos que empiezan en 9, con o sin el código +51.
 * Devuelve el número con formato «+51 987 654 321» o null si no es válido.
 */
export function normalizarCelular(texto: string): string | null {
  let d = texto.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("51")) d = d.slice(2);
  if (!/^9\d{8}$/.test(d)) return null;
  return `+51 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
}

const COMUNES = new Set(["12345678", "123456789", "password", "contraseña", "qwerty123", "junto123", "junto2026"]);

/**
 * Contraseña elegida por la persona: al menos 8 caracteres, con letras y números,
 * que no sea una de las más usadas ni contenga su correo. Devuelve el problema o null.
 */
export function problemaPassword(password: string, email?: string): string | null {
  if (password.length < 8) return "Usa al menos 8 caracteres.";
  if (password.length > 200) return "La contraseña es demasiado larga.";
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return "Combina letras y números.";
  if (COMUNES.has(password.toLowerCase())) return "Esa contraseña es muy común. Elige otra.";
  const usuario = email?.split("@")[0]?.toLowerCase();
  if (usuario && usuario.length >= 4 && password.toLowerCase().includes(usuario)) return "No uses tu correo dentro de la contraseña.";
  return null;
}

/** Roles que una persona puede elegir al registrarse. La gerencia y la directiva se asignan, no se eligen. */
export const ROLES_REGISTRO = ["COMERCIANTE", "MAYORISTA"] as const;
