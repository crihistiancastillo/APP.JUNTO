# APF3: solución de Machine Learning (Grupo 6)

Base para el informe, la presentación y la sustentación. Sigue el orden de la consigna. Los números son de la corrida del 14/11/2026 (`ml-service/apf3/resultados/`); si vuelves a exportar el dataset otra semana, cambian un poco.

> **Antes de entregar, el equipo debe:** (1) confirmar con el puesto 102 los supuestos de la simulación (sección 2.4); (2) cargar compras reales del puesto si las consigue (sección 8); (3) escribir el Anexo de prompts de IA con la validación humana: es obligatorio y su ausencia se penaliza con 5 puntos; (4) confirmar qué mercado Unicachi es (la base demo asume Comas, Lima Norte).

## 1. Problema ML (Paso 1)

| Elemento | Definición |
|---|---|
| MiPYME | Comerciantes del Mercado Unicachi; usuario central: puesto de abarrotes 102 (APF2). |
| Problema de ingeniería | Falta una plataforma móvil de compras colectivas con IA que reduzca el costo unitario de adquisición en al menos 10 %. |
| Indicador | Porcentaje de descuento habilitado al cerrar un lote (APF2) y error del pronóstico de demanda ≤ 20 % (APF1). |
| Tipo de problema | **Regresión**: se predice una cantidad (paquetes). Es una serie temporal por producto. |
| Variable objetivo | `demanda`: paquetes que piden todos los puestos en una semana, por producto (la «demanda consolidada por tipo de producto» del Contrato de Datos). |
| Unidad de observación | Un producto en una semana (lunes a domingo). |
| Decisión que apoya | La directiva fija la meta y el plazo del lote: sabe si el volumen alcanzará el tramo de descuento o si conviene juntar sectores o ampliar el plazo. |
| Dónde se usa en el MVP | Tarjeta «Esta semana tu zona necesitará…» (Inicio de la directiva), que lleva a «Iniciar compra grupal»; panel del administrador. |
| Costo de los errores | **Sobrestimar** cuesta más: se fija una meta que no se alcanza, el lote se cancela y nadie obtiene descuento. Subestimar solo deja un descuento menor. Por eso se reporta el error en paquetes (MAE) y el acierto del tramo de descuento. |

**Frase del problema:** «Para la directiva que organiza las compras del Mercado Unicachi, el modelo predecirá la demanda consolidada semanal de cada producto con el propósito de fijar la meta y el plazo del lote que alcanza el descuento mayorista, medido mediante MAE, RMSE y R², con la meta de un error porcentual (MAPE) de 20 % o menos».

## 2. Dataset (Paso 2)

### 2.1 Qué es real y qué es simulado

| Dato | Origen | Fuente | Volumen |
|---|---|---|---|
| Precios mayoristas de Lima de los 7 productos | **Real** | MIDAGRI, Sistema de Abastecimiento y Precios (SISAP), consulta pública de mercados mayoristas | 9,085 cotizaciones diarias, del 02/01/2023 al 11/11/2026 |
| Feriados nacionales | **Real** | Calendario oficial del Perú (se calcula en el código, con la Pascua de cada año) | 2023 a 2027 |
| Transacciones de la cooperativa (quién pidió cuánto) | **Simulado**, rotulado `origen = simulado` | Generado en la base del MVP (`database/05_historial_demo.sql`) y calibrado con los precios reales | 7,045 registros, 28 puestos, 131 semanas |
| Lo que los usuarios registren en la app | **Real**, `origen = real` | PostgreSQL del MVP | 0 registros hoy |

El MVP todavía no tiene transacciones reales, así que la consigna permite que las simuladas sean la fuente, siempre que estén rotuladas y calibradas con una fuente verificable: aquí, los precios del MIDAGRI. Nunca se presentan como reales: la app, el panel y el CSV lo dicen.

Productos y cotización real que representa a cada uno:

| Producto del catálogo | Cotización del SISAP | Mercado mayorista | Unidad |
|---|---|---|---|
| Papa Canchán, saco 50 kg | Papa Canchan | Gran Mercado Mayorista de Lima | S/ por kg |
| Cebolla roja, malla 50 kg | Cebolla Cabeza Roja | Gran Mercado Mayorista de Lima | S/ por kg |
| Naranja Valencia, jaba 25 kg | Naranja Valencia | Mercado Mayorista N.º 2 de Frutas | S/ por kg |
| Arroz superior, saco 50 kg | Arroz Superior | Mercado de Productores de Santa Anita | S/ por kg |
| Azúcar rubia, saco 50 kg | Azucar Rubia Nacional (Granel) | Mercado de Productores de Santa Anita | S/ por kg |
| Aceite vegetal, caja 12 × 900 ml | Aceite Cocinero 12 X 900 Ml | Mercado de Productores de Santa Anita | S/ por litro |
| Leche evaporada, caja 24 latas | Leche Ideal Azul 400 g | Mercado de Productores de Santa Anita | S/ por lata |

El precio de lista de la app es el promedio real de las últimas cuatro semanas por lo que trae el paquete.

### 2.2 Trazabilidad con el Contrato de Datos de APF2

| Contrato de APF2 | En APF3 | Cambio y justificación |
|---|---|---|
| Variable: demanda consolidada por tipo de producto | `demanda` (paquetes por producto y semana) | Sin cambio. |
| Variable: éxito del lote (1 o 0) | Columna `lote_exitoso` del dataset | Se conserva como campo; no es el objetivo. Queda como extensión de clasificación para PROY. |
| Campos: id_pedido, id_comerciante, id_producto, cantidad_solicitada, fecha_registro, estado_lote | Los mismos, más rubro, regimen, sector, semana, estado_pago, precio_paquete, descuento_pct y origen | Se agregan campos que el MVP ya guarda. `id_comerciante` sale seudonimizado. |
| Fuente: transacciones en PostgreSQL | `npm run dataset` (carpeta `api`) o «Descargar dataset» en el panel | Sin cambio. Se suma una fuente externa real: precios del MIDAGRI. |
| Volumen esperado: 150 a 300 registros en tres semanas | 228 registros en las últimas tres semanas completas | Dentro de lo previsto. |
| Partición 70 % / 30 % | 70 % / 30 % **cronológica** | Es una serie temporal: no se baraja. |

### 2.3 Diccionario de datos

Dataset de transacciones (`apf3/datos/dataset_transacciones.csv`):

| Variable | Tipo | Unidad | Descripción | Rango válido |
|---|---|---|---|---|
| id_pedido | texto | — | Código del lote | — |
| id_comerciante | texto | — | Puesto, seudonimizado | P + 10 caracteres |
| rubro | categoría | — | Giro del puesto | ABARROTES, VERDURAS, FRUTAS |
| regimen | categoría | — | Régimen tributario | NRUS1, NRUS2, RER, RMT, GENERAL |
| sector | categoría | — | Sector del mercado | Sector A, B o C |
| id_producto | categoría | — | SKU | 7 productos |
| cantidad_solicitada | entero | paquetes | Lo que pidió el puesto en el lote | 1 o más |
| fecha_registro | fecha y hora | Lima | Cuándo se sumó al lote | no futura; 0 a 7 días desde el lunes del lote |
| semana | fecha | lunes | Semana del lote | — |
| estado_lote | categoría | — | Estado del lote | estados del MVP |
| lote_exitoso | 0, 1 o vacío | — | 1 si alcanzó el volumen mayorista; 0 si se canceló | — |
| estado_pago | categoría | — | Pago de esa parte | PENDIENTE, APROBADO, VENCIDO… |
| precio_paquete | decimal | S/ | Precio del paquete para ese puesto | mayor que 0 |
| descuento_pct | decimal | % | Descuento por volumen del lote | 0 a 40 |
| origen | categoría | — | real o simulado | real, simulado |

Variables del modelo (`apf3/resultados/dataset_modelo.csv`): `rel_1`, `rel_2`, `rel_3` (pedido de hace 1, 2 y 3 semanas respecto de la media de 4), `tendencia`, `puestos_rel`, `precio_rel` y `var_precio` (precio real), `dias_pago`, `dias_pago_ant`, `feriados`, `navidad`, `navidad_ant`, `patrias`, `verano`, `sem_sen`, `sem_cos` e `id_producto`.

### 2.4 Cómo se simularon las transacciones

`cantidad = base del producto × tamaño del puesto × afinidad × estacionalidad × efecto del precio real × ruido`

| Componente | Valor | Sustento |
|---|---|---|
| Efecto del precio | (precio real de la semana anterior / promedio real de 8 semanas) ^ −elasticidad; elasticidad 0.3 a 0.5 en abarrotes y 0.7 a 0.9 en frescos | **Precios reales del MIDAGRI**. La elasticidad es un supuesto. |
| Semanas de pago (día 15 y fin de mes) | +18 % a +22 % en abarrotes, +5 % a +8 % en frescos | Supuesto: confirmar con el puesto 102. |
| Campaña navideña (8 al 31 de diciembre) | +20 % a +55 % (más en leche y azúcar) | Supuesto: confirmar. |
| Fiestas Patrias y feriados | +10 % a +20 %; +6 % a +8 % | Calendario real; el tamaño es un supuesto. |
| Adopción | Los puestos se asocian de a pocos: de 7 a 28 | Coherente con un piloto que crece. |
| Stock | Si un puesto pidió de más, a la semana siguiente pide menos | Supuesto. |
| Ruido | Lognormal del puesto (σ = 0.18) y del mercado (σ = 0.06); cada puesto pide con probabilidad 0.90 | — |
| Lote fallido | Se cancela si no llega al primer tramo de descuento | Regla del MVP. |
| Tope del Nuevo RUS | Los puestos del NRUS no superan S/ 5,000 o S/ 8,000 al mes | SUNAT. |
| Semilla | `md5('junto-apf3-2026|clave')`: siempre sale el mismo historial | Reproducible. |

### 2.5 Ficha de coherencia (los 7 criterios de 4.2)

| Criterio | Evidencia |
|---|---|
| Escala del negocio | 228 registros en tres semanas (el contrato preveía 150 a 300); 28 puestos; compra mensual máxima de un puesto del NRUS: S/ 6,858. |
| Rangos y unidades | 0 violaciones: cantidades enteras positivas, precios positivos, sin fechas futuras, precios reales entre S/ 0.30 y S/ 20. |
| Consistencia lógica y temporal | 0 violaciones: cada registro cae en la semana de su lote, lote cancelado sin descuento ni cobro, sin duplicados ni nulos. |
| Relaciones plausibles | Precio real +10 % → demanda −3.8 % en frescos (figura 2). Semanas de pago +20 puntos y campaña navideña +43 en abarrotes (figura 3). |
| Señal ni nula ni perfecta | R² = 0.76 y MAPE = 16.6 %: el modelo mejora a la línea base sin ser perfecto. El script falla a propósito si R² ≥ 0.98. |
| Coherencia con APF2 | Tabla de la sección 2.2. |
| Mezcla real + simulado | Hoy no hay transacciones reales que comparar. El script compara por `origen` en cuanto existan. |

El script detiene la ejecución si alguna regla falla. Así se encontró y corrigió un error de la primera simulación: dos puestos del Nuevo RUS superaban su tope mensual.

### 2.6 EDA, limpieza y partición

- **Figuras** (`apf3/resultados/*.svg`): demanda semanal, precio real contra demanda, tipo de semana, precios reales, predicho contra real, residuos e importancia de variables. Cada una tiene su conclusión en `ejecucion.log`.
- **Limpieza:** duplicados y nulos fuera; 25 cantidades atípicas (más de Q3 + 3·IQR) se recortan, no se borran; se excluye la semana en curso, que está incompleta.
- **Variables derivadas:** `precio_rel` (el producto está caro o barato respecto de lo habitual) y `tendencia` (la cooperativa crece).
- **Partición:** cronológica, 544 filas de entrenamiento (hasta el 16/02/2026) y 259 de prueba (desde el 23/02/2026).
- **Sin fuga:** todas las variables usan semanas anteriores; imputación, escalado y one-hot van dentro del `Pipeline`; no entran el descuento, el estado del lote ni los pagos.
- **Limitación:** las transacciones son simuladas; los resultados son indicativos hasta validarlos con datos reales del MVP.

## 3. Modelado (Paso 3)

Como la demanda crece con los puestos, el modelo aprende la variación respecto de lo habitual, `log(1 + demanda) − log(1 + media de 4 semanas)`, y luego se vuelve a paquetes. Todas las métricas están en paquetes.

| Modelo | MAE entrenamiento | MAE validación | Hiperparámetros elegidos |
|---|---|---|---|
| Línea base: pronóstico ingenuo (semana anterior) | 5.17 | 5.37 | — |
| Línea base: promedio de 4 semanas (regla actual del MVP) | 4.32 | 4.53 | — |
| **Regresión lineal regularizada (Ridge)** | 3.01 | **3.92** | alpha = 30 |
| Regresión polinómica grado 2 (Ridge) | 3.09 | 4.27 | alpha = 1000 |
| KNN | 3.17 | 4.07 | 20 vecinos |
| Árbol de decisión | 3.35 | 4.38 | profundidad 4, 40 por hoja |
| Boosting (Gradient Boosting) | 2.85 | 4.12 | 100 árboles, tasa 0.05, profundidad 2 |

- **Ajuste:** búsqueda en grilla con validación cruzada cronológica de 4 cortes, solo con entrenamiento. El espacio de búsqueda está en la función `candidatos()`.
- **Selección:** Ridge, por tener el menor MAE de validación. Además es el más fácil de explicar a la directiva y el más liviano. El conjunto de prueba no intervino.
- **Sobreajuste:** se controla con regularización, profundidad máxima, mínimo por hoja, número de vecinos y submuestreo. La brecha entre validación y entrenamiento es de 30 % en Ridge y 45 % en boosting.
- **Despliegue:** el modelo exportado pesa 5 KB y responde en milisegundos; cabe en el plan gratuito de Render.
- **Reproducible:** `RANDOM_STATE = 42`, `requirements.txt`, datos en CSV.

## 4. Evaluación e interpretación (6.1 y 6.2)

Conjunto de prueba, usado una sola vez:

| Modelo | MAE | RMSE | R² | MAPE | WAPE |
|---|---|---|---|---|---|
| Línea base: pronóstico ingenuo | 6.63 | 8.33 | 0.42 | 23.6 % | 21.4 % |
| Línea base: promedio de 4 semanas | 4.89 | 6.06 | 0.69 | 18.6 % | 15.7 % |
| **Ridge (seleccionado)** | **4.20** | **5.42** | **0.76** | **16.6 %** | **13.5 %** |
| Regresión polinómica | 4.35 | 5.54 | 0.74 | 16.8 % | 14.0 % |
| KNN | 4.28 | 5.56 | 0.74 | 16.6 % | 13.8 % |
| Árbol de decisión | 4.92 | 6.33 | 0.67 | 18.9 % | 15.9 % |
| Boosting | 4.40 | 5.63 | 0.74 | 17.3 % | 14.2 % |

- El MAE baja 37 % frente al pronóstico ingenuo y 14 % frente al promedio de 4 semanas. El MAPE de 16.6 % cumple la meta de APF1 (20 % o menos).
- **En el negocio:** el modelo se equivoca en promedio 4.2 paquetes por producto y semana (unos S/ 310 de mercadería); «lo mismo que la semana pasada» se equivoca 6.6 (S/ 531). Acierta el tramo de descuento en 88 % de los lotes de prueba (83 % el ingenuo).
- **Variables que más pesan:** la variación reciente del precio real, las semanas de pago y la tendencia. Acciones: abrir los lotes de abarrotes antes de la quincena y revisar la meta cuando el precio mayorista sube.
- **Errores:** `predicciones_prueba.csv` y las figuras 5 y 6. Los tres peores casos y su hipótesis están en `ejecucion.log` (semanas con feriado y variación de pocos puestos).
- **Por producto** el R² es bajo (entre −0.1 y 0.4) y la naranja tiene el mayor error (MAPE 33 %): la piden pocos puestos y una sola ausencia mueve mucho el total.
- **Qué puede y qué no:** estima cuánto pedirá el mercado la próxima semana y con qué margen. No adivina cambios que no están en los datos ni reemplaza la decisión de la directiva.

## 5. Integración con el MVP (6.3)

Flujo: la app captura pedidos → la API arma el historial semanal y los precios reales → el servicio de ML carga el modelo exportado y predice → la API guarda el resultado → la pantalla de la directiva lo muestra.

Contrato de integración (`POST /demanda/semanal` del servicio de ML):

```json
{
  "historial": [{ "id_producto": "ARR-SUP-50", "semana": "2026-11-02", "demanda": 38, "puestos": 14 }],
  "precios":   [{ "id_producto": "ARR-SUP-50", "semana": "2026-11-02", "precio": 2.31 }],
  "semana": "2026-11-09"
}
```

```json
{
  "modelo": "apf3-demanda-1.0",
  "predicciones": [{ "id_producto": "ARR-SUP-50", "semana": "2026-11-09", "cantidad_estimada": 40,
                     "rango": [34, 46], "descuento_esperado_pct": 6, "promedio_4_semanas": 38.0 }]
}
```

| Evidencia | Dónde |
|---|---|
| Script que carga el modelo y predice un registro nuevo | Bloque 12 del script; `resultados/prediccion_ejemplo.json` |
| Endpoint que responde con el esquema del MVP | `ml-service/app/demanda_apf3.py` y `POST /demanda/semanal` |
| La API lo consume | `prediccionesApf3()` en `api/src/services/ml.ts` |
| Pantalla que muestra el resultado | Inicio de la directiva y panel del administrador («Datos del modelo de demanda») |
| Pruebas automáticas | `ml-service/tests/test_ml.py` (4 pruebas de APF3) |

**Estado:** integrado hoy: predicción semanal, reparto por sector, pantalla de la directiva, panel y descarga del dataset. Pendiente para PROY: reentrenar con transacciones reales, mostrar el rango y el tramo esperado al crear la compra, y el modelo de éxito del lote.

## 6. Normativa (6.4)

| Requisito | Control en el dataset y el modelo | Evidencia |
|---|---|---|
| Ley N.º 29733, finalidad y consentimiento | Los datos se usan solo para organizar compras; cada usuario acepta la política al registrarse y puede revocarla | Tabla `consentimiento_datos`; pantalla «Mi negocio» |
| Ley N.º 29733, minimización | El modelo no usa nombre, RUC, teléfono ni dirección: solo producto, semana, cantidad y precio | Lista `VARIABLES` del script |
| Ley N.º 29733, seudonimización | `id_comerciante` es un código irreversible; el CSV no contiene datos personales | `api/src/services/dataset.ts`; prueba «el dataset sale seudonimizado» |
| Ley N.º 29733, seguridad y conservación | Contraseñas cifradas, acceso por rol, solo el administrador descarga el dataset | `docs/CONFIDENCIALIDAD.md`; prueba de acceso |
| Consigna, datos personales | Las personas de la base demo son seudónimos y están rotuladas como simuladas | `database/02_seed_demo.sql` |
| Ley N.º 29571, transparencia de precios | El precio de lista muestra su referencia real y su fuente | Detalle de la compra |
| Confidencialidad comercial | Ningún puesto ve lo que compra otro; el modelo responde totales del mercado | `docs/CONFIDENCIALIDAD.md` |

## 7. Proyección a PROY (6.5)

Falta: transacciones reales del piloto, reentrenar cada mes, mostrar el rango en «Iniciar compra» y publicar el servicio.

| Riesgo | Probabilidad | Impacto | Responsable | Mitigación |
|---|---|---|---|---|
| Los puestos reales no se comportan como la simulación | Alta | Alto | Analista de datos | Recoger 3 semanas de compras reales, comparar por `origen` y reentrenar. |
| Pocos datos reales para reentrenar | Media | Alto | Encargado de campo | Cargar el cuaderno del puesto 102 con la plantilla; mantener la línea base como respaldo. |
| El MIDAGRI cambia o cae su consulta de precios | Baja | Medio | Desarrollador backend | Se guarda copia local de los precios; si falta una semana, vale la última. |
| El servicio gratuito se duerme | Media | Bajo | Desarrollador backend | La API usa el promedio de 4 semanas si el servicio no responde. |

## 8. Cómo reproducirlo y cómo sumar datos reales

Desde la carpeta `ml-service`, con el entorno de Python activo:

```powershell
python apf3/APF3_TD_Grupo6_ML_Innovacion.py
```

No necesita internet ni paquetes nuevos: usa pandas, numpy, scikit-learn y joblib. Los gráficos salen en SVG, que se insertan en Word y PowerPoint.

- **Actualizar los precios reales** (necesita internet): `python apf3/descargar_precios.py`.
- **Exportar de nuevo el dataset del MVP:** en `api`, con la API detenida, `npm run dataset`.
- **Sumar compras reales de un puesto:** llena `apf3/datos/registros_reales_mipyme.csv` con una fila por compra (`fecha, puesto, id_producto, cantidad_paquetes, precio_paquete`; por ejemplo `2026-11-03,102,ARR-SUP-50,3,118`). Entran como `origen = real` y el script las compara con las simuladas. Usa un número de puesto, nunca el nombre de la persona.

## 9. Cadena de trazabilidad (preguntas de la sustentación)

1. **Problema e indicador:** sobrecosto por comprar poco; reducir el costo unitario 10 % o más; error del pronóstico ≤ 20 %.
2. **Solución de APF2:** app de compras colectivas donde los puestos suman pedidos a un lote.
3. **Datos del contrato:** id_pedido, id_comerciante, id_producto, cantidad_solicitada, fecha_registro, estado_lote.
4. **Dataset:** precios reales del MIDAGRI (9,085 cotizaciones) y 7,045 transacciones simuladas y rotuladas.
5. **Coherencia:** escala del contrato, 0 violaciones de reglas, relaciones esperadas visibles.
6. **Variable predicha:** paquetes por producto y semana.
7. **Modelos:** Ridge, polinómica, KNN, árbol y boosting contra el pronóstico ingenuo y el promedio de 4 semanas.
8. **Métrica y modelo:** Ridge, MAE 4.20, R² 0.76, MAPE 16.6 %.
9. **Uso en el MVP:** demanda sugerida para la directiva y panel del administrador.
10. **Falta para PROY:** datos reales, reentrenamiento y el rango en la pantalla de creación.
