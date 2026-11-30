"""Pronósticos a partir del historial que envía la API (compras y ventas).

- predecir_series: unidades por semana de cada serie × producto. La serie puede
  ser una zona (lo que compra la zona en la cooperativa) o un socio (lo que vende
  al público). Usa el mismo modelo global de demand.py, entrenado con todas las
  series a la vez, y responde solo las series pedidas.
- proyectar_montos: monto semanal de toda la cooperativa, con tendencia lineal.
"""
from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression

from .demand import MIN_WEEKS, DemandModel, Prediccion

MONTOS_MODEL_VERSION = "tendencia-lineal-v1"


def completar_semanas(historial: pd.DataFrame) -> pd.DataFrame:
    """Agrega las semanas sin movimiento (cantidad 0) de cada serie × producto hasta la última semana."""
    df = historial.copy()
    df["semana"] = pd.to_datetime(df["semana"]).dt.normalize()
    ultima = df["semana"].max()
    partes = []
    for (serie, producto), g in df.groupby(["serie", "producto_id"]):
        semanas = pd.date_range(g["semana"].min(), ultima, freq="7D")
        g = g.groupby("semana")["cantidad"].sum().reindex(semanas, fill_value=0)
        partes.append(pd.DataFrame({"serie": serie, "producto_id": producto, "semana": semanas, "cantidad": g.values}))
    return pd.concat(partes, ignore_index=True) if partes else df


def predecir_series(historial: pd.DataFrame, horizonte: int,
                    series: list[str] | None = None) -> tuple[str, float, list[Prediccion]]:
    if historial.empty:
        return "sin-datos", 0.0, []
    df = completar_semanas(historial)
    if df["semana"].nunique() >= MIN_WEEKS:
        datos = df.rename(columns={"serie": "zona_id"})
        datos["semana"] = datos["semana"].dt.date
        modelo = DemandModel().fit(datos)
        preds = modelo.forecast(datos, horizon=horizonte)
        nombre, confianza = "gbr-v1", modelo.confidence()
    else:
        # Poco historial: promedio de las últimas 4 semanas de cada serie.
        nombre, confianza, preds = "promedio-4-semanas", 0.3, []
        ultima = df["semana"].max().date()
        for (serie, producto), g in df.groupby(["serie", "producto_id"]):
            media = int(round(g.sort_values("semana")["cantidad"].tail(4).mean()))
            for paso in range(1, horizonte + 1):
                preds.append(Prediccion(str(serie), str(producto), ultima + timedelta(weeks=paso), media, 0.3))
    if series:
        pedidas = {str(s) for s in series}
        preds = [p for p in preds if str(p.zona_id) in pedidas]
    return nombre, confianza, preds


def proyectar_montos(semanas: pd.DataFrame, horizonte: int) -> tuple[float, list[tuple[date, float]]]:
    """Regresión lineal del monto semanal sobre el tiempo; confianza = R² de las últimas semanas fuera de muestra."""
    df = semanas.copy()
    df["semana"] = pd.to_datetime(df["semana"]).dt.normalize()
    df = df.groupby("semana")["monto"].sum()
    df = df.reindex(pd.date_range(df.index.min(), df.index.max(), freq="7D"), fill_value=0)
    t = np.arange(len(df)).reshape(-1, 1)
    y = df.to_numpy(dtype=float)
    corte = max(2, int(len(df) * 0.8))
    confianza = 0.3
    if len(df) - corte >= 2:
        prueba = LinearRegression().fit(t[:corte], y[:corte])
        error = np.mean(np.abs(prueba.predict(t[corte:]) - y[corte:])) / max(1.0, np.mean(y[corte:]))
        confianza = round(float(np.clip(1 - error, 0.05, 0.99)), 3)
    modelo = LinearRegression().fit(t, y)
    ultima = df.index.max().date()
    futuras = np.arange(len(df), len(df) + horizonte).reshape(-1, 1)
    valores = np.clip(modelo.predict(futuras), 0, None)
    return confianza, [(ultima + timedelta(weeks=i + 1), float(v)) for i, v in enumerate(valores)]
