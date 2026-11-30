import { useNavigation, useRoute } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Alert } from "../../platform";
import { api, useApi } from "../../api/client";
import { culqiActivo, formatoTarjeta, tokenPlin, tokenTarjeta, tokenTransferencia, tokenYape } from "../../api/culqi";
import type { Cooperativa, MetodoPago } from "../../api/types";
import { Button, Card, Chips, ErrorBox, Field, Icon, Loading, PageTitle, Pill, s, Screen, type IconName } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { colors, fechaHora, fonts, soles } from "../../theme";

type Banco = "BCP" | "BBVA" | "INTERBANK" | "SCOTIABANK" | "BANCO_NACION";
const BANCOS: { value: Banco; label: string }[] = [
  { value: "BCP", label: "BCP" }, { value: "BBVA", label: "BBVA" }, { value: "INTERBANK", label: "Interbank" },
  { value: "SCOTIABANK", label: "Scotiabank" }, { value: "BANCO_NACION", label: "Banco de la Nación" },
];
const MEDIOS: Record<MetodoPago, { titulo: string; detalle: string; icono: IconName }> = {
  YAPE: { titulo: "Yape", detalle: "Con tu código de aprobación", icono: "smartphone" },
  PLIN: { titulo: "Plin", detalle: "Desde la app de tu banco", icono: "smartphone" },
  TARJETA: { titulo: "Tarjeta", detalle: "Débito o crédito", icono: "credit-card" },
  TRANSFERENCIA: { titulo: "Transferencia", detalle: "A la cuenta de la cooperativa", icono: "repeat" },
};

function Medio({ m, activo, onPress }: { m: MetodoPago; activo: boolean; onPress: () => void }) {
  const d = MEDIOS[m];
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: activo }} accessibilityLabel={`${d.titulo}: ${d.detalle}`}
      style={{ flexBasis: "47%", flexGrow: 1, minHeight: 64, padding: 12, borderRadius: 16, borderWidth: activo ? 2 : 1,
        borderColor: activo ? colors.brand : colors.line, backgroundColor: activo ? colors.brandTint : colors.white, flexDirection: "row", gap: 10, alignItems: "center" }}>
      <Icon name={d.icono} size={18} color={activo ? colors.brand : colors.muted} />
      <View style={{ flex: 1 }}>
        <Text style={[s.strong, { fontSize: 14 }]}>{d.titulo}</Text>
        <Text style={[s.small, { fontSize: 11 }]}>{d.detalle}</Text>
      </View>
    </Pressable>
  );
}

function Dato({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <View style={[s.row, { paddingVertical: 5 }]}>
      <Text style={s.small}>{etiqueta}</Text>
      <Text selectable style={{ fontFamily: fonts.bodyBold, fontSize: 13, color: colors.ink, flexShrink: 1, textAlign: "right", marginLeft: 12 }}>{valor}</Text>
    </View>
  );
}

/** Pagar su parte del pedido. Los medios disponibles los decide la API según la pasarela configurada. */
export function PaymentScreen() {
  const nav = useNavigation<any>();
  const { participacionId, monto, subtotal, aporte, codigo, limite, cooperativa } = useRoute<any>().params;
  const { usuario } = useAuth();
  const coop = useApi<Cooperativa>("/cooperativa");
  const medios = coop.data?.medios_pago ?? (["YAPE", "TARJETA"] as MetodoPago[]);
  const cuenta = coop.data?.cuenta_transferencia;
  const [metodo, setMetodo] = useState<MetodoPago>("YAPE");
  const [celular, setCelular] = useState("");
  const [otp, setOtp] = useState("");
  const [tarjeta, setTarjeta] = useState({ numero: "", mes: "", anio: "", cvv: "" });
  const [banco, setBanco] = useState<Banco>("BCP");
  const [operacion, setOperacion] = useState("");
  const [pagando, setPagando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Si el medio elegido no está habilitado (por ejemplo, con Culqi real no hay Plin), se usa el primero disponible.
  useEffect(() => { if (coop.data && !medios.includes(metodo)) setMetodo(medios[0]); }, [coop.data]);

  const celularOk = /^9\d{8}$/.test(celular);
  const valido = {
    YAPE: celularOk && /^\d{6}$/.test(otp),
    PLIN: celularOk,
    TARJETA: tarjeta.numero.replace(/\s/g, "").length >= 15 && /^(0[1-9]|1[0-2])$/.test(tarjeta.mes) && /^\d{2}(\d{2})?$/.test(tarjeta.anio) && /^\d{3,4}$/.test(tarjeta.cvv),
    TRANSFERENCIA: /^\d{6,12}$/.test(operacion),
  }[metodo];

  const pagar = async () => {
    setPagando(true);
    setError(null);
    try {
      const token = metodo === "YAPE" ? await tokenYape({ celular, otp, montoSoles: monto })
        : metodo === "PLIN" ? await tokenPlin({ celular })
        : metodo === "TARJETA" ? await tokenTarjeta({ ...tarjeta, email: usuario!.email })
        : await tokenTransferencia(operacion);
      await api(`/participaciones/${participacionId}/pagar`, {
        body: { metodo, token, ...(metodo === "TRANSFERENCIA" ? { banco, numero_operacion: operacion } : {}) },
      });
      Alert.alert("Pago confirmado", `Pagaste ${soles(monto)} de la compra ${codigo} con ${MEDIOS[metodo].titulo}. Te avisaremos cuando se programe la entrega.`,
        [{ text: "Ver pedido", onPress: () => nav.goBack() }]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPagando(false);
    }
  };

  if (coop.error) return <Screen><ErrorBox message={coop.error} onRetry={coop.reload} /></Screen>;
  if (!coop.data) return <Screen><Loading /></Screen>;

  return (
    <Screen>
      <PageTitle eyebrow={`Compra ${codigo}`} title={`Paga ${soles(monto)}`}
        subtitle={`Le pagas a ${cooperativa ?? coop.data.nombre_corto}, que compra al mayorista a nombre de todos. Si la compra no se entrega, te devolvemos el dinero.`} />
      {subtotal != null && (
        <Card style={{ marginBottom: 16 }}>
          <View style={s.row}><Text style={s.small}>Tu parte de la compra</Text><Text style={s.body}>{soles(subtotal)}</Text></View>
          <View style={[s.row, { marginTop: 6 }]}><Text style={s.small}>Aporte al fondo de la cooperativa ({coop.data.aporte_pct} %)</Text><Text style={s.body}>{soles(aporte)}</Text></View>
          <View style={s.divider} />
          <View style={s.row}><Text style={s.strong}>Total</Text><Text style={s.strong}>{soles(monto)}</Text></View>
          {limite && <Text style={[s.small, { marginTop: 10, color: colors.amber }]}>Plazo para pagar: hasta el {fechaHora(limite)}</Text>}
        </Card>
      )}

      <Text style={[s.strong, { marginBottom: 10 }]}>Elige cómo pagar</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }} accessibilityRole="radiogroup">
        {medios.map((m) => <Medio key={m} m={m} activo={m === metodo} onPress={() => { setMetodo(m); setError(null); }} />)}
      </View>

      <Card style={{ marginTop: 16 }}>
        {metodo === "YAPE" && (
          <>
            <Field label="Celular registrado en Yape" keyboardType="phone-pad" maxLength={9} value={celular} onChangeText={setCelular} placeholder="987654321"
              error={celular && !celularOk ? "Son 9 dígitos y empieza con 9." : null} />
            <Field label="Código de aprobación" hint="Lo encuentras en tu app Yape, en el menú «Código de aprobación»."
              keyboardType="number-pad" maxLength={6} value={otp} onChangeText={setOtp} placeholder="6 dígitos" />
          </>
        )}
        {metodo === "PLIN" && (
          <>
            <Field label="Celular afiliado a Plin" keyboardType="phone-pad" maxLength={9} value={celular} onChangeText={setCelular} placeholder="987654321"
              hint="Recibirás la solicitud de pago en la app de tu banco (Interbank, BBVA, Scotiabank…)."
              error={celular && !celularOk ? "Son 9 dígitos y empieza con 9." : null} />
          </>
        )}
        {metodo === "TARJETA" && (
          <>
            <Field label="Número de tarjeta" keyboardType="number-pad" maxLength={23} autoComplete="cc-number" value={tarjeta.numero}
              onChangeText={(t) => setTarjeta({ ...tarjeta, numero: formatoTarjeta(t) })} placeholder="4111 1111 1111 1111" />
            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flex: 1 }}><Field label="Mes" keyboardType="number-pad" maxLength={2} autoComplete="cc-exp-month" value={tarjeta.mes} onChangeText={(mes) => setTarjeta({ ...tarjeta, mes })} placeholder="MM" /></View>
              <View style={{ flex: 1 }}><Field label="Año" keyboardType="number-pad" maxLength={4} autoComplete="cc-exp-year" value={tarjeta.anio} onChangeText={(anio) => setTarjeta({ ...tarjeta, anio })} placeholder="AA" /></View>
              <View style={{ flex: 1 }}><Field label="CVV" keyboardType="number-pad" maxLength={4} secureTextEntry autoComplete="cc-csc" value={tarjeta.cvv} onChangeText={(cvv) => setTarjeta({ ...tarjeta, cvv })} placeholder="123" /></View>
            </View>
          </>
        )}
        {metodo === "TRANSFERENCIA" && cuenta && (
          <>
            <View style={[s.row, { marginBottom: 6 }]}>
              <Text style={s.strong}>Transfiere a esta cuenta</Text>
              {cuenta.demo && <Pill tone="amber">Demostración</Pill>}
            </View>
            <View style={{ padding: 12, borderRadius: 14, backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.line, marginBottom: 16 }}>
              <Dato etiqueta="Banco" valor={cuenta.banco} />
              <Dato etiqueta="Cuenta corriente" valor={cuenta.numero} />
              {!!cuenta.cci && <Dato etiqueta="CCI (otros bancos)" valor={cuenta.cci} />}
              <Dato etiqueta="Titular" valor={cuenta.titular} />
              <Dato etiqueta="Monto exacto" valor={soles(monto)} />
            </View>
            <Text style={[s.small, { marginBottom: 8 }]}>¿Desde qué banco transferiste?</Text>
            <Chips<Banco> value={banco} onChange={setBanco} options={BANCOS} />
            <View style={{ marginTop: 14 }}>
              <Field label="Número de operación" hint="Figura en la constancia de tu transferencia." keyboardType="number-pad" maxLength={12}
                value={operacion} onChangeText={(t) => setOperacion(t.replace(/\D/g, ""))} placeholder="6 a 12 dígitos"
                error={operacion && !/^\d{6,12}$/.test(operacion) ? "Tiene de 6 a 12 dígitos." : null} />
            </View>
          </>
        )}
        {error && (
          <View style={{ flexDirection: "row", gap: 8, padding: 12, borderRadius: 12, backgroundColor: colors.dangerSoft, marginBottom: 12 }} accessibilityRole="alert">
            <Icon name="alert-circle" size={16} color={colors.danger} />
            <Text style={[s.small, { flex: 1, color: colors.danger }]}>{error}</Text>
          </View>
        )}
        <Button title={metodo === "TRANSFERENCIA" ? "Confirmar transferencia" : `Pagar ${soles(monto)}`} icon="lock" loading={pagando} disabled={!valido} onPress={pagar} />
      </Card>

      <View style={{ flexDirection: "row", gap: 8, justifyContent: "center", marginTop: 14 }}>
        <Icon name="shield" size={14} color={colors.muted} />
        <Text style={[s.small, { textAlign: "center", flexShrink: 1 }]}>
          {coop.data.pagos_simulados || !culqiActivo
            ? "Modo demostración: el pago es simulado. Una tarjeta terminada en 0002 o una operación terminada en 0000 simulan un rechazo."
            : "Pago procesado de forma segura por Culqi. Junto no guarda los datos de tu tarjeta."}
        </Text>
      </View>
    </Screen>
  );
}
