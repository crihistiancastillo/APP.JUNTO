"""Arma y ejecuta de inicio a fin el notebook del PROY (PROY_TD_Grupo6_codigo.ipynb), con todas sus salidas.

Cada celda ejecuta un paso del script PROY_TD_Grupo6_ML.py, así que el notebook y el script no pueden
desalinearse. Uso (desde la carpeta ml-service): python proy/generar_notebook.py
"""
from __future__ import annotations

from pathlib import Path

import nbformat
from nbclient import NotebookClient

AQUI = Path(__file__).resolve().parent
SALIDA = AQUI / "PROY_TD_Grupo6_codigo.ipynb"

PASOS = [
    ("paso_1_carga", "## Paso 1 · Carga de datos\nTransacciones del MVP (simuladas y rotuladas), precios y volúmenes **reales** del MIDAGRI-SISAP "
     "con su procedencia, y las compras reales de la MiPYME. Las 30 primeras compras reales se reservan para validar (condición 5): no entrenan."),
    ("paso_2_limpieza", "## Paso 2 · Limpieza corregida (Paso 2a)\nAPF3 calculaba el tope de atípicos con todo el dataset y recortaba valores del período de prueba. "
     "Ahora el tope se calcula solo con entrenamiento y la prueba queda como se registró."),
    ("paso_3_variables", "## Paso 3 · Unidad de observación, variables y partición fija\nProducto × semana. Misma ingeniería de variables y **misma partición** "
     "de APF3 (corte el 23/02/2026), para que la comparación APF3 → PROY sea justa."),
    ("paso_4_ficha_coherencia", "## Paso 4 · Ficha de coherencia: los siete criterios en código (condición 6)\nCada regla dice qué se verificó, cuántas filas la incumplen y el resultado. "
     "Si alguna dice «REVISAR», la ejecución se detiene."),
    ("paso_5_eda", "## Paso 5 · Análisis exploratorio\nFiguras en SVG (carpeta `resultados`) con su conclusión."),
    ("paso_6_lineas_base_y_apf3_corregido", "## Paso 6 · Línea base explícita y modelo de APF3 corregido (Paso 2a)\nDummy de scikit-learn, pronóstico ingenuo y la regla que usa hoy la directiva "
     "(promedio de 4 semanas). Luego el Ridge de APF3, reentrenado con la limpieza corregida. Aquí se completa el criterio 5 de la ficha."),
    ("paso_7_mejora", "## Paso 7 · Ciclo de mejora (Paso 2b)\nRequisito de entrada: la ficha cumple los siete criterios. Líneas: (a) volumen real del mercado como variable, "
     "(b) búsqueda ampliada de hiperparámetros, (c) cambio de algoritmo. Validación cruzada cronológica **solo con entrenamiento** y regla de parsimonia declarada."),
    ("paso_8_umbral", "## Paso 8 · Línea (d): probabilidad de éxito del lote y umbral según el costo de los errores\nCon los errores fuera de muestra del entrenamiento se estima "
     "P(demanda ≥ primer tramo), es decir, que la compra no se cancele. El umbral minimiza el costo en soles con supuestos declarados y análisis de sensibilidad."),
    ("paso_9_prueba", "## Paso 9 · Evaluación en prueba (una sola vez) y comparación APF3 → PROY\nTabla con la línea base, APF3 entregado (referencia), APF3 corregido y los modelos nuevos. "
     "Intervalos de confianza por bootstrap de semanas y decisión de negocio en soles."),
    ("paso_10_reales", "## Paso 10 · Registros reales de la MiPYME (condición 5)\nCaso por caso: ¿la compra real se parece a lo simulado? ¿acierta el modelo? No se usa para elegir el modelo."),
    ("paso_11_validacion_externa", "## Paso 11 · Validación externa con demanda real\nEl mismo método aplicado al volumen real que ingresó al mercado mayorista (SISAP)."),
    ("paso_12_interpretacion", "## Paso 12 · Interpretación para la MiPYME\nImportancia de variables, errores y traducción a soles."),
    ("paso_13_exportar", "## Paso 13 · Modelo servido\nExportación con su preprocesamiento, versión con huella SHA-256, esquema JSON y predicción de un registro nuevo."),
    ("paso_14_tablas", "## Paso 14 · Tablas para el informe\nTabla de corrección de APF3, trazabilidad contra el Contrato de Datos y resumen."),
]


def armar() -> nbformat.NotebookNode:
    nb = nbformat.v4.new_notebook()
    nb.metadata["kernelspec"] = {"name": "python3", "display_name": "Python 3", "language": "python"}
    celdas = [
        nbformat.v4.new_markdown_cell(
            "# PROY · Grupo 6 · Innovación y Transformación Digital (UTP, 2026-2)\n"
            "**MiPYME:** comerciantes del Mercado Unicachi (puesto de abarrotes 102) · **Solución:** Junto, compras colectivas · "
            "**Problema ML:** demanda semanal por producto (regresión) y probabilidad de que la compra colectiva no se cancele.\n\n"
            "Este notebook ejecuta, paso a paso, el script `PROY_TD_Grupo6_ML.py` (mismo código que exporta el modelo que sirve el MVP).\n\n"
            "**Entorno limpio:** `pip install -r requirements.txt` (versiones exactas) y ejecutar todas las celdas en orden. "
            "`RANDOM_STATE = 42`, partición cronológica fija y prueba usada una sola vez."),
        nbformat.v4.new_code_cell(
            "import platform, sklearn, pandas, numpy, joblib\n"
            "print('Python', platform.python_version(), '| scikit-learn', sklearn.__version__, '| pandas', pandas.__version__,\n"
            "      '| numpy', numpy.__version__, '| joblib', joblib.__version__)\n"
            "import PROY_TD_Grupo6_ML as proy\n"
            "c = proy.preparar()\n"
            "print('RANDOM_STATE =', proy.RANDOM_STATE, '| corte de prueba =', proy.CORTE_PRUEBA.date(), '| versión =', proy.VERSION)"),
    ]
    for funcion, texto in PASOS:
        celdas += [nbformat.v4.new_markdown_cell(texto), nbformat.v4.new_code_cell(f"proy.{funcion}(c)")]
    celdas.append(nbformat.v4.new_code_cell(
        "import json\nr = json.loads((proy.RESULTADOS / 'resumen.json').read_text(encoding='utf-8'))\n"
        "print('Modelo:', r['version'], '| umbral:', r['umbral'])\n"
        "print('Prueba PROY:', r['metricas_prueba'])\nprint('APF3 entregado:', r['apf3_reportado'])\nprint('Intervalos 95 %:', r['intervalos_95'])"))
    nb.cells = celdas
    return nb


if __name__ == "__main__":
    nb = armar()
    NotebookClient(nb, timeout=1800, kernel_name="python3", resources={"metadata": {"path": str(AQUI)}}).execute()
    nbformat.write(nb, SALIDA)
    sin_salida = sum(1 for c in nb.cells if c.cell_type == "code" and not c.outputs)
    print(f"Notebook ejecutado: {SALIDA.name} · {sum(c.cell_type == 'code' for c in nb.cells)} celdas de código, {sin_salida} sin salida.")
