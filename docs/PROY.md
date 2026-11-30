# PROY · Grupo 6 · Junto: compras colectivas con predicción de demanda

Base para el informe final integrado (`PROY_TD_Grupo6_ProyectoFinal.pdf`). Sigue la estructura de la sección 5.1 de la consigna.

**Origen de las cifras.** Todas salen de la ejecución del 28/11/2026 (`ml-service/proy/resultados/`, `ejecucion.txt` y el notebook `PROY_TD_Grupo6_codigo.ipynb`). Se reproducen con:

```powershell
python proy/PROY_TD_Grupo6_ML.py
```

**Rótulos.** Cada cifra de negocio dice si es **dato real** o **estimación**. Las transacciones de la cooperativa son simuladas, así que todo lo que depende de ellas es estimación.

## Pendiente del equipo antes de entregar

Esto no lo puede hacer el código; sin ello hay puntos en riesgo.

1. **30 compras reales del puesto 102** (condición 5).
   - Se registran en la app (*Ventas → Registrar compra de mi cuaderno*) o en `apf3/datos/registros_reales_mipyme.csv`, con autorización escrita (acta o correo).
   - Después: `npm run dataset` en `api` y `python proy/PROY_TD_Grupo6_ML.py`. La tabla caso por caso sale sola en `validacion_registros_reales.csv`.
   - Si no se consiguen, ya está declarado en la trazabilidad: Indicador 2 «Bueno» como máximo.
2. **Evidencia de validación con la MiPYME** (condición 4): acta firmada, captura fechada o video de la sesión de la sección 4.1. Nunca inventarla: se sanciona con 5 puntos.
3. **Línea base de APF1:** confirmar que la tabla antes/después usa la misma cifra que declararon en APF1 (aquí se asume 0 % de descuento por compra individual).
4. **Desplegar** en Render y Neon (`docs/DESPLIEGUE.md`) y poner la URL pública en el informe.
5. **Anexo de prompts:** completar `docs/ANEXO_PROMPTS_IA.md` con la validación humana de cada integrante.
6. **Responsables:** confirmar o cambiar la asignación propuesta en las tablas de riesgos y del plan 30–60–90.
7. **Costos:** verificar los precios vigentes de Render y Neon y el tipo de cambio (sección 5.2).

---

## Resumen ejecutivo integrado

- **MiPYME y problema (APF1).** Los puestos del Mercado Unicachi (Lima Norte; usuario central: puesto de abarrotes 102) compran en poca cantidad y pagan precio de lista. Problema de ingeniería: una plataforma de compras colectivas con IA que reduzca el costo unitario de adquisición en al menos 10 %. Indicador: % de descuento habilitado por lote y error del pronóstico de demanda ≤ 20 %.
- **Solución (APF2).** Junto, una cooperativa digital:
  - la directiva de cada sector abre compras grupales y la cooperativa consolida el volumen de todos los sectores;
  - si el volumen llega a un tramo, compra con descuento, con una sola factura.
  - Stack: React Native/Expo (app y panel web), API Node.js, PostgreSQL y servicio de ML en FastAPI.
  - Metodología: Design Thinking con Scrum.
- **Modelo (APF3 → PROY).** Regresión de la demanda semanal por producto (Ridge), corregida en PROY. La mejora adoptada usa la distribución de sus errores para dar la **probabilidad de que la compra no se cancele** (que alcance el primer tramo) y decidir con un umbral elegido por el costo de los errores en soles.
- **Resultado principal (estimación con datos simulados).** En el período de prueba, los lotes que se abren y se cancelan bajan de **6.9 % a 0.4 %**. El ahorro estimado frente a la regla actual es de **S/ 1,379 en 37 semanas** (IC 95 %: S/ 407 a S/ 2,502). El error del pronóstico baja de 18.65 % (regla de la directiva) a 16.56 % (modelo).
- **Estado.** Integración completa (Nivel A): la predicción opera dentro del flujo «Iniciar compra grupal», con degradación controlada, registro de cada predicción y monitoreo. Falta el uso real con la MiPYME: **0 de 30 compras reales**, declarado.

---

## 1. Diagnóstico, metodología y modelo base (≤ 5 páginas)

**Del diagnóstico al modelo.** El sobrecosto del puesto 102 no viene de un mal proveedor, sino del volumen: comprando solo, nunca llega a los tramos que el mayorista ya ofrece. APF1 propuso juntar la demanda de varios puestos; APF2 lo convirtió en un MVP donde la directiva abre la compra y la cooperativa la consolida.

El riesgo operativo que quedó a la vista fue fijar metas que no se alcanzan: el lote se cancela y nadie obtiene descuento. De ahí la pregunta de ML de APF3: ¿cuánto pedirá el mercado la próxima semana, por producto?

**Datos.**
- **Reales:** precios y volúmenes de los mercados mayoristas de Lima publicados por el MIDAGRI-SISAP: 9,204 cotizaciones diarias, del 01/01/2023 al 28/11/2026, contrastadas con el portal.
- **Simulados y rotulados:** las transacciones de la cooperativa (7,045 registros, 28 puestos, 131 semanas), calibradas con esos precios reales.
- La unidad de observación es producto × semana (803 filas).

**Modelo base de APF3.** Ridge (alpha = 30) sobre la variación respecto del promedio de 4 semanas, con rezagos, tendencia, precio real relativo y calendario peruano. En prueba: MAE 4.195 paquetes, MAPE 16.57 %. El docente lo reprodujo al decimal (nota 18.30/20).

**Lo que dijo la revisión de APF3** (resumen):
- la regla actual de la directiva ya cumplía la meta de 20 %, y faltaban el intervalo de confianza y la ganancia en dinero;
- el MAPE simulado mide cuánto conoce el grupo su propio generador: no hay transacciones reales;
- la integración no era auditable (sin código ni URL de la API);
- faltaban `requirements.txt`, la procedencia del SISAP, la salida de 8 celdas y los responsables de riesgo;
- en normativa faltaban los derechos ARCO y la Ley N.º 31814.

**Arquitectura preliminar → final.** Ver la sección 3.1.

---

## 2. Corrección del modelo base, mejora y reentrenamiento

### 2.1 Tabla de corrección de APF3 (Paso 2a)

Generada por el script: `proy/resultados/tabla_correccion_apf3.csv`.

| Observación de APF3 | Corrección aplicada | Evidencia |
|---|---|---|
| Sin intervalo de confianza del MAE (259 filas) | Bootstrap de semanas completas, 2,000 réplicas | MAE 4.18 [3.76; 4.64]; mejora frente a la regla 0.72 [0.35; 1.12] paquetes (paso 9) |
| La regla ya cumplía la meta; no se midió la ganancia en dinero | Meta reformulada como indicador de negocio: % de lotes cancelados y costo en soles (línea d) | Ahorro S/ 1,379 [407; 2,502] en prueba (`decision_prueba.csv`) |
| Validez externa: el error mide el propio generador | Mismo método sobre una serie 100 % real: volumen del mercado mayorista (SISAP) | MAE 32.76 vs. 33.75 t/día; mejora 0.99 [−3.10; 5.41]: **no significativa** (paso 11) |
| `registros_reales_mipyme.csv` vacío | Captura en la app con consentimiento, plantilla, reserva de las 30 primeras y validación caso por caso | 0 de 30: declarado (paso 10) |
| Sin contraste con el portal SISAP ni procedencia | La descarga guarda fecha, consulta y SHA-256, y contrasta con la copia anterior | 9,085 de 9,085 coinciden (`precios_mayoristas_lima.meta.json`) |
| Falta `requirements.txt`; 8 celdas sin salida | Versiones exactas y notebook ejecutado de inicio a fin | 16 de 16 celdas con salida; mismo archivo de modelo que el script |
| Integración no auditable | Repositorio completo; endpoint `/demanda/evaluar-meta`; registro consultable de cada predicción | `prediccion_log`; versión `proy-demanda-2.0+d9de8a153fd7` |
| Fuga leve no señalada en la limpieza | Tope de atípicos calculado solo con entrenamiento y robusto, máx(Q3 + 3·IQR, 2 × P99); la prueba queda intacta | APF3 recortaba 25 valores (14 en prueba); ahora 0 (paso 2) |
| Ficha: 3 de 7 criterios en código | Los 7 criterios en código, con reglas contra datos reales y contra el MVP | 31 reglas: 30 cumplen, 1 declarada (`ficha_coherencia.csv`) |
| Incoherencia simulación ↔ MVP en la cancelación de lotes | La API cancela el lote bajo el primer tramo, sin cobro | `api/src/services/flows.ts` y su prueba |

**Por qué el recorte de APF3 era un problema.** El tope Q3 + 3·IQR se calculaba con todo el dataset, y 14 de los 25 recortes caían en el período de prueba: se modificaba la verdad con la que se evalúa.

Además, calculado solo con entrenamiento, ese tope degenera en conteos pequeños. En el azúcar, Q1 = Q3 = 2 sacos, así que el tope sería 2 y se recortarían pedidos normales de 3 a 5 sacos. Por eso se usa máx(Q3 + 3·IQR, 2 × P99) y se aplica solo a entrenamiento.

### 2.2 Ficha de coherencia re-verificada (condición 6)

| Criterio | Reglas | Resultado | Ejemplo de verificación |
|---|---|---|---|
| 1. Escala del negocio | 4 | cumple | 228 registros en 3 semanas (el contrato preveía 150 a 300); compra máxima de un puesto del Nuevo RUS: S/ 6,858 al mes |
| 2. Rangos y unidades | 7 | cumple | precio pagado / (precio SISAP × contenido del paquete) entre 0.70 y 1.00 |
| 3. Consistencia lógica y temporal | 6 | cumple | lote exitoso ⇔ volumen consolidado ≥ primer tramo (864 lotes); descuento = tramo alcanzado (5,642 registros) |
| 4. Relaciones plausibles | 4 | cumple | precio +10 % → demanda −3.8 % en frescos; el volumen real del mercado va en la misma dirección (pendiente −0.10); quincena +19 % y Navidad +26 % en abarrotes |
| 5. Señal ni nula ni perfecta | 2 | cumple | R² fuera de muestra (validación cruzada) entre 0.2 y 0.98; el modelo mejora a la regla en validación |
| 6. Coherencia con el Contrato de Datos | 4 | cumple | 17 columnas; tramos idénticos a `02_seed_demo.sql`; prueba = 32 % |
| 7. Mezcla real + simulado | 4 | **declarado** | 9,204 cotizaciones reales trazables y contrastadas; **0 de 30** compras reales de la MiPYME |

El script se detiene si alguna regla da «REVISAR». La única regla «declarada» es la falta de compras reales.

### 2.3 Pipeline sin fuga y línea base

- **Partición:** cronológica y fija, la misma de APF3. Entrenamiento: 544 filas hasta el 16/02/2026. Prueba: 259 filas desde el 23/02/2026.
- **Preprocesamiento:** imputación, escalado y one-hot dentro del `Pipeline`, ajustados solo con entrenamiento. Validación cruzada cronológica de 4 cortes, solo con entrenamiento.
- **Variables:** todas usan semanas anteriores. No entran el estado del lote, el descuento ni los pagos.
- **Líneas base:** Dummy de scikit-learn (media), pronóstico ingenuo y **la regla que usa hoy la directiva** (promedio de 4 semanas).

### 2.4 Ciclo de mejora (Paso 2b) y comparación APF3 → PROY

**Requisito de entrada cumplido:** la ficha cumple los 7 criterios. Líneas ejecutadas, con su espacio de búsqueda declarado en el script:

- (a) más datos reales: volumen que ingresa al mercado mayorista (SISAP) como variable;
- (b) búsqueda ampliada: Ridge con alpha de 0.1 a 1000 (13 valores);
- (c) cambio de algoritmo: HistGradientBoosting, 32 combinaciones;
- (d) umbral de decisión según el costo de los errores;
- (e) desbalance: el éxito del lote es 63.6 % en entrenamiento y 93.1 % en prueba; el umbral se elige con costos, no con 0.5.

**Comparación** (`comparacion_apf3_proy.csv`). Misma partición, mismo preprocesamiento y `RANDOM_STATE = 42`; prueba usada una sola vez.

| Modelo | MAE validación | MAE prueba | RMSE | R² | MAPE % | WAPE % |
|---|---|---|---|---|---|---|
| Línea base: Dummy (media) | 9.78 | 10.91 | 13.43 | −0.49 | 36.00 | 35.14 |
| Línea base: pronóstico ingenuo | 5.39 | 6.67 | 8.39 | 0.42 | 23.74 | 21.48 |
| Línea base: promedio de 4 semanas (regla actual) | 4.55 | 4.91 | 6.10 | 0.69 | 18.65 | 15.80 |
| APF3 entregado, Ridge alpha = 30 (reportado) | 3.92 | 4.195 | 5.42 | 0.756 | 16.57 | 13.52 |
| **APF3 corregido, Ridge alpha = 100 (PROY final)** | **3.94** | **4.185** | **5.40** | **0.759** | **16.56** | **13.48** |
| PROY (a) + volumen real SISAP | 3.95 | 4.20 | 5.43 | 0.757 | 16.59 | 13.52 |
| PROY (b) Ridge, búsqueda ampliada | 3.92 | 4.20 | 5.43 | 0.757 | 16.57 | 13.52 |
| PROY (c) HistGradientBoosting | 4.20 | 4.35 | 5.64 | 0.737 | 16.86 | 14.00 |

**Decisión sobre el regresor.** La regla de parsimonia se declaró antes de tocar la prueba: un modelo nuevo reemplaza al corregido solo si baja el MAE de validación en al menos 2 %. El mejor candidato, (b), mejora 0.6 %; el volumen real no aporta (las transacciones simuladas no dependen de él) y el boosting sobreajusta. **Se conserva el Ridge corregido.**

**La mejora del PROY: decidir con probabilidad (línea d).**
- Con los 420 errores fuera de muestra de la validación cruzada se estima P(demanda ≥ cantidad) para cualquier cantidad.
- P(demanda consolidada ≥ primer tramo) es la probabilidad de que la compra no se cancele: la variable «éxito del lote» del Contrato de Datos de APF2.
- Calibración en entrenamiento: Brier 0.097. En prueba: Brier 0.053 y AUC 0.914.

**Costos supuestos de los errores** (a validar con la directiva):
- Abrir un lote que se cancela: S/ 25 (horas de la directiva y de los socios, recompra individual) más el descuento que se habría salvado juntándolo con la semana siguiente.
- Recomendar «ajustar» (ampliar el plazo, convocar socios): S/ 10.
- Umbral óptimo en entrenamiento: **0.95**.

Sensibilidad del umbral óptimo a esos supuestos:

| Escenario | Umbral óptimo |
|---|---|
| Supuestos base | 0.95 |
| Cancelación ×0.5 o ×2 | 0.95 |
| Ajuste ×0.5 | 0.95 |
| Ajuste ×2 | 0.85 |
| Ajuste ×5 (postergar cuesta casi el descuento) | 0.65 |

El umbral es **configurable** en el panel de la gerencia.

**Resultado en prueba (una sola vez):**

| Regla para abrir el lote | Abiertos y cancelados | Alertas innecesarias | Cancelaciones evitadas | % cancelados | Costo (S/, estimación) |
|---|---|---|---|---|---|
| Abrir siempre (hoy) | 18 | 0 | 0 | 6.9 % | 2,345 |
| Abrir si el promedio de 4 semanas ≥ primer tramo | 17 | 6 | 1 | 6.6 % | 2,249 |
| **Modelo PROY: abrir si P(éxito) ≥ 0.95** | **1** | 73 | 17 | **0.4 %** | **966** |

**Lectura honesta.**
- **El precio de la mejora.** Las cancelaciones casi desaparecen, pero a cambio hay 73 alertas innecesarias de 259 (28 %). Si a la directiva le cansan, el umbral baja: con 0.85 se acepta algo más de riesgo y se reducen las alertas.
- **Ganancia en el pronóstico.** La mejora frente a la regla de la directiva es real en datos simulados (0.72 paquetes, IC [0.35; 1.12]), pero modesta.
- **Con demanda real no se demuestra.** En la serie real del SISAP el mismo método queda apenas por delante de la regla, y el intervalo incluye el cero. Por eso el MVP monitorea el modelo contra la regla cada semana (sección 5.4).

**En el negocio:**
- El modelo se equivoca en promedio 4.2 paquetes por producto y semana, unos S/ 310 de mercadería; la regla, 4.9 paquetes (S/ 376).
- Las variables que más pesan son la variación del precio real, las semanas de pago y la tendencia.
- Acciones: abrir los abarrotes antes de la quincena y revisar la meta cuando sube el precio mayorista.

### 2.5 Dataset trazable (Contrato de Datos de APF2)

| Contrato de APF2 | Obtenido en PROY | Cambio y justificación |
|---|---|---|
| Demanda consolidada por producto | `demanda` (paquetes por producto y semana) | Sin cambio |
| Éxito del lote (1 o 0) | `exito` = demanda ≥ primer tramo; P(éxito) servida al MVP | En APF3 quedó como extensión; en PROY decide (línea d) |
| 150 a 300 registros en 3 semanas | 228 | Dentro de lo previsto |
| Registros reales de la MiPYME: mínimo 30 | **0** | No alcanzado. Causa: el piloto con el puesto 102 no empezó y su cuaderno no se digitó. Evidencia: plantilla, pantalla de captura y exportación listas |
| Fuente: PostgreSQL del MVP | `npm run dataset` o el panel; también exporta las compras reales | Se suma `registros_reales_mipyme.csv` |
| Fuente externa real | 9,204 cotizaciones y 4,196 días de volumen (MIDAGRI-SISAP) | Actualizada y contrastada |
| Partición 70/30 | Cronológica fija: 544 / 259 | La misma de APF3 |

### 2.6 Modelo servido

- **Archivo:** `ml-service/modelos/modelo_demanda_proy.joblib` (12 KB): `Pipeline` con preprocesamiento, residuos, umbral, rangos de entrenamiento y tramos.
- **Ficha:** `modelo_demanda_proy.json`, con versión `proy-demanda-2.0+d9de8a153fd7` (la huella SHA-256 del archivo), esquema JSON de entrada y salida, métricas y costos supuestos.
- **Registro:** cada predicción queda en `prediccion_log` con entrada, salida, probabilidad, umbral, decisión, versión, latencia y fecha. Se puede reproducir cualquier resultado de la demo con el mismo archivo.

---

## 3. Sistema final integrado y demo

### 3.1 Arquitectura final (desplegada)

```
 App (Expo, Android/iOS)    Panel web (Expo web, Render estático)
        │  HTTPS + token de sesión          │
        └──────────────┬────────────────────┘
                       ▼
           API Node.js/Express (Render)  ── job cada minuto: cierra, consolida, cancela bajo el primer tramo,
           · /api/demanda/evaluar           vence plazos y registra la predicción semanal
           · registro de predicciones, config del modelo, monitoreo, ARCO
              │ SQL                          │ HTTPS + X-Internal-Key (timeout configurable, 1 reintento)
              ▼                              ▼
   PostgreSQL (Neon)              Servicio de ML FastAPI (Render) ── punto de inferencia
   prediccion_log, config_ml,     · modelo_demanda_proy.joblib (scikit-learn)
   compra_externa, solicitud_arco · /demanda/evaluar-meta, /demanda/semanal, /demanda/modelo
              ▲
   MIDAGRI-SISAP (precios reales) → descargar_precios.py → 03_precios_reales.sql
   Firebase (opcional, push) · Culqi (opcional, pagos)
```

| Cambio respecto de la arquitectura preliminar (APF1) | Motivo |
|---|---|
| El ML es un servicio aparte, sin acceso a la base | La API le envía solo los agregados que necesita: minimización (Ley N.º 29733) y despliegue independiente |
| PostgreSQL gestionado (Neon) en lugar de una base local | La consigna exige persistencia real y consultable; el plan gratuito alcanza |
| Precios reales del SISAP como fuente externa | Ancla verificable para la parte simulada |
| Registro de predicciones y monitoreo | Trazabilidad exigida por la consigna y control de deriva |
| Degradación a la regla de la directiva | Render gratuito «duerme» el servicio; la demo no puede depender de él |

### 3.2 Estado real

| Componente | Estado | Limitación asumida |
|---|---|---|
| Flujo principal con el modelo (evaluar la meta → decidir → publicar) | Integrado y probado | Datos de la cooperativa simulados |
| Degradación (tiempo límite, caída, fuera de rango, sin historial) | Integrado; demostrable con «Simular caída del modelo» | — |
| Registro de predicciones, monitoreo y configuración | Integrado | El monitoreo necesita semanas reales para ser útil |
| Captura de compras reales y ARCO | Integrado | 0 compras reales cargadas |
| Despliegue público | Listo (`render.yaml`); **pendiente de publicar** | Plan gratuito: el primer acceso tarda (sección 3.5) |
| Pagos, push y factura | Simulados o opcionales (Culqi, Firebase) | Sin convenio real |

### 3.3 Demo en vivo (5 min) y degradación controlada

1. **Registro nuevo que dispara la predicción.** Geremy (directiva del Sector A) → *Iniciar compra grupal* → Arroz superior → meta 50.
   - La tarjeta verde dice «Meta alcanzable», 99 % de que la compra no se cancele, y advierte que la meta supera lo que pide la zona (~22).
   - Con meta 20 se publica la compra; en el panel aparece la evaluación enlazada a la compra.
2. **Entrada inválida.** Meta «abc»: «Escribe la meta como un número entero de paquetes (1 o más)». No se consulta al modelo y la API también la rechaza (400).
3. **Servicio de inferencia caído.**
   - La gerencia, en *Modelo y datos*, pulsa *Simular caída del modelo*.
   - La directiva ve la tarjeta gris «Modo respaldo», con la regla del promedio de 4 semanas y la decisión en sus manos.
   - El registro guarda el motivo. Se restablece con *Restablecer el modelo*.
4. **Fuera de rango** (si se pregunta). Lo prueba la suite automática (`api/tests/proy.test.ts`): la decisión pasa a «ESCALAR» y se notifica a la gerencia.

| Situación | Qué ve el usuario | Qué decisión se toma |
|---|---|---|
| El modelo tarda más del límite (4 s por defecto) | Tarjeta gris: «El modelo no respondió en 4 s», con el promedio de 4 semanas | La directiva decide con la regla de siempre |
| El servicio no responde o no tiene el modelo | Igual, con el motivo | Igual |
| Producto con menos de 8 semanas de pedidos | «Este producto aún no tiene 8 semanas de pedidos» | Igual |
| Predicción fuera de rango | Tarjeta gris «revisión de la gerencia», con los motivos; pide confirmación | Escalamiento: notificación a la gerencia |
| Riesgo alto (P < 0.5) | Tarjeta roja; para publicar hay que confirmar el riesgo | Supervisión humana: decide la directiva |

### 3.4 Pruebas (casos Pasó / No pasó)

**Suites automáticas.** API: 98 pruebas, 91.8 % de cobertura de líneas. Servicio de ML: 43 pruebas. App: compila sin errores de tipos.

| Caso | Resultado inicial | Corrección aplicada | Resultado final |
|---|---|---|---|
| Directiva evalúa la meta y queda registrada (entrada, salida, probabilidad, versión) | Pasó | — | Pasó |
| Meta «abc», 0, 2.5 o 200,000 → 400 con mensaje claro | No pasó (producto `null` daba un mensaje en inglés) | Mensaje en español para tipo inválido | Pasó |
| Modelo lento (más que el límite) → respaldo con motivo | Pasó | — | Pasó |
| Precios sugeridos con el ML respondiendo, con toda la suite en paralelo | No pasó (conexión keep-alive cerrada por el servidor) | Un reintento ante un error de red, nunca ante un tiempo agotado | Pasó (2 corridas seguidas) |
| Probabilidad para varias cantidades a la vez | No pasó (error de dimensiones en `prob_al_menos`) | Corrección del broadcasting | Pasó |
| Lote bajo el primer tramo → cancelado sin cobro | Nuevo comportamiento | Dos pruebas antiguas usaban 4–5 sacos: se ajustaron a 20 (régimen RMT) | Pasó |
| Riesgo alto sin confirmación → 409; con confirmación → 201 enlazada | Pasó | — | Pasó |
| Compras reales sin consentimiento → 409; exportación sin nombre ni RUC | Pasó | — | Pasó |
| ARCO: acceso, oposición atendida → deja de exportarse | Pasó | — | Pasó |

**Verificado en el navegador** (28/11/2026, en local): flujo principal, entrada inválida, modo respaldo, pantalla de la gerencia con el registro y sección ARCO del socio.

### 3.5 Despliegue y plan B

- **URL pública:** pendiente de publicar, siguiendo `docs/DESPLIEGUE.md`.
- **Entorno:** «pruebas». Usa los datos simulados rotulados, sin contraseñas demo; las credenciales de prueba se crean como indica la sección 3.6.
- **Disponibilidad durante la sustentación:** en el plan gratuito, Render duerme los servicios sin uso.
  - Pasar `junto-api` y `junto-ml` a un plan pagado esa semana, o abrir `/health` de ambos 10 minutos antes de exponer.
  - Si el ML sigue dormido, la demo muestra el modo respaldo, que también es parte de lo evaluado.
- **Plan B:**
  - capturas de las pantallas de la sección 3.3;
  - registro de la última ejecución correcta: *Modelo y datos → Descargar CSV* (`registro_predicciones.csv`);
  - video de respaldo de 3 minutos (bonificación).

### 3.6 Credenciales de prueba

**No hay contraseñas demo publicadas** (`DEMO_CREDENCIALES=false`):
- la gerencia entra con `ADMIN_PASSWORD`;
- las demás cuentas reciben su contraseña desde el panel (*Socios y usuarios → Contraseña*), siguiendo `docs/DESPLIEGUE.md`.

En el informe entregado, y **solo ahí**, va esta tabla con las contraseñas que el equipo defina tras desplegar:

| Rol | Correo | Para qué |
|---|---|---|
| Gerencia (panel web) | `gerencia.cooperativajunto@gmail.com` | *Modelo y datos*: registro de predicciones y caída simulada |
| Directiva Sector A | `geremy.gutarra@gmail.com` | Flujo principal: evaluar la meta con el modelo |
| Socio, puesto 102 | `zahid.paredes@gmail.com` | Compras del cuaderno y derechos ARCO |

Para que la directiva entre desde el navegador durante la demo: `ACCESO_POR_PLATAFORMA=libre` en `junto-api`.

---

## 4. Validación con la MiPYME y antes/después

### 4.1 Evidencia de validación

**Estado: pendiente.** Propuesta de sesión de uso asistido, que además vale +1 de bonificación:

- Zahid Paredes (puesto 102) y una directiva usan la app desplegada con casos de su operación.
- Mínimo: 10 evaluaciones de meta y 10 compras del cuaderno registradas.
- Evidencia: acta firmada (o video) y el CSV del registro de predicciones de esa fecha.
- Recomendaciones del usuario: al menos dos, priorizadas por **impacto en el costo** × **frecuencia de uso** (criterio declarado).

Si la sesión no ocurre, se declara aquí, y toda la tabla siguiente queda como estimación.

### 4.2 Antes y después del indicador de APF1

| Indicador | Antes (línea base) | Después | Variación | Tipo de cifra |
|---|---|---|---|---|
| Descuento por volumen en la compra del puesto | 0 % (compra individual a precio de lista; **confirmar con la cifra de APF1**) | 8.95 % bruto; ≈ 7 % neto tras el aporte del 2 % | +7 puntos netos | **Estimación** (simulación, 3 últimos meses) |
| Meta de APF1: costo unitario −10 % | — | ≈ −7 % neto | **No alcanzada** en la simulación | **Estimación** |
| Error del pronóstico (MAPE) | 18.65 % (regla de la directiva, mismo período de prueba) | 16.56 % (modelo) | −2.1 puntos | **Estimación** (datos simulados) |
| Compras abiertas que se cancelan | 6.9 % (abrir siempre) | 0.4 % (umbral 0.95) | −6.5 puntos | **Estimación** (datos simulados, costos supuestos) |
| Precio de referencia mayorista | — | 9,204 cotizaciones con fuente y fecha | — | **Dato real** (MIDAGRI-SISAP) |

**Qué se aprendió.** Juntar sectores habilita descuentos, pero con los tramos actuales de los mayoristas y el aporte del 2 %, el ahorro neto estimado queda en 7 %, debajo de la meta de 10 %. Para alcanzarla hay que negociar tramos más bajos o compras quincenales (más volumen por lote), o bajar el aporte. El modelo ayuda a no perder lotes, pero no cambia el tamaño del descuento.

---

## 5. Viabilidad, implantación, recomendaciones de TD y normativa

### 5.1 Viabilidad técnica

- **Stack:** Node.js 22, Python 3.12, scikit-learn 1.6.1, PostgreSQL 16 y Expo SDK 58.
- **Inferencia:** el modelo pesa 12 KB. En local, la evaluación completa (consultas a la base, inferencia y registro) tomó 302 ms medida en la API.
- **Capacidad:** 28 puestos y un par de evaluaciones por compra están muy por debajo de lo que soporta un plan básico.
- **Límites del plan gratuito:** los servicios se duermen, con un primer acceso de cerca de un minuto (mitigado por el respaldo), y el almacenamiento de Neon es pequeño. **Verificar los límites vigentes antes de publicar.**

### 5.2 Viabilidad económica (soles)

Supuestos: tipo de cambio S/ 3.75 por dólar; precios de lista de Render y Neon **a verificar**.

| Concepto | Piloto (gratuito) | Operación (recomendado) |
|---|---|---|
| API + servicio de ML (Render) | S/ 0 | 2 servicios básicos ≈ USD 14 ≈ S/ 53 al mes |
| PostgreSQL (Neon) | S/ 0 | S/ 0 (plan gratuito) |
| Panel web estático | S/ 0 | S/ 0 |
| Mantenimiento (4 h al mes de un técnico a S/ 25/h; supuesto) | S/ 100 | S/ 100 |
| **Total mensual** | **≈ S/ 100** | **≈ S/ 153** |
| Publicar en Google Play (pago único USD 25) | — | ≈ S/ 94, una vez |

**Beneficio estimado** (simulación, 28 puestos): S/ 6,899 al mes en descuentos habilitados por la cooperativa, más ≈ S/ 161 al mes por lotes no cancelados (línea d).

Aunque el beneficio real fuera la décima parte del simulado, cubre el costo de operación. La conclusión depende de validar el volumen con datos reales.

### 5.3 Viabilidad organizacional

- **Capacidad:**
  - la directiva ya organiza compras: el cambio es usar la app en lugar de WhatsApp;
  - la gerencia necesita una persona con un ordenador una vez por semana (panel, solicitudes ARCO, monitoreo).
- **Capacitación:** 2 sesiones de 1 hora (directivas; gerencia) y el manual de 3 páginas.
- **Barreras:**
  - confianza en el pago anticipado, por eso existen el plazo de 48 h y la cancelación sin cobro;
  - socios con celulares básicos (la app funciona en Android de gama baja);
  - registro de compras reales (lo facilita la pantalla del cuaderno).

### 5.4 Reentrenamiento y gobierno de datos

| Elemento | Decisión |
|---|---|
| Frecuencia | Mensual, o cuando haya 4 semanas reales nuevas |
| Responsable | Analista de datos (propuesta: J. Gutarra) |
| Criterio de degradación (deriva) | Alerta automática si el modelo es peor que la regla 3 semanas seguidas; también si una semana cerrada no tiene pedidos (el modelo leería demanda 0) |
| Acción correctiva | Activar el modo respaldo, reentrenar con `PROY_TD_Grupo6_ML.py`, comparar con la versión anterior en la misma partición y publicar solo si mejora |
| Regla de descarte | Si con 3 o más semanas reales el MAE del modelo no es menor que el de la regla, se sirve la regla |
| Conservación (Ley N.º 29733) | Registro de predicciones: 24 meses. Compras del cuaderno: mientras dure el consentimiento. Datasets exportados: seudonimizados, sin nombre, RUC ni teléfono |

### 5.5 Plan de implantación 30–60–90 días

Responsables propuestos; el equipo debe confirmarlos.

| Plazo | Actividades | Responsable | Dependencias |
|---|---|---|---|
| Días 1–30 | Desplegar en Render y Neon; credenciales aleatorias; sesión de uso asistido con el puesto 102; digitar 30+ compras del cuaderno; inscribir el banco de datos personales ante la Autoridad Nacional de Protección de Datos Personales | J. Sihue (despliegue), Z. Paredes (campo y datos) | Autorización escrita del puesto 102 |
| Días 31–60 | Operación asistida con los Sectores A y B; capacitar directivas y gerencia; primer reentrenamiento con datos reales; revisar costos con la directiva y ajustar el umbral | J. Gutarra (datos y ML), C. Castillo (gerencia) | 4 semanas de compras reales |
| Días 61–90 | Pasar a plan pagado si se adopta; publicar el APK; renegociar tramos con mayoristas usando el volumen consolidado; evaluar el antes/después con datos reales | C. Castillo, J. Sihue | Decisión de la cooperativa |

### 5.6 Recomendaciones de transformación digital (12 meses)

Priorizadas por impacto y costo:

| Prioridad | Iniciativa | Impacto | Costo |
|---|---|---|---|
| 1 | **Cloud gestionado:** plan pagado, copias de seguridad automáticas y dominio propio | Alto (disponibilidad) | Bajo (≈ S/ 53 al mes) |
| 2 | **Ciberseguridad:** doble factor para la gerencia, rotación de secretos, revisión de accesos trimestral | Alto (datos y pagos) | Bajo |
| 3 | **Comprobantes electrónicos** con un proveedor autorizado por la SUNAT (factura única de la cooperativa) | Alto (formalidad) | Medio |
| 4 | **IoT:** balanza conectada en el almacén de la cooperativa para registrar entregas | Medio | Medio |
| 5 | **Blockchain** para la trazabilidad de lotes | Bajo para este tamaño | Alto: no se recomienda aún |

### 5.7 Matriz normativa consolidada

| Requisito de la norma | Control o decisión en la solución | Evidencia |
|---|---|---|
| Ley N.º 29733 y su Reglamento (D.S. N.º 016-2024-JUS): consentimiento por finalidad | Consentimiento al registrarse y uno específico para validar el modelo con las compras del cuaderno; revocable | Tabla `consentimiento_datos`; `POST /api/me/consentimientos`; prueba «solo con consentimiento» |
| Ley N.º 29733: derechos ARCO | Descarga de mis datos y solicitudes desde «Mi negocio»; la gerencia las atiende y quedan auditadas | `GET /api/me/datos`, `solicitud_arco`; prueba ARCO |
| Ley N.º 29733: minimización y seudonimización | El ML recibe solo agregados por producto y semana; datasets con seudónimo SHA-256 | `services/dataset.ts`; prueba «sin nombre, correo ni RUC» |
| Ley N.º 29733: seguridad y conservación | Contraseñas cifradas, acceso por rol, límites de intentos y registro de predicciones de 24 meses | `depurarRegistroPredicciones()`; `docs/CONFIDENCIALIDAD.md` |
| Ley N.º 29733: banco de datos | Inscripción del banco de datos personales | **Pendiente** (plan 30–60–90) |
| Ley N.º 31814 y su Reglamento (D.S. N.º 115-2025-PCM): transparencia del uso de IA | Cada recomendación dice que la genera un modelo, con su versión y probabilidad | Tarjeta de la directiva (`EvaluacionModelo.tsx`) |
| Ley N.º 31814: supervisión humana | La decisión final es de la directiva; riesgo alto exige confirmación; fuera de rango se escala a la gerencia | `confirmo_riesgo` (409 sin ella); notificación «Predicción fuera de rango» |
| Ley N.º 31814: trazabilidad y gestión de riesgos | Registro de cada predicción; monitoreo de deriva; vuelta a la regla | `prediccion_log`; `GET /api/admin/modelo` |
| Ley N.º 30096 (delitos informáticos) | Autenticación, roles, claves internas entre servicios, auditoría de acciones de la gerencia | `middleware/auth.ts`, tabla `auditoria` |
| Ley N.º 29571 (consumidor): información de precios | El precio de lista muestra su referencia real del SISAP y su fuente | Detalle de la compra |
| SUNAT, Nuevo RUS | Aviso de tope mensual por categoría | `domain/cooperativa.ts` |

---

## 6. Conclusiones, límites y trabajo futuro

- **Valor generado.** La predicción ya no es un número aislado: decide dentro del flujo de la directiva, explica qué hacer y deja huella auditable. En la estimación con datos simulados reduce las compras canceladas de 6.9 % a 0.4 %.
- **Límite de los datos.** Las transacciones son simuladas. Con demanda real del mercado mayorista, el método no supera a la regla con significancia. Mientras no haya compras reales, toda cifra de negocio es estimación.
- **Límite del negocio.** Con los tramos actuales, el ahorro neto estimado (≈ 7 %) no llega a la meta de 10 % de APF1.
- **Siguiente paso.** Sesión de uso asistido con el puesto 102 y 30 o más compras reales; validar caso por caso; ajustar costos y umbral con la directiva; reentrenar.
