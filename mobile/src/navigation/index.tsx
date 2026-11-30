import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { NavigationContainer, DefaultTheme } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import type { ComponentType } from "react";
import { Icon, Loading, type IconName } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { esPanelWeb, useEscritorio } from "../platform";
import { colors, fonts } from "../theme";
import { ModelScreen } from "../screens/admin/ModelScreen";
import { PanelScreen } from "../screens/admin/PanelScreen";
import { SalesScreen } from "../screens/admin/SalesScreen";
import { UsersScreen } from "../screens/admin/UsersScreen";
import { ZonesScreen } from "../screens/admin/ZonesScreen";
import { LoginScreen } from "../screens/auth/LoginScreen";
import { NewPasswordScreen } from "../screens/auth/NewPasswordScreen";
import { RecoverScreen } from "../screens/auth/RecoverScreen";
import { RegisterScreen } from "../screens/auth/RegisterScreen";
import { ReviewScreen } from "../screens/auth/ReviewScreen";
import { WelcomeScreen } from "../screens/auth/WelcomeScreen";
import { CreateOrderScreen } from "../screens/merchant/CreateOrderScreen";
import { HomeScreen } from "../screens/merchant/HomeScreen";
import { OrderDetailScreen } from "../screens/merchant/OrderDetailScreen";
import { OrdersScreen } from "../screens/merchant/OrdersScreen";
import { PaymentScreen } from "../screens/merchant/PaymentScreen";
import { PricesScreen } from "../screens/merchant/PricesScreen";
import { PurchaseLogScreen } from "../screens/merchant/PurchaseLogScreen";
import { SalesScreen as MerchantSalesScreen } from "../screens/merchant/SalesScreen";
import { HowItWorksScreen } from "../screens/HowItWorksScreen";
import { NotificationsScreen } from "../screens/NotificationsScreen";
import { ProfileScreen } from "../screens/ProfileScreen";
import { CatalogScreen } from "../screens/supplier/CatalogScreen";
import { ConsolidatedDetailScreen } from "../screens/supplier/ConsolidatedDetailScreen";
import { ConsolidatedScreen } from "../screens/supplier/ConsolidatedScreen";
import { DashboardScreen } from "../screens/supplier/DashboardScreen";
import { ProductEditScreen } from "../screens/supplier/ProductEditScreen";
import { SupplierOrderScreen } from "../screens/supplier/SupplierOrderScreen";

const Stack = createNativeStackNavigator();
// Solo el panel en un ordenador salta la bienvenida; en el navegador del celular se ve como la app.
const esWeb = esPanelWeb;
const Tab = createBottomTabNavigator();

type TabDef = { name: string; label: string; icon: IconName; component: ComponentType<any> };

/** Pestañas por rol (equivalen al Sidebar/BottomNav del prototipo). */
const TABS: Record<string, TabDef[]> = {
  COMERCIANTE: [
    { name: "Inicio", label: "Inicio", icon: "home", component: HomeScreen },
    { name: "Pedidos", label: "Pedidos", icon: "package", component: OrdersScreen },
    { name: "Ventas", label: "Ventas", icon: "dollar-sign", component: MerchantSalesScreen },
    { name: "Precios", label: "Precios", icon: "trending-up", component: PricesScreen },
    { name: "Negocio", label: "Negocio", icon: "shopping-bag", component: ProfileScreen },
  ],
  MAYORISTA: [
    { name: "Resumen", label: "Resumen", icon: "bar-chart-2", component: DashboardScreen },
    { name: "Consolidados", label: "Pedidos", icon: "layers", component: ConsolidatedScreen },
    { name: "Catalogo", label: "Catálogo", icon: "tag", component: CatalogScreen },
    { name: "Empresa", label: "Empresa", icon: "briefcase", component: ProfileScreen },
  ],
  ADMINISTRADOR: [
    { name: "Panel", label: "Panel", icon: "pie-chart", component: PanelScreen },
    { name: "Modelo", label: "Modelo y datos", icon: "cpu", component: ModelScreen },
    { name: "Ventas", label: "Ventas", icon: "bar-chart-2", component: SalesScreen },
    { name: "Usuarios", label: "Socios y usuarios", icon: "users", component: UsersScreen },
    { name: "Zonas", label: "Zonas", icon: "map-pin", component: ZonesScreen },
    { name: "Cuenta", label: "Cuenta", icon: "user", component: ProfileScreen },
  ],
};

function Tabs() {
  const { usuario } = useAuth();
  const escritorio = useEscritorio();
  return (
    <Tab.Navigator screenOptions={{
      // En un ordenador el menú pasa al lateral; en el celular sigue abajo.
      tabBarPosition: escritorio ? "left" : "bottom",
      tabBarLabelPosition: escritorio ? "beside-icon" : "below-icon",
      headerShown: false,
      tabBarActiveTintColor: colors.brandDeep,
      tabBarActiveBackgroundColor: escritorio ? colors.brandSoft : "transparent",
      tabBarInactiveTintColor: colors.muted,
      tabBarLabelStyle: { fontFamily: fonts.bodyBold, fontSize: escritorio ? 13 : 11 },
      tabBarStyle: escritorio ? { width: 220, borderRightColor: colors.line, paddingTop: 16 } : { borderTopColor: colors.line, height: 64, paddingTop: 6 },
    }}>
      {TABS[usuario!.rol].map((t) => (
        <Tab.Screen key={t.name} name={t.name} component={t.component}
          options={{ tabBarLabel: t.label, tabBarIcon: ({ color }) => <Icon name={t.icon} color={color} size={21} /> }} />
      ))}
    </Tab.Navigator>
  );
}

const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.canvas, primary: colors.brand } };

export function Navigation() {
  const { usuario, cargando, correoRecordado } = useAuth();
  if (cargando) return <Loading />;
  // Quien ya ingresó antes (recordó su correo) va directo al login; quien llega por primera vez, a la bienvenida.
  // En el navegador no hay bienvenida: es el panel de la gerencia.
  // La pantalla inicial debe existir en el grupo que se muestra: con sesión abierta (al reabrir la app
  // o tras recargar) no hay Login ni Bienvenida, y React Navigation falla si se la pide.
  const primera = !usuario ? (esWeb || correoRecordado ? "Login" : "Bienvenida")
    : usuario.debe_cambiar_password ? "NuevaPassword" : "Tabs";
  return (
    <NavigationContainer theme={theme}>
      <Stack.Navigator initialRouteName={primera} screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.canvas },
        headerTitleStyle: { fontFamily: fonts.display, color: colors.ink },
        headerTintColor: colors.ink,
        headerBackTitle: "Volver",
      }}>
        {!usuario ? (
          <Stack.Group screenOptions={{ headerShown: false }}>
            {!esWeb && <Stack.Screen name="Bienvenida" component={WelcomeScreen} />}
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="Registro" component={RegisterScreen} />
            <Stack.Screen name="Recuperar" component={RecoverScreen} />
            <Stack.Screen name="EnRevision" component={ReviewScreen} />
          </Stack.Group>
        ) : usuario.debe_cambiar_password ? (
          <Stack.Screen name="NuevaPassword" component={NewPasswordScreen} options={{ headerShown: false }} />
        ) : (
          <>
            <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
            <Stack.Screen name="DetallePedido" component={OrderDetailScreen} options={{ headerShown: false }} />
            <Stack.Screen name="CrearPedido" component={CreateOrderScreen} options={{ title: "Iniciar compra grupal" }} />
            <Stack.Screen name="Pago" component={PaymentScreen} options={{ title: "Pagar mi parte", presentation: "modal" }} />
            <Stack.Screen name="Notificaciones" component={NotificationsScreen} options={{ title: "" }} />
            <Stack.Screen name="DetalleConsolidado" component={ConsolidatedDetailScreen} options={{ title: "Pedido consolidado" }} />
            <Stack.Screen name="CompraMayorista" component={SupplierOrderScreen} options={{ title: "Compra grupal" }} />
            <Stack.Screen name="EditarProducto" component={ProductEditScreen} options={{ title: "Producto" }} />
            <Stack.Screen name="ComoFunciona" component={HowItWorksScreen} options={{ title: "La cooperativa" }} />
            <Stack.Screen name="ComprasCuaderno" component={PurchaseLogScreen} options={{ title: "Compras de mi cuaderno" }} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
