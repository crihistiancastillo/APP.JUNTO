import { Text, View } from "react-native";
import { useApi } from "../api/client";
import type { Cooperativa } from "../api/types";
import { CadenaCompra } from "../components/CadenaCompra";
import { Card, ErrorBox, Icon, Loading, PageTitle, s, Screen, SectionHeading, type IconName } from "../components/ui";
import { colors, fonts } from "../theme";

function Paso({ n, titulo, texto }: { n: number; titulo: string; texto: string }) {
  return (
    <View style={{ flexDirection: "row", gap: 12, marginBottom: 14 }}>
      <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontFamily: fonts.bodyBold, color: colors.brand }}>{n}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.strong}>{titulo}</Text>
        <Text style={[s.small, { marginTop: 2, lineHeight: 18 }]}>{texto}</Text>
      </View>
    </View>
  );
}

function Dato({ icono, titulo, texto }: { icono: IconName; titulo: string; texto: string }) {
  return (
    <Card style={{ flex: 1, minWidth: 240 }}>
      <View style={s.iconTile}><Icon name={icono} color={colors.brand} /></View>
      <Text style={[s.strong, { marginTop: 10 }]}>{titulo}</Text>
      <Text style={[s.small, { marginTop: 4, lineHeight: 18 }]}>{texto}</Text>
    </Card>
  );
}

/** Cómo funciona la cooperativa: quién compra a quién, cómo se mueve el dinero, plazos y RUC o RUS. */
export function HowItWorksScreen() {
  const { data: c, error, reload } = useApi<Cooperativa>("/cooperativa");
  if (error) return <Screen><ErrorBox message={error} onRetry={reload} /></Screen>;
  if (!c) return <Screen><Loading /></Screen>;

  return (
    <Screen>
      <PageTitle eyebrow={c.razon_social} title="Comprar juntos, como cooperativa"
        subtitle="Cada socio sigue siendo dueño de su negocio. La cooperativa junta el volumen de todos para comprar como un mayorista." />

      <CadenaCompra cadena={{
        mayorista: { razon_social: "El mayorista", ruc: "", comprobante: "FACTURA" },
        cooperativa: { razon_social: c.razon_social, nombre_corto: c.nombre_corto, ruc: c.ruc, aporte_pct: c.aporte_pct },
        socio: null,
      }} />

      <SectionHeading title="Cómo se mueve el dinero" />
      <Card>
        <Paso n={1} titulo="La directiva abre la compra" texto={`El consejo de administración de la zona elige producto y volumen. Queda abierta como máximo ${c.dias_max_abierta} días.`} />
        <Paso n={2} titulo="La cooperativa negocia" texto={`Junta los pedidos de zonas cercanas y se los ofrece al mayorista, que responde en ${c.horas_respuesta} h.`} />
        <Paso n={3} titulo="Cada socio paga su parte" texto={`Paga a la cooperativa lo suyo al precio con descuento más ${c.aporte_pct} % de aporte, dentro de ${c.horas_pago} h. Quien no paga pierde su lugar y no se le cobra nada.`} />
        <Paso n={4} titulo="El mayorista entrega y cobra" texto={`Entrega en máximo ${c.dias_max_entrega} días y factura todo a la cooperativa, que le paga con lo que juntaron los socios.`} />
        <Paso n={5} titulo="El excedente vuelve a los socios" texto="El fondo cubre los gastos de la cooperativa. Al cerrar el año, la asamblea decide devolver lo que sobra según lo que compró cada socio." />
        <Text style={[s.small, { color: colors.ink }]}>Toda compra termina en un máximo de {c.duracion_max_dias} días: nada queda abierto para siempre.</Text>
      </Card>

      <SectionHeading title="¿RUC o RUS?" />
      <Text style={[s.small, { marginTop: -8, marginBottom: 12, lineHeight: 18 }]}>
        Todo socio necesita RUC. Lo que cambia es su régimen tributario, que define qué comprobante recibe de la cooperativa y cuánto puede comprar.
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Dato icono="file-text" titulo="Nuevo RUS (RUS)" texto="Para puestos y bodegas pequeñas. Recibe boleta, solo emite boletas y sus compras no pueden pasar de S/ 5,000 (cat. 1) u S/ 8,000 (cat. 2) al mes. La app te avisa antes de pasarte." />
        <Dato icono="file" titulo="RER, MYPE o General" texto="Recibe factura a nombre de su RUC para sustentar su compra ante SUNAT, y puede emitir facturas a sus clientes." />
      </View>

      <SectionHeading title="Quién decide" />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Dato icono="users" titulo="Asamblea de socios" texto="Todos los socios. Elige a la directiva y decide qué hacer con el excedente." />
        <Dato icono="award" titulo="Directiva de zona" texto="Consejo de administración de cada zona. Inicia y cierra las compras grupales." />
        <Dato icono="monitor" titulo="Gerencia" texto="Administra la plataforma desde el navegador: socios, ventas y reglas." />
      </View>
      <Text style={[s.small, { marginTop: 16, lineHeight: 18 }]}>Este modelo es una propuesta para el proyecto. Antes de operar con dinero real conviene validarlo con un contador.</Text>
    </Screen>
  );
}
