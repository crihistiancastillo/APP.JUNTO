import { useState } from "react";
import { Text, View } from "react-native";
import { useApi } from "../../api/client";
import { ResaleCard, type Recomendacion } from "../../components/ResaleCard";
import { Empty, ErrorBox, Field, Icon, Loading, PageTitle, s, Screen } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { colors } from "../../theme";

/** Recomendación de venta: a cuánto vender lo comprado por mayor, contando el aporte a la cooperativa. */
export function PricesScreen() {
  const { usuario } = useAuth();
  const directiva = !!usuario?.es_directiva;
  const { data, error, loading, reload } = useApi<Recomendacion[]>("/comerciante/recomendaciones");
  const [busqueda, setBusqueda] = useState("");
  const visibles = data?.filter((r) => r.producto.toLowerCase().includes(busqueda.trim().toLowerCase()));
  const aporte = data?.[0]?.aporte_pct;

  return (
    <Screen onRefresh={reload} refreshing={loading}>
      <PageTitle eyebrow="Recomendación de venta" title="Precios y ganancia"
        subtitle={directiva
          ? "A cuánto vender por menor y por mayor lo que compras en la cooperativa. El precio final lo decides tú."
          : "A cuánto vender cada unidad de lo que compras por mayor. El precio final lo decides tú."} />

      <View style={{ flexDirection: "row", gap: 10, padding: 14, borderRadius: 16, backgroundColor: colors.brandTint, marginBottom: 16 }}>
        <Icon name="info" size={17} color={colors.brand} />
        <Text style={[s.small, { flex: 1, color: colors.ink, lineHeight: 18 }]}>
          Tu costo real es el monto de compra más el aporte de {aporte ?? 2} % al fondo de la cooperativa. Sobre ese costo calculamos el precio y tu ganancia.
        </Text>
      </View>

      <Field label="Buscar producto" placeholder="Ej. arroz, aceite" value={busqueda} onChangeText={setBusqueda} autoCorrect={false} />
      {error && <ErrorBox message={error} onRetry={reload} />}
      {loading && !data && <Loading />}
      {visibles?.length === 0 && <Empty icon="search" title="Sin resultados" text="Prueba con otro nombre de producto." />}
      {visibles?.map((r) => <ResaleCard key={r.producto_id} r={r} porMayor={directiva} />)}
    </Screen>
  );
}
