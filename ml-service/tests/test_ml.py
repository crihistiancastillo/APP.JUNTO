from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd

from app.clustering import PedidoEntrada, agrupar
from app.demand import DemandModel, synthetic_history
from app.pricing import ELASTICIDAD_SIMULADA, RECARGO_MAX, RECARGO_MIN, PriceModel, synthetic_retail_sales
from app.series import completar_semanas, predecir_series, proyectar_montos
from app import demanda_apf3


def test_forecast_returns_one_prediction_per_series_and_week():
    hist = synthetic_history(["z1", "z2"], ["p1", "p2", "p3"], weeks=26)
    model = DemandModel().fit(hist)
    preds = model.forecast(hist, horizon=2)
    assert len(preds) == 2 * 3 * 2
    assert all(p.cantidad_estimada >= 0 for p in preds)
    assert 0.05 <= model.confidence() <= 0.99
    # la confianza baja con el horizonte
    semana1 = [p for p in preds if p.periodo == min(q.periodo for q in preds)]
    semana2 = [p for p in preds if p.periodo == max(q.periodo for q in preds)]
    assert semana2[0].confianza < semana1[0].confianza


def test_forecast_filters_by_zone_and_is_close_to_recent_level():
    hist = synthetic_history(["z1", "z2"], ["p1"], weeks=26)
    model = DemandModel().fit(hist)
    preds = model.forecast(hist, horizon=1, zona_id="z2")
    assert {p.zona_id for p in preds} == {"z2"}
    reciente = hist[hist.zona_id == "z2"].sort_values("semana").cantidad.tail(4).mean()
    assert abs(preds[0].cantidad_estimada - reciente) / reciente < 0.35


def test_clustering_joins_nearby_orders_and_separates_far_ones():
    now = datetime(2026, 10, 12, 18)
    pedidos = [
        # Surquillo y Lince (~3.6 km), mismo mayorista, cierran el mismo día -> juntos
        PedidoEntrada("a", "sol", "surquillo", -12.1128, -77.0186, now, 36, ["aceite"]),
        PedidoEntrada("b", "sol", "lince", -12.0846, -77.0359, now + timedelta(hours=1), 28, ["aceite"]),
        # Mismo mayorista pero en Ate (~13 km) -> otro grupo
        PedidoEntrada("c", "sol", "ate", -12.0262, -76.9208, now, 20, ["arroz"]),
        # Cerca, pero cierra 6 días después -> otro grupo
        PedidoEntrada("d", "sol", "surquillo", -12.1128, -77.0186, now + timedelta(days=6), 10, ["aceite"]),
        # Otro mayorista nunca se mezcla
        PedidoEntrada("e", "agro", "surquillo", -12.1128, -77.0186, now, 41, ["papa"]),
    ]
    grupos = agrupar(pedidos)
    by_order = {pid: g.cluster_id for g in grupos for pid in g.pedido_ids}
    assert by_order["a"] == by_order["b"]
    assert len({by_order["a"], by_order["c"], by_order["d"], by_order["e"]}) == 4
    junto = next(g for g in grupos if "a" in g.pedido_ids)
    assert junto.total_unidades == 64


def test_el_modelo_de_precios_recupera_la_elasticidad_de_cada_categoria():
    model = PriceModel().fit(synthetic_retail_sales())
    for categoria, elasticidad in ELASTICIDAD_SIMULADA.items():
        assert abs(model.elasticidades[categoria] - elasticidad) < 0.25


def test_lo_fresco_admite_mas_recargo_que_lo_envasado():
    model = PriceModel().fit(synthetic_retail_sales())
    assert model.recargo("Frutas y verduras") > model.recargo("Abarrotes") > model.recargo("Lácteos y huevos")


def test_el_recargo_queda_acotado_y_una_categoria_nueva_baja_la_confianza():
    model = PriceModel().fit(synthetic_retail_sales())
    rec = model.recomendar("p1", "Ferretería")
    assert RECARGO_MIN * 100 <= rec.recargo_pct <= RECARGO_MAX * 100
    assert rec.confianza == 0.3



def _ventas_reales(elasticidad: float, n_semanas: int = 12, seed: int = 3) -> pd.DataFrame:
    """Ventas al público de varios productos con ritmos distintos (efecto fijo) y precios probados."""
    rng = np.random.default_rng(seed)
    filas = []
    for producto, base in (("arroz", 20), ("aceite", 5), ("azucar", 18)):
        for semana in range(n_semanas):
            for _ in range(3):
                ratio = rng.uniform(1.15, 1.65)
                unidades = base * (ratio / 1.3) ** elasticidad * rng.lognormal(0, 0.1)
                filas.append(("Abarrotes", producto, semana + 30, ratio, max(1.0, round(unidades))))
    return pd.DataFrame(filas, columns=["categoria", "producto_id", "semana", "precio_sobre_costo", "unidades"])


def test_el_precio_aprende_de_las_ventas_reales_cuando_hay_suficientes():
    model = PriceModel().fit_con_ventas_reales(_ventas_reales(-2.5))
    rec = model.recomendar("p1", "Abarrotes")
    assert rec.fuente == "ventas_reales" and rec.observaciones == 108
    assert abs(model.elasticidades["Abarrotes"] - (-2.5)) < 0.4
    # Sin ventas reales de frutas, esa categoría sigue con el mercado simulado.
    assert model.recomendar("p2", "Frutas y verduras").fuente == "simulado"


def test_pocas_ventas_reales_no_reemplazan_al_modelo_simulado():
    model = PriceModel().fit_con_ventas_reales(_ventas_reales(-2.5).head(10))
    assert model.recomendar("p1", "Abarrotes").fuente == "simulado"


def _historial_socios(semanas: int) -> pd.DataFrame:
    lunes = date(2026, 10, 5)
    filas = []
    for socio, base in (("rosa", 40), ("luis", 90)):
        for w in range(semanas):
            if w % 5 == 2:  # semanas sin ventas: el modelo debe tratarlas como cero
                continue
            filas.append((socio, "arroz", (lunes - timedelta(weeks=semanas - w)).isoformat(), base + w))
    return pd.DataFrame(filas, columns=["serie", "producto_id", "semana", "cantidad"])


def test_las_semanas_sin_ventas_se_completan_con_cero():
    df = completar_semanas(_historial_socios(12))
    assert len(df) == 24 and (df["cantidad"] == 0).sum() == 4


def test_la_prediccion_por_socio_responde_solo_lo_pedido():
    modelo, confianza, preds = predecir_series(_historial_socios(14), 2, ["rosa"])
    assert modelo == "gbr-v1" and 0.05 <= confianza <= 0.99
    assert {p.zona_id for p in preds} == {"rosa"} and len(preds) == 2
    assert all(p.cantidad_estimada >= 0 for p in preds)


def test_con_poco_historial_se_usa_el_promedio():
    modelo, confianza, preds = predecir_series(_historial_socios(5), 1, ["luis"])
    assert modelo == "promedio-4-semanas" and confianza == 0.3 and len(preds) == 1


def test_la_proyeccion_de_montos_sigue_la_tendencia():
    lunes = date(2026, 5, 4)
    semanas = pd.DataFrame([((lunes + timedelta(weeks=i)).isoformat(), 1000 + 50 * i) for i in range(20)],
                           columns=["semana", "monto"])
    confianza, proyeccion = proyectar_montos(semanas, 4)
    assert len(proyeccion) == 4 and confianza > 0.9
    assert proyeccion[0][1] > 1900 and proyeccion[-1][1] > proyeccion[0][1]


def _historial_del_mvp():
    """Lo que la API envía: demanda semanal por producto y precio real semanal."""
    script, _ = demanda_apf3.cargar()
    t, p = script.cargar()
    t, _ = script.limpiar(t)
    precios = script.precio_semanal(p)
    semanal = script.agregar_semanal(t, precios)[["id_producto", "semana", "demanda", "puestos"]]
    aiso = lambda d: d.assign(semana=d.semana.dt.strftime("%Y-%m-%d")).to_dict("records")
    return semanal, aiso(semanal), aiso(precios)


def test_el_modelo_exportado_de_apf3_responde_con_el_esquema_del_mvp():
    semanal, historial, precios = _historial_del_mvp()
    siguiente = (semanal.semana.max() + pd.Timedelta(days=7)).strftime("%Y-%m-%d")
    r = demanda_apf3.predecir_semana(historial, precios, siguiente)
    assert r["modelo"].startswith("apf3-") and r["metricas"]["MAPE_%"] > 0
    assert {p["id_producto"] for p in r["predicciones"]} == set(semanal.id_producto)
    for p in r["predicciones"]:
        assert p["semana"] == siguiente and p["cantidad_estimada"] >= 0
        assert p["rango"][0] <= p["cantidad_estimada"] <= p["rango"][1]
        # Una predicción razonable no se aleja más del doble de lo habitual.
        assert 0.4 * p["promedio_4_semanas"] <= p["cantidad_estimada"] <= 2.2 * p["promedio_4_semanas"]


def test_el_modelo_de_apf3_supera_a_las_lineas_base_y_no_es_perfecto():
    _, artefacto = demanda_apf3.cargar()
    m, base = artefacto["metricas"], artefacto["linea_base"]
    assert m["MAE"] < base["promedio_4_MAE"] < base["ingenuo_MAE"]
    assert 0.3 < m["R2"] < 0.98          # señal ni nula ni perfecta


def test_un_producto_con_poco_historial_no_recibe_prediccion():
    _, historial, precios = _historial_del_mvp()
    corto = [h for h in historial if h["id_producto"] == "ARR-SUP-50"][:5]
    siguiente = (pd.Timestamp(corto[-1]["semana"]) + pd.Timedelta(days=7)).strftime("%Y-%m-%d")
    r = demanda_apf3.predecir_semana(corto, precios, siguiente)      # 5 semanas: faltan rezagos (se piden 8)
    assert r["predicciones"] == []


def test_el_calendario_usa_los_feriados_reales_del_peru():
    script, _ = demanda_apf3.cargar()
    assert script.pascua(2026) == date(2026, 4, 5)
    assert script.calendario(pd.Timestamp("2026-07-27"))["patrias"] == 1 and script.calendario(pd.Timestamp("2026-07-27"))["feriados"] == 2
    assert script.calendario(pd.Timestamp("2026-12-21"))["navidad"] == 1
    assert script.calendario(pd.Timestamp("2026-11-09"))["dias_pago"] == 1     # incluye el día 15
