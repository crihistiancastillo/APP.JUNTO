"""Servicio de ML de Junto (Python + FastAPI + scikit-learn).

Solo lo consume la API de Node.js (red interna), protegido con una clave
compartida en la cabecera X-Internal-Key. La API envía en cada pedido el
historial de compras y ventas, así que el servicio no necesita la base.
"""
from __future__ import annotations

import hmac
import logging
import os
from datetime import datetime
from threading import Lock

import pandas as pd

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from . import data, demanda_proy
from .clustering import PedidoEntrada, agrupar
from .demand import MODEL_VERSION, DemandModel
from .pricing import PRICE_MODEL_VERSION, PriceModel
from .series import MONTOS_MODEL_VERSION, predecir_series, proyectar_montos

logging.basicConfig(level=logging.INFO)
CLAVE_DESARROLLO = "dev-internal-key"


def clave_interna(entorno: dict[str, str] | os._Environ = os.environ) -> str:
    """La clave compartida con la API. En producción no se acepta la de desarrollo (es pública)."""
    clave = entorno.get("ML_INTERNAL_KEY", "")
    produccion = entorno.get("ENV", "").lower() == "production" or bool(entorno.get("RENDER"))
    if produccion and (not clave or clave == CLAVE_DESARROLLO or len(clave) < 16):
        raise RuntimeError("Define ML_INTERNAL_KEY (16 caracteres o más, la misma que en la API).")
    return clave or CLAVE_DESARROLLO


INTERNAL_KEY = clave_interna()
# Tope de filas por pedido: la API envía historiales de algunas decenas de miles de filas;
# un cuerpo mucho mayor solo serviría para agotar la memoria del servicio.
MAX_FILAS = 200_000

app = FastAPI(title="Junto ML", version="1.0.0")
_model: DemandModel | None = None
_price_model: PriceModel | None = None
_lock = Lock()


def require_key(x_internal_key: str = Header(default="")) -> None:
    # Comparación en tiempo constante: no revela cuántos caracteres de la clave acertó.
    if not hmac.compare_digest(x_internal_key.encode(), INTERNAL_KEY.encode()):
        raise HTTPException(status_code=401, detail="Clave interna inválida")


def get_model() -> DemandModel:
    global _model
    with _lock:
        if _model is None:
            _model = DemandModel().fit(data.load_history())
        return _model


def get_price_model() -> PriceModel:
    global _price_model
    with _lock:
        if _price_model is None:
            _price_model = PriceModel().fit_con_ventas_reales(None)
        return _price_model


# ---------- Esquemas ------------------------------------------------------
class ProductoPrecioIn(BaseModel):
    producto_id: str
    categoria: str


class VentaPrecioIn(BaseModel):
    categoria: str
    producto_id: str = "producto"
    semana: int = Field(ge=0, le=53)
    precio_sobre_costo: float = Field(gt=0)
    unidades: float = Field(gt=0)


class PreciosIn(BaseModel):
    productos: list[ProductoPrecioIn] = Field(max_length=MAX_FILAS)
    ventas: list[VentaPrecioIn] = Field(default=[], max_length=MAX_FILAS)  # ventas al público registradas por los socios


class FilaSemanalIn(BaseModel):
    serie: str            # zona o socio
    producto_id: str
    semana: str           # lunes, AAAA-MM-DD
    cantidad: float = Field(ge=0)


class SeriesIn(BaseModel):
    historial: list[FilaSemanalIn] = Field(max_length=MAX_FILAS)
    horizonte_semanas: int = Field(default=1, ge=1, le=8)
    series: list[str] | None = Field(default=None, max_length=MAX_FILAS)


class MontoSemanalIn(BaseModel):
    semana: str
    monto: float = Field(ge=0)


class MontosIn(BaseModel):
    semanas: list[MontoSemanalIn] = Field(max_length=MAX_FILAS)
    horizonte_semanas: int = Field(default=4, ge=1, le=12)


class PrediccionIn(BaseModel):
    zona_id: str | None = None
    horizonte_semanas: int = Field(default=1, ge=1, le=8)
    guardar: bool = True


class PedidoIn(BaseModel):
    id: str
    mayorista_id: str
    zona_id: str
    latitud: float
    longitud: float
    fecha_cierre: datetime
    unidades: int = Field(ge=0)
    productos: list[str] = Field(default=[], max_length=1_000)


class AgruparIn(BaseModel):
    pedidos: list[PedidoIn] = Field(max_length=MAX_FILAS)
    radio_km: float = Field(default=5.0, gt=0)
    ventana_dias: float = Field(default=3.0, gt=0)


# ---------- Endpoints -----------------------------------------------------
class DemandaSemanaIn(BaseModel):
    id_producto: str
    semana: str
    demanda: float = Field(ge=0)
    puestos: float = Field(default=0, ge=0)


FECHA = r"^\d{4}-\d{2}-\d{2}$"


class PrecioSemanaIn(BaseModel):
    id_producto: str
    semana: str = Field(pattern=FECHA)
    precio: float = Field(gt=0)
    volumen: float | None = Field(default=None, ge=0)   # toneladas por día que ingresaron al mercado (SISAP), si se publica


class DemandaSemanalIn(BaseModel):
    historial: list[DemandaSemanaIn] = Field(max_length=MAX_FILAS)
    precios: list[PrecioSemanaIn] = Field(max_length=MAX_FILAS)
    semana: str = Field(pattern=FECHA)
    umbral: float | None = Field(default=None, ge=0.05, le=0.99)    # el configurado en el panel; si falta, el del modelo


class EvaluarMetaIn(DemandaSemanalIn):
    id_producto: str = Field(min_length=1, max_length=40)
    meta: int = Field(ge=1, le=100_000)                    # paquetes que la directiva quiere juntar en su zona
    parte: float = Field(gt=0, le=1)                       # fracción del mercado que suele pedir la zona


def _modelo_proy() -> dict | None:
    try:
        return demanda_proy.info_modelo()
    except FileNotFoundError:
        return None


@app.get("/health")
def health() -> dict:
    proy = _modelo_proy()
    return {"ok": True, "modelo": MODEL_VERSION, "entrenado": _model is not None,
            "modelo_demanda": proy["version"] if proy else None}


@app.post("/demanda/entrenar", dependencies=[Depends(require_key)])
def entrenar() -> dict:
    global _model
    with _lock:
        _model = DemandModel().fit(data.load_history())
    return {"modelo": MODEL_VERSION, "mape_validacion": _model.mape, "confianza": _model.confidence()}


@app.post("/demanda/predecir", dependencies=[Depends(require_key)])
def predecir(body: PrediccionIn) -> dict:
    model = get_model()
    history = data.load_history()
    preds = model.forecast(history, horizon=body.horizonte_semanas, zona_id=body.zona_id)
    guardadas = data.save_predictions(preds, MODEL_VERSION) if body.guardar else 0
    return {
        "modelo": MODEL_VERSION,
        "guardadas": guardadas,
        "predicciones": [
            {"zona_id": p.zona_id, "producto_id": p.producto_id, "periodo": p.periodo.isoformat(),
             "cantidad_estimada": p.cantidad_estimada, "confianza": p.confianza}
            for p in preds
        ],
    }


@app.post("/demanda/semanal", dependencies=[Depends(require_key)])
def demanda_semanal(body: DemandaSemanalIn) -> dict:
    """PROY: demanda consolidada de la semana por producto, con rango, probabilidad de éxito del lote y decisión."""
    try:
        return demanda_proy.predecir_semana([f.model_dump() for f in body.historial], [f.model_dump() for f in body.precios],
                                            body.semana, body.umbral)
    except FileNotFoundError as e:
        raise HTTPException(status_code=503, detail=str(e))


@app.post("/demanda/evaluar-meta", dependencies=[Depends(require_key)])
def demanda_evaluar_meta(body: EvaluarMetaIn) -> dict:
    """PROY: la directiva propone una meta; responde la probabilidad de alcanzarla y de que el lote no se cancele."""
    try:
        return demanda_proy.evaluar_meta([f.model_dump() for f in body.historial], [f.model_dump() for f in body.precios],
                                         body.semana, body.id_producto, body.meta, body.parte, body.umbral)
    except FileNotFoundError as e:
        raise HTTPException(status_code=503, detail=str(e))
    except demanda_proy.HistorialInsuficiente as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.get("/demanda/modelo", dependencies=[Depends(require_key)])
def demanda_modelo() -> dict:
    """Versión (con huella SHA-256), métricas, umbral por defecto y esquema JSON de entrada y salida."""
    info = _modelo_proy()
    if not info:
        raise HTTPException(status_code=503, detail="Falta el modelo del PROY.")
    return info


@app.post("/precios/recomendar", dependencies=[Depends(require_key)])
def recomendar_precios(body: PreciosIn) -> dict:
    if body.ventas:
        reales = pd.DataFrame([v.model_dump() for v in body.ventas])
        model = PriceModel().fit_con_ventas_reales(reales)
    else:
        model = get_price_model()
    return {
        "modelo": PRICE_MODEL_VERSION,
        "recomendaciones": [model.recomendar(p.producto_id, p.categoria).__dict__ for p in body.productos],
    }


@app.post("/pedidos/agrupar", dependencies=[Depends(require_key)])
def agrupar_pedidos(body: AgruparIn) -> dict:
    grupos = agrupar([PedidoEntrada(**p.model_dump()) for p in body.pedidos],
                     radio_km=body.radio_km, ventana_dias=body.ventana_dias)
    return {"grupos": [g.__dict__ for g in grupos]}


@app.post("/series/predecir", dependencies=[Depends(require_key)])
def series_predecir(body: SeriesIn) -> dict:
    historial = pd.DataFrame([f.model_dump() for f in body.historial],
                             columns=["serie", "producto_id", "semana", "cantidad"])
    modelo, confianza, preds = predecir_series(historial, body.horizonte_semanas, body.series)
    return {
        "modelo": modelo,
        "confianza": confianza,
        "predicciones": [
            {"serie": p.zona_id, "producto_id": p.producto_id, "periodo": p.periodo.isoformat(),
             "cantidad_estimada": p.cantidad_estimada, "confianza": p.confianza}
            for p in preds
        ],
    }


@app.post("/montos/proyectar", dependencies=[Depends(require_key)])
def montos_proyectar(body: MontosIn) -> dict:
    if len(body.semanas) < 4:
        raise HTTPException(status_code=422, detail="Se necesitan al menos 4 semanas de montos.")
    confianza, proyeccion = proyectar_montos(pd.DataFrame([s.model_dump() for s in body.semanas]), body.horizonte_semanas)
    return {
        "modelo": MONTOS_MODEL_VERSION,
        "confianza": confianza,
        "proyeccion": [{"semana": d.isoformat(), "monto": round(m, 2)} for d, m in proyeccion],
    }
