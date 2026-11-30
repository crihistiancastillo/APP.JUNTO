# CHANGELOG · Junto

Cambios de la versión final (PROY, semana 17) respecto de APF2 (MVP) y APF3 (modelo de ML). Cada línea dice qué cambió, por qué y dónde está.

## [PROY 2.0] · 2026-11-28

### Modelo de ML (Paso 2)

- **Corrección de APF3 (2a).**
  - Limpieza sin fuga: el tope de atípicos ya no usa el período de prueba y la prueba se evalúa con lo que realmente se registró. APF3 recortaba 25 valores, 14 de ellos en prueba. `ml-service/proy/PROY_TD_Grupo6_ML.py`, paso 2.
  - Ficha de coherencia con los 7 criterios en código: 31 reglas, con reglas nuevas contra datos reales (precio y volumen del SISAP) y contra el MVP (regla de cancelación y tramos). Paso 4.
  - Línea base explícita: Dummy de scikit-learn, pronóstico ingenuo y la regla que usa hoy la directiva (promedio de 4 semanas). Paso 6.
  - Misma partición de APF3 (corte fijo el 23/02/2026), mismo preprocesamiento y `RANDOM_STATE = 42` para comparar APF3 entregado → APF3 corregido → PROY.
- **Ciclo de mejora (2b).**
  - Líneas probadas: (a) volumen real del mercado como variable; (b) búsqueda ampliada de hiperparámetros; (c) HistGradientBoosting.
  - Ninguna supera la regla de parsimonia (≥ 2 % de mejora en validación), así que se conserva el regresor corregido.
  - La mejora adoptada es la línea (d): probabilidad de que el lote alcance el primer tramo (que no se cancele) y umbral elegido según el costo de los errores en soles, con análisis de sensibilidad. Pasos 7 y 8.
- **Evaluación con intervalos de confianza:** bootstrap de semanas para el MAE, para la mejora frente a la regla y para el ahorro en soles. Paso 9.
- **Validación externa con demanda 100 % real:** el mismo método se aplicó al volumen que ingresa al mercado mayorista de Lima (SISAP). Paso 11.
- **Ruta de datos reales (condición 5):**
  - Plantilla `registros_reales_mipyme.csv`.
  - Las 30 primeras compras reales se reservan para validar caso por caso, con matriz.
  - Las adicionales entran al entrenamiento. Paso 10.
- **Modelo servido:**
  - `modelos/modelo_demanda_proy.joblib`, con su versión y huella SHA-256 en `modelo_demanda_proy.json`.
  - Esquema JSON de entrada y salida, umbral por defecto y residuos para la probabilidad.
- **Reproducibilidad:**
  - `proy/requirements.txt` con versiones exactas.
  - Notebook `PROY_TD_Grupo6_codigo.ipynb` ejecutado de inicio a fin (16 celdas de código, todas con salida). Script y notebook dan el mismo archivo de modelo, byte a byte.
- **Procedencia del SISAP:** `descargar_precios.py` guarda la fecha de descarga, la consulta y el SHA-256, y contrasta con la copia anterior. 9,085 de 9,085 cotizaciones coinciden con el portal; hay 119 nuevas, hasta el 28/11/2026.

### Servicio de ML (`ml-service/app`)

- `POST /demanda/semanal` sirve el modelo del PROY: cantidad, rango P10–P90, probabilidad por tramo, decisión y marca de fuera de rango.
- Nuevo `POST /demanda/evaluar-meta`: probabilidad de que la zona alcance la meta de la directiva y de que el lote no se cancele.
- Nuevo `GET /demanda/modelo`: versión con huella, métricas, umbral por defecto y esquema JSON. `/health` informa la versión servida.
- Validación de entradas: fechas `AAAA-MM-DD`, meta entre 1 y 100,000, fracción de la zona entre 0 y 1, umbral entre 0.05 y 0.99.
- Detección de **fuera de rango**: variables fuera de lo visto al entrenar, sin pedidos recientes o predicción mayor a 2.5 veces el máximo histórico.

### API (`api/src`)

- **Flujo principal con el modelo:** `POST /api/demanda/evaluar` (solo la directiva).
  - Explicación en lenguaje de negocio: qué significa y qué hacer.
  - Cuatro niveles: verde (abrir), ámbar (ajustar), rojo (riesgo alto) y gris (respaldo o fuera de rango).
- **Degradación controlada:**
  - Si el modelo tarda más del límite, no responde, no tiene el modelo, le falta historial o da un valor fuera de rango, se usa la regla del promedio de 4 semanas y se dice por qué.
  - Fuera de rango: se notifica a la gerencia (escalamiento).
  - Ante un corte de conexión se reintenta una vez.
- **Supervisión humana:** publicar una compra con riesgo alto exige `confirmo_riesgo`. La compra queda enlazada a la evaluación (`prediccion_id`, `riesgo_confirmado`).
- **Registro de predicciones** (tabla `prediccion_log`): entrada, salida, probabilidad, umbral, decisión, versión del modelo, latencia y fecha.
  - Consultable en `GET /api/admin/predicciones` y exportable en CSV (`/api/admin/predicciones-exportar`).
  - Se conserva 24 meses.
- **Configuración del modelo** (tabla `config_ml`): umbral, tiempo límite e interruptor «simular caída del modelo» (`PATCH /api/admin/modelo/config`, auditado).
- **Monitoreo** (`GET /api/admin/modelo`):
  - Compara cada semana cerrada el modelo con la regla.
  - Alertas de deriva (peor que la regla 3 semanas seguidas), de semana sin captura y de predicción faltante.
  - El job registra la predicción semanal.
- **Datos reales:**
  - `compra_externa` con `origen = real`, solo con consentimiento específico.
  - Exportación seudonimizada (`GET /api/admin/dataset/registros-reales` y `npm run dataset`).
- **Ley N.º 29733 (ARCO):** `GET /api/me/datos` (acceso) y `POST /api/me/solicitudes-arco`.
  - La gerencia las atiende en `PATCH /api/admin/solicitudes-arco/:id`.
  - Cancelación: borra los datos de contacto y conserva el RUC y las compras por obligación tributaria.
  - Oposición: retira el consentimiento de validación.
- **Regla del MVP corregida:** si el volumen consolidado de un producto no llega al primer tramo, sus lotes se **cancelan** sin cobro. Antes se consolidaban con 0 %, y con el aporte del 2 % el socio pagaba más que comprando solo. Ahora coincide con los datos y con la variable «éxito del lote».
- **Pruebas:** 98 (antes 87), con cobertura de líneas de 91.8 %. Nuevas en `tests/proy.test.ts`.

### App (`mobile/src`)

- **Iniciar compra grupal:** evalúa la meta con el modelo mientras la directiva escribe. Muestra la tarjeta con la probabilidad, qué significa, qué hacer, el origen (modelo con versión o modo respaldo) y el aviso de IA. Si el riesgo es alto, pide confirmación. Valida la meta con mensajes claros.
- **Nueva pestaña «Modelo y datos» (gerencia):**
  - Estado y versión del modelo; umbral y tiempo límite; botón «Simular caída del modelo».
  - Uso de 30 días, latencia, monitoreo y alertas.
  - Registro de predicciones con descarga CSV, contador de datos reales (x de 30) y solicitudes ARCO.
- **Nueva pantalla «Compras de mi cuaderno» (socio):** registra compras reales con consentimiento, validación de fecha, cantidad y precio, y borrado (rectificación).
- **«Mi negocio»:** descargar mis datos y hacer solicitudes ARCO.

### Despliegue sin contraseñas demo

- `DEMO_CREDENCIALES` desactivado por defecto, también en local: cada cuenta recibe una contraseña aleatoria (en local, `api/credenciales-locales.txt`, fuera de git). `render.yaml` despliega con `DEMO_CREDENCIALES=false`.
- `ADMIN_PASSWORD` es obligatoria en producción. La gerencia la recibe al arrancar aunque su cuenta no tenga contraseña, y desde el panel genera las claves temporales de los demás.
- Se quitaron las contraseñas demo de la documentación; las credenciales de prueba van solo en el informe.
- Pruebas: 99 (nueva: «despliegue sin contraseñas demo»). Verificado arrancando la API en modo producción.

### Ajustes de usabilidad

- La meta por defecto (tramo mayor) suele quedar por encima de lo que pide la zona: la tarjeta lo dice y sugiere una meta realista.
- El botón de publicar cambia a «Confirma el riesgo para publicar» cuando hace falta.

> Los ajustes de usabilidad reportados por la MiPYME se agregan aquí después de la sesión de validación (ver docs/PROY.md, sección 4).

## [APF3 1.0] · 2026-11-14

- Modelo de demanda semanal (Ridge) con precios reales del MIDAGRI-SISAP, integrado en la tarjeta de la directiva y en el panel.

## [APF2] · MVP

- Compras colectivas por zona, consolidación entre sectores, pagos simulados (Culqi opcional), roles y confidencialidad entre socios.
