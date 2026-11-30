"""APF3 · Grupo 6 · Innovación y Transformación Digital (UTP, 2026-2)
Solución de Machine Learning para la MiPYME: comerciantes del Mercado Unicachi.

Problema ML (regresión): «Para la directiva que organiza las compras del Mercado
Unicachi, el modelo predecirá la demanda consolidada semanal de cada producto
(paquetes) con el propósito de fijar la meta y el plazo del lote que alcanza el
descuento mayorista, medido mediante MAE, RMSE y R², con la meta de APF1 de un
error porcentual (MAPE) de 20 % o menos».

Cómo ejecutarlo (entorno limpio, desde la carpeta ml-service):
    pip install -r apf3/requirements.txt
    python apf3/APF3_TD_Grupo6_ML_Innovacion.py

Entradas (carpeta apf3/datos):
    dataset_transacciones.csv    exportado del MVP (PostgreSQL) con `npm run dataset`; columna origen
    precios_mayoristas_lima.csv  precios REALES del MIDAGRI-SISAP (descargar_precios.py)
    registros_reales_mipyme.csv  opcional: compras reales anotadas por un puesto (origen = real)
Salidas:
    apf3/resultados/             dataset de modelado, ficha de coherencia, métricas y gráficos (SVG)
    modelos/modelo_demanda_apf3.joblib   modelo final con su preprocesamiento

Todo es reproducible: RANDOM_STATE fijo, partición cronológica y sin datos del
conjunto de prueba en el preprocesamiento ni en la elección del modelo.
"""
from __future__ import annotations

import json
import math
import sys
from datetime import date, timedelta
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import GridSearchCV
from sklearn.neighbors import KNeighborsRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, PolynomialFeatures, StandardScaler
from sklearn.tree import DecisionTreeRegressor

RANDOM_STATE = 42
AQUI = Path(__file__).resolve().parent
DATOS = AQUI / "datos"
RESULTADOS = AQUI / "resultados"
MODELO = AQUI.parent / "modelos" / "modelo_demanda_apf3.joblib"
VERSION = "apf3-demanda-1.0"
PROPORCION_ENTRENAMIENTO = 0.70      # Contrato de Datos de APF2: 70 % entrenamiento, 30 % prueba
META_MAPE = 20.0                     # indicador de APF1: error del pronóstico de 20 % o menos
MIN_SEMANAS = 8                      # historial mínimo para calcular los rezagos

# Tramos de descuento del catálogo del MVP (database/02_seed_demo.sql): (cantidad mínima, % de descuento).
TRAMOS = {
    "PAP-CAN-50": [(10, 10), (25, 18), (50, 28)], "NAR-VAL-25": [(10, 12), (30, 30)], "CEB-ROJ-50": [(15, 15), (40, 27)],
    "ACE-VEG-12": [(20, 4), (60, 7)], "ARR-SUP-50": [(20, 6), (50, 12.5)], "AZU-RUB-50": [(20, 6), (40, 13)],
    "LEC-EVA-24": [(30, 8), (80, 14)],
}
ESTADOS_LOTE = {"ABIERTO", "CERRADO", "CONSOLIDADO", "OFERTA_ACEPTADA", "PAGADO", "EN_REPARTO", "ENTREGADO", "CANCELADO", "REAL"}

# La cooperativa suma puestos y la demanda crece: para que el modelo no tenga que «adivinar» niveles que nunca vio,
# se predice la variación respecto de lo habitual (log-cociente) y luego se vuelve a paquetes con media_4.
NUMERICAS = ["rel_1", "rel_2", "rel_3", "tendencia", "puestos_rel", "precio_rel", "var_precio",
             "dias_pago", "dias_pago_ant", "feriados", "navidad", "navidad_ant", "patrias", "verano", "sem_sen", "sem_cos"]
CATEGORICAS = ["id_producto"]
VARIABLES = NUMERICAS + CATEGORICAS
OBJETIVO = "demanda"                 # paquetes pedidos en la semana (lo que se reporta y se usa en el MVP)
OBJETIVO_REL = "variacion"           # log(1 + demanda) − log(1 + media_4): lo que aprende el modelo


# =====================================================================
# BLOQUE 1 · Carga de datos
# =====================================================================
def cargar() -> tuple[pd.DataFrame, pd.DataFrame]:
    """Transacciones del MVP (Contrato de Datos) y precios reales del MIDAGRI."""
    t = pd.read_csv(DATOS / "dataset_transacciones.csv", parse_dates=["semana", "fecha_registro"])
    reales = DATOS / "registros_reales_mipyme.csv"
    if reales.exists():
        r = pd.read_csv(reales, parse_dates=["fecha"])
        if len(r):  # compras reales anotadas por un puesto: mismo esquema, origen = real
            r["semana"] = r.fecha - pd.to_timedelta(r.fecha.dt.weekday, unit="D")
            catalogo = t.drop_duplicates("id_producto").set_index("id_producto")
            t = pd.concat([t, pd.DataFrame({
                "id_pedido": "R" + r.semana.dt.strftime("%G%V") + "-" + r.id_producto, "id_comerciante": "REAL-" + r.puesto.astype(str),
                "rubro": "ABARROTES", "regimen": "", "sector": "Real", "id_producto": r.id_producto,
                "producto": r.id_producto.map(catalogo.producto), "categoria": r.id_producto.map(catalogo.categoria),
                "cantidad_solicitada": r.cantidad_paquetes, "fecha_registro": r.fecha, "semana": r.semana, "estado_lote": "REAL",
                "lote_exitoso": np.nan, "estado_pago": "APROBADO", "precio_paquete": r.precio_paquete, "descuento_pct": 0.0,
                "origen": "real"})], ignore_index=True)
    p = pd.read_csv(DATOS / "precios_mayoristas_lima.csv", parse_dates=["fecha"])
    return t, p


# =====================================================================
# BLOQUE 2 · Coherencia de los datos (consigna 4.2)
# =====================================================================
def validar_coherencia(t: pd.DataFrame, p: pd.DataFrame) -> pd.DataFrame:
    """Reglas automáticas: cada fila dice qué se verificó, cuántas filas la incumplen y el resultado."""
    hoy = pd.Timestamp(date.today()) + pd.Timedelta(days=1)
    por_semana = t.groupby("semana").size()
    tres_semanas = int(por_semana.iloc[-4:-1].sum()) if len(por_semana) > 3 else int(por_semana.sum())
    gasto = (t[t.estado_pago == "APROBADO"].assign(mes=lambda x: x.semana.dt.to_period("M"), monto=lambda x: x.cantidad_solicitada * x.precio_paquete)
             .groupby(["id_comerciante", "mes"]).monto.sum())
    tope = gasto.index.get_level_values("id_comerciante").map(t.drop_duplicates("id_comerciante").set_index("id_comerciante").regimen).map({"NRUS1": 5000, "NRUS2": 8000})
    nrus = pd.Series(tope, index=gasto.index).dropna()
    dia = (t.fecha_registro.dt.normalize() - t.semana).dt.days
    reglas = [
        ("Rangos y unidades", "cantidad_solicitada es un entero mayor que 0", int(((t.cantidad_solicitada <= 0) | (t.cantidad_solicitada % 1 != 0)).sum())),
        ("Rangos y unidades", "precio_paquete mayor que 0", int((t.precio_paquete <= 0).sum())),
        ("Rangos y unidades", "descuento_pct entre 0 y 40", int((~t.descuento_pct.between(0, 40)).sum())),
        ("Rangos y unidades", "sin fechas futuras", int((t.fecha_registro > hoy).sum())),
        ("Rangos y unidades", "precio real del SISAP entre S/ 0.30 y S/ 20 por unidad", int((~p.precio_prom.between(0.3, 20)).sum())),
        ("Consistencia lógica y temporal", "origen es real o simulado", int((~t.origen.isin(["real", "simulado"])).sum())),
        ("Consistencia lógica y temporal", "estado_lote permitido", int((~t.estado_lote.isin(ESTADOS_LOTE)).sum())),
        ("Consistencia lógica y temporal", "el registro cae en la semana de su lote (0 a 7 días)", int((~dia.between(0, 7)).sum())),
        ("Consistencia lógica y temporal", "lote cancelado = sin descuento ni cobro", int(((t.estado_lote == "CANCELADO") & ((t.descuento_pct > 0) | (t.estado_pago == "APROBADO"))).sum())),
        ("Consistencia lógica y temporal", "un puesto pide una sola vez por lote y producto", int(t.duplicated(["id_pedido", "id_comerciante", "id_producto"]).sum())),
        ("Consistencia lógica y temporal", "sin valores nulos en los campos del Contrato de Datos", int(t[["id_pedido", "id_comerciante", "id_producto", "cantidad_solicitada", "fecha_registro", "estado_lote"]].isna().sum().sum())),
        ("Escala del negocio", f"registros en 3 semanas dentro de lo previsto en APF2 (150 a 300): {tres_semanas}", int(not 150 <= tres_semanas <= 300)),
        ("Escala del negocio", f"puestos distintos ≤ 60 (mercado piloto): {t.id_comerciante.nunique()}", int(t.id_comerciante.nunique() > 60)),
        ("Escala del negocio", f"compra mensual de los puestos del Nuevo RUS dentro de su tope (S/ 5,000 cat. 1; S/ 8,000 cat. 2): máximo S/ {gasto[nrus.index].max():,.0f}",
         int((gasto[nrus.index] > nrus).sum())),
        ("Escala del negocio", f"compra mensual por puesto ≤ S/ 15,000 (un puesto de mercado, no un mayorista): máximo S/ {gasto.max():,.0f}", int((gasto > 15000).sum())),
    ]
    ficha = pd.DataFrame(reglas, columns=["criterio", "regla", "incumplimientos"])
    ficha["resultado"] = np.where(ficha.incumplimientos == 0, "cumple", "REVISAR")
    return ficha


# =====================================================================
# BLOQUE 3 · Limpieza y agregación semanal
# =====================================================================
def limpiar(t: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Criterios explícitos: no se borra nada sin dejar constancia."""
    n0 = len(t)
    t = t.dropna(subset=["id_producto", "cantidad_solicitada", "semana"])
    t = t.drop_duplicates(["id_pedido", "id_comerciante", "id_producto"])
    t = t[t.cantidad_solicitada > 0].copy()
    # Atípicos: una cantidad muy por encima de lo normal del producto (Q3 + 3·IQR) se recorta a ese tope, no se elimina.
    q1, q3 = t.groupby("id_producto").cantidad_solicitada.transform(lambda s: s.quantile(.25)), t.groupby("id_producto").cantidad_solicitada.transform(lambda s: s.quantile(.75))
    tope = np.ceil(q3 + 3 * (q3 - q1)).clip(lower=1)
    atipicos = int((t.cantidad_solicitada > tope).sum())
    t["cantidad_solicitada"] = np.minimum(t.cantidad_solicitada, tope).astype(int)
    # La semana en curso está incompleta: se excluye para no confundir «aún no piden» con «no piden».
    en_curso = t.semana.max()
    t = t[t.semana < en_curso]
    return t, {"filas_iniciales": n0, "filas_finales": len(t), "atipicos_recortados": atipicos, "semana_en_curso_excluida": str(en_curso.date())}


def precio_semanal(p: pd.DataFrame) -> pd.DataFrame:
    """Promedio semanal (lunes) de lo publicado por el SISAP para cada producto."""
    p = p.assign(semana=p.fecha - pd.to_timedelta(p.fecha.dt.weekday, unit="D"))
    return p.groupby(["sku", "semana"], as_index=False).precio_prom.mean().rename(columns={"sku": "id_producto", "precio_prom": "precio"})


def agregar_semanal(t: pd.DataFrame, precios: pd.DataFrame) -> pd.DataFrame:
    """Unidad de observación: producto × semana. demanda = paquetes pedidos por todos los puestos."""
    s = t.groupby(["id_producto", "semana"]).agg(
        demanda=("cantidad_solicitada", "sum"), puestos=("id_comerciante", "nunique"),
        origen=("origen", lambda o: "real" if (o == "real").all() else "simulado" if (o == "simulado").all() else "mixto")).reset_index()
    filas = []
    for sku, g in s.groupby("id_producto"):
        # Desde la primera semana con pedidos; una semana sin pedidos cuenta como demanda 0.
        semanas = pd.date_range(g.semana.min(), s.semana.max(), freq="7D")
        g = g.set_index("semana").reindex(semanas).rename_axis("semana").reset_index()
        g["id_producto"] = sku
        g[["demanda", "puestos"]] = g[["demanda", "puestos"]].fillna(0).astype(int)
        g["origen"] = g.origen.fillna("simulado")
        filas.append(g)
    s = pd.concat(filas, ignore_index=True)
    # Precio real: si una semana no tiene cotización, vale la última publicada.
    cuadricula = pd.MultiIndex.from_product([precios.id_producto.unique(), pd.date_range(precios.semana.min(), max(precios.semana.max(), s.semana.max()), freq="7D")],
                                            names=["id_producto", "semana"])
    pr = precios.set_index(["id_producto", "semana"]).reindex(cuadricula).groupby(level=0).ffill().reset_index()
    return s.merge(pr, on=["id_producto", "semana"], how="left").sort_values(["id_producto", "semana"]).reset_index(drop=True)


# =====================================================================
# BLOQUE 4 · Variables (ingeniería de características)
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
        "dias_pago": sum(d.day == 15 or (d + timedelta(days=1)).day == 1 for d in dias),   # quincena y fin de mes
        "feriados": sum(d in feriados for d in dias),
        "navidad": int(any(d.month == 12 and d.day >= 8 for d in dias)),                   # campaña navideña
        "patrias": int(any(d.month == 7 and d.day == 28 for d in dias)),
        "verano": int(semana.month in (1, 2, 3)),
        "sem_sen": math.sin(2 * math.pi * n / 52), "sem_cos": math.cos(2 * math.pi * n / 52),
    }


def construir_variables(semanal: pd.DataFrame) -> pd.DataFrame:
    """Variables de cada producto-semana usando SOLO información anterior a esa semana (sin fuga).

    Variables derivadas justificadas por el negocio:
      precio_rel  precio real de la semana pasada / promedio real de las 8 semanas previas: el comerciante
                  compra menos cuando el producto «está caro» respecto de lo habitual.
      tendencia   log(media de 4 semanas / media de 8 semanas): capta que la cooperativa suma puestos.
      rel_k       pedido de hace k semanas respecto de la media de 4 semanas (si la semana pasada fue alta o baja).
    """
    partes = []
    for _, g in semanal.sort_values("semana").groupby("id_producto"):
        g = g.copy()
        d, pu, pr = g.demanda.astype(float), g.puestos.astype(float), g.precio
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
        partes.append(g)
    v = pd.concat(partes, ignore_index=True)
    cal = pd.DataFrame([calendario(s) for s in v.semana], index=v.index)
    ant = pd.DataFrame([calendario(s - pd.Timedelta(days=7)) for s in v.semana], index=v.index)   # qué pasó la semana previa
    return pd.concat([v, cal, ant[["dias_pago", "navidad"]].add_suffix("_ant")], axis=1)


# =====================================================================
# BLOQUE 5 · Gráficos (SVG sin dependencias, para pegar en el informe)
# =====================================================================
COLORES = ["#2a9d8f", "#e76f51", "#264653", "#e9c46a", "#f4a261", "#8ab17d", "#6d597a"]


def _marco(titulo, xlab, ylab, xmin, xmax, ymin, ymax, ancho=760, alto=380, fmt_x=None):
    iz, de, ar, ab = 62, 150, 44, 48
    sx = lambda x: iz + (x - xmin) / ((xmax - xmin) or 1) * (ancho - iz - de)
    sy = lambda y: alto - ab - (y - ymin) / ((ymax - ymin) or 1) * (alto - ar - ab)
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {ancho} {alto}" font-family="Arial, sans-serif" font-size="12">',
         f'<rect width="{ancho}" height="{alto}" fill="#ffffff"/>',
         f'<text x="{iz}" y="24" font-size="15" font-weight="bold" fill="#264653">{titulo}</text>']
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


def grafico_lineas(ruta, titulo, series: dict, xlab, ylab, fechas=True, punteadas=()):
    xs = np.concatenate([np.asarray(x, dtype=float) for x, _ in series.values()])
    ys = np.concatenate([np.asarray(y, dtype=float) for _, y in series.values()])
    fmt = (lambda v: pd.Timestamp(v).strftime("%b %Y")) if fechas else None
    o, sx, sy, xl = _marco(titulo, xlab, ylab, xs.min(), xs.max(), 0, np.nanmax(ys) * 1.08, fmt_x=fmt)
    for i, (nombre, (x, y)) in enumerate(series.items()):
        pts = " ".join(f"{sx(a):.1f},{sy(b):.1f}" for a, b in zip(np.asarray(x, dtype=float), y) if not np.isnan(b))
        raya = ' stroke-dasharray="5 4"' if nombre in punteadas else ""
        o.append(f'<polyline points="{pts}" fill="none" stroke="{COLORES[i % 7]}" stroke-width="2"{raya}/>')
        o.append(f'<rect x="{xl}" y="{52 + i * 20}" width="12" height="12" fill="{COLORES[i % 7]}"/><text x="{xl + 18}" y="{63 + i * 20}" fill="#333">{nombre}</text>')
    Path(ruta).write_text("\n".join(o + ["</svg>"]), encoding="utf-8")


def grafico_dispersion(ruta, titulo, grupos: dict, xlab, ylab, diagonal=False, recta=None):
    xs = np.concatenate([np.asarray(x, dtype=float) for x, _ in grupos.values()])
    ys = np.concatenate([np.asarray(y, dtype=float) for _, y in grupos.values()])
    lo, hi = (min(xs.min(), ys.min()), max(xs.max(), ys.max())) if diagonal else (None, None)
    o, sx, sy, xl = _marco(titulo, xlab, ylab, lo if diagonal else xs.min(), hi if diagonal else xs.max(), lo if diagonal else ys.min(), hi if diagonal else ys.max())
    for i, (nombre, (x, y)) in enumerate(grupos.items()):
        o += [f'<circle cx="{sx(a):.1f}" cy="{sy(b):.1f}" r="3" fill="{COLORES[i % 7]}" fill-opacity="0.55"/>' for a, b in zip(x, y)]
        o.append(f'<circle cx="{xl + 6}" cy="{58 + i * 20}" r="5" fill="{COLORES[i % 7]}"/><text x="{xl + 18}" y="{63 + i * 20}" fill="#333">{nombre}</text>')
    if diagonal:
        o.append(f'<line x1="{sx(lo):.1f}" y1="{sy(lo):.1f}" x2="{sx(hi):.1f}" y2="{sy(hi):.1f}" stroke="#264653" stroke-dasharray="5 4"/>')
    if recta:  # (pendiente, intercepto)
        a, b = xs.min(), xs.max()
        o.append(f'<line x1="{sx(a):.1f}" y1="{sy(recta[0] * a + recta[1]):.1f}" x2="{sx(b):.1f}" y2="{sy(recta[0] * b + recta[1]):.1f}" stroke="#264653" stroke-width="2"/>')
    Path(ruta).write_text("\n".join(o + ["</svg>"]), encoding="utf-8")


def grafico_barras(ruta, titulo, etiquetas, valores, ylab, fmt="{:,.1f}", base=0.0):
    ancho, alto, iz, ab, ar = 760, 380, 62, 70, 44
    vmax = max(valores) * 1.12
    sy = lambda y: alto - ab - (y - base) / ((vmax - base) or 1) * (alto - ar - ab)
    paso = (ancho - iz - 30) / len(valores)
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {ancho} {alto}" font-family="Arial, sans-serif" font-size="12">',
         f'<rect width="{ancho}" height="{alto}" fill="#ffffff"/>', f'<text x="{iz}" y="24" font-size="15" font-weight="bold" fill="#264653">{titulo}</text>',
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
# BLOQUE 6 · Métricas y validación temporal
# =====================================================================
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


def a_paquetes(media_4, variacion) -> np.ndarray:
    """Devuelve la predicción a paquetes: media_4 corregida por la variación que estimó el modelo."""
    return np.maximum(np.expm1(np.log1p(np.asarray(media_4, dtype=float)) + np.asarray(variacion, dtype=float)), 0)


def mae_paquetes(modelo, X, y) -> float:
    """Puntaje para elegir hiperparámetros: MAE en paquetes (negativo, porque scikit-learn maximiza)."""
    m4 = DATOS_MODELO.loc[X.index, "media_4"]
    return -mean_absolute_error(a_paquetes(m4, y), a_paquetes(m4, modelo.predict(X)))


def tramo(sku: str, cantidad: float) -> float:
    """Descuento (%) que habilita esa cantidad según los tramos del mayorista."""
    return max([p for minimo, p in TRAMOS.get(sku, []) if cantidad >= minimo], default=0.0)


def preprocesador() -> ColumnTransformer:
    """Imputación y escalado de las numéricas y one-hot del producto. Se ajusta solo con entrenamiento (va dentro del Pipeline)."""
    return ColumnTransformer([
        ("num", Pipeline([("imputar", SimpleImputer(strategy="median")), ("escalar", StandardScaler())]), NUMERICAS),
        ("cat", OneHotEncoder(handle_unknown="ignore"), CATEGORICAS)])


def candidatos() -> dict:
    """Modelos de la Unidad 3 (regresión) con su espacio de búsqueda declarado."""
    pre = lambda: ("pre", preprocesador())
    return {
        "Regresión lineal regularizada (Ridge)": (
            Pipeline([pre(), ("modelo", Ridge())]),
            {"modelo__alpha": [0.1, 1, 10, 30, 100]}),
        "Regresión polinómica grado 2 (Ridge)": (
            Pipeline([pre(), ("poli", PolynomialFeatures(degree=2, include_bias=False)), ("modelo", Ridge())]),
            {"modelo__alpha": [10, 30, 100, 300, 1000]}),
        "KNN": (
            Pipeline([pre(), ("modelo", KNeighborsRegressor())]),
            {"modelo__n_neighbors": [10, 20, 35, 50]}),
        "Árbol de decisión": (
            Pipeline([pre(), ("modelo", DecisionTreeRegressor(random_state=RANDOM_STATE))]),
            {"modelo__max_depth": [2, 3, 4, 6], "modelo__min_samples_leaf": [10, 20, 40]}),
        "Boosting (Gradient Boosting)": (
            Pipeline([pre(), ("modelo", GradientBoostingRegressor(random_state=RANDOM_STATE, subsample=0.8))]),
            {"modelo__n_estimators": [100, 200, 400], "modelo__learning_rate": [0.02, 0.05],
             "modelo__max_depth": [2, 3], "modelo__min_samples_leaf": [10, 25]}),
    }


# =====================================================================
# BLOQUE 7 · Predicción con el modelo exportado (lo usa también el servicio del MVP)
# =====================================================================
def filas_para_predecir(historial: pd.DataFrame, precios: pd.DataFrame, semana_objetivo: pd.Timestamp) -> pd.DataFrame:
    """Arma el registro nuevo de cada producto para `semana_objetivo` con lo que el MVP ya capturó.

    historial: id_producto, semana, demanda, puestos (semanas completas)
    precios:   id_producto, semana, precio (promedio semanal real del SISAP)
    """
    base = historial[historial.semana < semana_objetivo].copy()
    nuevos = pd.DataFrame({"id_producto": base.id_producto.unique(), "semana": semana_objetivo, "demanda": 0, "puestos": 0})
    semanal = pd.concat([base, nuevos], ignore_index=True)
    partes = []
    for sku, g in semanal.groupby("id_producto"):  # semanas sin pedidos = 0, para que los rezagos sean semanas consecutivas
        g = g.set_index("semana").reindex(pd.date_range(g.semana.min(), semana_objetivo, freq="7D")).rename_axis("semana").reset_index()
        g["id_producto"] = sku
        g[["demanda", "puestos"]] = g[["demanda", "puestos"]].fillna(0)
        partes.append(g)
    semanal = pd.concat(partes, ignore_index=True)
    cuadricula = pd.MultiIndex.from_product([precios.id_producto.unique(), pd.date_range(precios.semana.min(), semana_objetivo, freq="7D")], names=["id_producto", "semana"])
    pr = precios.set_index(["id_producto", "semana"]).reindex(cuadricula).groupby(level=0).ffill().reset_index()
    v = construir_variables(semanal.merge(pr, on=["id_producto", "semana"], how="left"))
    v = v[(v.semana == semana_objetivo) & v.media_8.notna()]
    return v.reset_index(drop=True)


def predecir(artefacto: dict, filas: pd.DataFrame) -> list[dict]:
    """Salida del contrato de integración: cantidad estimada, rango y tramo de descuento esperado."""
    if filas.empty:
        return []
    pred = a_paquetes(filas.media_4, artefacto["pipeline"].predict(filas[artefacto["variables"]]))
    error = artefacto["metricas"]["WAPE_%"] / 100
    return [{"id_producto": sku, "semana": str(pd.Timestamp(sem).date()), "cantidad_estimada": int(round(p)),
             "rango": [int(math.floor(p * (1 - error))), int(math.ceil(p * (1 + error)))],
             "descuento_esperado_pct": tramo(sku, p), "promedio_4_semanas": round(float(m4), 1)}
            for sku, sem, p, m4 in zip(filas.id_producto, filas.semana, pred, filas.media_4)]


# =====================================================================
# PROGRAMA PRINCIPAL
# =====================================================================
DATOS_MODELO = pd.DataFrame()   # lo llena main(): el puntaje en paquetes necesita media_4 de cada fila


def main() -> None:
    global DATOS_MODELO
    np.random.seed(RANDOM_STATE)
    RESULTADOS.mkdir(parents=True, exist_ok=True)
    MODELO.parent.mkdir(parents=True, exist_ok=True)
    pd.set_option("display.width", 200, "display.max_columns", 30)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    titulo = lambda s: print(f"\n{'=' * 78}\n{s}\n{'=' * 78}")

    # ---------- 1. Carga ----------------------------------------------------
    titulo("1. CARGA DE DATOS")
    t, p = cargar()
    print(f"Transacciones del MVP: {len(t):,} filas, {t.id_comerciante.nunique()} puestos, {t.id_producto.nunique()} productos, "
          f"del {t.semana.min().date()} al {t.semana.max().date()}")
    print("Origen de las transacciones:", t.origen.value_counts().to_dict())
    print(f"Precios mayoristas REALES (MIDAGRI-SISAP): {len(p):,} cotizaciones diarias, del {p.fecha.min().date()} al {p.fecha.max().date()}")

    # ---------- 2. Coherencia ----------------------------------------------
    titulo("2. COHERENCIA DE LOS DATOS (consigna 4.2)")
    ficha = validar_coherencia(t, p)
    print(ficha.to_string(index=False))
    ficha.to_csv(RESULTADOS / "ficha_coherencia.csv", index=False)
    assert (ficha.resultado == "cumple").all(), "Hay reglas de coherencia incumplidas: revisa el dataset antes de modelar."
    reales = t[t.origen == "real"]
    if len(reales):
        comp = t.groupby(["origen", "id_producto"]).cantidad_solicitada.agg(["count", "median", "mean"]).round(2).unstack(0)
        print("\nMezcla real + simulado: paquetes por registro según origen\n", comp.to_string())
        comp.to_csv(RESULTADOS / "comparacion_por_origen.csv")
    else:
        print("\nMezcla real + simulado: el MVP aún no tiene transacciones reales (0 filas con origen = real). "
              "Lo real del dataset son los precios del SISAP; las transacciones son simuladas y están rotuladas.")

    # ---------- 3. Limpieza y agregación -----------------------------------
    titulo("3. LIMPIEZA Y UNIDAD DE OBSERVACIÓN (producto × semana)")
    t, resumen_limpieza = limpiar(t)
    print(resumen_limpieza)
    precios = precio_semanal(p)
    semanal = agregar_semanal(t, precios)
    datos = construir_variables(semanal)
    datos = datos[datos.media_8.notna() & datos.precio_rel.notna()].reset_index(drop=True)   # se necesitan 8 semanas previas
    DATOS_MODELO = datos
    datos.to_csv(RESULTADOS / "dataset_modelo.csv", index=False)
    print(f"Dataset de modelado: {len(datos)} filas (producto × semana), {datos.semana.nunique()} semanas, variable objetivo «{OBJETIVO}» en paquetes")
    print("Filas por origen:", datos.origen.value_counts().to_dict(), "| nulos en las variables:", int(datos[VARIABLES].isna().sum().sum()))

    # ---------- 4. EDA ------------------------------------------------------
    titulo("4. ANÁLISIS EXPLORATORIO")
    print(datos.groupby("id_producto")[OBJETIVO].describe().round(1).to_string())
    total = datos.groupby("semana")[OBJETIVO].sum()
    por_producto = {sku: (g.semana.astype("int64"), g[OBJETIVO].rolling(4, min_periods=1).mean()) for sku, g in datos.groupby("id_producto")}
    grafico_lineas(RESULTADOS / "fig1_demanda_semanal.svg", "Demanda semanal por producto (media móvil de 4 semanas)", por_producto, "Semana", "Paquetes pedidos")
    print(f"\nFigura 1 (fig1_demanda_semanal.svg). Conclusión: la demanda crece con los puestos asociados "
          f"(de {total.iloc[:8].mean():.0f} a {total.iloc[-8:].mean():.0f} paquetes por semana), así que la partición debe ser cronológica "
          "y el modelo necesita rezagos y una variable de tendencia.")

    indice = datos[OBJETIVO] / datos.media_8.replace(0, np.nan)     # demanda respecto de lo habitual del producto
    frescos = datos.id_producto.isin(["PAP-CAN-50", "CEB-ROJ-50", "NAR-VAL-25"]) & indice.notna()
    x, y = datos.precio_rel[frescos].to_numpy(), indice[frescos].to_numpy()
    pendiente, intercepto = np.polyfit(x, y, 1)
    corr = float(np.corrcoef(x, y)[0, 1])
    grafico_dispersion(RESULTADOS / "fig2_precio_vs_demanda.svg", "Precio real (MIDAGRI) y demanda: papa, cebolla y naranja",
                       {sku: (datos.precio_rel[(datos.id_producto == sku) & indice.notna()], indice[(datos.id_producto == sku) & indice.notna()])
                        for sku in ["PAP-CAN-50", "CEB-ROJ-50", "NAR-VAL-25"]},
                       "Precio de la semana anterior / promedio de 8 semanas", "Demanda / promedio de 8 semanas", recta=(pendiente, intercepto))
    print(f"Figura 2 (fig2_precio_vs_demanda.svg). Relación 1: cuando el precio real sube 10 % sobre lo habitual, la demanda baja "
          f"{-pendiente * 10:.1f} % (correlación {corr:.2f}). Implicancia: precio_rel entra como variable del modelo.")

    tipo = np.select([datos.navidad == 1, datos.dias_pago >= 1], ["Campaña\nnavideña", "Semana de pago\n(quincena o fin de mes)"], "Semana\nnormal")
    abarrotes = datos.id_producto.isin(["ARR-SUP-50", "AZU-RUB-50", "ACE-VEG-12", "LEC-EVA-24"]) & indice.notna()
    por_tipo = (indice[abarrotes].groupby(tipo[abarrotes.to_numpy()]).mean() * 100).reindex(["Semana\nnormal", "Semana de pago\n(quincena o fin de mes)", "Campaña\nnavideña"])
    grafico_barras(RESULTADOS / "fig3_calendario.svg", "Abarrotes: demanda según el tipo de semana (100 = lo habitual)", por_tipo.index, por_tipo.to_numpy(), "Índice de demanda", fmt="{:,.0f}")
    print(f"Figura 3 (fig3_calendario.svg). Relación 2: en abarrotes la demanda es {por_tipo.iloc[1] - por_tipo.iloc[0]:+.0f} puntos en semanas de pago "
          f"y {por_tipo.iloc[2] - por_tipo.iloc[0]:+.0f} en la campaña navideña. Implicancia: las variables de calendario se conocen por adelantado y entran al modelo.")

    reales_s = precios[precios.semana >= datos.semana.min()]
    grafico_lineas(RESULTADOS / "fig4_precios_reales.svg", "Precio mayorista real en Lima (MIDAGRI-SISAP), S/ por kg, litro o lata",
                   {sku: (g.semana.astype("int64"), g.precio) for sku, g in reales_s.groupby("id_producto")}, "Semana", "S/ por unidad cotizada")
    print("Figura 4 (fig4_precios_reales.svg). Los precios reales de papa y cebolla varían mucho más que los de abarrotes: "
          "por eso el efecto del precio se nota sobre todo en los productos frescos.")

    # ---------- 5. Partición cronológica -----------------------------------
    titulo("5. PARTICIÓN TRAIN/TEST Y PREVENCIÓN DE FUGA")
    semanas = np.sort(datos.semana.unique())
    corte = semanas[int(len(semanas) * PROPORCION_ENTRENAMIENTO)]
    train, test = datos[datos.semana < corte], datos[datos.semana >= corte]
    print(f"Serie temporal → partición cronológica {PROPORCION_ENTRENAMIENTO:.0%}/{1 - PROPORCION_ENTRENAMIENTO:.0%} por semanas (sin barajar).")
    print(f"Entrenamiento: {len(train)} filas, {train.semana.min().date()} a {train.semana.max().date()} | "
          f"Prueba: {len(test)} filas, {test.semana.min().date()} a {test.semana.max().date()}")
    print("Fuga evitada: (1) toda variable usa solo semanas anteriores (rezagos y precio de la semana pasada); (2) imputación, escalado y "
          "one-hot se ajustan dentro del Pipeline, solo con entrenamiento; (3) no entran al modelo la demanda de la misma semana, el "
          "descuento, el estado del lote ni los pagos, porque se conocen después.")
    X_tr, r_tr, X_te, y_te = train[VARIABLES], train[OBJETIVO_REL], test[VARIABLES], test[OBJETIVO]
    y_tr = train[OBJETIVO]
    cv = list(cortes_temporales(train.semana))
    print(f"Objetivo de entrenamiento: «{OBJETIVO_REL}» = log(1 + demanda) − log(1 + media_4). Las métricas se reportan en paquetes.")

    # ---------- 6. Línea base ----------------------------------------------
    titulo("6. LÍNEA BASE")
    bases = {"Línea base: pronóstico ingenuo (semana anterior)": "rezago_1", "Línea base: promedio de 4 semanas (regla actual del MVP)": "media_4"}
    filas = []
    for nombre, col in bases.items():
        m_cv = np.mean([mean_absolute_error(y_tr.iloc[va], train[col].iloc[va]) for _, va in cv])
        filas.append({"modelo": nombre, "MAE_train": mean_absolute_error(y_tr, train[col]), "MAE_validación": m_cv, "hiperparámetros": "—", "_col": col})
        print(f"{nombre}: MAE de validación {m_cv:.2f} paquetes")

    # ---------- 7. Modelos y ajuste de hiperparámetros ----------------------
    titulo("7. MODELOS DE LA UNIDAD 3 Y AJUSTE (validación cruzada cronológica, solo con entrenamiento)")
    ajustados = {}
    for nombre, (pipeline, grilla) in candidatos().items():
        g = GridSearchCV(pipeline, grilla, cv=cv, scoring=mae_paquetes, n_jobs=1, refit=True, return_train_score=True)
        g.fit(X_tr, r_tr)
        ajustados[nombre] = g.best_estimator_
        i = g.best_index_
        filas.append({"modelo": nombre, "MAE_train": -g.cv_results_["mean_train_score"][i], "MAE_validación": -g.best_score_,
                      "hiperparámetros": ", ".join(f"{k.split('__')[-1]}={v}" for k, v in g.best_params_.items())})
        print(f"{nombre}: MAE validación {-g.best_score_:.2f} (entrenamiento {-g.cv_results_['mean_train_score'][i]:.2f}) con {g.best_params_}")
    comparacion = pd.DataFrame(filas)
    comparacion["brecha_%"] = ((comparacion.MAE_validación / comparacion.MAE_train - 1) * 100).round(0)   # validación vs. entrenamiento

    # ---------- 8. Selección (sin mirar el conjunto de prueba) ---------------
    titulo("8. SELECCIÓN DEL MODELO")
    entrenables = comparacion[comparacion.modelo.isin(ajustados)]
    elegido = entrenables.sort_values("MAE_validación").iloc[0].modelo
    print(comparacion.drop(columns="_col").round(2).to_string(index=False))
    print(f"\nModelo seleccionado: {elegido}. Criterio: menor MAE en la validación cruzada cronológica del entrenamiento; "
          "el conjunto de prueba no intervino. Control de sobreajuste: regularización (alpha), profundidad máxima, hojas mínimas, "
          "número de vecinos y submuestreo; la columna brecha_% compara validación con entrenamiento.")
    mejor_base = comparacion[~comparacion.modelo.isin(ajustados)].MAE_validación.min()
    print(f"Frente a la mejor línea base en validación ({mejor_base:.2f}), el modelo elegido tiene {entrenables.MAE_validación.min():.2f}.")

    # ---------- 9. Evaluación final en el conjunto de prueba (una sola vez) --
    titulo("9. EVALUACIÓN EN EL CONJUNTO DE PRUEBA")
    final = ajustados[elegido]
    pred = a_paquetes(test.media_4, final.predict(X_te))
    tabla = [{"modelo": n, **metricas(y_te, test[c])} for n, c in bases.items()]
    tabla += [{"modelo": n + (" ← seleccionado" if n == elegido else ""), **metricas(y_te, a_paquetes(test.media_4, m.predict(X_te)))} for n, m in ajustados.items()]
    tabla = pd.DataFrame(tabla)
    print(tabla.round(2).to_string(index=False))
    tabla.to_csv(RESULTADOS / "metricas_prueba.csv", index=False)
    comparacion.drop(columns="_col").to_csv(RESULTADOS / "comparacion_validacion.csv", index=False)
    m_final, m_ing, m_p4 = metricas(y_te, pred), metricas(y_te, test.rezago_1), metricas(y_te, test.media_4)
    print(f"\nFrente al pronóstico ingenuo el MAE baja {100 * (1 - m_final['MAE'] / m_ing['MAE']):.0f} % y frente al promedio de 4 semanas, "
          f"{100 * (1 - m_final['MAE'] / m_p4['MAE']):.0f} %. MAPE {m_final['MAPE_%']:.1f} % (meta de APF1: ≤ {META_MAPE:.0f} %): "
          f"{'se cumple' if m_final['MAPE_%'] <= META_MAPE else 'aún no se cumple'}.")
    assert m_final["R2"] < 0.98, "R² casi perfecto: revisar fuga de datos o simulación demasiado simple."
    por_sku = test.assign(pred=pred).groupby("id_producto").apply(lambda g: pd.Series(metricas(g[OBJETIVO], g.pred)), include_groups=False).round(2)
    print("\nPor producto:\n", por_sku.to_string())
    por_sku.to_csv(RESULTADOS / "metricas_por_producto.csv")

    # ---------- 10. Análisis de errores -------------------------------------
    titulo("10. ANÁLISIS DE ERRORES")
    res = test.assign(pred=pred.round(1), error=(pred - y_te).round(1))
    grafico_dispersion(RESULTADOS / "fig5_predicho_vs_real.svg", f"Predicho vs. real en prueba ({elegido})",
                       {sku: (g[OBJETIVO], g.pred) for sku, g in res.groupby("id_producto")}, "Demanda real (paquetes)", "Demanda predicha (paquetes)", diagonal=True)
    grafico_dispersion(RESULTADOS / "fig6_residuos.svg", "Residuos en prueba (predicho − real)",
                       {sku: (g.pred, g.error) for sku, g in res.groupby("id_producto")}, "Demanda predicha (paquetes)", "Error (paquetes)", recta=(0, 0))
    peores = res.reindex(res.error.abs().sort_values(ascending=False).index).head(3)
    for _, f in peores.iterrows():
        causas = [c for c, ok in [("semana con feriado", f.feriados > 0), ("campaña navideña", f.navidad == 1), ("semana de pago", f.dias_pago > 0),
                                  (f"precio {(f.precio_rel - 1) * 100:+.0f} % respecto de lo habitual", abs(f.precio_rel - 1) > 0.15),
                                  ("cambio brusco frente a la semana previa", abs(f.rezago_1 - f.media_4) > 0.4 * max(f.media_4, 1))] if ok]
        print(f"  {f.id_producto} semana {f.semana.date()}: real {f[OBJETIVO]:.0f}, predicho {f.pred:.0f} (error {f.error:+.0f}). "
              f"Hipótesis: {'; '.join(causas) if causas else 'variación propia de pocos puestos pidiendo a la vez (ruido no explicable con las variables)'}.")
    res.to_csv(RESULTADOS / "predicciones_prueba.csv", index=False)
    print("Figuras 5 y 6: fig5_predicho_vs_real.svg y fig6_residuos.svg.")

    # ---------- 11. Interpretación de negocio -------------------------------
    titulo("11. INTERPRETACIÓN PARA LA MIPYME")
    imp = permutation_importance(final, X_te, test[OBJETIVO_REL], scoring=mae_paquetes, n_repeats=15, random_state=RANDOM_STATE)
    importancia = pd.Series(imp.importances_mean, index=VARIABLES).sort_values(ascending=False)
    print("Importancia por permutación (cuánto empeora el MAE, en paquetes, si se desordena la variable):")
    print(importancia.head(8).round(2).to_string())
    importancia.round(4).to_csv(RESULTADOS / "importancia_variables.csv", header=["aumento_MAE"])
    grafico_barras(RESULTADOS / "fig7_importancia.svg", "Variables que más pesan en la predicción", [i.replace("_", "\n") for i in importancia.head(7).index],
                   importancia.head(7).to_numpy(), "Aumento del MAE (paquetes)", fmt="{:,.2f}")
    acierto = lambda estimado: float(np.mean([tramo(s, e) == tramo(s, r) for s, e, r in zip(test.id_producto, estimado, y_te)]) * 100)
    a_modelo, a_ing = acierto(pred), acierto(test.rezago_1)
    precio_paquete = t.groupby("id_producto").precio_paquete.median()
    soles = float((np.abs(pred - y_te) * test.id_producto.map(precio_paquete)).mean())
    soles_ing = float((np.abs(test.rezago_1 - y_te) * test.id_producto.map(precio_paquete)).mean())
    print(f"\nPara la directiva: el modelo se equivoca en promedio {m_final['MAE']:.1f} paquetes por producto y semana "
          f"(S/ {soles:,.0f} de mercadería); con «lo mismo que la semana pasada» el error es {m_ing['MAE']:.1f} paquetes (S/ {soles_ing:,.0f}).")
    print(f"Acierta el tramo de descuento que se alcanzará en {a_modelo:.0f} % de los lotes de prueba (pronóstico ingenuo: {a_ing:.0f} %). "
          "Sirve para fijar la meta del lote y decidir si conviene juntar dos sectores o ampliar el plazo.")
    print("Qué puede hacer: estimar cuántos paquetes pedirá el mercado la próxima semana por producto y con qué margen de error. "
          "Qué no puede hacer: adivinar cambios que no están en los datos (un puesto nuevo grande, una promoción del mayorista) "
          "ni reemplazar la decisión de la directiva.")
    print("Límite declarado: las transacciones son simuladas (calibradas con precios reales); los resultados son indicativos "
          "y deben validarse con las compras reales que capture el MVP.")

    # ---------- 12. Modelo exportado ----------------------------------------
    titulo("12. MODELO EXPORTADO Y PREDICCIÓN DE UN REGISTRO NUEVO")
    completo = sklearn.base.clone(final).fit(datos[VARIABLES], datos[OBJETIVO_REL])   # mismos hiperparámetros, con todo el historial
    artefacto = {"pipeline": completo, "variables": VARIABLES, "version": VERSION, "modelo": elegido, "random_state": RANDOM_STATE,
                 "objetivo": "log(1 + demanda) − log(1 + media_4); demanda = expm1(log1p(media_4) + predicción)",
                 "entrenado_hasta": str(datos.semana.max().date()), "filas": len(datos), "sklearn": sklearn.__version__,
                 "metricas": {k: round(v, 4) for k, v in m_final.items()},
                 "linea_base": {"ingenuo_MAE": round(m_ing["MAE"], 4), "promedio_4_MAE": round(m_p4["MAE"], 4)}}
    joblib.dump(artefacto, MODELO)
    print(f"Modelo guardado en {MODELO.relative_to(AQUI.parent)} ({MODELO.stat().st_size / 1024:.0f} KB): Pipeline con preprocesamiento + {elegido}.")

    cargado = joblib.load(MODELO)                                    # como lo carga el servicio del MVP
    siguiente = semanal.semana.max() + pd.Timedelta(days=7)
    registro = filas_para_predecir(semanal[["id_producto", "semana", "demanda", "puestos"]], precios, siguiente)
    salida = predecir(cargado, registro)
    ejemplo = {"entrada": json.loads(registro[["id_producto", "semana"] + NUMERICAS].head(1).assign(semana=lambda d: d.semana.dt.strftime("%Y-%m-%d")).round(3).to_json(orient="records"))[0],
               "salida": salida[0], "modelo": cargado["version"]}
    ejemplo["entrada"]["media_4"] = round(float(registro.media_4.iloc[0]), 2)
    (RESULTADOS / "prediccion_ejemplo.json").write_text(json.dumps(ejemplo, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Predicción para la semana del {siguiente.date()} (registro nuevo, fuera del dataset):")
    print(pd.DataFrame(salida).to_string(index=False))

    resumen = {"version": VERSION, "modelo": elegido, "filas": len(datos), "semanas": int(datos.semana.nunique()), "train": len(train), "test": len(test),
               "corte_prueba": str(pd.Timestamp(corte).date()), "metricas_prueba": artefacto["metricas"], "linea_base": artefacto["linea_base"],
               "acierto_tramo_%": round(a_modelo, 1), "acierto_tramo_ingenuo_%": round(a_ing, 1), "meta_MAPE_%": META_MAPE,
               "registros_reales": int((t.origen == "real").sum()), "registros_simulados": int((t.origen == "simulado").sum()),
               "cotizaciones_reales": len(p), "limpieza": resumen_limpieza}
    (RESULTADOS / "resumen.json").write_text(json.dumps(resumen, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nListo. Resultados en {RESULTADOS.relative_to(AQUI.parent)}.")


if __name__ == "__main__":
    main()
