"""PROY: el modelo exportado responde con el esquema del MVP, sus probabilidades son coherentes y la
limpieza ya no usa información del período de prueba."""
import json

import numpy as np
import pandas as pd
import pytest

from app import demanda_proy

script, artefacto, info = demanda_proy.cargar()


def _entrada_del_mvp():
    """Lo que la API envía: demanda semanal por producto y precio real semanal (mismas funciones del script)."""
    c = script.Corrida()
    script.paso_1_carga(c)
    t, _ = script.limpiar(c.t, script.CORTE_PRUEBA)
    s = t.groupby(["id_producto", "semana"]).agg(demanda=("cantidad_solicitada", "sum"), puestos=("id_comerciante", "nunique")).reset_index()
    precios = script.precio_semanal(c.p)
    iso = lambda d: d.assign(semana=d.semana.dt.strftime("%Y-%m-%d")).replace({np.nan: None}).to_dict("records")
    return s, iso(s), iso(precios), c


SEMANAL, HISTORIAL, PRECIOS, CORRIDA = _entrada_del_mvp()
SIGUIENTE = (SEMANAL.semana.max() + pd.Timedelta(days=7)).strftime("%Y-%m-%d")


def test_la_version_lleva_la_huella_del_archivo_y_el_esquema():
    assert info["version"].startswith("proy-demanda-2.0+") and info["version"].endswith(info["sha256"][:12])
    ficha = json.loads(demanda_proy.RUTA_FICHA.read_text(encoding="utf-8"))
    assert ficha["sha256"] == info["sha256"], "la ficha corresponde al archivo servido"
    assert {"entrada", "salida_por_producto"} <= set(ficha["esquema"])
    assert 0.05 <= info["umbral_por_defecto"] <= 0.99


def test_la_prediccion_semanal_cumple_el_contrato():
    r = demanda_proy.predecir_semana(HISTORIAL, PRECIOS, SIGUIENTE)
    assert {p["id_producto"] for p in r["predicciones"]} == set(SEMANAL.id_producto)
    for p in r["predicciones"]:
        assert p["rango"][0] <= p["cantidad_estimada"] <= p["rango"][1]
        assert 0 <= p["prob_exito"] <= 1 and p["decision"] in {"ABRIR", "AJUSTAR"}
        probs = [t["probabilidad"] for t in p["tramos"]]
        assert probs == sorted(probs, reverse=True), "alcanzar un tramo mayor nunca es más probable"
        assert p["prob_exito"] == probs[0]
        assert "base_log" not in p
        assert 0.4 * p["promedio_4_semanas"] <= p["cantidad_estimada"] <= 2.2 * p["promedio_4_semanas"]


def test_el_umbral_cambia_la_decision_y_no_la_cantidad():
    bajo = demanda_proy.predecir_semana(HISTORIAL, PRECIOS, SIGUIENTE, umbral=0.05)["predicciones"]
    alto = demanda_proy.predecir_semana(HISTORIAL, PRECIOS, SIGUIENTE, umbral=0.99)["predicciones"]
    assert all(p["decision"] == "ABRIR" for p in bajo)
    assert [p["cantidad_estimada"] for p in bajo] == [p["cantidad_estimada"] for p in alto]
    assert all((p["decision"] == "ABRIR") == (p["prob_exito"] >= 0.99) for p in alto)


def test_evaluar_meta_una_meta_mayor_es_menos_probable():
    probs = [demanda_proy.evaluar_meta(HISTORIAL, PRECIOS, SIGUIENTE, "ARR-SUP-50", meta, 0.5)["prob_meta"] for meta in (5, 15, 25, 60)]
    assert probs == sorted(probs, reverse=True) and probs[0] > probs[-1]
    r = demanda_proy.evaluar_meta(HISTORIAL, PRECIOS, SIGUIENTE, "ARR-SUP-50", 20, 0.5)
    assert r["zona"]["cantidad_estimada"] == round(r["mercado"]["cantidad_estimada"] * 0.5)
    assert r["decision"] in {"ABRIR", "AJUSTAR", "ESCALAR"} and r["modelo"] == info["version"]


def test_evaluar_meta_sin_historial_suficiente():
    corto = [h for h in HISTORIAL if h["id_producto"] == "ARR-SUP-50"][:5]
    siguiente = (pd.Timestamp(corto[-1]["semana"]) + pd.Timedelta(days=7)).strftime("%Y-%m-%d")
    with pytest.raises(demanda_proy.HistorialInsuficiente):       # 5 semanas: faltan rezagos (se piden 8)
        demanda_proy.evaluar_meta(corto, PRECIOS, siguiente, "ARR-SUP-50", 20, 0.5)


def test_sin_pedidos_recientes_la_prediccion_no_es_confiable():
    viejo = [h for h in HISTORIAL if h["id_producto"] == "ARR-SUP-50"][:12]      # luego, meses sin pedidos
    r = demanda_proy.evaluar_meta(viejo, PRECIOS, SIGUIENTE, "ARR-SUP-50", 20, 0.5)
    assert r["fuera_de_rango"] and "sin pedidos en las últimas 4 semanas" in r["motivos_fuera_de_rango"]


def test_un_precio_fuera_de_lo_visto_marca_la_prediccion_fuera_de_rango():
    anterior = (pd.Timestamp(SIGUIENTE) - pd.Timedelta(days=7)).strftime("%Y-%m-%d")   # el precio que usa la predicción
    raros = [dict(p, precio=p["precio"] * 4) if p["id_producto"] == "ARR-SUP-50" and p["semana"] == anterior else p for p in PRECIOS]
    r = demanda_proy.evaluar_meta(HISTORIAL, raros, SIGUIENTE, "ARR-SUP-50", 20, 0.5)
    assert r["fuera_de_rango"] and r["decision"] == "ESCALAR"
    assert any("precio" in m for m in r["motivos_fuera_de_rango"])


def test_probabilidad_empirica():
    residuos = np.array([-0.2, -0.1, 0.0, 0.1, 0.2])
    assert script.prob_al_menos(np.log1p(10), 0, residuos)[0] == 1.0
    p = script.prob_al_menos(np.log1p(10), [5, 10, 11, 30], residuos)
    assert list(p) == sorted(p, reverse=True) and p[-1] == 0.0


def test_la_limpieza_no_toca_la_prueba_ni_usa_su_informacion():
    t = CORRIDA.t.copy()
    limpio, resumen = script.limpiar(t, script.CORTE_PRUEBA)
    prueba_original = t[(t.semana >= script.CORTE_PRUEBA) & (t.semana < t.semana.max())].sort_values(["id_pedido", "id_comerciante", "id_producto"])
    prueba_limpia = limpio[limpio.semana >= script.CORTE_PRUEBA].sort_values(["id_pedido", "id_comerciante", "id_producto"])
    assert prueba_original.cantidad_solicitada.tolist() == prueba_limpia.cantidad_solicitada.tolist()
    # Cambiar lo que pasó en prueba no cambia los topes.
    t2 = t.copy()
    t2.loc[t2.semana >= script.CORTE_PRUEBA, "cantidad_solicitada"] *= 5
    assert script.limpiar(t2, script.CORTE_PRUEBA)[1]["topes_por_producto"] == resumen["topes_por_producto"]


def test_validacion_de_registros_reales_caso_por_caso():
    """Con una plantilla de PRUEBA (no son datos reales: solo verifica que el cálculo funciona)."""
    c = script.Corrida()
    for paso in (script.paso_1_carga, script.paso_2_limpieza, script.paso_3_variables):
        paso(c)
    c.regresor = {"_estimador": artefacto["pipeline"], "_variables": artefacto["variables"]}
    c.oof = pd.DataFrame({"residuo": artefacto["residuos"]})
    semana = c.datos.semana.max()
    prueba = pd.DataFrame({"fecha": [semana + pd.Timedelta(days=1), semana + pd.Timedelta(days=2), pd.Timestamp("2030-01-07")],
                           "puesto": [102, 102, 102], "id_producto": ["ARR-SUP-50", "AZU-RUB-50", "ARR-SUP-50"],
                           "cantidad_paquetes": [3, 1, 2], "precio_paquete": [118.0, 160.0, 120.0]})
    caso, matriz = script.validar_reales(c, prueba)
    assert len(caso) == 3
    assert set(caso.dentro_de_lo_simulado) <= {"sí", "no"}
    assert caso.acierta_modelo.iloc[-1] == "sin predicción", "una semana fuera del historial no se inventa"
    assert caso.razon_precio_vs_sisap.iloc[0] is not None
    assert matriz.values.sum() == 3
