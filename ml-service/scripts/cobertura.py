"""Cobertura de líneas de app/ sin instalar nada más: corre pytest bajo `trace` (librería estándar).

Uso (desde ml-service, con el entorno virtual activo):
    python scripts/cobertura.py            # falla si la cobertura total baja de 80 %
    python scripts/cobertura.py --minimo 90

Si prefieres pytest-cov: pip install pytest-cov && pytest --cov=app
"""
import argparse
import os
import pathlib
import sys
import trace

RAIZ = pathlib.Path(__file__).resolve().parent.parent
APP = os.path.normcase(str(RAIZ / "app")) + os.sep


class SoloApp:
    """trace recuerda lo ignorado por nombre de módulo («series» de pandas ocultaría app/series.py); aquí se decide por ruta."""

    def __init__(self) -> None:
        self.cache: dict[str, int] = {}

    def names(self, filename: str, modulename: str) -> int:
        if filename not in self.cache:
            self.cache[filename] = 0 if os.path.normcase(os.path.abspath(filename)).startswith(APP) else 1
        return self.cache[filename]


def rangos(lineas: list[int]) -> str:
    partes, ini = [], None
    for i, n in enumerate(lineas):
        ini = n if ini is None else ini
        if i + 1 == len(lineas) or lineas[i + 1] != n + 1:
            partes.append(str(ini) if ini == n else f"{ini}-{n}")
            ini = None
    return " ".join(partes)


def main() -> int:
    args = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    args.add_argument("--minimo", type=float, default=80.0, help="porcentaje mínimo de líneas cubiertas")
    minimo = args.parse_args().minimo

    os.chdir(RAIZ)
    sys.path.insert(0, str(RAIZ))
    import pytest

    t = trace.Trace(count=1, trace=0)
    t.ignore = SoloApp()
    codigo = t.runfunc(pytest.main, ["-q", "-p", "no:cacheprovider", "tests"])
    contadas: dict[str, set[int]] = {}
    for (archivo, linea), _ in t.results().counts.items():
        contadas.setdefault(os.path.normcase(os.path.abspath(archivo)), set()).add(linea)

    total_e = total_h = 0
    print(f"\n{'archivo':24} {'líneas':>7} {'cubiertas':>9} {'%':>7}  sin cubrir")
    for f in sorted((RAIZ / "app").rglob("*.py")):
        ejecutables = set(trace._find_executable_linenos(str(f))) - {0}
        if not ejecutables:
            continue
        hechas = contadas.get(os.path.normcase(str(f)), set()) & ejecutables
        total_e += len(ejecutables)
        total_h += len(hechas)
        pct = 100 * len(hechas) / len(ejecutables)
        print(f"{str(f.relative_to(RAIZ)):24} {len(ejecutables):7} {len(hechas):9} {pct:6.1f}%  {rangos(sorted(ejecutables - hechas))}")
    total = 100 * total_h / max(1, total_e)
    print(f"{'TOTAL':24} {total_e:7} {total_h:9} {total:6.1f}%")
    if codigo == 0 and total < minimo:
        print(f"La cobertura ({total:.1f} %) está por debajo del mínimo ({minimo:.0f} %).")
        return 1
    return int(codigo)


if __name__ == "__main__":
    sys.exit(main())
