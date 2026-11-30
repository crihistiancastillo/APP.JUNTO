# Anexo de prompts de IA (PROY) · Grupo 6

La consigna exige este anexo; omitirlo se penaliza con 5 puntos. Registra dónde se usó IA en la versión final, qué se pidió, qué produjo y **cómo se validó**.

- **Herramienta:** Claude Code (Anthropic), modelo Claude Opus 5.5, el 28/11/2026.
- **Lo que debe completar el equipo:**
  - la columna «Validación humana» de cada fila, con el nombre de quien revisó;
  - los prompts de APF1 a APF3 que la revisión de APF3 echó en falta: el simulador y el script de modelado.

## Prompts de la versión final

| # | Prompt (texto literal o resumen fiel) | Qué produjo la IA | Verificación automática | Validación humana (completar) |
|---|---|---|---|---|
| 1 | «Bueno vamos a darle unas mejoras, listas para el despliegue, tu rol como desarrollador móvil senior será ajustar para tener los datos más coherentes posibles, utiliza el PDF que te estoy adjuntando para que cumpla con todo lo que indica la rúbrica, además necesito que ya no sean datos sintéticos sino reales» (se adjuntó la consigna del PROY y el ZIP del proyecto) | Análisis del proyecto contra la consigna; la IA aclaró que no puede convertir las transacciones simuladas en reales (sería evidencia fabricada) y propuso usar más fuentes reales y una ruta de captura | — | Quién decidió no rotular datos simulados como reales: ______ |
| 2 | Se adjuntó la retroalimentación de APF3 (`Reporte_APF3_GB6_ORNCKB.docx`) | Tabla de corrección con una fila por observación | El script genera la tabla con evidencia calculada en cada ejecución | Revisar que cada observación del docente esté atendida: ______ |
| 3 | (Derivado de 1 y 2) Actualizar los precios del SISAP con procedencia y contraste | Cambios en `descargar_precios.py` (metadatos, SHA-256, contraste) y nueva descarga | 9,085 de 9,085 cotizaciones coinciden con la copia anterior | Abrir el portal del SISAP y comparar 3 fechas al azar: ______ |
| 4 | (Derivado) Script del PROY: corrección, ficha de 7 criterios, mejora, umbral por costo, intervalos, validación externa, exportación | `proy/PROY_TD_Grupo6_ML.py` y `generar_notebook.py` | Ejecución completa sin errores; notebook con 16 de 16 celdas con salida; mismo archivo de modelo en el script y el notebook; 9 pruebas en `tests/test_proy.py` | Reejecutar en un entorno limpio y comparar `resumen.json`: ______ |
| 5 | (Durante 4) La IA detectó que su primera versión de la limpieza recortaba 247 valores legítimos (tope del azúcar = 2 sacos) | Tope robusto máx(Q3 + 3·IQR, 2 × P99), solo con entrenamiento y aplicado solo a entrenamiento | Prueba «la limpieza no toca la prueba ni usa su información» | Confirmar que el criterio es razonable para el puesto 102: ______ |
| 6 | (Durante 4) Costos de los errores para el umbral | Supuestos S/ 25 (cancelación) y S/ 10 (ajuste), con sensibilidad | Tabla de sensibilidad (umbral de 0.65 a 0.95) | **Validar los montos con la directiva:** ______ |
| 7 | (Derivado) Integrar el modelo en el flujo de la directiva, con degradación, registro y monitoreo | `api/src/services/demanda.ts`, `monitoreo.ts`, `registro-ml.ts` y rutas nuevas | 98 pruebas de la API (91.8 % de cobertura); 11 pruebas nuevas del flujo | Probar la demo en el despliegue: ______ |
| 8 | (Derivado) Corregir la regla del MVP: cancelar el lote bajo el primer tramo | `cancelarSinPrimerTramo` en `flows.ts` | Prueba «la compra se cancela sin cobrar» | Confirmar la regla con la cooperativa: ______ |
| 9 | (Derivado) Pantallas: tarjeta del modelo, «Modelo y datos», compras del cuaderno y ARCO | Componentes y pantallas en `mobile/src` | `tsc --noEmit` sin errores; recorrido en el navegador (flujo, entrada inválida, respaldo, registro, ARCO) | Probar en un celular Android: ______ |
| 10 | (Derivado) Documentos: `PROY.md`, `CHANGELOG.md`, manual y este anexo | Borradores con cifras tomadas de la ejecución | Cada cifra sale de `proy/resultados/` | **Redactar el informe con texto propio** (la consigna penaliza más de 30 % de coincidencia) y revisar cada cifra: ______ |

## Errores de la IA corregidos durante el trabajo

Sirven como evidencia de la validación.

- **Limpieza demasiado agresiva** (fila 5): detectada al revisar el número de recortes; se cambió el criterio.
- **Umbral en el borde de la grilla (0.95):** se amplió la grilla hasta 0.99. El óptimo se mantuvo en 0.95, y se reportan las alertas que eso implica.
- **Afirmar que el método «mejora» con demanda real:** se agregó el intervalo de confianza. Incluye el cero, y el texto ahora dice que no se puede afirmar.
- **Pruebas con errores propios:** un valor por defecto que ocultaba el caso inválido y una semana de precio que no entraba en la predicción. Se corrigieron las pruebas, no el criterio de éxito.
- **Fallo intermitente por conexiones keep-alive** al correr toda la suite: se agregó un reintento solo ante errores de red.
