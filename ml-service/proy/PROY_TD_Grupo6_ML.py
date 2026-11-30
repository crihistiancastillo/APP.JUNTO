"""PROY · Grupo 6 · Innovación y Transformación Digital (UTP, 2026-2)
Corrección del modelo de APF3, ciclo de mejora y modelo servido en el MVP «Junto».

MiPYME: comerciantes del Mercado Unicachi (Lima Norte); usuario central: puesto de abarrotes 102.
Problema ML (regresión): demanda consolidada semanal de cada producto, en paquetes. Con la
distribución de sus errores, el modelo da además la PROBABILIDAD de que la compra colectiva
alcance el primer tramo de descuento, es decir, de que el lote no se cancele (variable «éxito
del lote» del Contrato de Datos de APF2).

Cómo ejecutarlo (entorno limpio, desde la carpeta ml-service):
    pip install -r proy/requirements.txt
    python proy/PROY_TD_Grupo6_ML.py

Entradas (carpeta apf3/datos, las mismas de APF3):
    dataset_transacciones.csv           exportado del MVP (`npm run dataset`), columna origen
    precios_mayoristas_lima.csv         precios y volúmenes REALES del MIDAGRI-SISAP (descargar_precios.py)
    precios_mayoristas_lima.meta.json   procedencia de la descarga y contraste con el portal
    registros_reales_mipyme.csv         compras REALES del puesto (plantilla; las 30 primeras solo validan)
Salidas:
    proy/resultados/                    ficha de coherencia, tablas del informe, métricas y gráficos (SVG)
    modelos/modelo_demanda_proy.joblib  modelo final con su preprocesamiento, residuos y umbral
    modelos/modelo_demanda_proy.json    versión, huella SHA-256, métricas y esquema JSON de entrada y salida

Reproducible: RANDOM_STATE fijo, partición cronológica fija (la misma de APF3), preprocesamiento
dentro del Pipeline ajustado solo con entrenamiento, y el conjunto de prueba se usa una sola vez.
Cada paso es una función: el notebook PROY_TD_Grupo6_codigo.ipynb las ejecuta en celdas separadas.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import sys

os.environ.setdefault("LOKY_MAX_CPU_COUNT", "1")   # evita un aviso de joblib en Windows; no cambia ningún resultado
from datetime import date, timedelta
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.base import clone
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyRegressor
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import Ridge
from sklearn.metrics import brier_score_loss, mean_absolute_error, mean_squared_error, r2_score, roc_auc_score
from sklearn.model_selection import GridSearchCV
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

# =====================================================================
# CONSTANTES (todas declaradas antes de mirar el conjunto de prueba)
# =====================================================================
RANDOM_STATE = 42
AQUI = Path(__file__).resolve().parent                 # ml-service/proy
RAIZ = AQUI.parent                                     # ml-service
DATOS = RAIZ / "apf3" / "datos"                        # mismos archivos que APF3: trazabilidad
RESULTADOS = AQUI / "resultados"
MODELO = RAIZ / "modelos" / "modelo_demanda_proy.joblib"
FICHA_MODELO = RAIZ / "modelos" / "modelo_demanda_proy.json"
SEED_SQL = RAIZ.parent / "database" / "02_seed_demo.sql"
VERSION = "proy-demanda-2.0"
CORTE_PRUEBA = pd.Timestamp("2026-02-23")              # misma partición que APF3: la comparación es justa
META_MAPE = 20.0                                       # indicador de APF1: error del pronóstico ≤ 20 %
MIN_REALES = 30                                        # consigna, condición 5
MEJORA_MINIMA = 0.02                                   # parsimonia: un modelo nuevo reemplaza al corregido solo si baja el MAE de validación ≥ 2 %
N_BOOTSTRAP = 2000

# Métricas de APF3 tal como se entregaron (resumen.json del 14/11/2026, reproducidas al decimal por el docente).
APF3_REPORTADO = {"modelo": "APF3 entregado: Ridge alpha=30 (métricas reportadas)", "MAE_validación": 3.92,
                  "MAE": 4.1951, "RMSE": 5.4188, "R2": 0.7564, "MAPE_%": 16.5705, "WAPE_%": 13.5224}

# Costo de los errores (APF3: «sobrestimar cuesta más»), en soles. SUPUESTOS a validar con la directiva:
COSTO_CANCELACION = 25.0   # lote abierto que no llega al primer tramo: horas de la directiva y de los socios que se sumaron y recompra individual
COSTO_AJUSTE = 10.0        # ampliar el plazo y convocar a más socios (lo que la app recomienda cuando el riesgo es alto)

# Tramos de descuento del catálogo del MVP (se verifican contra database/02_seed_demo.sql en la ficha).
TRAMOS = {
    "PAP-CAN-50": [(10, 10), (25, 18), (50, 28)], "NAR-VAL-25": [(10, 12), (30, 30)], "CEB-ROJ-50": [(15, 15), (40, 27)],
    "ACE-VEG-12": [(20, 4), (60, 7)], "ARR-SUP-50": [(20, 6), (50, 12.5)], "AZU-RUB-50": [(20, 6), (40, 13)],
    "LEC-EVA-24": [(30, 8), (80, 14)],
}
SKU_SEED = {"PAP-CAN-50": 1, "NAR-VAL-25": 2, "CEB-ROJ-50": 3, "ACE-VEG-12": 4, "ARR-SUP-50": 5, "AZU-RUB-50": 6, "LEC-EVA-24": 7}
FRESCOS = ["PAP-CAN-50", "CEB-ROJ-50", "NAR-VAL-25"]
ABARROTES = ["ARR-SUP-50", "AZU-RUB-50", "ACE-VEG-12", "LEC-EVA-24"]
ESTADOS_LOTE = {"ABIERTO", "CERRADO", "CONSOLIDADO", "OFERTA_ACEPTADA", "PAGADO", "EN_REPARTO", "ENTREGADO", "CANCELADO", "REAL"}
COLUMNAS_CONTRATO = ["id_pedido", "id_comerciante", "rubro", "regimen", "sector", "id_producto", "producto", "categoria",
                     "cantidad_solicitada", "fecha_registro", "semana", "estado_lote", "lote_exitoso", "estado_pago",
                     "precio_paquete", "descuento_pct", "origen"]

# Variables del modelo (las de APF3) y las candidatas de la mejora (a): volumen REAL que ingresó al mercado mayorista.
NUMERICAS = ["rel_1", "rel_2", "rel_3", "tendencia", "puestos_rel", "precio_rel", "var_precio",
             "dias_pago", "dias_pago_ant", "feriados", "navidad", "navidad_ant", "patrias", "verano", "sem_sen", "sem_cos"]
CATEGORICAS = ["id_producto"]
VARIABLES = NUMERICAS + CATEGORICAS
VARIABLES_VOLUMEN = ["vol_rel", "tiene_volumen"]
OBJETIVO = "demanda"            # paquetes pedidos en la semana
OBJETIVO_REL = "variacion"      # log(1 + demanda) − log(1 + media_4): lo que aprende el modelo


class Corrida:
    """Estado compartido entre los pasos (el notebook ejecuta un paso por celda)."""


def titulo(s: str) -> None:
    print(f"\n{'=' * 78}\n{s}\n{'=' * 78}")


# =====================================================================
# Funciones de dominio (las usa también el servicio del MVP: app/demanda_proy.py)
# =====================================================================
def pascua(anio: int) -> date:
    """Domingo de Pascua (algoritmo gregoriano anónimo), para ubicar Jueves y Viernes Santo."""
    a, b, c = anio % 19, anio // 100, anio % 100
    d, e = b // 4, b % 4
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 19 * l) // 433
    mes = (h + l - 7 * m + 90) // 25
    return date(anio, mes, (h + l - 7 * m + 33 * mes + 19) % 32)


def feriados_peru(anio: int) -> set[date]:
    """Feriados nacionales del Perú (calendario oficial vigente desde 2023)."""
    fijos = [(1, 1), (5, 1), (6, 7), (6, 29), (7, 23), (7, 28), (7, 29), (8, 6), (8, 30), (10, 8), (11, 1), (12, 8), (12, 9), (12, 25)]
    p = pascua(anio)
    return {date(anio, m, d) for m, d in fijos} | {p - timedelta(days=3), p - timedelta(days=2)}


def calendario(semana: pd.Timestamp) -> dict:
    """Variables de calendario de la semana (lunes a domingo). Todas se conocen por adelantado."""
    dias = [semana.date() + timedelta(days=i) for i in range(7)]
    feriados = set().union(*(feriados_peru(a) for a in {dias[0].year, dias[-1].year}))
    n = semana.isocalendar().week
    return {
        "dias_pago": sum(d.day == 15 or (d + timedelta(days=1)).day == 1 for d in dias),
        "feriados": sum(d in feriados for d in dias),
        "navidad": int(any(d.month == 12 and d.day >= 8 for d in dias)),
        "patrias": int(any(d.month == 7 and d.day == 28 for d in dias)),
        "verano": int(semana.month in (1, 2, 3)),
        "sem_sen": math.sin(2 * math.pi * n / 52), "sem_cos": math.cos(2 * math.pi * n / 52),
    }


def tramo(sku: str, cantidad: float) -> float:
    """Descuento (%) que habilita esa cantidad según los tramos del mayorista."""
    return max([p for minimo, p in TRAMOS.get(sku, []) if cantidad >= minimo], default=0.0)


def primer_tramo(sku: str) -> int:
    """Cantidad mínima del primer tramo: por debajo, el lote se cancela (regla del MVP)."""
    return TRAMOS[sku][0][0] if sku in TRAMOS else 1


def precio_semanal(p: pd.DataFrame) -> pd.DataFrame:
    """Promedio semanal (lunes) del precio real y del volumen diario real publicados por el SISAP."""
    p = p.assign(semana=p.fecha - pd.to_timedelta(p.fecha.dt.weekday, unit="D"))
    if "volumen_t" not in p:
        p["volumen_t"] = np.nan
    s = p.groupby(["sku", "semana"], as_index=False).agg(precio=("precio_prom", "mean"), volumen=("volumen_t", "mean"))
    return s.rename(columns={"sku": "id_producto"})


def construir_variables(semanal: pd.DataFrame) -> pd.DataFrame:
    """Variables de cada producto-semana usando SOLO información anterior a esa semana (sin fuga).

    Igual que APF3 (misma ingeniería de variables, para que la comparación sea justa), más el
    volumen real del mercado mayorista (candidato de la mejora a):
      precio_rel  precio real de la semana pasada / promedio real de las 8 semanas previas
      tendencia   log(media de 4 semanas / media de 8 semanas): la cooperativa suma puestos
      rel_k       pedido de hace k semanas respecto de la media de 4 semanas
      vol_rel     volumen real ingresado al mercado la semana pasada / promedio de 8 semanas (abundancia de oferta)
    """
    if "volumen" not in semanal:
        semanal = semanal.assign(volumen=np.nan)
    partes = []
    for _, g in semanal.sort_values("semana").groupby("id_producto"):
        g = g.copy()
        d, pu, pr = g.demanda.astype(float), g.puestos.astype(float), g.precio
        vol = g.volumen.astype(float).ffill(limit=2)
        for k in (1, 2, 3, 4):
            g[f"rezago_{k}"] = d.shift(k)
        g["media_4"] = d.shift(1).rolling(4).mean()
        g["media_8"] = d.shift(1).rolling(8).mean()
        nivel = np.log1p(g.media_4)
        for k in (1, 2, 3):
            g[f"rel_{k}"] = np.log1p(g[f"rezago_{k}"]) - nivel
        g["tendencia"] = nivel - np.log1p(g.media_8)
        g["puestos_rel"] = np.log1p(pu.shift(1)) - np.log1p(pu.shift(1).rolling(4).mean())
        g[OBJETIVO_REL] = np.log1p(d) - nivel
        g["precio_ant"] = pr.shift(1)
        g["precio_rel"] = pr.shift(1) / pr.shift(2).rolling(8).mean()
        g["var_precio"] = pr.shift(1) / pr.shift(2) - 1
        tiene = vol.notna().mean() > 0.5
        g["vol_rel"] = np.log(vol.shift(1) / vol.shift(2).rolling(8, min_periods=4).mean()) if tiene else 0.0
        g["tiene_volumen"] = int(tiene)
        partes.append(g)
    v = pd.concat(partes, ignore_index=True)
    cal = pd.DataFrame([calendario(s) for s in v.semana], index=v.index)
    ant = pd.DataFrame([calendario(s - pd.Timedelta(days=7)) for s in v.semana], index=v.index)
    return pd.concat([v, cal, ant[["dias_pago", "navidad"]].add_suffix("_ant")], axis=1)


def completar_semanas(s: pd.DataFrame, hasta: pd.Timestamp) -> pd.DataFrame:
    """Desde la primera semana con pedidos de cada producto; una semana sin pedidos cuenta como 0."""
    filas = []
    for sku, g in s.groupby("id_producto"):
        g = g.set_index("semana").reindex(pd.date_range(g.semana.min(), hasta, freq="7D")).rename_axis("semana").reset_index()
        g["id_producto"] = sku
        g[["demanda", "puestos"]] = g[["demanda", "puestos"]].fillna(0)
        if "origen" in g:
            g["origen"] = g.origen.fillna("simulado")
        filas.append(g)
    return pd.concat(filas, ignore_index=True)


def unir_precios(semanal: pd.DataFrame, precios: pd.DataFrame, hasta: pd.Timestamp) -> pd.DataFrame:
    """Precio y volumen reales de cada semana; si una semana no tiene cotización, vale la última publicada."""
    if "volumen" not in precios:
        precios = precios.assign(volumen=np.nan)
    cuadricula = pd.MultiIndex.from_product(
        [precios.id_producto.unique(), pd.date_range(precios.semana.min(), max(precios.semana.max(), hasta), freq="7D")],
        names=["id_producto", "semana"])
    pr = precios.set_index(["id_producto", "semana"])[["precio", "volumen"]].reindex(cuadricula)
    pr["precio"] = pr.groupby(level=0).precio.ffill()
    return semanal.merge(pr.reset_index(), on=["id_producto", "semana"], how="left").sort_values(["id_producto", "semana"]).reset_index(drop=True)


def a_paquetes(media_4, variacion) -> np.ndarray:
    """Devuelve la predicción a paquetes: media_4 corregida por la variación que estimó el modelo."""
    return np.maximum(np.expm1(np.log1p(np.asarray(media_4, dtype=float)) + np.asarray(variacion, dtype=float)), 0)


def prob_al_menos(base_log, cantidad, residuos: np.ndarray) -> np.ndarray:
    """P(demanda ≥ cantidad) con la distribución empírica de los errores fuera de muestra.

    demanda = expm1(base_log + r), con base_log = log1p(media_4) + variación predicha y r el error en
    escala logarítmica. Como la demanda es entera, «≥ cantidad» equivale a «> cantidad − 0.5».
    """
    r = np.sort(np.asarray(residuos, dtype=float))
    base, cant = np.broadcast_arrays(np.atleast_1d(np.asarray(base_log, dtype=float)), np.atleast_1d(np.asarray(cantidad, dtype=float)))
    umbral = np.log1p(np.maximum(cant - 0.5, 0)) - base
    p = 1 - np.searchsorted(r, umbral, side="left") / len(r)
    return np.where(cant <= 0.5, 1.0, p)


def metricas(y, pred) -> dict:
    y, pred = np.asarray(y, dtype=float), np.asarray(pred, dtype=float)
    pos = y > 0
    return {"MAE": mean_absolute_error(y, pred), "RMSE": float(np.sqrt(mean_squared_error(y, pred))), "R2": r2_score(y, pred),
            "MAPE_%": float(np.mean(np.abs(y[pos] - pred[pos]) / y[pos]) * 100),
            "WAPE_%": float(np.abs(y - pred).sum() / y.sum() * 100)}


def cortes_temporales(semanas: pd.Series, n: int = 4):
    """Validación cruzada cronológica: se entrena con el pasado y se valida con las semanas siguientes."""
    unicas = np.sort(semanas.unique())
    bloque = len(unicas) // (n + 1)
    for k in range(1, n + 1):
        tr, va = unicas[: bloque * k], unicas[bloque * k: bloque * (k + 1)]
        yield np.flatnonzero(semanas.isin(tr).to_numpy()), np.flatnonzero(semanas.isin(va).to_numpy())


def hacer_puntaje(datos: pd.DataFrame):
    """Puntaje para elegir hiperparámetros: MAE en paquetes (negativo, porque scikit-learn maximiza)."""
    def puntaje(modelo, X, y) -> float:
        m4 = datos.loc[X.index, "media_4"]
        return -mean_absolute_error(a_paquetes(m4, y), a_paquetes(m4, modelo.predict(X)))
    return puntaje


def preprocesador(numericas: list[str]) -> ColumnTransformer:
    """Imputación y escalado de las numéricas y one-hot del producto. Va dentro del Pipeline: se ajusta solo con entrenamiento."""
    return ColumnTransformer([
        ("num", Pipeline([("imputar", SimpleImputer(strategy="median")), ("escalar", StandardScaler())]), numericas),
        ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), CATEGORICAS)])


# =====================================================================
# Gráficos (SVG sin dependencias, para pegar en el informe)
# =====================================================================
COLORES = ["#2a9d8f", "#e76f51", "#264653", "#e9c46a", "#f4a261", "#8ab17d", "#6d597a"]


def _marco(titulo_, xlab, ylab, xmin, xmax, ymin, ymax, ancho=760, alto=380, fmt_x=None):
    iz, de, ar, ab = 62, 150, 44, 48
    sx = lambda x: iz + (x - xmin) / ((xmax - xmin) or 1) * (ancho - iz - de)
    sy = lambda y: alto - ab - (y - ymin) / ((ymax - ymin) or 1) * (alto - ar - ab)
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {ancho} {alto}" font-family="Arial, sans-serif" font-size="12">',
         f'<rect width="{ancho}" height="{alto}" fill="#ffffff"/>',
         f'<text x="{iz}" y="24" font-size="15" font-weight="bold" fill="#264653">{titulo_}</text>']
    for i in range(6):
        y = ymin + (ymax - ymin) * i / 5
        o.append(f'<line x1="{iz}" y1="{sy(y):.1f}" x2="{ancho - de}" y2="{sy(y):.1f}" stroke="#e6e6e6"/>')
        o.append(f'<text x="{iz - 6}" y="{sy(y) + 4:.1f}" text-anchor="end" fill="#555">{y:,.2f}</text>' if ymax - ymin < 10 else
                 f'<text x="{iz - 6}" y="{sy(y) + 4:.1f}" text-anchor="end" fill="#555">{y:,.0f}</text>')
    for i in range(6):
        x = xmin + (xmax - xmin) * i / 5
        o.append(f'<text x="{sx(x):.1f}" y="{alto - ab + 16}" text-anchor="middle" fill="#555">{fmt_x(x) if fmt_x else (f"{x:,.0f}" if xmax - xmin >= 10 else f"{x:,.2f}")}</text>')
    o.append(f'<text x="{(iz + ancho - de) / 2}" y="{alto - 8}" text-anchor="middle" fill="#333">{xlab}</text>')
    o.append(f'<text x="14" y="{(ar + alto - ab) / 2}" text-anchor="middle" fill="#333" transform="rotate(-90 14 {(ar + alto - ab) / 2})">{ylab}</text>')
    return o, sx, sy, ancho - de + 12


def grafico_lineas(ruta, titulo_, series: dict, xlab, ylab, fechas=True, ymin=0.0):
    xs = np.concatenate([np.asarray(x, dtype=float) for x, _ in series.values()])
    ys = np.concatenate([np.asarray(y, dtype=float) for _, y in series.values()])
    fmt = (lambda v: pd.Timestamp(v).strftime("%b %Y")) if fechas else None
    o, sx, sy, xl = _marco(titulo_, xlab, ylab, xs.min(), xs.max(), ymin, np.nanmax(ys) * 1.08, fmt_x=fmt)
    for i, (nombre, (x, y)) in enumerate(series.items()):
        pts = " ".join(f"{sx(a):.1f},{sy(b):.1f}" for a, b in zip(np.asarray(x, dtype=float), np.asarray(y, dtype=float)) if not np.isnan(b))
        o.append(f'<polyline points="{pts}" fill="none" stroke="{COLORES[i % 7]}" stroke-width="2"/>')
        o.append(f'<rect x="{xl}" y="{52 + i * 20}" width="12" height="12" fill="{COLORES[i % 7]}"/><text x="{xl + 18}" y="{63 + i * 20}" fill="#333">{nombre}</text>')
    Path(ruta).write_text("\n".join(o + ["</svg>"]), encoding="utf-8")


def grafico_dispersion(ruta, titulo_, grupos: dict, xlab, ylab, diagonal=False, recta=None):
    xs = np.concatenate([np.asarray(x, dtype=float) for x, _ in grupos.values()])
    ys = np.concatenate([np.asarray(y, dtype=float) for _, y in grupos.values()])
    lo, hi = (min(xs.min(), ys.min()), max(xs.max(), ys.max())) if diagonal else (None, None)
    o, sx, sy, xl = _marco(titulo_, xlab, ylab, lo if diagonal else xs.min(), hi if diagonal else xs.max(), lo if diagonal else ys.min(), hi if diagonal else ys.max())
    for i, (nombre, (x, y)) in enumerate(grupos.items()):
        o += [f'<circle cx="{sx(a):.1f}" cy="{sy(b):.1f}" r="3" fill="{COLORES[i % 7]}" fill-opacity="0.55"/>' for a, b in zip(x, y)]
        o.append(f'<circle cx="{xl + 6}" cy="{58 + i * 20}" r="5" fill="{COLORES[i % 7]}"/><text x="{xl + 18}" y="{63 + i * 20}" fill="#333">{nombre}</text>')
    if diagonal:
        o.append(f'<line x1="{sx(lo):.1f}" y1="{sy(lo):.1f}" x2="{sx(hi):.1f}" y2="{sy(hi):.1f}" stroke="#264653" stroke-dasharray="5 4"/>')
    if recta:
        a, b = xs.min(), xs.max()
        o.append(f'<line x1="{sx(a):.1f}" y1="{sy(recta[0] * a + recta[1]):.1f}" x2="{sx(b):.1f}" y2="{sy(recta[0] * b + recta[1]):.1f}" stroke="#264653" stroke-width="2"/>')
    Path(ruta).write_text("\n".join(o + ["</svg>"]), encoding="utf-8")


def grafico_barras(ruta, titulo_, etiquetas, valores, ylab, fmt="{:,.1f}", base=0.0):
    ancho, alto, iz, ab, ar = 760, 380, 62, 70, 44
    vmax = max(valores) * 1.12
    sy = lambda y: alto - ab - (y - base) / ((vmax - base) or 1) * (alto - ar - ab)
    paso = (ancho - iz - 30) / len(valores)
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {ancho} {alto}" font-family="Arial, sans-serif" font-size="12">',
         f'<rect width="{ancho}" height="{alto}" fill="#ffffff"/>', f'<text x="{iz}" y="24" font-size="15" font-weight="bold" fill="#264653">{titulo_}</text>',
         f'<text x="14" y="{alto / 2}" text-anchor="middle" fill="#333" transform="rotate(-90 14 {alto / 2})">{ylab}</text>',
         f'<line x1="{iz}" y1="{sy(base):.1f}" x2="{ancho - 30}" y2="{sy(base):.1f}" stroke="#999"/>']
    for i, (e, v) in enumerate(zip(etiquetas, valores)):
        x = iz + i * paso + paso * 0.18
        o.append(f'<rect x="{x:.1f}" y="{sy(v):.1f}" width="{paso * 0.64:.1f}" height="{max(sy(base) - sy(v), 0):.1f}" rx="4" fill="{COLORES[0] if i else COLORES[2]}"/>')
        o.append(f'<text x="{x + paso * 0.32:.1f}" y="{sy(v) - 6:.1f}" text-anchor="middle" fill="#264653" font-weight="bold">{fmt.format(v)}</text>')
        for j, linea in enumerate(str(e).split("\n")):
            o.append(f'<text x="{x + paso * 0.32:.1f}" y="{alto - ab + 18 + j * 14}" text-anchor="middle" fill="#333">{linea}</text>')
    Path(ruta).write_text("\n".join(o + ["</svg>"]), encoding="utf-8")


# =====================================================================
# PASO 1 · Carga de datos (real y simulado, rotulados)
# =====================================================================
def leer_registros_reales(ruta: Path) -> pd.DataFrame:
    """Plantilla de compras reales del puesto (cuaderno, boletas o captura del MVP). Nunca lleva nombres."""
    columnas = ["fecha", "puesto", "id_producto", "cantidad_paquetes", "precio_paquete"]
    if not ruta.exists():
        return pd.DataFrame(columns=columnas)
    r = pd.read_csv(ruta, parse_dates=["fecha"])
    faltan = set(columnas) - set(r.columns)
    if faltan:
        raise ValueError(f"registros_reales_mipyme.csv debe tener las columnas {columnas}; faltan {sorted(faltan)}")
    return r.sort_values(["fecha", "id_producto"]).reset_index(drop=True)


def reales_como_transacciones(r: pd.DataFrame, catalogo: pd.DataFrame) -> pd.DataFrame:
    """Compras reales con el esquema del Contrato de Datos (origen = real)."""
    semana = r.fecha - pd.to_timedelta(r.fecha.dt.weekday, unit="D")
    return pd.DataFrame({
        "id_pedido": "R" + semana.dt.strftime("%G%V") + "-" + r.id_producto, "id_comerciante": "REAL-" + r.puesto.astype(str),
        "rubro": "ABARROTES", "regimen": "", "sector": "Real", "id_producto": r.id_producto,
        "producto": r.id_producto.map(catalogo.producto), "categoria": r.id_producto.map(catalogo.categoria),
        "cantidad_solicitada": r.cantidad_paquetes, "fecha_registro": r.fecha, "semana": semana, "estado_lote": "REAL",
        "lote_exitoso": np.nan, "estado_pago": "APROBADO", "precio_paquete": r.precio_paquete, "descuento_pct": 0.0, "origen": "real"})


def paso_1_carga(c: Corrida) -> None:
    titulo("PASO 1 · CARGA DE DATOS (real y simulado, rotulados)")
    c.t = pd.read_csv(DATOS / "dataset_transacciones.csv", parse_dates=["semana", "fecha_registro"])
    c.p = pd.read_csv(DATOS / "precios_mayoristas_lima.csv", parse_dates=["fecha"])
    meta = DATOS / "precios_mayoristas_lima.meta.json"
    c.meta_sisap = json.loads(meta.read_text(encoding="utf-8")) if meta.exists() else {}
    reales = leer_registros_reales(DATOS / "registros_reales_mipyme.csv")
    # Condición 5: las 30 primeras compras reales NO entrenan; solo comprueban si lo simulado se parece a la realidad.
    c.reales_validacion = reales.head(MIN_REALES).copy()
    c.reales_entrenamiento = reales.iloc[MIN_REALES:].copy()
    if len(c.reales_entrenamiento):
        catalogo = c.t.drop_duplicates("id_producto").set_index("id_producto")
        c.t = pd.concat([c.t, reales_como_transacciones(c.reales_entrenamiento, catalogo)], ignore_index=True)
    print(f"Transacciones del MVP: {len(c.t):,} filas, {c.t.id_comerciante.nunique()} puestos, {c.t.id_producto.nunique()} productos, "
          f"semanas del {c.t.semana.min().date()} al {c.t.semana.max().date()}")
    print("Origen de las transacciones:", c.t.origen.value_counts().to_dict())
    print(f"Precios y volúmenes REALES (MIDAGRI-SISAP): {len(c.p):,} cotizaciones diarias, del {c.p.fecha.min().date()} al {c.p.fecha.max().date()}; "
          f"{int(c.p.volumen_t.notna().sum()):,} días con volumen ingresado al mercado")
    if c.meta_sisap:
        k = c.meta_sisap.get("contraste_con_copia_anterior") or {}
        print(f"Procedencia: descargado el {c.meta_sisap['descargado_en']} con {c.meta_sisap['script']} (SHA-256 {c.meta_sisap['sha256_csv'][:12]}…). "
              f"Contraste con el portal: {k.get('coinciden', '—')} de {k.get('fechas_comparadas', '—')} cotizaciones coinciden.")
    print(f"Compras reales de la MiPYME: {len(reales)} (validación: {len(c.reales_validacion)}; entrenamiento: {len(c.reales_entrenamiento)}). "
          f"Mínimo de la consigna: {MIN_REALES}.")


# =====================================================================
# PASO 2 · Limpieza (CORREGIDA: topes de atípicos solo con entrenamiento)
# =====================================================================
def limpiar(t: pd.DataFrame, corte: pd.Timestamp) -> tuple[pd.DataFrame, dict]:
    """Corrección frente a APF3.

    APF3 recortaba las cantidades mayores a Q3 + 3·IQR calculado con TODO el dataset: el tope usaba información
    del período de prueba y, además, recortaba pedidos legítimos de prueba (puestos grandes que se asociaron
    después), es decir, modificaba la verdad con la que se evalúa. Ahora:
      1. el tope se calcula SOLO con entrenamiento;
      2. es robusto para conteos pequeños: máx(Q3 + 3·IQR, 2 × P99). Con el IQR solo, el azúcar (Q1 = Q3 = 2 sacos)
         tendría tope 2 y se recortarían pedidos normales de 3 a 5 sacos;
      3. se aplica solo al entrenamiento: la prueba se evalúa con lo que realmente se registró (como en el MVP).
    """
    n0 = len(t)
    t = t.dropna(subset=["id_producto", "cantidad_solicitada", "semana"])
    t = t.drop_duplicates(["id_pedido", "id_comerciante", "id_producto"])
    t = t[t.cantidad_solicitada > 0].copy()
    # Lo que hacía APF3 (tope con TODO el dataset, antes de quitar la semana en curso), para la tabla de corrección.
    qa = t.groupby("id_producto").cantidad_solicitada.quantile([.25, .75]).unstack()
    apf3 = t.cantidad_solicitada > t.id_producto.map(np.ceil(qa[0.75] + 3 * (qa[0.75] - qa[0.25])).clip(lower=1))
    apf3_en_prueba = int((apf3 & (t.semana >= corte)).sum())
    en_curso = t.semana.max()
    t = t[t.semana < en_curso].copy()          # la semana en curso está incompleta
    entrenamiento = t.semana < corte
    q = t[entrenamiento].groupby("id_producto").cantidad_solicitada.quantile([.25, .75, .99]).unstack()
    tope_sku = np.maximum(np.ceil(q[0.75] + 3 * (q[0.75] - q[0.25])), np.ceil(2 * q[0.99])).clip(lower=1)
    tope = t.id_producto.map(tope_sku).fillna(np.inf)
    recortados = entrenamiento & (t.cantidad_solicitada > tope)
    t.loc[recortados, "cantidad_solicitada"] = tope[recortados].astype(int)
    return t, {"filas_iniciales": n0, "filas_finales": len(t), "atipicos_recortados_entrenamiento": int(recortados.sum()),
               "recortes_que_hacia_apf3": int(apf3.sum()), "de_ellos_en_prueba": apf3_en_prueba,
               "topes_por_producto": tope_sku.astype(int).to_dict(), "semana_en_curso_excluida": str(en_curso.date())}


def paso_2_limpieza(c: Corrida) -> None:
    titulo("PASO 2 · LIMPIEZA (corregida: sin información del período de prueba)")
    c.t_limpio, c.limpieza = limpiar(c.t, CORTE_PRUEBA)
    print({k: v for k, v in c.limpieza.items() if k != "topes_por_producto"})
    print("Topes por producto (paquetes por registro, calculados solo con entrenamiento):", c.limpieza["topes_por_producto"])
    print(f"APF3 recortaba {c.limpieza['recortes_que_hacia_apf3']} cantidades con un tope que incluía la prueba; "
          f"{c.limpieza['de_ellos_en_prueba']} eran del período de prueba. Ahora la prueba queda intacta.")


# =====================================================================
# PASO 3 · Unidad de observación, variables y partición fija
# =====================================================================
def paso_3_variables(c: Corrida) -> None:
    titulo("PASO 3 · UNIDAD DE OBSERVACIÓN (producto × semana), VARIABLES Y PARTICIÓN")
    t = c.t_limpio
    s = t.groupby(["id_producto", "semana"]).agg(
        demanda=("cantidad_solicitada", "sum"), puestos=("id_comerciante", "nunique"),
        origen=("origen", lambda o: "real" if (o == "real").all() else "simulado" if (o == "simulado").all() else "mixto")).reset_index()
    hasta = s.semana.max()
    c.precios = precio_semanal(c.p)
    c.semanal = unir_precios(completar_semanas(s, hasta), c.precios, hasta)
    datos = construir_variables(c.semanal)
    datos = datos[datos.media_8.notna() & datos.precio_rel.notna()].reset_index(drop=True)
    datos["tramo_1"] = datos.id_producto.map(primer_tramo)
    datos["exito"] = (datos[OBJETIVO] >= datos.tramo_1).astype(int)          # el lote no se cancela
    siguiente = datos.groupby("id_producto")[OBJETIVO].shift(-1)
    datos["rescatable"] = ((datos[OBJETIVO] + siguiente.fillna(0)) >= datos.tramo_1).astype(int)   # juntando con la semana siguiente
    c.datos = datos
    c.train, c.test = datos[datos.semana < CORTE_PRUEBA], datos[datos.semana >= CORTE_PRUEBA]
    c.cv = list(cortes_temporales(c.train.semana))
    c.puntaje = hacer_puntaje(datos)
    datos.to_csv(RESULTADOS / "dataset_modelo.csv", index=False)
    print(f"Dataset de modelado: {len(datos)} filas (producto × semana), {datos.semana.nunique()} semanas; objetivo «{OBJETIVO}» en paquetes.")
    print(f"Partición FIJA (la misma de APF3): entrenamiento {len(c.train)} filas hasta {c.train.semana.max().date()}, "
          f"prueba {len(c.test)} filas desde {CORTE_PRUEBA.date()} ({len(c.test) / len(datos):.0%} del total).")
    print(f"Éxito del lote (demanda consolidada ≥ primer tramo): {datos.exito.mean():.1%} en todo el período, "
          f"{c.train.exito.mean():.1%} en entrenamiento y {c.test.exito.mean():.1%} en prueba (la cooperativa crece: hay desbalance).")
    print("Sin fuga: toda variable usa semanas anteriores; imputación, escalado y one-hot van dentro del Pipeline; "
          "el estado del lote, el descuento y los pagos no entran al modelo.")


# =====================================================================
# PASO 4 · Ficha de coherencia: los SIETE criterios, en código (condición 6)
# =====================================================================
def tramos_del_seed(ruta: Path) -> dict:
    """Lee los tramos de descuento de database/02_seed_demo.sql para compararlos con los del modelo."""
    if not ruta.exists():
        return {}
    texto = ruta.read_text(encoding="utf-8")
    filas = re.findall(r"\('eeeeeeee-0000-0000-0000-00000000000(\d)',\s*(\d+),\s*(?:\d+|NULL),\s*([\d.]+)\)", texto)
    seed: dict[int, list] = {}
    for n, minimo, pct in filas:
        seed.setdefault(int(n), []).append((int(minimo), float(pct)))
    return {sku: sorted(seed.get(n, [])) for sku, n in SKU_SEED.items()}


def regla(criterio, texto, incumplimientos, declarado=False) -> dict:
    estado = "cumple" if incumplimientos == 0 else ("declarado" if declarado else "REVISAR")
    return {"criterio": criterio, "regla": texto, "incumplimientos": int(incumplimientos), "resultado": estado}


def paso_4_ficha_coherencia(c: Corrida) -> None:
    titulo("PASO 4 · FICHA DE COHERENCIA (los 7 criterios de APF3 4.2, re-ejecutados en código)")
    t, p, d = c.t, c.p, c.datos
    hoy = pd.Timestamp(date.today()) + pd.Timedelta(days=1)
    por_semana = t.groupby("semana").size()
    tres = int(por_semana.iloc[-4:-1].sum()) if len(por_semana) > 3 else int(por_semana.sum())
    gasto = (t[t.estado_pago == "APROBADO"].assign(mes=lambda x: x.semana.dt.to_period("M"), monto=lambda x: x.cantidad_solicitada * x.precio_paquete)
             .groupby(["id_comerciante", "mes"]).monto.sum())
    tope = gasto.index.get_level_values("id_comerciante").map(t.drop_duplicates("id_comerciante").set_index("id_comerciante").regimen).map({"NRUS1": 5000, "NRUS2": 8000})
    nrus = pd.Series(tope, index=gasto.index).dropna()
    dia = (t.fecha_registro.dt.normalize() - t.semana).dt.days
    sim = t[t.origen == "simulado"]
    # Lote consolidado: suma de los sectores por producto y semana (así consolida el MVP).
    lote = sim.groupby(["id_producto", "semana"]).agg(q=("cantidad_solicitada", "sum"), exito=("lote_exitoso", "first")).reset_index()
    lote = lote[lote.exito.notna()]
    regla_lote = int(((lote.q >= lote.id_producto.map(primer_tramo)).astype(int) != lote.exito).sum())
    ent = sim[sim.estado_lote == "ENTREGADO"].join(sim.groupby(["id_producto", "semana"]).cantidad_solicitada.sum().rename("q_lote"), on=["id_producto", "semana"])
    desc_mal = int((ent.descuento_pct != [tramo(s, q) for s, q in zip(ent.id_producto, ent.q_lote)]).sum())
    # Precio pagado frente al precio REAL del SISAP de esa semana × lo que trae el paquete (menos el descuento).
    pw = c.precios.merge(p.drop_duplicates("sku")[["sku", "factor_paquete"]].rename(columns={"sku": "id_producto"}), on="id_producto")
    pr = unir_precios(sim[["id_producto", "semana", "precio_paquete", "descuento_pct"]].reset_index(drop=True), pw.drop(columns="factor_paquete"), sim.semana.max())
    pr = pr.merge(pw.drop_duplicates("id_producto")[["id_producto", "factor_paquete"]], on="id_producto")
    razon = (pr.precio_paquete / (pr.precio * pr.factor_paquete)).dropna()
    contraste = c.meta_sisap.get("contraste_con_copia_anterior")
    reglas = [
        # 1. Escala del negocio
        regla("1. Escala del negocio", f"registros en 3 semanas dentro de lo previsto en APF2 (150 a 300): {tres}", int(not 150 <= tres <= 300)),
        regla("1. Escala del negocio", f"puestos distintos ≤ 60 (mercado piloto): {t.id_comerciante.nunique()}", int(t.id_comerciante.nunique() > 60)),
        regla("1. Escala del negocio", f"compra mensual de los puestos del Nuevo RUS dentro de su tope (S/ 5,000 cat. 1; S/ 8,000 cat. 2): máximo S/ {gasto[nrus.index].max():,.0f}",
              int((gasto[nrus.index] > nrus).sum())),
        regla("1. Escala del negocio", f"compra mensual por puesto ≤ S/ 15,000 (un puesto de mercado, no un mayorista): máximo S/ {gasto.max():,.0f}", int((gasto > 15000).sum())),
        # 2. Rangos y unidades
        regla("2. Rangos y unidades", "cantidad_solicitada es un entero mayor que 0", int(((t.cantidad_solicitada <= 0) | (t.cantidad_solicitada % 1 != 0)).sum())),
        regla("2. Rangos y unidades", "precio_paquete mayor que 0", int((t.precio_paquete <= 0).sum())),
        regla("2. Rangos y unidades", "descuento_pct entre 0 y 40", int((~t.descuento_pct.between(0, 40)).sum())),
        regla("2. Rangos y unidades", "sin fechas futuras", int((t.fecha_registro > hoy).sum())),
        regla("2. Rangos y unidades", "precio real del SISAP entre S/ 0.30 y S/ 20 por kg, litro o lata", int((~p.precio_prom.between(0.3, 20)).sum())),
        regla("2. Rangos y unidades", "volumen real del SISAP no negativo (toneladas)", int((p.volumen_t.dropna() < 0).sum())),
        regla("2. Rangos y unidades", f"precio pagado / (precio real SISAP × contenido del paquete) entre 0.60 y 1.05: observado {razon.min():.2f} a {razon.max():.2f}",
              int((~razon.between(0.60, 1.05)).sum())),
        # 3. Consistencia lógica y temporal
        regla("3. Consistencia lógica y temporal", "estado_lote permitido", int((~t.estado_lote.isin(ESTADOS_LOTE)).sum())),
        regla("3. Consistencia lógica y temporal", "el registro cae en la semana de su lote (0 a 7 días)", int((~dia.between(0, 7)).sum())),
        regla("3. Consistencia lógica y temporal", "lote cancelado = sin descuento ni cobro", int(((t.estado_lote == "CANCELADO") & ((t.descuento_pct > 0) | (t.estado_pago == "APROBADO"))).sum())),
        regla("3. Consistencia lógica y temporal", "un puesto pide una sola vez por lote y producto", int(t.duplicated(["id_pedido", "id_comerciante", "id_producto"]).sum())),
        regla("3. Consistencia lógica y temporal", f"lote exitoso ⇔ volumen consolidado ≥ primer tramo (regla del MVP), en {len(lote)} lotes", regla_lote),
        regla("3. Consistencia lógica y temporal", f"descuento de cada compra entregada = tramo del volumen consolidado, en {len(ent)} registros", desc_mal),
        # 4. Relaciones plausibles (se agregan abajo con su cálculo)
        # 5. Señal ni nula ni perfecta (se completa en el paso 6 con la validación cruzada)
        # 6. Coherencia con el Contrato de Datos de APF2
        regla("6. Coherencia con el Contrato de Datos", f"las {len(COLUMNAS_CONTRATO)} columnas del Contrato de Datos están en el dataset",
              len(set(COLUMNAS_CONTRATO) - set(t.columns))),
        regla("6. Coherencia con el Contrato de Datos", "sin nulos en id_pedido, id_comerciante, id_producto, cantidad, fecha y estado",
              int(t[["id_pedido", "id_comerciante", "id_producto", "cantidad_solicitada", "fecha_registro", "estado_lote"]].isna().sum().sum())),
        regla("6. Coherencia con el Contrato de Datos", "tramos de descuento del modelo = tramos del catálogo del MVP (02_seed_demo.sql)",
              sum(TRAMOS[k] != v for k, v in tramos_del_seed(SEED_SQL).items()) if SEED_SQL.exists() else 0),
        regla("6. Coherencia con el Contrato de Datos", f"partición del contrato (≈70/30): prueba = {len(c.test) / len(d):.0%} (aceptado 25 % a 35 %)",
              int(not 0.25 <= len(c.test) / len(d) <= 0.35)),
        # 7. Mezcla real + simulado
        regla("7. Mezcla real + simulado", "toda fila rotulada: origen es real o simulado", int((~t.origen.isin(["real", "simulado"])).sum())),
        regla("7. Mezcla real + simulado", f"parte real trazable a su fuente: {len(p):,} cotizaciones con fuente MIDAGRI-SISAP y origen real",
              int(((p.fuente != "MIDAGRI-SISAP") | (p.origen != "real")).sum())),
        regla("7. Mezcla real + simulado",
              f"la parte real coincide con el portal oficial: {contraste['coinciden']:,} de {contraste['fechas_comparadas']:,} cotizaciones" if contraste
              else "la parte real coincide con el portal oficial: sin contraste registrado (ejecuta descargar_precios.py)",
              int(contraste["difieren"]) if contraste else 1, declarado=not contraste),
        regla("7. Mezcla real + simulado", f"compras reales de la MiPYME ≥ {MIN_REALES} (mínimo de la consigna): {len(c.reales_validacion) + len(c.reales_entrenamiento)}",
              int(len(c.reales_validacion) < MIN_REALES), declarado=True),
    ]
    # 4. Relaciones plausibles, calculadas: dirección y tamaño razonables.
    indice = d[OBJETIVO] / d.media_8.replace(0, np.nan)
    fr = d.id_producto.isin(FRESCOS) & indice.notna()
    pendiente = float(np.polyfit(d.precio_rel[fr], indice[fr], 1)[0])
    ab = d.id_producto.isin(ABARROTES) & indice.notna()
    pago = float(indice[ab & (d.dias_pago >= 1) & (d.navidad == 0)].mean() / indice[ab & (d.dias_pago == 0) & (d.navidad == 0)].mean() - 1)
    navidad = float(indice[ab & (d.navidad == 1)].mean() / indice[ab & (d.navidad == 0)].mean() - 1)
    # Contraste con datos REALES: ¿el volumen real del mercado mayorista baja cuando el precio real sube?
    vr = c.precios[c.precios.id_producto.isin(FRESCOS) & c.precios.volumen.notna()].sort_values("semana").copy()
    vr["p_rel"] = vr.groupby("id_producto").precio.transform(lambda s: s / s.rolling(8, min_periods=4).mean())
    vr["v_rel"] = vr.groupby("id_producto").volumen.transform(lambda s: s / s.rolling(8, min_periods=4).mean())
    vr = vr.dropna(subset=["p_rel", "v_rel"])
    pendiente_real = float(np.polyfit(vr.p_rel, vr.v_rel, 1)[0])
    c.relaciones = {"pendiente_simulada": pendiente, "pendiente_real_volumen": pendiente_real, "efecto_pago": pago, "efecto_navidad": navidad}
    reglas += [
        regla("4. Relaciones plausibles", f"frescos: si el precio real sube 10 %, la demanda baja (pendiente {pendiente:+.2f}; aceptado entre −1.5 y 0)", int(not -1.5 < pendiente < 0)),
        regla("4. Relaciones plausibles", f"misma dirección que los datos REALES: volumen real del mercado vs. precio real (pendiente {pendiente_real:+.2f})",
              int(np.sign(pendiente) != np.sign(pendiente_real))),
        regla("4. Relaciones plausibles", f"abarrotes: semana de pago con más demanda ({pago:+.0%}; aceptado entre 0 % y +50 %)", int(not 0 < pago < 0.5)),
        regla("4. Relaciones plausibles", f"abarrotes: campaña navideña con más demanda ({navidad:+.0%}; aceptado entre 0 % y +80 %)", int(not 0 < navidad < 0.8)),
    ]
    c.ficha = pd.DataFrame(reglas)
    print(c.ficha.sort_values("criterio", kind="stable").to_string(index=False))
    assert not (c.ficha.resultado == "REVISAR").any(), "Hay reglas de coherencia incumplidas: revisa el dataset antes de modelar."
    print("\nResultado «declarado»: la falta de compras reales de la MiPYME se declara en la tabla de trazabilidad; no se oculta.")


# =====================================================================
# PASO 5 · Análisis exploratorio (figuras con su conclusión)
# =====================================================================
def paso_5_eda(c: Corrida) -> None:
    titulo("PASO 5 · ANÁLISIS EXPLORATORIO")
    d = c.datos
    total = d.groupby("semana")[OBJETIVO].sum()
    grafico_lineas(RESULTADOS / "fig1_demanda_semanal.svg", "Demanda semanal por producto (media móvil de 4 semanas)",
                   {sku: (g.semana.astype("int64"), g[OBJETIVO].rolling(4, min_periods=1).mean()) for sku, g in d.groupby("id_producto")}, "Semana", "Paquetes pedidos")
    print(f"Figura 1. La demanda crece con los puestos asociados (de {total.iloc[:8].mean():.0f} a {total.iloc[-8:].mean():.0f} paquetes por semana): "
          "partición cronológica y variables de tendencia.")
    indice = d[OBJETIVO] / d.media_8.replace(0, np.nan)
    r = c.relaciones
    grafico_dispersion(RESULTADOS / "fig2_precio_vs_demanda.svg", "Precio real (MIDAGRI) y demanda: papa, cebolla y naranja",
                       {sku: (d.precio_rel[(d.id_producto == sku) & indice.notna()], indice[(d.id_producto == sku) & indice.notna()]) for sku in FRESCOS},
                       "Precio de la semana anterior / promedio de 8 semanas", "Demanda / promedio de 8 semanas", recta=(r["pendiente_simulada"], 1 - r["pendiente_simulada"]))
    print(f"Figura 2. Precio real +10 % → demanda {r['pendiente_simulada'] * 10:+.1f} % en frescos. En los datos reales del mercado mayorista, "
          f"el volumen ingresado responde al precio con pendiente {r['pendiente_real_volumen']:+.2f} (misma dirección).")
    tipo = np.select([d.navidad == 1, d.dias_pago >= 1], ["Campaña\nnavideña", "Semana de pago\n(quincena o fin de mes)"], "Semana\nnormal")
    ab = d.id_producto.isin(ABARROTES) & indice.notna()
    por_tipo = (indice[ab].groupby(tipo[ab.to_numpy()]).mean() * 100).reindex(["Semana\nnormal", "Semana de pago\n(quincena o fin de mes)", "Campaña\nnavideña"])
    grafico_barras(RESULTADOS / "fig3_calendario.svg", "Abarrotes: demanda según el tipo de semana (100 = lo habitual)", por_tipo.index, por_tipo.to_numpy(), "Índice de demanda", fmt="{:,.0f}")
    print(f"Figura 3. Abarrotes: {por_tipo.iloc[1] - por_tipo.iloc[0]:+.0f} puntos en semanas de pago y {por_tipo.iloc[2] - por_tipo.iloc[0]:+.0f} en la campaña navideña.")
    reales = c.precios[c.precios.semana >= d.semana.min()]
    grafico_lineas(RESULTADOS / "fig4_precios_reales.svg", "Precio mayorista real en Lima (MIDAGRI-SISAP), S/ por kg, litro o lata",
                   {sku: (g.semana.astype("int64"), g.precio) for sku, g in reales.groupby("id_producto")}, "Semana", "S/ por unidad cotizada")
    print("Figura 4. Los precios reales de papa y cebolla varían mucho más que los de abarrotes.")


# =====================================================================
# PASO 6 · Líneas base y modelo de APF3 CORREGIDO (Paso 2a)
# =====================================================================
def ajustar(c: Corrida, nombre: str, pipeline, grilla: dict, variables: list[str]) -> dict:
    g = GridSearchCV(pipeline, grilla, cv=c.cv, scoring=c.puntaje, n_jobs=1, refit=True, return_train_score=True)
    g.fit(c.train[variables], c.train[OBJETIVO_REL])
    i = g.best_index_
    fila = {"modelo": nombre, "MAE_train": -g.cv_results_["mean_train_score"][i], "MAE_validación": -g.best_score_,
            "hiperparámetros": ", ".join(f"{k.split('__')[-1]}={v}" for k, v in g.best_params_.items()),
            "espacio_de_búsqueda": "; ".join(f"{k.split('__')[-1]}: {v}" for k, v in grilla.items()),
            "combinaciones": len(g.cv_results_["params"]), "_estimador": g.best_estimator_, "_variables": variables}
    print(f"{nombre}: MAE de validación {fila['MAE_validación']:.3f} (entrenamiento {fila['MAE_train']:.3f}) con {g.best_params_}")
    return fila


def oof(c: Corrida, estimador, variables: list[str]) -> pd.DataFrame:
    """Predicciones fuera de muestra en entrenamiento (cada bloque se predice con un modelo entrenado solo con el pasado)."""
    partes = []
    for tr, va in c.cv:
        m = clone(estimador).fit(c.train[variables].iloc[tr], c.train[OBJETIVO_REL].iloc[tr])
        bloque = c.train.iloc[va]
        partes.append(bloque.assign(pred_var=m.predict(bloque[variables])))
    o = pd.concat(partes)
    o["base_log"] = np.log1p(o.media_4) + o.pred_var
    o["residuo"] = o[OBJETIVO_REL] - o.pred_var
    o["pred"] = a_paquetes(o.media_4, o.pred_var)
    return o


def paso_6_lineas_base_y_apf3_corregido(c: Corrida) -> None:
    titulo("PASO 6 · LÍNEA BASE EXPLÍCITA Y MODELO DE APF3 CORREGIDO (Paso 2a)")
    tr, y_tr = c.train, c.train[OBJETIVO]
    c.filas = []
    dummy = DummyRegressor(strategy="mean")
    m_cv = []
    for a, b in c.cv:
        dummy.fit(tr[VARIABLES].iloc[a], y_tr.iloc[a])
        m_cv.append(mean_absolute_error(y_tr.iloc[b], dummy.predict(tr[VARIABLES].iloc[b])))
    c.filas.append({"modelo": "Línea base: Dummy (media del entrenamiento, scikit-learn)", "MAE_train": np.nan, "MAE_validación": float(np.mean(m_cv)),
                    "hiperparámetros": "strategy=mean", "_col": "dummy"})
    for nombre, col in {"Línea base: pronóstico ingenuo (semana anterior)": "rezago_1",
                        "Línea base: promedio de 4 semanas (regla que usa hoy la directiva)": "media_4"}.items():
        m_cv = np.mean([mean_absolute_error(y_tr.iloc[va], tr[col].iloc[va]) for _, va in c.cv])
        c.filas.append({"modelo": nombre, "MAE_train": mean_absolute_error(y_tr, tr[col]), "MAE_validación": m_cv, "hiperparámetros": "—", "_col": col})
    for f in c.filas:
        print(f"{f['modelo']}: MAE de validación {f['MAE_validación']:.3f} paquetes")
    # APF3 corregido: el mismo Ridge y el mismo espacio de búsqueda de APF3, con la limpieza corregida.
    c.apf3_corregido = ajustar(c, "APF3 corregido: Ridge (limpieza sin fuga, misma partición)",
                               Pipeline([("pre", preprocesador(NUMERICAS)), ("modelo", Ridge())]), {"modelo__alpha": [0.1, 1, 10, 30, 100]}, VARIABLES)
    c.filas.append(c.apf3_corregido)
    # Criterio 5 de la ficha: señal ni nula ni perfecta (solo con validación cruzada; la prueba no se toca).
    o = oof(c, c.apf3_corregido["_estimador"], VARIABLES)
    r2 = r2_score(o[OBJETIVO], o.pred)
    base_p4 = next(f for f in c.filas if f.get("_col") == "media_4")["MAE_validación"]
    c.ficha = pd.concat([c.ficha, pd.DataFrame([
        regla("5. Señal ni nula ni perfecta", f"R² fuera de muestra (validación cruzada) entre 0.20 y 0.98: {r2:.2f}", int(not 0.2 <= r2 < 0.98)),
        regla("5. Señal ni nula ni perfecta", f"el modelo mejora a la regla actual en validación (MAE {c.apf3_corregido['MAE_validación']:.2f} vs. {base_p4:.2f})",
              int(c.apf3_corregido["MAE_validación"] >= base_p4)),
    ])], ignore_index=True).sort_values("criterio", kind="stable").reset_index(drop=True)
    c.ficha.to_csv(RESULTADOS / "ficha_coherencia.csv", index=False)
    resumen = c.ficha.groupby("criterio").resultado.agg(lambda s: "REVISAR" if (s == "REVISAR").any() else "declarado" if (s == "declarado").any() else "cumple")
    print("\nFicha de coherencia por criterio:\n" + resumen.to_string())
    assert resumen.size == 7 and not (resumen == "REVISAR").any(), "La ficha no cumple los siete criterios: el Paso 2b no se puede calificar."


# =====================================================================
# PASO 7 · Ciclo de mejora (Paso 2b): datos reales, hiperparámetros y algoritmo
# =====================================================================
def paso_7_mejora(c: Corrida) -> None:
    titulo("PASO 7 · CICLO DE MEJORA SOBRE EL MODELO CORREGIDO (Paso 2b)")
    print("Requisito de entrada: la ficha cumple los 7 criterios (verificado en el paso 6).")
    con_vol = NUMERICAS + VARIABLES_VOLUMEN + CATEGORICAS
    c.candidatos = [
        ajustar(c, "PROY (a): + volumen real ingresado al mercado (SISAP)",
                Pipeline([("pre", preprocesador(NUMERICAS + VARIABLES_VOLUMEN)), ("modelo", Ridge())]), {"modelo__alpha": [0.1, 1, 10, 30, 100]}, con_vol),
        ajustar(c, "PROY (b): Ridge con búsqueda ampliada",
                Pipeline([("pre", preprocesador(NUMERICAS)), ("modelo", Ridge())]), {"modelo__alpha": [float(a) for a in np.round(np.logspace(-1, 3, 13), 3)]}, VARIABLES),
        ajustar(c, "PROY (c): HistGradientBoosting",
                Pipeline([("pre", preprocesador(NUMERICAS)), ("modelo", HistGradientBoostingRegressor(random_state=RANDOM_STATE, early_stopping=False))]),
                {"modelo__max_depth": [2, 3], "modelo__learning_rate": [0.03, 0.06], "modelo__max_iter": [100, 200],
                 "modelo__min_samples_leaf": [20, 40], "modelo__l2_regularization": [0.0, 1.0]}, VARIABLES),
    ]
    c.filas += c.candidatos
    base = c.apf3_corregido["MAE_validación"]
    mejor = min(c.candidatos, key=lambda f: f["MAE_validación"])
    ganancia = 1 - mejor["MAE_validación"] / base
    c.regresor = mejor if ganancia >= MEJORA_MINIMA else c.apf3_corregido
    print(f"\nMejor candidato en validación: {mejor['modelo']} ({ganancia:+.1%} frente al APF3 corregido).")
    print(f"Regla de parsimonia declarada: un modelo nuevo reemplaza al corregido solo si baja el MAE de validación ≥ {MEJORA_MINIMA:.0%}. "
          f"Regresor elegido: {c.regresor['modelo']}.")
    if c.regresor is c.apf3_corregido:
        print("Decisión: se conserva el regresor corregido. Las variables y algoritmos nuevos no bajan el error lo suficiente con estos datos; "
              "la mejora del PROY está en usar su distribución de errores para decidir (línea d).")


# =====================================================================
# PASO 8 · Línea (d): probabilidad de éxito del lote y umbral según el costo de los errores
# =====================================================================
def costo_decisiones(abrir: np.ndarray, exito: np.ndarray, rescatable: np.ndarray, descuento_perdido: np.ndarray,
                     costo_cancelacion: float = COSTO_CANCELACION, costo_ajuste: float = COSTO_AJUSTE) -> np.ndarray:
    """Costo en soles de cada decisión (supuestos declarados en COSTO_CANCELACION y COSTO_AJUSTE).

    abrir y fracasa → lote cancelado: costo operativo + descuento que se habría salvado juntando con la semana siguiente.
    ajustar (ampliar plazo, convocar) → costo del ajuste; si igual fracasa sin remedio, también el de la cancelación.
    """
    abrir, exito, rescatable = np.asarray(abrir).astype(bool), np.asarray(exito).astype(bool), np.asarray(rescatable).astype(bool)
    falla = ~exito
    return np.where(abrir, np.where(falla, costo_cancelacion + np.where(rescatable, descuento_perdido, 0), 0.0),
                    costo_ajuste + np.where(falla & ~rescatable, costo_cancelacion, 0.0))


def descuento_en_juego(df: pd.DataFrame, precio_paquete: pd.Series) -> np.ndarray:
    """Descuento del primer tramo sobre lo que pidieron (S/): lo que se pierde si el lote se cancela."""
    return (df.id_producto.map(lambda s: TRAMOS[s][0][1]) / 100 * df[OBJETIVO] * df.id_producto.map(precio_paquete)).to_numpy()


def paso_8_umbral(c: Corrida) -> None:
    titulo("PASO 8 · LÍNEA (d): PROBABILIDAD DE ÉXITO DEL LOTE Y UMBRAL SEGÚN EL COSTO DE LOS ERRORES")
    o = oof(c, c.regresor["_estimador"], c.regresor["_variables"])
    c.oof = o
    o["p_exito"] = prob_al_menos(o.base_log, o.tramo_1, o.residuo.to_numpy())
    c.precio_paquete = c.t_limpio[c.t_limpio.semana < CORTE_PRUEBA].groupby("id_producto").precio_paquete.median()
    en_juego = descuento_en_juego(o, c.precio_paquete)
    umbrales = np.round(np.concatenate([np.arange(0.05, 0.951, 0.05), [0.97, 0.99]]), 2)
    filas = []
    for u in umbrales:
        costo = costo_decisiones(o.p_exito.to_numpy() >= u, o.exito.to_numpy(), o.rescatable.to_numpy(), en_juego)
        filas.append({"umbral": u, "costo_total_S/": costo.sum(), "alertas_%": float((o.p_exito < u).mean() * 100)})
    siempre = costo_decisiones(np.ones(len(o)), o.exito.to_numpy(), o.rescatable.to_numpy(), en_juego).sum()
    c.curva_umbral = pd.DataFrame(filas)
    c.umbral = float(c.curva_umbral.loc[c.curva_umbral["costo_total_S/"].idxmin(), "umbral"])
    c.curva_umbral.round(2).to_csv(RESULTADOS / "umbral_costo_entrenamiento.csv", index=False)
    grafico_lineas(RESULTADOS / "fig8_costo_vs_umbral.svg", "Costo de los errores según el umbral (validación cruzada, entrenamiento)",
                   {"Con el modelo": (c.curva_umbral.umbral, c.curva_umbral["costo_total_S/"]),
                    "Abrir siempre (hoy)": (c.curva_umbral.umbral, np.full(len(umbrales), siempre))}, "Umbral de probabilidad", "Costo total (S/)", fechas=False)
    # Sensibilidad: el umbral óptimo si los costos supuestos fueran la mitad o el doble.
    sens = []
    for nombre, fc, fa in [("costos supuestos", 1, 1), ("cancelación ×0.5", 0.5, 1), ("cancelación ×2", 2, 1),
                           ("ajuste ×0.5", 1, 0.5), ("ajuste ×2", 1, 2), ("ajuste ×5 (postergar cuesta casi el descuento)", 1, 5)]:
        cc, ca = COSTO_CANCELACION * fc, COSTO_AJUSTE * fa
        costos = [costo_decisiones(o.p_exito.to_numpy() >= u, o.exito.to_numpy(), o.rescatable.to_numpy(), en_juego, cc, ca).sum() for u in umbrales]
        sens.append({"escenario": nombre, "costo_cancelación_S/": cc, "costo_ajuste_S/": ca, "umbral_óptimo": float(umbrales[int(np.argmin(costos))])})
    c.sensibilidad = pd.DataFrame(sens)
    c.sensibilidad.to_csv(RESULTADOS / "umbral_sensibilidad.csv", index=False)
    calib = o.assign(bin=pd.cut(o.p_exito, [0, .5, .7, .8, .9, .95, 1.0001], include_lowest=True)).groupby("bin", observed=True).agg(
        n=("exito", "size"), prob_media=("p_exito", "mean"), exito_observado=("exito", "mean")).reset_index()
    calib["bin"] = calib.bin.astype(str)
    calib.round(3).to_csv(RESULTADOS / "calibracion_entrenamiento.csv", index=False)
    grafico_dispersion(RESULTADOS / "fig9_calibracion.svg", "Calibración: probabilidad predicha vs. éxito observado (entrenamiento)",
                       {"Grupos de probabilidad": (calib.prob_media, calib.exito_observado)}, "Probabilidad de éxito predicha", "Éxito observado", diagonal=True)
    print(f"Distribución de errores fuera de muestra: {len(o)} residuos (validación cruzada cronológica, solo entrenamiento).")
    print("Calibración en entrenamiento (probabilidad predicha vs. éxito observado):\n" + calib.round(3).to_string(index=False))
    print(f"Brier (entrenamiento, fuera de muestra): {brier_score_loss(o.exito, o.p_exito):.3f}")
    print(f"\nCostos supuestos: lote cancelado S/ {COSTO_CANCELACION:.0f} + descuento que se habría salvado; ajuste S/ {COSTO_AJUSTE:.0f}.")
    print(f"Umbral óptimo en entrenamiento: {c.umbral:.2f} (costo S/ {c.curva_umbral['costo_total_S/'].min():,.0f} vs. S/ {siempre:,.0f} abriendo siempre).")
    print("Sensibilidad del umbral a los costos supuestos:\n" + c.sensibilidad.to_string(index=False))
    print("El umbral queda configurable en el MVP (panel de la gerencia); este es el valor por defecto.")


# =====================================================================
# PASO 9 · Evaluación final en el conjunto de prueba (una sola vez) y comparación APF3 → PROY
# =====================================================================
def bootstrap_semanas(test: pd.DataFrame, fn, n=N_BOOTSTRAP) -> tuple[float, float]:
    """Intervalo de confianza del 95 % remuestreando SEMANAS completas (los productos de una semana van juntos)."""
    rng = np.random.default_rng(RANDOM_STATE)
    semanas = test.semana.unique()
    grupos = {s: g for s, g in test.groupby("semana")}
    vals = [fn(pd.concat([grupos[s] for s in rng.choice(semanas, len(semanas), replace=True)])) for _ in range(n)]
    return float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))


def paso_9_prueba(c: Corrida) -> None:
    titulo("PASO 9 · EVALUACIÓN EN PRUEBA (una sola vez) Y COMPARACIÓN APF3 → PROY")
    te, y = c.test.copy(), c.test[OBJETIVO]
    tabla = []
    dummy = DummyRegressor(strategy="mean").fit(c.train[VARIABLES], c.train[OBJETIVO])
    preds = {"dummy": dummy.predict(te[VARIABLES]), "rezago_1": te.rezago_1.to_numpy(), "media_4": te.media_4.to_numpy()}
    for f in c.filas:
        if "_col" in f:
            pred = preds[f["_col"]]
        else:
            pred = a_paquetes(te.media_4, f["_estimador"].predict(te[f["_variables"]]))
            f["_pred"] = pred
        tabla.append({"modelo": f["modelo"] + (" ← PROY final" if f is c.regresor else ""), "MAE_validación": f["MAE_validación"],
                      **metricas(y, pred), "hiperparámetros": f["hiperparámetros"]})
    tabla.insert(3, {"modelo": APF3_REPORTADO["modelo"], "MAE_validación": APF3_REPORTADO["MAE_validación"],
                     **{k: APF3_REPORTADO[k] for k in ("MAE", "RMSE", "R2", "MAPE_%", "WAPE_%")}, "hiperparámetros": "alpha=30"})
    c.comparacion = pd.DataFrame(tabla)
    c.comparacion.round(4).to_csv(RESULTADOS / "comparacion_apf3_proy.csv", index=False)
    print(c.comparacion.drop(columns="hiperparámetros").round(3).to_string(index=False))
    assert metricas(y, c.regresor["_pred"])["R2"] < 0.98, "R² casi perfecto: revisar fuga de datos o simulación demasiado simple."

    # Intervalos de confianza (lo pidió la retroalimentación de APF3).
    te["pred"] = c.regresor["_pred"]
    mae = lambda g: mean_absolute_error(g[OBJETIVO], g.pred)
    dif = lambda g: mean_absolute_error(g[OBJETIVO], g.media_4) - mean_absolute_error(g[OBJETIVO], g.pred)
    m_final, m_p4 = metricas(y, te.pred), metricas(y, te.media_4)
    c.ic = {"MAE": (m_final["MAE"], *bootstrap_semanas(te, mae)),
            "MAE_regla_actual": (m_p4["MAE"], *bootstrap_semanas(te, lambda g: mean_absolute_error(g[OBJETIVO], g.media_4))),
            "mejora_vs_regla_paquetes": (m_p4["MAE"] - m_final["MAE"], *bootstrap_semanas(te, dif))}
    print("\nIntervalos de confianza del 95 % (bootstrap de semanas, 2,000 réplicas):")
    for k, (v, lo, hi) in c.ic.items():
        print(f"  {k}: {v:.2f} paquetes [{lo:.2f}; {hi:.2f}]")
    lo = c.ic["mejora_vs_regla_paquetes"][1]
    print("  → " + ("La mejora frente a la regla actual es estadísticamente distinta de cero." if lo > 0 else
                    "El intervalo de la mejora incluye el cero: en paquetes, el modelo no se distingue con seguridad de la regla actual."))

    # Línea (d) evaluada en prueba: decisiones, matriz de confusión y costo en soles.
    est = c.regresor["_estimador"]
    te["base_log"] = np.log1p(te.media_4) + est.predict(te[c.regresor["_variables"]])
    te["p_exito"] = prob_al_menos(te.base_log, te.tramo_1, c.oof.residuo.to_numpy())
    en_juego = descuento_en_juego(te, c.precio_paquete)
    decisiones = {"Abrir siempre (regla actual del MVP)": np.ones(len(te), bool),
                  "Abrir si el promedio de 4 semanas ≥ primer tramo": (te.media_4 >= te.tramo_1).to_numpy(),
                  f"Modelo PROY: abrir si P(éxito) ≥ {c.umbral:.2f}": (te.p_exito >= c.umbral).to_numpy()}
    filas = []
    for nombre, abrir in decisiones.items():
        costo = costo_decisiones(abrir, te.exito.to_numpy(), te.rescatable.to_numpy(), en_juego)
        exito = te.exito.to_numpy().astype(bool)
        filas.append({"regla": nombre, "lotes": len(te), "abiertos_y_cancelados (FP)": int((abrir & ~exito).sum()),
                      "alertas_innecesarias (FN)": int((~abrir & exito).sum()), "cancelaciones_evitadas (VN)": int((~abrir & ~exito).sum()),
                      "abiertos_con_éxito (VP)": int((abrir & exito).sum()),
                      "cancelados_%": float((abrir & ~exito).sum() / len(te) * 100), "costo_S/": float(costo.sum())})
    c.decision_prueba = pd.DataFrame(filas)
    c.decision_prueba.round(2).to_csv(RESULTADOS / "decision_prueba.csv", index=False)
    print("\nDecisión de abrir el lote en prueba (supuestos de costo del paso 8):")
    print(c.decision_prueba.round(1).to_string(index=False))
    if te.exito.nunique() == 2:
        c.auc = roc_auc_score(te.exito, te.p_exito)
        print(f"AUC de P(éxito) en prueba: {c.auc:.3f} | Brier: {brier_score_loss(te.exito, te.p_exito):.3f} | "
              f"fracasos en prueba: {int((1 - te.exito).sum())} de {len(te)} (clase minoritaria)")
    else:
        c.auc = float("nan")
    ahorro = lambda g: (costo_decisiones(np.ones(len(g), bool), g.exito.to_numpy(), g.rescatable.to_numpy(), descuento_en_juego(g, c.precio_paquete)).sum()
                        - costo_decisiones((g.p_exito >= c.umbral).to_numpy(), g.exito.to_numpy(), g.rescatable.to_numpy(), descuento_en_juego(g, c.precio_paquete)).sum())
    c.ic["ahorro_S/"] = (float(ahorro(te)), *bootstrap_semanas(te, ahorro))
    semanas = te.semana.nunique()
    v, lo, hi = c.ic["ahorro_S/"]
    print(f"Ahorro frente a «abrir siempre» en {semanas} semanas de prueba: S/ {v:,.0f} [IC 95 %: {lo:,.0f}; {hi:,.0f}] "
          f"(≈ S/ {v / semanas * 4.33:,.0f} al mes). Es una ESTIMACIÓN con datos simulados y costos supuestos.")
    c.te = te
    por_sku = te.groupby("id_producto").apply(lambda g: pd.Series(metricas(g[OBJETIVO], g.pred)), include_groups=False).round(2)
    por_sku.to_csv(RESULTADOS / "metricas_por_producto.csv")
    print("\nPor producto:\n", por_sku.to_string())


# =====================================================================
# PASO 10 · Los registros REALES de la MiPYME (condición 5): caso por caso
# =====================================================================
def validar_reales(c: Corrida, reales: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Compara cada compra real con lo simulado y con lo que predice el modelo. No entrena ni elige el modelo.

    - ¿Se parece a lo simulado?: la cantidad real cae entre el percentil 10 y 90 de lo que pide por semana
      un puesto simulado de abarrotes de ese producto, y su precio se explica por el precio real del SISAP.
    - ¿Acierta el modelo?: la predicción del mercado para esa semana × la parte típica de un puesto
      (mediana en entrenamiento) da una banda P10-P90; acierta si la cantidad real cae dentro.
    """
    cols = ["fecha", "semana", "id_producto", "cantidad_real", "rango_simulado", "dentro_de_lo_simulado",
            "precio_real_pagado", "razon_precio_vs_sisap", "prediccion_modelo", "banda_modelo", "acierta_modelo"]
    if reales.empty:
        return pd.DataFrame(columns=cols), pd.DataFrame()
    t = c.t_limpio[(c.t_limpio.origen == "simulado") & (c.t_limpio.semana < CORTE_PRUEBA)]
    por_puesto = t.groupby(["id_comerciante", "id_producto", "semana"]).cantidad_solicitada.sum().reset_index()
    rango = por_puesto.groupby("id_producto").cantidad_solicitada.quantile([.1, .9]).unstack()
    total = t.groupby(["id_producto", "semana"]).cantidad_solicitada.sum().rename("total")
    parte = (por_puesto.join(total, on=["id_producto", "semana"]).assign(parte=lambda x: x.cantidad_solicitada / x.total)
             .groupby("id_producto").parte.median())
    factor = c.p.drop_duplicates("sku").set_index("sku").factor_paquete
    est, variables = c.regresor["_estimador"], c.regresor["_variables"]
    r = reales.assign(semana=reales.fecha - pd.to_timedelta(reales.fecha.dt.weekday, unit="D"))
    semanal = r.groupby(["semana", "id_producto"]).agg(fecha=("fecha", "min"), cantidad_real=("cantidad_paquetes", "sum"),
                                                        precio_real_pagado=("precio_paquete", "median")).reset_index()
    filas = []
    for _, f in semanal.iterrows():
        lo, hi = rango.loc[f.id_producto] if f.id_producto in rango.index else (np.nan, np.nan)
        precio = c.precios[(c.precios.id_producto == f.id_producto) & (c.precios.semana <= f.semana)].tail(1).precio
        razon = f.precio_real_pagado / (float(precio.iloc[0]) * factor.get(f.id_producto, np.nan)) if len(precio) else np.nan
        fila_modelo = c.datos[(c.datos.id_producto == f.id_producto) & (c.datos.semana == f.semana)]
        if len(fila_modelo):
            base = np.log1p(fila_modelo.media_4.iloc[0]) + est.predict(fila_modelo[variables])[0]
            q10, q90 = np.quantile(c.oof.residuo, [.1, .9])
            pp = parte.get(f.id_producto, np.nan)
            pred, banda = np.expm1(base) * pp, (np.expm1(base + q10) * pp, np.expm1(base + q90) * pp)
            acierta = "sí" if banda[0] <= f.cantidad_real <= banda[1] else "no"
            pred_txt, banda_txt = round(float(pred), 1), f"{banda[0]:.1f} a {banda[1]:.1f}"
        else:
            pred_txt, banda_txt, acierta = None, "semana fuera del historial del modelo", "sin predicción"
        filas.append({"fecha": str(f.fecha.date()), "semana": str(f.semana.date()), "id_producto": f.id_producto, "cantidad_real": f.cantidad_real,
                      "rango_simulado": f"{lo:.0f} a {hi:.0f}", "dentro_de_lo_simulado": "sí" if lo <= f.cantidad_real <= hi else "no",
                      "precio_real_pagado": f.precio_real_pagado, "razon_precio_vs_sisap": round(float(razon), 3) if not np.isnan(razon) else None,
                      "prediccion_modelo": pred_txt, "banda_modelo": banda_txt, "acierta_modelo": acierta})
    caso = pd.DataFrame(filas, columns=cols)
    matriz = pd.crosstab(caso.dentro_de_lo_simulado, caso.acierta_modelo).rename_axis(index="¿dentro de lo simulado?", columns="¿acierta el modelo?")
    return caso, matriz


def paso_10_reales(c: Corrida) -> None:
    titulo("PASO 10 · REGISTROS REALES DE LA MIPYME (condición 5): CASO POR CASO")
    caso, matriz = validar_reales(c, c.reales_validacion)
    caso.to_csv(RESULTADOS / "validacion_registros_reales.csv", index=False)
    if caso.empty:
        print(f"0 compras reales de la MiPYME de las {MIN_REALES} exigidas. Causa: el MVP aún no opera con el puesto 102 y su "
              "cuaderno no se había digitado. Se declara en la tabla de trazabilidad (Indicador 2: nivel Bueno como máximo).")
        print("Cómo se completa: el socio registra sus compras en la app (Ventas → «Registrar compra de mi cuaderno») o se llena "
              "apf3/datos/registros_reales_mipyme.csv; al volver a ejecutar este script, la tabla caso por caso sale sola.")
    else:
        print(caso.to_string(index=False))
        print("\nMatriz (solo para revisar, no para elegir el modelo):\n" + matriz.to_string())
        matriz.to_csv(RESULTADOS / "matriz_validacion_reales.csv")


# =====================================================================
# PASO 11 · Validación externa con DEMANDA REAL (volumen del mercado mayorista, SISAP)
# =====================================================================
def paso_11_validacion_externa(c: Corrida) -> None:
    titulo("PASO 11 · VALIDACIÓN EXTERNA: EL MISMO MÉTODO SOBRE DEMANDA REAL")
    print("La retroalimentación de APF3 advirtió que con datos simulados el error mide cuánto conoce el grupo su propio generador. "
          "Por eso se aplica el mismo método (variables, Ridge, validación cruzada y partición en la misma fecha) a una serie de demanda "
          "100 % REAL: el volumen promedio diario que ingresó al mercado mayorista de Lima (SISAP) de papa, cebolla y naranja.")
    v = c.precios[c.precios.id_producto.isin(FRESCOS)].copy()
    v = v[v.semana < c.datos.semana.max() + pd.Timedelta(days=7)]
    v["demanda"], v["puestos"] = v.volumen, 1.0          # semanas sin volumen publicado quedan vacías (no se inventan)
    d = construir_variables(v[["id_producto", "semana", "demanda", "puestos", "precio", "volumen"]])
    d = d[d[OBJETIVO].notna() & d[OBJETIVO_REL].notna() & d.media_8.notna() & d.precio_rel.notna() & d.rel_3.notna()].reset_index(drop=True)
    tr, te = d[d.semana < CORTE_PRUEBA], d[d.semana >= CORTE_PRUEBA]
    variables = [x for x in VARIABLES if x != "puestos_rel"]
    cv = list(cortes_temporales(tr.semana))
    g = GridSearchCV(Pipeline([("pre", preprocesador([x for x in NUMERICAS if x != "puestos_rel"])), ("modelo", Ridge())]),
                     {"modelo__alpha": [0.1, 1, 10, 30, 100]}, cv=cv, scoring=hacer_puntaje(d), n_jobs=1).fit(tr[variables], tr[OBJETIVO_REL])
    pred = a_paquetes(te.media_4, g.predict(te[variables]))
    filas = [{"modelo": "Pronóstico ingenuo", **metricas(te[OBJETIVO], te.rezago_1)},
             {"modelo": "Promedio de 4 semanas", **metricas(te[OBJETIVO], te.media_4)},
             {"modelo": f"Mismo método (Ridge, alpha={g.best_params_['modelo__alpha']})", **metricas(te[OBJETIVO], pred)}]
    te = te.assign(pred=pred)
    lo, hi = bootstrap_semanas(te, lambda g: mean_absolute_error(g[OBJETIVO], g.media_4) - mean_absolute_error(g[OBJETIVO], g.pred))
    c.externa = pd.DataFrame(filas)
    c.externa["mejora_vs_promedio4_IC95"] = ["", "", f"{c.externa.MAE.iloc[1] - c.externa.MAE.iloc[2]:.2f} [{lo:.2f}; {hi:.2f}]"]
    c.externa_ic = (lo, hi)
    c.externa.round(3).to_csv(RESULTADOS / "validacion_externa_volumen_real.csv", index=False)
    print(f"Serie real: {len(d)} filas producto × semana ({len(tr)} entrenamiento / {len(te)} prueba), toneladas por día.")
    print(c.externa.round(2).to_string(index=False))
    if lo > 0:
        print("Lectura: con demanda real el método también mejora a la regla del promedio de 4 semanas, y el intervalo no incluye el cero.")
    elif c.externa.MAE.iloc[2] < c.externa.MAE.iloc[1]:
        print("Lectura: con demanda real el método queda apenas por delante de la regla del promedio de 4 semanas, pero el intervalo "
              "incluye el cero: no se puede afirmar que mejore. La ganancia vista con datos simulados no está garantizada en la realidad; "
              "por eso el MVP guarda cada predicción, la compara con la regla cada semana y alerta a la gerencia si el modelo es peor "
              "3 semanas seguidas, para volver a la regla (modo respaldo) y reentrenar.")
    else:
        print("Lectura: con demanda real el método NO mejora a la regla del promedio de 4 semanas. Por eso el MVP guarda cada predicción, "
              "la compara con la regla cada semana y alerta a la gerencia si el modelo es peor 3 semanas seguidas, para volver a la regla.")


# =====================================================================
# PASO 12 · Interpretación para la MiPYME
# =====================================================================
def paso_12_interpretacion(c: Corrida) -> None:
    titulo("PASO 12 · INTERPRETACIÓN PARA LA MIPYME")
    te, est, variables = c.te, c.regresor["_estimador"], c.regresor["_variables"]
    imp = permutation_importance(est, te[variables], te[OBJETIVO_REL], scoring=c.puntaje, n_repeats=15, random_state=RANDOM_STATE)
    importancia = pd.Series(imp.importances_mean, index=variables).sort_values(ascending=False)
    importancia.round(4).to_csv(RESULTADOS / "importancia_variables.csv", header=["aumento_MAE"])
    grafico_barras(RESULTADOS / "fig7_importancia.svg", "Variables que más pesan en la predicción", [i.replace("_", "\n") for i in importancia.head(7).index],
                   importancia.head(7).to_numpy(), "Aumento del MAE (paquetes)", fmt="{:,.2f}")
    print("Importancia por permutación (cuánto empeora el MAE, en paquetes, si se desordena la variable):\n" + importancia.head(8).round(2).to_string())
    res = te.assign(error=(te.pred - te[OBJETIVO]).round(1))
    grafico_dispersion(RESULTADOS / "fig5_predicho_vs_real.svg", "Predicho vs. real en prueba (PROY)",
                       {sku: (g[OBJETIVO], g.pred) for sku, g in res.groupby("id_producto")}, "Demanda real (paquetes)", "Demanda predicha (paquetes)", diagonal=True)
    grafico_dispersion(RESULTADOS / "fig6_residuos.svg", "Residuos en prueba (predicho − real)",
                       {sku: (g.pred, g.error) for sku, g in res.groupby("id_producto")}, "Demanda predicha (paquetes)", "Error (paquetes)", recta=(0, 0))
    res.to_csv(RESULTADOS / "predicciones_prueba.csv", index=False)
    soles = float((np.abs(te.pred - te[OBJETIVO]) * te.id_producto.map(c.precio_paquete)).mean())
    soles_p4 = float((np.abs(te.media_4 - te[OBJETIVO]) * te.id_producto.map(c.precio_paquete)).mean())
    c.soles = {"error_modelo_S/": soles, "error_regla_S/": soles_p4}
    print(f"\nPara la directiva: el modelo se equivoca en promedio {metricas(te[OBJETIVO], te.pred)['MAE']:.1f} paquetes por producto y semana "
          f"(S/ {soles:,.0f} de mercadería); la regla del promedio de 4 semanas, {metricas(te[OBJETIVO], te.media_4)['MAE']:.1f} (S/ {soles_p4:,.0f}).")
    print("Qué puede hacer: estimar la demanda de la próxima semana, su rango y la probabilidad de que la compra no se cancele. "
          "Qué no puede hacer: adivinar un puesto nuevo grande o una promoción, ni reemplazar la decisión de la directiva.")


# =====================================================================
# PASO 13 · Modelo servido: exportación, versión, esquema JSON y predicción de un registro nuevo
# =====================================================================
ESQUEMA = {
    "entrada": {
        "type": "object", "required": ["historial", "precios", "semana"],
        "properties": {
            "historial": {"type": "array", "items": {"type": "object", "required": ["id_producto", "semana", "demanda"],
                          "properties": {"id_producto": {"type": "string"}, "semana": {"type": "string", "format": "date", "description": "lunes"},
                                         "demanda": {"type": "number", "minimum": 0, "description": "paquetes pedidos en la semana"},
                                         "puestos": {"type": "number", "minimum": 0}}}},
            "precios": {"type": "array", "items": {"type": "object", "required": ["id_producto", "semana", "precio"],
                        "properties": {"id_producto": {"type": "string"}, "semana": {"type": "string", "format": "date"},
                                       "precio": {"type": "number", "exclusiveMinimum": 0, "description": "S/ por kg, litro o lata (MIDAGRI-SISAP)"},
                                       "volumen": {"type": ["number", "null"], "minimum": 0}}}},
            "semana": {"type": "string", "pattern": "^\\d{4}-\\d{2}-\\d{2}$"},
            "umbral": {"type": "number", "minimum": 0.05, "maximum": 0.95},
        }},
    "salida_por_producto": {
        "type": "object",
        "properties": {"id_producto": {"type": "string"}, "semana": {"type": "string"}, "cantidad_estimada": {"type": "integer", "minimum": 0},
                       "rango": {"type": "array", "items": {"type": "integer"}, "description": "P10 a P90"},
                       "prob_exito": {"type": "number", "minimum": 0, "maximum": 1, "description": "P(demanda consolidada ≥ primer tramo)"},
                       "tramos": {"type": "array", "items": {"type": "object", "properties": {"cantidad_minima": {"type": "integer"}, "descuento_pct": {"type": "number"}, "probabilidad": {"type": "number"}}}},
                       "descuento_esperado_pct": {"type": "number"}, "decision": {"enum": ["ABRIR", "AJUSTAR"]}, "umbral": {"type": "number"},
                       "fuera_de_rango": {"type": "boolean"}, "motivos_fuera_de_rango": {"type": "array", "items": {"type": "string"}},
                       "promedio_4_semanas": {"type": "number"}}},
}


def filas_para_predecir(historial: pd.DataFrame, precios: pd.DataFrame, semana_objetivo: pd.Timestamp) -> pd.DataFrame:
    """Arma el registro nuevo de cada producto para `semana_objetivo` con lo que el MVP ya capturó."""
    base = historial[historial.semana < semana_objetivo].copy()
    if "puestos" not in base:
        base["puestos"] = 0
    nuevos = pd.DataFrame({"id_producto": base.id_producto.unique(), "semana": semana_objetivo, "demanda": 0, "puestos": 0})
    semanal = completar_semanas(pd.concat([base, nuevos], ignore_index=True), semana_objetivo)
    v = construir_variables(unir_precios(semanal, precios, semana_objetivo))
    return v[(v.semana == semana_objetivo) & v.media_8.notna()].reset_index(drop=True)


def fuera_de_rango(artefacto: dict, fila: pd.Series, cantidad: float) -> list[str]:
    """Motivos por los que una predicción no es confiable (la API pasa a la regla de respaldo y avisa)."""
    motivos = []
    if fila.media_4 <= 0:
        motivos.append("sin pedidos en las últimas 4 semanas")
    for var, (lo, hi) in artefacto["rangos_entrenamiento"].items():
        x, margen = fila.get(var), (hi - lo) * 0.5
        if x is not None and not pd.isna(x) and not (lo - margen <= x <= hi + margen):
            motivos.append(f"{var} = {x:.2f} fuera de lo visto al entrenar ({lo:.2f} a {hi:.2f})")
    maximo = artefacto["demanda_maxima"].get(fila.id_producto)
    if maximo and cantidad > 2.5 * maximo:
        motivos.append(f"predicción {cantidad:.0f} mayor a 2.5 veces el máximo histórico ({maximo:.0f})")
    if pd.isna(fila.precio_rel):
        motivos.append("sin precio real reciente del SISAP")
    return motivos


def predecir(artefacto: dict, filas: pd.DataFrame, umbral: float | None = None) -> list[dict]:
    """Salida del contrato de integración: cantidad, rango, probabilidades por tramo y decisión."""
    if filas.empty:
        return []
    u = float(artefacto["umbral"] if umbral is None else umbral)
    res = np.asarray(artefacto["residuos"], dtype=float)
    q10, q90 = np.quantile(res, [.1, .9])
    base = np.log1p(filas.media_4.to_numpy(dtype=float)) + artefacto["pipeline"].predict(filas[artefacto["variables"]].astype({c: float for c in artefacto["variables"] if c != "id_producto"}))
    salida = []
    for (_, f), b in zip(filas.iterrows(), base):
        cant = float(max(np.expm1(b), 0))
        tramos = [{"cantidad_minima": m, "descuento_pct": pct, "probabilidad": round(float(prob_al_menos(b, m, res)[0]), 3)} for m, pct in TRAMOS.get(f.id_producto, [])]
        p_exito = tramos[0]["probabilidad"] if tramos else 1.0
        esperado = sum((t["probabilidad"] - (tramos[i + 1]["probabilidad"] if i + 1 < len(tramos) else 0)) * t["descuento_pct"] for i, t in enumerate(tramos))
        motivos = fuera_de_rango(artefacto, f, cant)
        salida.append({"id_producto": f.id_producto, "semana": str(pd.Timestamp(f.semana).date()), "cantidad_estimada": int(round(cant)),
                       "rango": [int(math.floor(max(np.expm1(b + q10), 0))), int(math.ceil(np.expm1(b + q90)))],
                       "prob_exito": p_exito, "tramos": tramos, "descuento_esperado_pct": round(float(esperado), 2),
                       "decision": "ABRIR" if p_exito >= u else "AJUSTAR", "umbral": u,
                       "fuera_de_rango": bool(motivos), "motivos_fuera_de_rango": motivos,
                       "promedio_4_semanas": round(float(f.media_4), 1), "base_log": round(float(b), 5)})
    return salida


def prob_meta(artefacto: dict, base_log: float, meta: float, parte: float) -> float:
    """P(lo que pedirá la zona ≥ meta), si la zona pide `parte` de la demanda del mercado."""
    if parte <= 0:
        return 0.0
    return float(prob_al_menos(base_log, meta / parte, np.asarray(artefacto["residuos"], dtype=float))[0])


def huella(ruta: Path) -> str:
    return hashlib.sha256(ruta.read_bytes()).hexdigest()


def paso_13_exportar(c: Corrida) -> None:
    titulo("PASO 13 · MODELO SERVIDO: EXPORTACIÓN, VERSIÓN, ESQUEMA JSON Y REGISTRO NUEVO")
    variables = c.regresor["_variables"]
    completo = clone(c.regresor["_estimador"]).fit(c.datos[variables], c.datos[OBJETIVO_REL])   # mismos hiperparámetros, todo el historial
    residuos_prueba = (c.te[OBJETIVO_REL] - c.regresor["_estimador"].predict(c.te[variables])).to_numpy()
    numericas = [v for v in variables if v != "id_producto"]
    m_final = metricas(c.test[OBJETIVO], c.regresor["_pred"])
    artefacto = {
        "pipeline": completo, "variables": variables, "version": VERSION, "modelo": c.regresor["modelo"], "random_state": RANDOM_STATE,
        "objetivo": "log(1 + demanda) − log(1 + media_4); demanda = expm1(log1p(media_4) + predicción)",
        "residuos": np.round(np.concatenate([c.oof.residuo.to_numpy(), residuos_prueba]), 5).tolist(),
        "umbral": c.umbral, "tramos": TRAMOS,
        "rangos_entrenamiento": {v: (float(c.datos[v].min()), float(c.datos[v].max())) for v in numericas},
        "demanda_maxima": c.datos.groupby("id_producto")[OBJETIVO].max().astype(float).to_dict(),
        "entrenado_hasta": str(c.datos.semana.max().date()), "filas": len(c.datos), "sklearn": sklearn.__version__,
        "metricas": {k: round(v, 4) for k, v in m_final.items()},
        "linea_base": {"ingenuo_MAE": round(metricas(c.test[OBJETIVO], c.test.rezago_1)["MAE"], 4),
                       "promedio_4_MAE": round(metricas(c.test[OBJETIVO], c.test.media_4)["MAE"], 4)},
    }
    joblib.dump(artefacto, MODELO)
    h = huella(MODELO)
    ficha = {"version": VERSION, "version_completa": f"{VERSION}+{h[:12]}", "sha256": h, "fecha": str(date.today()),
             "modelo": c.regresor["modelo"], "umbral_por_defecto": c.umbral, "metricas_prueba": artefacto["metricas"],
             "linea_base": artefacto["linea_base"], "entrenado_hasta": artefacto["entrenado_hasta"], "sklearn": sklearn.__version__,
             "costos_supuestos_S/": {"cancelacion": COSTO_CANCELACION, "ajuste": COSTO_AJUSTE}, "esquema": ESQUEMA}
    FICHA_MODELO.write_text(json.dumps(ficha, ensure_ascii=False, indent=2), encoding="utf-8")
    c.version_completa = ficha["version_completa"]
    print(f"Modelo guardado en {MODELO.relative_to(RAIZ)} ({MODELO.stat().st_size / 1024:.0f} KB) · versión {ficha['version_completa']}")
    print(f"Ficha con esquema JSON de entrada y salida: {FICHA_MODELO.relative_to(RAIZ)}")
    cargado = joblib.load(MODELO)                                  # como lo carga el servicio del MVP
    assert huella(MODELO) == h
    siguiente = c.semanal.semana.max() + pd.Timedelta(days=7)
    registro = filas_para_predecir(c.semanal[["id_producto", "semana", "demanda", "puestos"]], c.precios, siguiente)
    salida = predecir(cargado, registro)
    ejemplo = {"entrada": json.loads(registro[["id_producto", "semana"] + numericas].head(1).assign(semana=lambda d: d.semana.dt.strftime("%Y-%m-%d")).round(3).to_json(orient="records"))[0],
               "salida": salida[0], "modelo": ficha["version_completa"]}
    ejemplo["entrada"]["media_4"] = round(float(registro.media_4.iloc[0]), 2)
    (RESULTADOS / "prediccion_ejemplo.json").write_text(json.dumps(ejemplo, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Predicción para la semana del {siguiente.date()} (registro nuevo, fuera del dataset):")
    print(pd.DataFrame(salida).drop(columns=["tramos", "motivos_fuera_de_rango", "base_log"]).to_string(index=False))


# =====================================================================
# PASO 14 · Tablas del informe: corrección de APF3, trazabilidad y resumen
# =====================================================================
def paso_14_tablas(c: Corrida) -> None:
    titulo("PASO 14 · TABLAS PARA EL INFORME (corrección de APF3, trazabilidad, resumen)")
    k = c.meta_sisap.get("contraste_con_copia_anterior") or {}
    ic = c.ic
    final = c.comparacion[c.comparacion.modelo.str.contains("PROY final")].iloc[0]
    correccion = [
        ("No hay intervalo de confianza del MAE sobre las 259 filas de prueba",
         "Bootstrap de semanas completas (2,000 réplicas) para el MAE, la regla actual y la diferencia",
         f"MAE {ic['MAE'][0]:.2f} [IC 95 %: {ic['MAE'][1]:.2f}; {ic['MAE'][2]:.2f}]; mejora vs. regla {ic['mejora_vs_regla_paquetes'][0]:.2f} "
         f"[{ic['mejora_vs_regla_paquetes'][1]:.2f}; {ic['mejora_vs_regla_paquetes'][2]:.2f}] paquetes · paso 9"),
        ("La regla del MVP ya cumplía la meta de 20 %; la ganancia incremental en dinero no se midió",
         "Meta reformulada como indicador de negocio: % de lotes cancelados y costo en soles, con la línea (d) de umbral por costo",
         f"Ahorro estimado S/ {ic['ahorro_S/'][0]:,.0f} [IC 95 %: {ic['ahorro_S/'][1]:,.0f}; {ic['ahorro_S/'][2]:,.0f}] en prueba · decision_prueba.csv"),
        ("Validez externa pendiente: el MAPE mide cuánto conoce el grupo su propio generador",
         "El mismo método se aplicó a una serie de demanda 100 % real (volumen del mercado mayorista, SISAP)",
         f"MAE método {c.externa.MAE.iloc[2]:.2f} vs. promedio de 4 semanas {c.externa.MAE.iloc[1]:.2f} t/día; mejora IC 95 % "
         f"[{c.externa_ic[0]:.2f}; {c.externa_ic[1]:.2f}] · validacion_externa_volumen_real.csv"),
        ("registros_reales_mipyme.csv vacío (0 transacciones reales)",
         "Ruta completa para datos reales: captura en la app (origen = real), plantilla, reserva de las 30 primeras y validación caso por caso",
         f"{len(c.reales_validacion)} de {MIN_REALES} registros reales: declarado en trazabilidad · paso 10"),
        ("No se contrastaron las cotizaciones con el portal SISAP en línea; no consta cómo se descargaron",
         "descargar_precios.py guarda la procedencia (fecha, consulta, SHA-256) y contrasta con la copia anterior",
         f"{k.get('coinciden', '—')} de {k.get('fechas_comparadas', '—')} cotizaciones coinciden con el portal; descarga del "
         f"{str(c.meta_sisap.get('descargado_en', '—'))[:10]} · precios_mayoristas_lima.meta.json"),
        ("Falta requirements.txt y 8 de 22 celdas del notebook sin salida",
         "proy/requirements.txt con versiones exactas y notebook ejecutado de inicio a fin con todas sus salidas",
         "proy/requirements.txt · PROY_TD_Grupo6_codigo.ipynb"),
        ("La integración no es auditable: sin URL pública de la API ni código del MVP",
         "Repositorio completo con ml-service y api; endpoint /demanda/evaluar-meta y registro consultable de cada predicción",
         f"Modelo {c.version_completa}; tabla prediccion_log; render.yaml"),
        ("Fuga leve no señalada: el tope de atípicos se calculaba con todo el dataset y recortaba valores del período de prueba",
         "Tope robusto calculado solo con entrenamiento, máx(Q3 + 3·IQR, 2 × P99), aplicado solo a entrenamiento; la prueba queda como se registró",
         f"APF3 recortaba {c.limpieza['recortes_que_hacia_apf3']} valores ({c.limpieza['de_ellos_en_prueba']} en prueba); ahora "
         f"{c.limpieza['atipicos_recortados_entrenamiento']} en entrenamiento y 0 en prueba · paso 2"),
        ("La ficha de coherencia verificaba en código 3 de los 7 criterios",
         "Los 7 criterios se ejecutan en código; se agregan reglas contra datos reales (precio SISAP, volumen) y contra el MVP",
         f"{len(c.ficha)} reglas, {int((c.ficha.resultado == 'cumple').sum())} cumplen, {int((c.ficha.resultado == 'declarado').sum())} declarada · ficha_coherencia.csv"),
        ("Incoherencia entre la simulación y el MVP: la simulación cancela el lote bajo el primer tramo; la API lo consolidaba con 0 %",
         "La API cancela el lote que no llega al primer tramo (con 0 % de descuento y 2 % de aporte, el socio pagaría más)",
         "api/src/services/flows.ts y su prueba; regla 3 de la ficha"),
    ]
    pd.DataFrame(correccion, columns=["observación de APF3", "corrección aplicada", "evidencia"]).to_csv(RESULTADOS / "tabla_correccion_apf3.csv", index=False)
    por_semana = c.t.groupby("semana").size()
    trazabilidad = [
        ("Variable objetivo: demanda consolidada por producto", "demanda (paquetes por producto y semana)", "Sin cambio."),
        ("Variable: éxito del lote (1 o 0)", "exito = demanda ≥ primer tramo; probabilidad P(éxito) servida al MVP",
         "En APF3 quedó como extensión; en PROY se usa para decidir (línea d)."),
        ("Volumen esperado: 150 a 300 registros en 3 semanas", f"{int(por_semana.iloc[-4:-1].sum())} registros en las últimas 3 semanas completas", "Dentro de lo previsto."),
        ("Registros reales de la MiPYME (condición 5): mínimo 30", f"{len(c.reales_validacion) + len(c.reales_entrenamiento)}",
         "No alcanzado. Causa: el piloto con el puesto 102 no empezó y el cuaderno no se digitó. Evidencia: plantilla y pantalla de captura listas."),
        ("Fuente: transacciones en PostgreSQL", "npm run dataset (api) o «Descargar dataset» en el panel", "Sin cambio; se suma la exportación de compras reales."),
        ("Fuente externa real", f"{len(c.p):,} cotizaciones y {int(c.p.volumen_t.notna().sum()):,} días de volumen (MIDAGRI-SISAP)",
         "Actualizada y contrastada con el portal."),
        ("Partición 70 % / 30 %", f"cronológica fija en {CORTE_PRUEBA.date()}: {len(c.train)} / {len(c.test)} filas", "Misma partición de APF3."),
    ]
    pd.DataFrame(trazabilidad, columns=["Contrato de Datos de APF2", "obtenido en PROY", "cambio y justificación"]).to_csv(RESULTADOS / "trazabilidad_contrato.csv", index=False)
    m = final
    resumen = {
        "version": c.version_completa, "modelo": c.regresor["modelo"], "filas": len(c.datos), "train": len(c.train), "test": len(c.test),
        "corte_prueba": str(CORTE_PRUEBA.date()), "metricas_prueba": {k_: round(float(m[k_]), 4) for k_ in ("MAE", "RMSE", "R2", "MAPE_%", "WAPE_%")},
        "apf3_reportado": {k_: APF3_REPORTADO[k_] for k_ in ("MAE", "RMSE", "R2", "MAPE_%", "WAPE_%")},
        "apf3_corregido": {k_: round(float(v), 4) for k_, v in c.comparacion[c.comparacion.modelo.str.startswith("APF3 corregido")].iloc[0][["MAE", "RMSE", "R2", "MAPE_%", "WAPE_%"]].items()},
        "intervalos_95": {k_: [round(x, 3) for x in v] for k_, v in c.ic.items()}, "umbral": c.umbral, "auc_prueba": round(float(c.auc), 3),
        "decision_prueba": c.decision_prueba.round(2).to_dict(orient="records"),
        "validacion_externa": c.externa.round(3).to_dict(orient="records"),
        "registros_reales": len(c.reales_validacion) + len(c.reales_entrenamiento), "cotizaciones_reales": len(c.p),
        "contraste_sisap": c.meta_sisap.get("contraste_con_copia_anterior"), "limpieza": {k_: v for k_, v in c.limpieza.items() if k_ != "topes_por_producto"},
        "error_en_soles": {k_: round(v, 1) for k_, v in c.soles.items()},
    }
    (RESULTADOS / "resumen.json").write_text(json.dumps(resumen, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    print("Tabla de corrección de APF3 (tabla_correccion_apf3.csv):")
    for obs, corr, ev in correccion:
        print(f"  · {obs}\n      → {corr}\n      evidencia: {ev}")
    print(f"\nListo. Resultados en {RESULTADOS.relative_to(RAIZ)}; modelo en {MODELO.relative_to(RAIZ)}.")


PASOS = [paso_1_carga, paso_2_limpieza, paso_3_variables, paso_4_ficha_coherencia, paso_5_eda, paso_6_lineas_base_y_apf3_corregido,
         paso_7_mejora, paso_8_umbral, paso_9_prueba, paso_10_reales, paso_11_validacion_externa, paso_12_interpretacion,
         paso_13_exportar, paso_14_tablas]


def preparar() -> Corrida:
    np.random.seed(RANDOM_STATE)
    RESULTADOS.mkdir(parents=True, exist_ok=True)
    MODELO.parent.mkdir(parents=True, exist_ok=True)
    pd.set_option("display.width", 220, "display.max_columns", 30)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    return Corrida()


def main() -> Corrida:
    c = preparar()
    for paso in PASOS:
        paso(c)
    return c


if __name__ == "__main__":
    main()
