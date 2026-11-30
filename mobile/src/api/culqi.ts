/**
 * Tokenización de medios de pago desde la app.
 *
 * Con Culqi (EXPO_PUBLIC_CULQI_PUBLIC_KEY): la tarjeta y el código de Yape van directo a Culqi
 * con la llave pública; nuestra API solo recibe el token y crea el cargo con la llave secreta.
 * Sin llave pública la API usa la pasarela simulada y aquí se devuelven tokens de prueba:
 *   - tarjeta terminada en 0002 → "tok_rechazo" (el banco la rechaza)
 *   - transferencia con número de operación terminado en 0000 → "trf_rechazo" (no se encuentra)
 * Plin y transferencia solo se ofrecen con la pasarela simulada o con conciliación bancaria
 * (la API decide los medios disponibles en GET /cooperativa → medios_pago).
 */
const PUBLIC_KEY = process.env.EXPO_PUBLIC_CULQI_PUBLIC_KEY;

async function crearToken(path: string, body: object) {
  const res = await fetch(`https://secure.culqi.com/v2/tokens${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${PUBLIC_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.user_message ?? "No se pudo validar el medio de pago.");
  return data.id as string;
}

export const culqiActivo = !!PUBLIC_KEY;

export function tokenTarjeta(card: { numero: string; cvv: string; mes: string; anio: string; email: string }) {
  const numero = card.numero.replace(/\s/g, "");
  if (!PUBLIC_KEY) return Promise.resolve(numero.endsWith("0002") ? "tok_rechazo" : "tok_demo");
  return crearToken("", {
    card_number: numero,
    cvv: card.cvv,
    expiration_month: card.mes,
    expiration_year: card.anio.length === 2 ? `20${card.anio}` : card.anio,
    email: card.email,
  });
}

export function tokenYape(datos: { celular: string; otp: string; montoSoles: number }) {
  if (!PUBLIC_KEY) return Promise.resolve("tok_demo");
  return crearToken("/yape", {
    number_phone: datos.celular,
    otp: datos.otp,
    amount: Math.round(datos.montoSoles * 100),
  });
}

/** Plin (pasarela simulada): la confirmación la da el celular afiliado. */
export function tokenPlin(_datos: { celular: string }) {
  return Promise.resolve("tok_demo");
}

/** Transferencia: la API concilia el número de operación con la cuenta de la cooperativa. */
export function tokenTransferencia(numeroOperacion: string) {
  return Promise.resolve(numeroOperacion.endsWith("0000") ? "trf_rechazo" : `trf_${numeroOperacion}`);
}

/** Formatea el número de tarjeta en grupos de 4 mientras se escribe. */
export const formatoTarjeta = (t: string) => t.replace(/\D/g, "").slice(0, 19).replace(/(\d{4})(?=\d)/g, "$1 ");
