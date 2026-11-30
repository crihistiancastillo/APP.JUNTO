"""Sirve el modelo del PROY (modelos/modelo_demanda_proy.joblib) dentro del flujo del MVP.

El servicio no vuelve a programar las variables ni la probabilidad: usa las mismas funciones del
script de entrenamiento (proy/PROY_TD_Grupo6_ML.py), así que lo que se entrenó y lo que se sirve
no pueden desalinearse. La versión que se informa lleva la huella SHA-256 del archivo del modelo:
cualquier predicción registrada en el MVP se puede reproducir con ese mismo archivo.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import sys
from functools import lru_cache
from pathlib import Path

import joblib
import pandas as pd

RAIZ = Path(__file__).resolve().parent.parent
RUTA_MODELO = RAIZ / "modelos" / "modelo_demanda_proy.joblib"
RUTA_FICHA = RAIZ / "modelos" / "modelo_demanda_proy.json"
RUTA_SCRIPT = RAIZ / "proy" / "PROY_TD_Grupo6_ML.py"


class HistorialInsuficiente(ValueError):
    """El producto no tiene las 8 semanas de historial que necesitan los rezagos."""


@lru_cache(maxsize=1)
def cargar():
    """Devuelve (módulo del script, artefacto, info de versión). FileNotFoundError si falta el modelo."""
    if not RUTA_SCRIPT.exists() or not RUTA_MODELO.exists():
        raise FileNotFoundError("Falta el modelo del PROY: ejecuta proy/PROY_TD_Grupo6_ML.py para exportarlo.")
    spec = importlib.util.spec_from_file_location("proy_script", RUTA_SCRIPT)
    modulo = importlib.util.module_from_spec(spec)
    sys.modules["proy_script"] = modulo
    spec.loader.exec_module(modulo)
    artefacto = joblib.load(RUTA_MODELO)
    sha = hashlib.sha256(RUTA_MODELO.read_bytes()).hexdigest()
    ficha = json.loads(RUTA_FICHA.read_text(encoding="utf-8")) if RUTA_FICHA.exists() else {}
    info = {"version": f"{artefacto['version']}+{sha[:12]}", "sha256": sha, "fecha": ficha.get("fecha"),
            "algoritmo": artefacto["modelo"], "entrenado_hasta": artefacto["entrenado_hasta"], "umbral_por_defecto": artefacto["umbral"],
            "metricas": artefacto["metricas"], "linea_base": artefacto["linea_base"], "esquema": ficha.get("esquema", {})}
    return modulo, artefacto, info


def info_modelo() -> dict:
    return cargar()[2]


def _filas(script, historial: list[dict], precios: list[dict], semana: str) -> pd.DataFrame:
    h = pd.DataFrame(historial, columns=["id_producto", "semana", "demanda", "puestos"])
    p = pd.DataFrame(precios, columns=["id_producto", "semana", "precio", "volumen"])
    h["semana"], p["semana"] = pd.to_datetime(h.semana), pd.to_datetime(p.semana)
    h["puestos"] = h.puestos.fillna(0)
    p["volumen"] = pd.to_numeric(p.volumen, errors="coerce")
    return script.filas_para_predecir(h, p, pd.Timestamp(semana))


def predecir_semana(historial: list[dict], precios: list[dict], semana: str, umbral: float | None = None) -> dict:
    """Contrato de integración con el MVP: una predicción por producto con al menos 8 semanas de historial.

    Entrada: historial [{id_producto, semana, demanda, puestos}], precios [{id_producto, semana, precio, volumen?}]
    (MIDAGRI-SISAP), semana (lunes) y, opcional, el umbral configurado en el panel.
    """
    script, artefacto, info = cargar()
    filas = _filas(script, historial, precios, semana)
    predicciones = script.predecir(artefacto, filas, umbral)
    for p in predicciones:
        p.pop("base_log", None)
    return {"modelo": info["version"], "sha256": info["sha256"], "algoritmo": info["algoritmo"], "entrenado_hasta": info["entrenado_hasta"],
            "metricas": info["metricas"], "linea_base": info["linea_base"],
            "umbral": float(artefacto["umbral"] if umbral is None else umbral), "predicciones": predicciones}


def evaluar_meta(historial: list[dict], precios: list[dict], semana: str, id_producto: str, meta: float, parte: float,
                 umbral: float | None = None) -> dict:
    """La directiva propone una meta para su zona: probabilidad de alcanzarla y de que el lote no se cancele.

    parte: fracción de la demanda del mercado que suele pedir esa zona (la API la calcula con las últimas 8 semanas).
    """
    script, artefacto, info = cargar()
    filas = _filas(script, historial, precios, semana)
    fila = filas[filas.id_producto == id_producto]
    if fila.empty:
        raise HistorialInsuficiente(f"{id_producto}: se necesitan 8 semanas de pedidos para predecir.")
    p = script.predecir(artefacto, fila, umbral)[0]
    base_log = p.pop("base_log")
    prob_meta = script.prob_meta(artefacto, base_log, meta, parte)
    decision = "ESCALAR" if p["fuera_de_rango"] else p["decision"]
    return {"modelo": info["version"], "sha256": info["sha256"], "algoritmo": info["algoritmo"], "umbral": p["umbral"],
            "id_producto": id_producto, "semana": p["semana"], "meta": meta, "parte_zona": round(parte, 4),
            "mercado": {"cantidad_estimada": p["cantidad_estimada"], "rango": p["rango"], "promedio_4_semanas": p["promedio_4_semanas"]},
            "zona": {"cantidad_estimada": int(round(p["cantidad_estimada"] * parte)),
                     "rango": [int(p["rango"][0] * parte), int(round(p["rango"][1] * parte + 0.4999))]},
            "prob_exito": p["prob_exito"], "prob_meta": round(prob_meta, 3), "tramos": p["tramos"],
            "descuento_esperado_pct": p["descuento_esperado_pct"], "decision": decision,
            "fuera_de_rango": p["fuera_de_rango"], "motivos_fuera_de_rango": p["motivos_fuera_de_rango"]}
