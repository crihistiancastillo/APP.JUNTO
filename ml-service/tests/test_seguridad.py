"""El servicio de ML solo responde a la API: clave interna obligatoria y cuerpos acotados."""
import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app import main


def test_en_produccion_no_acepta_la_clave_de_desarrollo():
    for entorno in ({"ENV": "production"}, {"RENDER": "true"},
                    {"ENV": "production", "ML_INTERNAL_KEY": main.CLAVE_DESARROLLO},
                    {"RENDER": "true", "ML_INTERNAL_KEY": "corta"}):
        with pytest.raises(RuntimeError):
            main.clave_interna(entorno)


def test_en_produccion_usa_la_clave_definida_y_en_local_la_de_desarrollo():
    larga = "x" * 32
    assert main.clave_interna({"ENV": "production", "ML_INTERNAL_KEY": larga}) == larga
    assert main.clave_interna({}) == main.CLAVE_DESARROLLO


def test_sin_la_clave_correcta_responde_401():
    with pytest.raises(HTTPException) as e:
        main.require_key("otra-clave")
    assert e.value.status_code == 401
    with pytest.raises(HTTPException):
        main.require_key("")
    main.require_key(main.INTERNAL_KEY)  # la correcta pasa


def test_un_historial_demasiado_grande_se_rechaza():
    fila = {"serie": "z", "producto_id": "p", "semana": "2026-01-05", "cantidad": 1}
    assert len(main.SeriesIn(historial=[fila] * 10).historial) == 10
    with pytest.raises(ValidationError):
        main.SeriesIn(historial=[fila] * (main.MAX_FILAS + 1))
