# Despliegue: panel web y app instalable

Junto tiene tres piezas que se publican por separado:

| Pieza | Quién la usa | Dónde se publica |
|---|---|---|
| API + base de datos | Todos | Render (API) + Neon (PostgreSQL) |
| Panel de administración | Gerencia de la cooperativa, en un ordenador | Render (sitio estático): `npx expo export --platform web` |
| App móvil | Socios y mayoristas | APK para Android, Google Play y App Store, con EAS Build de Expo |

Con `ACCESO_POR_PLATAFORMA=estricto` (valor por defecto) el navegador solo abre el panel del administrador y la app solo abre cuentas de socios y mayoristas. Para una demo donde todos prueben en el navegador, usa `libre`.

Revisa los planes gratuitos y sus límites antes de publicar: cambian con el tiempo. En el plan gratuito de Render los servicios se duermen sin uso y la primera visita tarda cerca de un minuto.

## 1. Base de datos (Neon)

1. Crea un proyecto en Neon y copia la cadena de conexión (`postgresql://…?sslmode=require`).
2. No ejecutes SQL a mano: al arrancar con una base vacía, la API crea el esquema y, con `DATOS_DEMO=true`, carga el catálogo, los sectores y el historial **simulado y rotulado**. El modelo necesita ese historial: déjalo activo hasta tener suficientes datos reales.

## 2. API y ML (Render)

1. Sube el proyecto a un repositorio de GitHub (mejor **privado**). No subas `api/.env` ni `api/credenciales-locales.txt`: `.gitignore` ya los excluye.
2. En Render, **New → Blueprint** y elige el repositorio: `render.yaml` crea `junto-api`, `junto-ml` y `junto-panel`.
3. Completa las variables marcadas `sync: false`:

| Servicio | Variable | Valor |
|---|---|---|
| junto-api | `DATABASE_URL` | Cadena de Neon |
| junto-api | `ML_URL` | `https://junto-ml.onrender.com` (la URL real de tu servicio de ML) |
| junto-api | `CORS_ORIGINS` | `https://junto-panel.onrender.com` |
| junto-panel | `EXPO_PUBLIC_API_URL` | `https://junto-api.onrender.com/api` |

   Render genera solo `SESSION_SECRET`, `ML_INTERNAL_KEY` (junto-ml la copia de junto-api) y `ADMIN_PASSWORD`.
   Por seguridad, la API **no arranca en producción** si falta alguna de estas o si `ML_INTERNAL_KEY` es la de desarrollo.

4. Comprueba `https://junto-api.onrender.com/health` y entra al panel con la cuenta de gerencia (`gerencia.cooperativajunto@gmail.com`).
   - La contraseña es la de `ADMIN_PASSWORD`, en Render → junto-api → Environment.
   - **No hay contraseñas demo** (`DEMO_CREDENCIALES=false`): la gerencia es la única cuenta que recibe contraseña al arrancar.

### Contraseñas de las demás cuentas y credenciales de prueba para el informe

1. Entra como gerencia → **Socios y usuarios**.
2. En cada cuenta que vayan a usar en la demo, pulsa **Contraseña**. Por ejemplo: Geremy (directiva del Sector A), Zahid (socio del puesto 102) y Distribuidora Sol (mayorista).
3. Copia la **contraseña temporal**: se muestra una sola vez.
4. Entra con esa cuenta: la app pide crear una contraseña nueva. Elige una que se pueda dictar sin dificultad (la consigna pide «sin credenciales complejas») y que no sea un patrón obvio.
5. Escribe esas credenciales **solo en el informe** (sección de credenciales de prueba). No en el repositorio ni en un chat público.

**Alternativa en bloque:** desde VS Code, con la API detenida:

```powershell
cd api; $env:DATABASE_URL="<cadena de Neon>"; npm run credenciales
```

Da una contraseña aleatoria a cada cuenta que no tenga y las guarda en `api/credenciales-locales.txt`. Entrega a cada persona solo la suya.

### Verificar que el modelo del PROY quedó servido

1. `https://junto-ml.onrender.com/health` debe mostrar `"modelo_demanda": "proy-demanda-2.0+d9de8a153fd7"`: la misma huella que `ml-service/modelos/modelo_demanda_proy.json`. Si reentrenas, la huella cambia: anótala en el informe.
2. En el panel, entra como gerencia → **Modelo y datos**: el servicio debe decir «disponible» y mostrar esa versión.
3. Como directiva, en *Iniciar compra grupal*, elige un producto: debe aparecer la tarjeta del modelo, y en *Modelo y datos → Registro de predicciones* la consulta registrada.
4. Prueba la degradación con *Simular caída del modelo* y restablécelo al terminar.

Para que la directiva entre desde el navegador durante la sustentación, pon `ACCESO_POR_PLATAFORMA=libre` en `junto-api`. Si no, entra desde la app.

### Disponibilidad durante la sustentación

En el plan gratuito, Render duerme los servicios tras unos minutos sin uso y el primer acceso tarda cerca de un minuto. Opciones, de mejor a peor:

1. **Plan pagado la semana de la sustentación** para `junto-api` y `junto-ml` (revisa el precio vigente; ver la viabilidad económica en `docs/PROY.md`, 5.2).
2. **Despertar antes de exponer:** abre `/health` de `junto-api` y `junto-ml` 10 minutos antes y vuelve a abrirlos justo antes de la demo.
3. **Si el ML sigue dormido**, la app muestra el «Modo respaldo» con el motivo. Explícalo: es la degradación controlada que pide la consigna.

**Plan B:**
- capturas de la demo;
- el registro de la última ejecución correcta (*Modelo y datos → Descargar CSV*);
- el video de respaldo de 3 minutos.

## 3. App instalable (EAS Build)

Requisitos: una cuenta gratuita de Expo. No necesitas Android Studio ni una Mac: EAS compila en la nube.

```powershell
cd mobile
npm install -g eas-cli
eas login
eas init            # vincula el proyecto y agrega el projectId a app.json
```

Revisa en `eas.json` que `EXPO_PUBLIC_API_URL` y `EXPO_PUBLIC_URL_PANEL` tengan las direcciones reales de Render.

### APK para Android (para la clase, sin tienda)

```powershell
eas build --platform android --profile preview
```

Al terminar, EAS da un enlace y un código QR: cualquiera lo abre en su celular Android e instala el APK (debe permitir «instalar apps de origen desconocido»). Pon ese enlace en `EXPO_PUBLIC_URL_ANDROID` del panel para que el login lo muestre.

### Google Play

1. Cuenta de desarrollador de Google Play (pago único).
2. `eas build --platform android --profile production` genera el `.aab`.
3. `eas submit --platform android` lo sube (o súbelo a mano en Play Console). Empieza por la pista de prueba interna.

### App Store (iPhone)

1. Membresía del Apple Developer Program (pago anual). No necesitas una Mac.
2. `eas build --platform ios --profile production` (EAS gestiona certificados).
3. `eas submit --platform ios` lo sube a App Store Connect. Para probar sin publicar, usa **TestFlight**.

### Lo que piden las tiendas

| Requisito | Estado en Junto |
|---|---|
| Ícono y nombre | `assets/icon.png`, `assets/adaptive-icon.png` |
| Identificador | `pe.junto.app` (Android e iOS). Cámbialo si ya está tomado. |
| Política de privacidad (URL pública) | Pendiente: publica una página con la política de datos (Ley N.º 29733). Los derechos ARCO ya se ejercen desde la app (*Mi negocio*). |
| Cuenta de prueba para la revisión | Usa una cuenta demo de socio. |
| Versión | Sube `version` y `android.versionCode` / `ios.buildNumber` en `app.json` en cada envío. |
| Cifrado | `ITSAppUsesNonExemptEncryption: false` (solo HTTPS estándar). |

Las notificaciones push en el celular requieren además configurar Firebase (ver README).

## 4. Probar con Expo Go sin publicar nada

Para una demo rápida no hace falta desplegar: `npm run movil` (misma red Wi-Fi) o `npm run movil:tunel` (cualquier red) en `mobile`, con la API encendida en tu computadora. La app encuentra sola la API porque el servidor de desarrollo reenvía `/api`. Sirve mientras tu computadora esté encendida; para que otras personas la usen sin tu computadora, publica la API y reparte el APK.
