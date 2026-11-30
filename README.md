# Junto · Mercado colectivo

Plataforma de compras colectivas que funciona como **cooperativa**: la Cooperativa Junto compra al mayorista el volumen de todos sus socios (bodegas y puestos de mercado) con una sola factura, y entrega a cada socio su parte al costo más un aporte de 2 % al fondo común. La directiva de cada zona abre las compras, cada etapa tiene un plazo máximo y el ML sugiere cuánto comprar y a cuánto vender con las compras y ventas de los socios.

- **Proyecto final (PROY):**
  - base del informe: [docs/PROY.md](docs/PROY.md);
  - cambios: [CHANGELOG.md](CHANGELOG.md);
  - manual de usuario: [docs/MANUAL_USUARIO.md](docs/MANUAL_USUARIO.md);
  - anexo de prompts de IA: [docs/ANEXO_PROMPTS_IA.md](docs/ANEXO_PROMPTS_IA.md).
- Quién le compra a quién, plazos, cronograma, RUC o RUS y ML: [docs/MODELO_COOPERATIVO.md](docs/MODELO_COOPERATIVO.md).
- Panel web, APK, Google Play y App Store: [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md).
- Qué ve y modifica cada rol: [docs/CONFIDENCIALIDAD.md](docs/CONFIDENCIALIDAD.md).

## Arquitectura

| Carpeta | Tecnología | Responsabilidad |
|---|---|---|
| `mobile/` | React Native + Expo + TypeScript | App para socios y mayoristas; su versión web es el panel del administrador |
| `api/` | Node.js + Express + TypeScript | Lógica de negocio, autenticación, pagos, notificaciones |
| `ml-service/` | Python + FastAPI + scikit-learn | Demanda por zona, ventas por socio, precio de venta, proyección de montos y clustering |
| `database/` | PostgreSQL 16 | Esquema y datos **demo** |

Servicios externos: **Firebase** (Auth y Cloud Messaging) y **Culqi** (pagos con tarjeta y Yape). Ambos son opcionales en modo demo.

## Puesta en marcha (sin Docker)

Requisitos: Node.js 22.13 o superior (Expo SDK 58 no arranca con Node 20) y un navegador. Para probar en Android, además Android Studio con un emulador.

**Terminal 1: API** (desde la carpeta `junto`)

```powershell
cd api
npm install
npm run dev
```

La primera vez crea una base PostgreSQL embebida en `api/.junto-db` con el catálogo, los sectores y el historial simulado, y da a cada cuenta una **contraseña aleatoria**, guardada en `api/credenciales-locales.txt` (fuera de git; no la compartas). Está lista cuando aparece `Junto API escuchando en :3000`. Comprueba en el navegador `http://localhost:3000/health`. Para reiniciar los datos demo, detén la API y borra la carpeta `api/.junto-db`.

**Si vienes de una versión anterior,** detén la API y borra `api/.junto-db`: las contraseñas demo ya no existen y cada cuenta recibe una aleatoria.

**Terminal 2: app** (desde la carpeta `junto`)

```powershell
cd mobile
npm install --legacy-peer-deps
Copy-Item .env.example .env
npm run web
```

Abre `http://localhost:8090`. En el navegador solo entra la gerencia (panel de administración). Socios y mayoristas usan la app en el celular: con Expo Go (SDK 58, la versión actual de la tienda) o con el APK de EAS. Para probar todas las cuentas en el navegador, agrega `ACCESO_POR_PLATAFORMA=libre` a `api/.env` y reinicia la API.

**En el celular con Expo Go (Android o iPhone, versión actual de la tienda).** Con la API encendida, en `mobile`:

```powershell
npm run movil
```

Escanea el código QR con Expo Go (Android) o con la cámara (iPhone). No hay que escribir ninguna IP: con `EXPO_PUBLIC_API_URL=auto`, la app usa el mismo servidor que le entrega el código y ese servidor reenvía `/api` a la API de tu computadora (`metro.config.js`). El celular y la computadora deben estar en la misma red Wi-Fi, y Windows debe permitir conexiones entrantes a Node.js (con la red marcada como "Pública", el firewall las bloquea).

**Para que otras personas la abran desde su casa** (o si la red o el firewall bloquean la conexión), usa el túnel:

```powershell
npm run movil:tunel
```

El túnel publica tu servidor de desarrollo en una dirección temporal de internet (`exp://…exp.direct`) mientras el comando esté abierto. Comparte esa dirección: en Expo Go se pega en "Enter URL manually", o se escanea el QR. Tu computadora debe seguir encendida con la API corriendo; cierra el túnel al terminar. Usa `@expo/ngrok`: si no está instalado, Expo pide instalarlo la primera vez (una descarga pequeña).

**En el emulador de Android.** Deja `EXPO_PUBLIC_API_URL=auto` en `mobile/.env` y arranca con `npx expo start --android --go --lan --clear`. Usa `--lan` y no `--localhost`: con Node 24 en Windows, `--localhost` hace que Metro escuche solo en IPv6 y el emulador muestra `Failed to download remote update`.

**Servicio de ML (opcional).** Sin él la app funciona igual: la consolidación agrupa por zona, las sugerencias usan el promedio de 4 semanas y el precio de venta una regla por categoría. Para activarlo (desde `junto`):

```powershell
cd ml-service
py -3.12 -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt
.venv/Scripts/python -m uvicorn app.main:app --port 8000
```

## Puesta en marcha con Docker

```bash
docker compose up --build   # PostgreSQL real + API + ML
```

Luego ejecuta solo la "Terminal 2" de arriba.

### Cuentas de la base inicial

Las cuentas representan a comerciantes del Mercado Unicachi (Zahid es el puesto de abarrotes 102). Cuatro cuentas llevan el nombre de integrantes del grupo: la gerencia, la directiva del Sector A, el socio del puesto 102 y Distribuidora Sol. Las demás son seudónimos y el RUC es inventado, con dígito verificador válido: todo está rotulado como `simulado`. Hay otros 22 puestos simulados sin acceso, que solo aportan historial.

| Rol | Persona y negocio | Correo | Dónde entra | Qué ver |
|---|---|---|---|---|
| Gerencia | Crihistian Castillo | `gerencia.cooperativajunto@gmail.com` | Navegador | Panel con gráficos, ventas, socios, régimen tributario y «Modelo y datos» |
| Socio (Nuevo RUS cat. 2) | Zahid Paredes · Abarrotes Zahid | `zahid.paredes@gmail.com` | App | Puesto 102 del Mercado Unicachi (Sector A): pago con plazo, ventas, sugerencia de compra y compras del cuaderno |
| Directiva (MYPE) | Geremy Gutarra · Bodega Don Geremy | `geremy.gutarra@gmail.com` | App | Abre y cierra compras en el Sector A, con la evaluación del modelo |
| Socia (Nuevo RUS cat. 1) | Carmen Huamán · Frutería Carmen | `carmenhuaman.rios@outlook.com` | App | Sector A |
| Socio (RER) | José Torres · Bodega Torres | `josetorres.leon@gmail.com` | App | Sector A |
| Directiva (MYPE) | Ana Flores · Minimarket Ana | `anaflores.cardenas@hotmail.com` | App | Abre y cierra compras en el Sector B |
| Socio (Nuevo RUS cat. 2) | Pedro Rojas · Bodega Rojas | `pedrorojas.silva@gmail.com` | App | Sector B |
| Mayorista | Julio Sihue · Distribuidora Sol S.A.C. | `distribuidorasol.ventas@gmail.com` | App | Aceite listo para consolidar; ve que le compra la cooperativa |
| Mayorista | Marta Ccori · AgroAndes E.I.R.L. | `agroandes.pedidos@hotmail.com` | App | Papa y cebolla; ve quién participa |
| Mayorista | Jorge Medina · Valle Fresco S.A.C. | `vallefresco.ventas@outlook.com` | App | Naranja |

**Contraseñas.** No hay contraseñas demo ni patrones publicados.
- **En local:** cada cuenta recibe una aleatoria al crear la base (`api/credenciales-locales.txt`).
- **En el despliegue:** la gerencia entra con `ADMIN_PASSWORD` (Render → junto-api → Environment). Desde *Socios y usuarios → Contraseña* genera una clave temporal para cada cuenta, que pide crear una nueva al entrar.
- Las credenciales de prueba para el docente se ponen solo en el informe (ver [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md)).

Las personas nuevas se registran solas desde **Crear una cuenta** en la pantalla de inicio: eligen si son socio (bodega o puesto de mercado) o mayorista, con su RUC y celular. La cuenta queda **en revisión** hasta que la gerencia la aprueba en *Socios y usuarios*.

Qué puede ver y modificar cada rol: [docs/CONFIDENCIALIDAD.md](docs/CONFIDENCIALIDAD.md).

## Datos reales y Machine Learning (PROY)

| Qué | Origen | Dónde |
|---|---|---|
| Precios y volúmenes mayoristas de Lima de los 7 productos | **Real**: MIDAGRI-SISAP; 9,204 cotizaciones hasta el 28/11/2026, contrastadas con el portal | `ml-service/apf3/datos/precios_mayoristas_lima.csv` (y `.meta.json`), `database/03_precios_reales.sql` |
| Compras que el socio copia de su cuaderno | **Real** (`origen = real`), con consentimiento | Tabla `compra_externa` → `registros_reales_mipyme.csv` |
| Lo que se registra desde la app | **Real** (`origen = real`) | PostgreSQL del MVP |
| Compras y ventas de la base demo | **Simulado** y rotulado (`origen = simulado`), calibrado con los precios reales | `database/04` a `06` |

**Datos reales que faltan.** Hoy hay 0 compras reales de la MiPYME; la consigna pide 30. Se cargan desde la app (*Ventas → Registrar compra de mi cuaderno*), se exportan con `npm run dataset`, y el script del PROY las valida caso por caso sin usarlas para entrenar.

El modelo del PROY se entrena con `ml-service/proy/PROY_TD_Grupo6_ML.py` (o el notebook `PROY_TD_Grupo6_codigo.ipynb`), que exporta `modelos/modelo_demanda_proy.joblib` con su versión y huella en `modelo_demanda_proy.json`.

La directiva lo usa en «Iniciar compra grupal»: probabilidad de que la compra no se cancele, qué significa y qué hacer, con modo respaldo si el modelo no responde. Cada predicción queda registrada y la gerencia la consulta en *Modelo y datos*. El detalle está en [docs/PROY.md](docs/PROY.md); lo de APF3, en [docs/APF3.md](docs/APF3.md).

```powershell
cd ml-service
.venv/Scripts/python -m pip install -r proy/requirements.txt
.venv/Scripts/python proy/PROY_TD_Grupo6_ML.py                # corrige, mejora, evalúa y exporta el modelo
.venv/Scripts/python proy/generar_notebook.py                 # notebook ejecutado de inicio a fin
.venv/Scripts/python apf3/descargar_precios.py                # actualiza y contrasta los precios reales (necesita internet)
cd ../api
npm run dataset                                               # exporta el dataset y las compras reales (con la API detenida)
```

## Demo del PROY (5 minutos): el modelo dentro del flujo

1. **Geremy** (directiva) → *Iniciar compra grupal* → Arroz superior → meta 50.
   - La tarjeta verde dice «Meta alcanzable», con la probabilidad de que la compra no se cancele.
   - Advierte que la meta supera lo que pide la zona. Con meta 20, publica.
2. **Entrada inválida:** escribe «abc» como meta y aparece el mensaje en rojo; no se consulta al modelo.
3. **Gerencia** → *Modelo y datos* → *Simular caída del modelo*.
   - Geremy vuelve a evaluar y ve el «Modo respaldo» con la regla del promedio de 4 semanas.
   - Luego, *Restablecer el modelo*.
4. **Gerencia** → *Modelo y datos*: versión con huella, registro de predicciones (descarga CSV), monitoreo y contador de compras reales.

## Recorrido sugerido para la demo del MVP

Este recorrido muestra el valor central del proyecto: dos zonas que por separado solo obtendrían 4 % de descuento consiguen 7 % comprando juntas.

1. Entra como **Distribuidora Sol** → pestaña *Pedidos* → **Consolidar pedidos cerrados**. El servicio de ML agrupa los pedidos de aceite del Sector A (36 cajas) y del Sector B (28 cajas) porque están en el mismo mercado y cierran el mismo día: 64 cajas alcanzan el tramo de 7 %. El detalle dice **quién compra**: la Cooperativa Junto, con una sola factura, y el plazo de 24 h para responder.
2. Abre el consolidado y **acéptalo**. Los cinco socios reciben la notificación para pagar su parte con el precio rebajado (S/ 213.90 en vez de S/ 230) más el 2 % de aporte, dentro de 48 h.
3. Entra como **Zahid** → *Pedidos* → el aceite aparece como «Paga tu parte» → paga con Yape (celular que empiece con 9 y cualquier código de 6 dígitos). Una tarjeta terminada en `0002` simula un rechazo.
4. Como **Zahid**, abre la compra de papa: mira el **cronograma** (apertura, cierre, respuesta, pago y entrega con sus fechas límite). La app sugiere cuántos sacos pedir según sus ventas. En *Pedidos* solo aparecen sus compras en curso y las de los últimos 30 días.
5. Como **Zahid**, en *Ventas* registra una venta al público y mira cómo baja su stock y **¿Cuánto comprar?**; en *Precios* el costo real es el monto de compra más el 2 % de aporte; en *Negocio* mira su RUC, su régimen (Nuevo RUS) y cuánto lleva de su tope mensual.
6. Como **Geremy** (directiva del Sector A), inicia una compra: solo puede dejarla abierta hasta 7 días y ve el cronograma máximo antes de publicarla. En *Ventas* registra una venta **por mayor** (paquete completo) y en *Precios* compara el precio por menor y por mayor. Solo la directiva ve la cadena **¿Quién le compra a quién?**; Zahid no ve ni eso ni el botón de iniciar compra.
7. Como **AgroAndes**, en *Resumen* abre la compra de papa: solo el mayorista ve quién participa y cuánto compra.
8. Como **Distribuidora Sol**, mira el panel de la empresa (ventas aceptadas de 6 meses, ofertas por responder, entregas) y en *Catálogo* cambia la foto de un producto: galería, enlace `https://` o, en la versión web, un archivo de la computadora.
9. Como **gerencia**, en un ordenador abre *Panel*: montos de 12 meses (pagado a mayoristas y fondo cooperativo), proyección del próximo mes con ML, reglas y desgloses. En *Socios y usuarios* aprueba las cuentas nuevas y cambia el régimen tributario de un socio.

El proceso automático de la API cierra cada minuto los pedidos vencidos y los consolida, así que el pedido de papa (que cierra unas 5 horas después de crear la base) seguirá el mismo camino sin intervención.

## Trazabilidad con el diagrama de casos de uso

| Caso de uso | Pantalla (mobile) | Endpoint (api) |
|---|---|---|
| Iniciar sesión | `LoginScreen` | `POST /api/auth/login` · Firebase Auth (opcional) |
| Crear una cuenta (socio o mayorista) | `RegisterScreen` | `POST /api/auth/registro-cuenta` |
| Recuperar el acceso | `LoginScreen` | `POST /api/auth/recuperar` → `/api/admin/solicitudes` |
| Consultar catálogo del mayorista | `CreateOrderScreen` | `GET /api/productos` |
| Ver demanda sugerida por zona («extend») | `HomeScreen`, `CreateOrderScreen` | `GET /api/demanda/sugerida` → ML `/demanda/predecir` |
| Iniciar compra grupal (solo la directiva) | `CreateOrderScreen` | `POST /api/pedidos-grupales` |
| Ver participantes (solo el mayorista) | `SupplierOrderScreen` | `GET /api/pedidos-grupales/:id` |
| Recomendar precio de venta | `PricesScreen`, `OrderDetailScreen` | `GET /api/comerciante/recomendaciones` → ML `/precios/recomendar` |
| Unirse a pedido grupal | `OrderDetailScreen` | `POST /api/pedidos-grupales/:id/unirse` |
| Pagar su parte («include») | `PaymentScreen` | `POST /api/participaciones/:id/pagar` → Culqi |
| Seguir estado del pedido | `OrdersScreen`, `OrderDetailScreen` | `GET /api/pedidos-grupales/mios` |
| Recibir notificaciones | `NotificationsScreen` + push | `GET /api/notificaciones` · FCM |
| Publicar productos y precios | `CatalogScreen`, `ProductEditScreen` | `POST/PATCH /api/mayorista/productos` |
| Foto del producto | `ProductEditScreen` | `POST /api/mayorista/productos/:id/foto`, `GET /api/productos/:id/foto` |
| Panel del mayorista | `supplier/DashboardScreen` | `GET /api/mayorista/resumen` |
| Definir descuentos por volumen | `ProductEditScreen` | `PUT /api/mayorista/productos/:id/descuentos` |
| Consolidar demanda por zona (sistema) | Job automático | `services/flows.ts` → ML `/pedidos/agrupar` |
| Revisar pedido consolidado («include») | `ConsolidatedScreen`, `ConsolidatedDetailScreen` | `GET /api/mayorista/consolidados/:id` |
| Aceptar o rechazar oferta | `ConsolidatedDetailScreen` | `POST /api/mayorista/ofertas/:id/aceptar\|rechazar` |
| Gestionar entregas | `ConsolidatedDetailScreen` | `POST .../entrega` · `PATCH /api/mayorista/entregas/:id` |
| Gestionar usuarios y zonas | `UsersScreen`, `ZonesScreen` | `/api/admin/usuarios`, `/api/admin/zonas`, `/api/admin/auditoria` |
| Ver registro de ventas | `SalesScreen` | `GET /api/admin/ventas`, `GET /api/admin/ventas/exportar` |
| Ver panel de montos e indicadores | `PanelScreen` | `GET /api/admin/panel` → ML `/montos/proyectar` |
| Registrar ventas al público | `merchant/SalesScreen` | `POST /api/comerciante/ventas` |
| Sugerencia de compra | `merchant/SalesScreen`, `OrderDetailScreen` | `GET /api/comerciante/sugerencias` → ML `/series/predecir` |
| Cuenta en la cooperativa (RUC, régimen, aportes) | `ProfileScreen` | `GET /api/comerciante/socio` |
| Reglas de la cooperativa | `HowItWorksScreen`, `PanelScreen` | `GET /api/cooperativa`, `PATCH /api/admin/cooperativa` |

Ciclo de vida del pedido (`api/src/domain/orderState.ts`): `ABIERTO → CERRADO → CONSOLIDADO → OFERTA_ACEPTADA → PAGADO → EN_REPARTO → ENTREGADO`, con `CANCELADO` si vence sin participantes, el mayorista rechaza o no responde en 24 h, o nadie paga en 48 h. Los plazos están en `api/src/domain/cooperativa.ts`.

## Pruebas

```bash
cd api && npm install && npm test                    # 98 pruebas: confidencialidad, plazos, RUC/RUS, pagos, fotos, ML, flujo del PROY y ARCO
cd api && npm run test:cobertura                     # lo mismo con cobertura; falla si baja de 80 % de líneas
cd ml-service && .venv/Scripts/python -m pytest      # 43 pruebas: modelos, endpoints, seguridad y modelo del PROY
cd ml-service && .venv/Scripts/python scripts/cobertura.py   # cobertura sin instalar nada más
```

| Parte | Pruebas | Cobertura de líneas |
|---|---|---|
| API (`api/src`) y lógica de la app (`mobile/src/logic`) | 98 | 91.8 % |
| Servicio de ML (`ml-service`) | 43 | — |

Las pruebas no usan la red: la API corre sobre una base temporal, el servicio de ML se simula con un servidor local y Culqi con `fetch` simulado. Quedan sin cubrir el conector de PostgreSQL real (`db.ts`) y Firebase, que necesitan esos servicios.

## Pasar de la demo a producción

**Base de datos real.** Todo el acceso pasa por `api/src/db.ts` y SQL explícito en `routes/` y `services/`. Para la base definitiva basta con reemplazar `database/`, ajustar las consultas si cambian nombres de tablas o columnas y apuntar `DATABASE_URL` al nuevo servidor. El servicio de ML no lee la base: la API le envía el historial. Con `DATABASE_URL` y una base vacía, la API crea el esquema sola al arrancar.

**Firebase.** Crea un proyecto en Firebase Console y activa Authentication con correo y contraseña. En la app, completa las variables `EXPO_PUBLIC_FIREBASE_*` y agrega `google-services.json` / `GoogleService-Info.plist` en `mobile/` (y la clave `googleServicesFile` en `app.json`). En la API, descarga la cuenta de servicio y define `FIREBASE_SERVICE_ACCOUNT`. Las notificaciones push requieren un *development build* (`npx expo run:android`); Expo Go no recibe push de FCM.

**Culqi.** Define `EXPO_PUBLIC_CULQI_PUBLIC_KEY` en la app y, en la API, `PAYMENT_GATEWAY=culqi` con `CULQI_SECRET_KEY`. La tarjeta se tokeniza en el celular; la API solo recibe el token.

**Seguridad.** Con `NODE_ENV=production` la API no arranca si falta algo de esto: `SESSION_SECRET` (32+ caracteres), `ML_INTERNAL_KEY` propio (16+, distinto de `dev-internal-key`; el servicio de ML tampoco acepta la de desarrollo en producción), `CORS_ORIGINS` con la dirección de tu web y `ADMIN_PASSWORD` (12+) para la gerencia. `TRUST_PROXY` indica cuántos proxies hay delante (1 en Render) para limitar intentos por la IP real.

En producción solo la gerencia recibe contraseña al arrancar (la de `ADMIN_PASSWORD`). Las demás cuentas las crea ella desde el panel (*Socios y usuarios → Contraseña*), o en bloque con `npm run credenciales` y `DATABASE_URL` apuntando a tu base.

Otras protecciones: límites de tamaño en todos los cuerpos (sin descomprimir gzip), intentos de inicio de sesión limitados por correo e IP, fotos aceptadas solo si sus primeros bytes son JPEG, PNG o WebP (máx. 1 MB) y servidas con `Content-Security-Policy: sandbox`, enlaces de imagen solo `https://`, y errores de datos inválidos (UUID, números fuera de rango) respondidos con 400 sin detalles internos.

## Marco legal considerado

Las reglas para proteger la competitividad de cada puesto están en [docs/CONFIDENCIALIDAD.md](docs/CONFIDENCIALIDAD.md). La **Ley N.º 29733** se considera con `consentimiento_datos` (aceptación obligatoria en el registro, versión de política y revocación desde *Mi negocio*), y los montos de cada comercio no se muestran a los demás participantes. La **Ley MYPE N.º 28015 / 30056** se refleja en el atributo `es_mype` del comerciante, visible para el administrador.

## Limitaciones conocidas

Los pagos son simulados salvo que se configure Culqi. Los precios de la base demo son reales (MIDAGRI-SISAP), pero las compras y ventas son simuladas y están rotuladas: lo que aprende el ML es indicativo hasta tener transacciones reales del mercado. Con demanda real del mercado mayorista, el método no supera a la regla del promedio de 4 semanas con significancia (docs/PROY.md, 2.4); por eso el MVP monitorea el modelo contra la regla cada semana. La regla de plataformas (panel en el navegador, socios en la app) se basa en una cabecera que envía la app: es una regla de producto, no una barrera de seguridad. El modelo cooperativo (aporte, comprobantes, topes del Nuevo RUS) es una propuesta que conviene validar con un contador. Subir una foto desde los archivos funciona en la versión web; en el celular el mayorista elige de la galería sugerida o pega un enlace (subir desde la cámara necesitaría agregar `expo-image-picker`). El job automático corre dentro de la API; con varias réplicas conviene moverlo a un cron externo. La inferencia posible en grupos de dos comercios se explica en [docs/CONFIDENCIALIDAD.md](docs/CONFIDENCIALIDAD.md).
