"""Sirve el modelo de demanda exportado por el script de APF3 (modelos/modelo_demanda_apf3.joblib).

El servicio no vuelve a programar las variables: usa las mismas funciones del script
(apf3/APF3_*.py), así que lo que se entrenó y lo que se sirve no pueden desalinearse.
"""
from __future__ import annotations

import importlib.util
import sys
from functools import lru_cache
from pathlib import Path

import joblib
import pandas as pd

RAIZ = Path(__file__).resolve().parent.parent
RUTA_MODELO = RAIZ / "modelos" / "modelo_demanda_apf3.joblib"


@lru_cache(maxsize=1)
def cargar():
    """Devuelve (módulo del script, artefacto). Lanza FileNotFoundError si aún no se exportó el modelo."""
    scripts = sorted(RAIZ.glob("apf3/APF3_*.py"))
    if not scripts or not RUTA_MODELO.exists():
        raise FileNotFoundError("Falta el modelo de APF3: ejecuta el script de la carpeta apf3 para exportarlo.")
    spec = importlib.util.spec_from_file_location("apf3_script", scripts[0])
    modulo = importlib.util.module_from_spec(spec)
    sys.modules["apf3_script"] = modulo
    spec.loader.exec_module(modulo)
    return modulo, joblib.load(RUTA_MODELO)


def predecir_semana(historial: list[dict], precios: list[dict], semana: str) -> dict:
    """Contrato de integración con el MVP.

    Entrada (lo que el MVP ya captura):
      historial  [{id_producto, semana, demanda, puestos}]  paquetes pedidos por semana completa
      precios    [{id_producto, semana, precio}]            promedio semanal real (MIDAGRI-SISAP)
      semana     lunes de la semana que se quiere predecir
    Salida: una predicción por producto con al menos 8 semanas de historial.
    """
    script, artefacto = cargar()
    h = pd.DataFrame(historial, columns=["id_producto", "semana", "demanda", "puestos"])
    p = pd.DataFrame(precios, columns=["id_producto", "semana", "precio"])
    h["semana"], p["semana"] = pd.to_datetime(h.semana), pd.to_datetime(p.semana)
    filas = script.filas_para_predecir(h, p, pd.Timestamp(semana))
    return {
        "modelo": artefacto["version"], "algoritmo": artefacto["modelo"], "entrenado_hasta": artefacto["entrenado_hasta"],
        "metricas": artefacto["metricas"], "linea_base": artefacto["linea_base"],
        "predicciones": script.predecir(artefacto, filas),
    }
