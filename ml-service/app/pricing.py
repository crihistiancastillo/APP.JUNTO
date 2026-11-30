"""Recomendación del precio de venta al por menor (ServicioPrecios).

Aprende, por categoría, cuánto cae la venta cuando sube el precio (elasticidad):
regresión de log(unidades) sobre log(precio / costo), estacionalidad y un efecto
fijo por producto (un saco de arroz no se vende al mismo ritmo que una caja de
aceite). Con esa elasticidad `e` (< -1), el recargo que maximiza la ganancia es
1 / (|e| - 1).

Usa las ventas al público que registran los socios. Una categoría con pocas
ventas o sin variación de precios todavía no permite estimar la elasticidad:
para ella se usa un mercado simulado y la respuesta lo indica (fuente).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression

PRICE_MODEL_VERSION = "elasticidad-v2"
RECARGO_MIN, RECARGO_MAX = 0.08, 0.60
MIN_VENTAS_REALES = 30          # observaciones por categoría para confiar en los datos reales
MIN_VARIACION_PRECIO = 0.05     # desviación de log(precio/costo): sin variación no hay elasticidad

# Elasticidades con las que se simula el mercado: lo fresco admite más recargo que lo envasado.
ELASTICIDAD_SIMULADA = {"Abarrotes": -4.5, "Frutas y verduras": -3.0, "Lácteos y huevos": -5.0}


@dataclass
class Recomendacion:
    producto_id: str
    recargo_pct: float
    confianza: float
    fuente: str          # "ventas_reales" o "simulado"
    observaciones: int


def synthetic_retail_sales(weeks: int = 52, seed: int = 11) -> pd.DataFrame:
    """Ventas semanales simuladas: varios precios probados por categoría y tienda."""
    rng = np.random.default_rng(seed)
    rows = []
    for categoria, elasticidad in ELASTICIDAD_SIMULADA.items():
        for tienda in range(12):
            base = rng.uniform(60, 140)
            for semana in range(weeks):
                ratio = rng.uniform(1.05, 1.80)
                estacion = 1 + 0.12 * np.sin(2 * np.pi * semana / 52)
                unidades = base * estacion * ratio ** elasticidad * rng.lognormal(0, 0.12)
                rows.append((categoria, f"t{tienda}", semana, ratio, max(1.0, unidades)))
    return pd.DataFrame(rows, columns=["categoria", "producto_id", "semana", "precio_sobre_costo", "unidades"])


def _matriz(df: pd.DataFrame, grupos: list[str]) -> pd.DataFrame:
    angulo = 2 * np.pi * df["semana"].astype(float) / 52
    x = pd.DataFrame({
        "log_precio_costo": np.log(df["precio_sobre_costo"].astype(float)),
        "sem_sin": np.sin(angulo),
        "sem_cos": np.cos(angulo),
    }, index=df.index)
    # Efecto fijo por producto (o tienda, en la simulación).
    for g in grupos[1:]:
        x[f"g_{g}"] = (df["producto_id"] == g).astype(float)
    return x


def _ajustar(grupo: pd.DataFrame) -> tuple[float, float]:
    """Elasticidad y confianza (R² fuera de muestra) de una categoría."""
    grupos = sorted(grupo["producto_id"].astype(str).unique()) if "producto_id" in grupo else []
    if not grupos:
        grupo = grupo.assign(producto_id="unico")
        grupos = ["unico"]
    grupo = grupo.reset_index(drop=True)
    prueba = grupo.index % 5 == 0  # una de cada cinco observaciones queda fuera del entrenamiento
    y = np.log(grupo["unidades"].astype(float).clip(lower=1))
    modelo = LinearRegression().fit(_matriz(grupo[~prueba], grupos), y[~prueba])
    r2 = modelo.score(_matriz(grupo[prueba], grupos), y[prueba]) if prueba.sum() > 2 else 0.5
    return float(modelo.coef_[0]), round(float(np.clip(r2, 0.05, 0.99)), 3)


class PriceModel:
    def __init__(self) -> None:
        self.elasticidades: dict[str, float] = {}
        self.confianzas: dict[str, float] = {}
        self.fuentes: dict[str, str] = {}
        self.observaciones: dict[str, int] = {}

    def fit(self, ventas: pd.DataFrame, fuente: str = "simulado") -> "PriceModel":
        for categoria, grupo in ventas.groupby("categoria"):
            e, conf = _ajustar(grupo)
            self.elasticidades[str(categoria)] = e
            self.confianzas[str(categoria)] = conf
            self.fuentes[str(categoria)] = fuente
            self.observaciones[str(categoria)] = int(len(grupo))
        return self

    def fit_con_ventas_reales(self, reales: pd.DataFrame | None) -> "PriceModel":
        """Simulado como base; cada categoría con ventas reales suficientes se reemplaza por lo aprendido de ellas."""
        self.fit(synthetic_retail_sales())
        if reales is None or reales.empty:
            return self
        reales = reales[(reales["precio_sobre_costo"] > 0) & (reales["unidades"] > 0)]
        for categoria, grupo in reales.groupby("categoria"):
            variacion = float(np.log(grupo["precio_sobre_costo"].astype(float)).std())
            if len(grupo) < MIN_VENTAS_REALES or variacion < MIN_VARIACION_PRECIO:
                continue
            e, conf = _ajustar(grupo)
            self.elasticidades[str(categoria)] = e
            self.confianzas[str(categoria)] = conf
            self.fuentes[str(categoria)] = "ventas_reales"
            self.observaciones[str(categoria)] = int(len(grupo))
        return self

    def recargo(self, categoria: str) -> float:
        """Recargo sobre el costo. Categorías nuevas usan el promedio de las conocidas."""
        e = self.elasticidades.get(categoria, float(np.mean(list(self.elasticidades.values()))))
        if e >= -1:  # demanda inelástica: la fórmula no aplica, se usa el tope
            return RECARGO_MAX
        return float(np.clip(1 / (abs(e) - 1), RECARGO_MIN, RECARGO_MAX))

    def recomendar(self, producto_id: str, categoria: str) -> Recomendacion:
        conocida = categoria in self.elasticidades
        return Recomendacion(
            producto_id,
            round(self.recargo(categoria) * 100, 1),
            self.confianzas[categoria] if conocida else 0.3,
            self.fuentes.get(categoria, "simulado"),
            self.observaciones.get(categoria, 0) if self.fuentes.get(categoria) == "ventas_reales" else 0,
        )
