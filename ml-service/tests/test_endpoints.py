"""Los endpoints del servicio, llamados como lo hace FastAPI tras validar el cuerpo (sin red ni base)."""
from contextlib import contextmanager
from datetime import date, datetime, timedelta

import pandas as pd
import pytest
from fastapi import HTTPException

from app import data, main
from app.demand import Prediccion

LUNES = date(2026, 5, 4)


@pytest.fixture(autouse=True)
def sin_base(monkeypatch):
    """El servicio funciona sin PostgreSQL: historial sintético y nada que guardar."""
    monkeypatch.setattr(data, "DATABASE_URL", None)


def _semanas(n: int) -> list[str]:
    return [(LUNES + timedelta(weeks=i)).isoformat() for i in range(n)]


def test_health_dice_si_el_modelo_ya_se_entreno(monkeypatch):
    monkeypatch.setattr(main, "_model", None)
    assert main.health()["entrenado"] is False
    r = main.entrenar()
    assert r["modelo"] == main.MODEL_VERSION and 0 <= r["confianza"] <= 1
    salud = main.health()
    assert salud["ok"] and salud["entrenado"] and salud["modelo"] == main.MODEL_VERSION
    assert salud["modelo_demanda"].startswith("proy-demanda-")      # versión con la huella del archivo


def test_health_sin_modelo_del_proy_no_se_cae(monkeypatch):
    def falta():
        raise FileNotFoundError("Falta el modelo del PROY")
    monkeypatch.setattr(main.demanda_proy, "info_modelo", falta)
    assert main.health()["modelo_demanda"] is None
    with pytest.raises(HTTPException) as e:
        main.demanda_modelo()
    assert e.value.status_code == 503


def test_predecir_por_zona_sin_base_no_guarda(monkeypatch):
    monkeypatch.setattr(main, "_model", None)
    r = main.predecir(main.PrediccionIn(zona_id="zona-demo-1", horizonte_semanas=2))
    assert r["guardadas"] == 0
    assert {p["zona_id"] for p in r["predicciones"]} == {"zona-demo-1"}
    assert len(r["predicciones"]) == 3 * 2  # 3 productos × 2 semanas
    assert all(p["cantidad_estimada"] >= 0 and datetime.fromisoformat(p["periodo"]) for p in r["predicciones"])


def test_series_responde_solo_las_series_pedidas():
    historial = [main.FilaSemanalIn(serie=s, producto_id=p, semana=w, cantidad=10 + i % 4 + (5 if s == "rosa" else 0))
                 for s in ("rosa", "luis") for p in ("arroz", "aceite") for i, w in enumerate(_semanas(14))]
    r = main.series_predecir(main.SeriesIn(historial=historial, horizonte_semanas=2, series=["rosa"]))
    assert {p["serie"] for p in r["predicciones"]} == {"rosa"}
    assert len(r["predicciones"]) == 2 * 2 and 0 < r["confianza"] <= 1


def test_montos_necesitan_cuatro_semanas_y_proyectan_el_horizonte():
    with pytest.raises(HTTPException) as e:
        main.montos_proyectar(main.MontosIn(semanas=[main.MontoSemanalIn(semana=w, monto=100) for w in _semanas(3)]))
    assert e.value.status_code == 422
    semanas = [main.MontoSemanalIn(semana=w, monto=1000 + 50 * i) for i, w in enumerate(_semanas(12))]
    r = main.montos_proyectar(main.MontosIn(semanas=semanas, horizonte_semanas=3))
    assert len(r["proyeccion"]) == 3
    assert all(round(x["monto"], 2) == x["monto"] for x in r["proyeccion"])


def test_agrupar_une_pedidos_cercanos_del_mismo_mayorista():
    cierre = datetime(2026, 11, 20, 18)
    pedidos = [main.PedidoIn(id=f"p{i}", mayorista_id="sol", zona_id=f"z{i}", latitud=-12.06 + i * 0.001, longitud=-77.03,
                             fecha_cierre=cierre, unidades=10, productos=["arroz"]) for i in range(2)]
    grupos = main.agrupar_pedidos(main.AgruparIn(pedidos=pedidos))["grupos"]
    assert len(grupos) == 1 and sorted(grupos[0]["pedido_ids"]) == ["p0", "p1"]


def test_precios_con_y_sin_ventas_reales(monkeypatch):
    monkeypatch.setattr(main, "_price_model", None)
    productos = [main.ProductoPrecioIn(producto_id="arroz", categoria="Abarrotes"),
                 main.ProductoPrecioIn(producto_id="papa", categoria="Frutas y verduras")]
    sin = main.recomendar_precios(main.PreciosIn(productos=productos))
    assert [r["producto_id"] for r in sin["recomendaciones"]] == ["arroz", "papa"]
    ventas = [main.VentaPrecioIn(categoria="Abarrotes", producto_id="arroz", semana=s, precio_sobre_costo=1.2 + 0.01 * (s % 5), unidades=40 - s % 5)
              for s in range(1, 30)]
    con = main.recomendar_precios(main.PreciosIn(productos=productos, ventas=ventas))
    assert len(con["recomendaciones"]) == 2
    assert all(0 < r["recargo_pct"] < 200 for r in con["recomendaciones"])


def test_demanda_semanal_sin_modelo_exportado_responde_503(monkeypatch):
    def falta(*_):
        raise FileNotFoundError("Falta el modelo del PROY")
    monkeypatch.setattr(main.demanda_proy, "predecir_semana", falta)
    monkeypatch.setattr(main.demanda_proy, "evaluar_meta", falta)
    with pytest.raises(HTTPException) as e:
        main.demanda_semanal(main.DemandaSemanalIn(historial=[], precios=[], semana="2026-11-16"))
    assert e.value.status_code == 503
    with pytest.raises(HTTPException) as e:
        main.demanda_evaluar_meta(main.EvaluarMetaIn(historial=[], precios=[], semana="2026-11-16", id_producto="ARR-SUP-50", meta=20, parte=0.5))
    assert e.value.status_code == 503


def test_demanda_semanal_pasa_el_contrato_al_modelo(monkeypatch):
    recibido = {}

    def modelo(historial, precios, semana, umbral):
        recibido.update(historial=historial, precios=precios, semana=semana, umbral=umbral)
        return {"modelo": "proy-prueba", "predicciones": []}
    monkeypatch.setattr(main.demanda_proy, "predecir_semana", modelo)
    cuerpo = main.DemandaSemanalIn(historial=[main.DemandaSemanaIn(id_producto="ARR-SUP-50", semana="2026-11-09", demanda=12, puestos=3)],
                                   precios=[main.PrecioSemanaIn(id_producto="ARR-SUP-50", semana="2026-11-09", precio=3.2)], semana="2026-11-16",
                                   umbral=0.8)
    assert main.demanda_semanal(cuerpo)["modelo"] == "proy-prueba"
    assert recibido["historial"] == [{"id_producto": "ARR-SUP-50", "semana": "2026-11-09", "demanda": 12, "puestos": 3}]
    assert recibido["precios"] == [{"id_producto": "ARR-SUP-50", "semana": "2026-11-09", "precio": 3.2, "volumen": None}]
    assert recibido["semana"] == "2026-11-16" and recibido["umbral"] == 0.8


def test_evaluar_meta_sin_historial_suficiente_responde_422(monkeypatch):
    def corto(*_):
        raise main.demanda_proy.HistorialInsuficiente("ARR-SUP-50: se necesitan 8 semanas de pedidos para predecir.")
    monkeypatch.setattr(main.demanda_proy, "evaluar_meta", corto)
    with pytest.raises(HTTPException) as e:
        main.demanda_evaluar_meta(main.EvaluarMetaIn(historial=[], precios=[], semana="2026-11-16", id_producto="ARR-SUP-50", meta=20, parte=0.5))
    assert e.value.status_code == 422 and "8 semanas" in e.value.detail


def test_el_contrato_rechaza_entradas_invalidas():
    from pydantic import ValidationError
    base = {"historial": [], "precios": [], "semana": "2026-11-16", "id_producto": "ARR-SUP-50"}
    for malo in ({"meta": 0, "parte": 0.5}, {"meta": 20, "parte": 0}, {"meta": 20, "parte": 1.5}, {"meta": 20, "parte": 0.5, "umbral": 1.2},
                 {"meta": 20, "parte": 0.5, "semana": "16/11/2026"}):
        with pytest.raises(ValidationError):
            main.EvaluarMetaIn(**{**base, **malo})
    with pytest.raises(ValidationError):
        main.PrecioSemanaIn(id_producto="ARR-SUP-50", semana="2026-11-09", precio=-1)


# ---------- Acceso a PostgreSQL (data.py) con una conexión simulada ----------------
class _Cursor:
    def __init__(self, filas):
        self.filas = filas

    def executemany(self, _sql, filas):
        self.filas.extend(filas)


class _Conexion:
    def __init__(self, filas):
        self.filas = filas

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    @contextmanager
    def cursor(self):
        yield _Cursor(self.filas)


def _preds():
    return [Prediccion("z1", "p1", LUNES, 12.5, 0.8), Prediccion("z1", "p2", LUNES, 3.0, 0.6)]


def test_con_base_lee_el_historial_y_guarda_las_predicciones(monkeypatch):
    guardadas: list[tuple] = []
    monkeypatch.setattr(data, "DATABASE_URL", "postgres://prueba")
    monkeypatch.setattr(data, "_connect", lambda: _Conexion(guardadas))
    tabla = pd.DataFrame({"zona_id": ["z1"], "producto_id": ["p1"], "semana": [LUNES], "cantidad": [7]})
    monkeypatch.setattr(data.pd, "read_sql", lambda *_: tabla)
    assert data.load_history().equals(tabla)
    assert data.save_predictions(_preds(), "v-prueba") == 2
    assert guardadas[0] == ("z1", "p1", LUNES, 12.5, 0.8, "v-prueba")
    assert data.save_predictions([], "v-prueba") == 0


def test_si_la_base_falla_usa_datos_sinteticos_y_no_guarda(monkeypatch):
    def caida():
        raise OSError("sin conexión")
    monkeypatch.setattr(data, "DATABASE_URL", "postgres://prueba")
    monkeypatch.setattr(data, "_connect", caida)
    historial = data.load_history()
    assert set(historial.zona_id) == {"zona-demo-1", "zona-demo-2"}
    assert data.save_predictions(_preds(), "v-prueba") == 0
