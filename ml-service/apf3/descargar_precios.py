"""Descarga los precios mayoristas REALES de Lima Metropolitana que usa Junto.

Fuente oficial: Ministerio de Desarrollo Agrario y Riego (MIDAGRI), Sistema de
Abastecimiento y Precios (SISAP), consulta pública de mercados mayoristas:
http://sistemas.midagri.gob.pe/sisap/portal2/mayorista/

Cada fila es lo que el SISAP publicó para ese día, mercado y variedad. No se
inventa ni se rellena ningún valor: los días sin cotización no aparecen.

Uso (desde la carpeta ml-service):
    python apf3/descargar_precios.py            # desde 2023 hasta hoy
    python apf3/descargar_precios.py --desde 2024

Escribe:
    apf3/datos/precios_mayoristas_lima.csv       diario, origen = real
    apf3/datos/precios_mayoristas_lima.meta.json procedencia: fecha y hora de descarga, consulta, filas y SHA-256
    apf3/datos/contraste_sisap.csv               contraste con la copia anterior (mismas fechas, mismo valor)
    ../database/03_precios_reales.sql            promedio semanal para la base del MVP
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import html
import json
import re
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

URL = "http://sistemas.midagri.gob.pe/sisap/portal2/mayorista/resumenes/filtrar"
FUENTE = "MIDAGRI-SISAP"
AQUI = Path(__file__).resolve().parent
CSV_SALIDA = AQUI / "datos" / "precios_mayoristas_lima.csv"
META_SALIDA = AQUI / "datos" / "precios_mayoristas_lima.meta.json"
CONTRASTE_SALIDA = AQUI / "datos" / "contraste_sisap.csv"
SQL_SALIDA = AQUI.parent.parent / "database" / "03_precios_reales.sql"

# Producto del catálogo de Junto -> cotización del SISAP que lo representa.
# `factor` convierte la unidad cotizada (kg, litro o lata) al paquete que vende el mayorista.
PRODUCTOS = [
    {"sku": "PAP-CAN-50", "mercado": "15011501", "mercado_nombre": "Gran Mercado Mayorista de Lima",
     "codigo": "0104", "variedad": "Papa Canchan", "unidad": "kg", "factor": 50},
    {"sku": "CEB-ROJ-50", "mercado": "15011501", "mercado_nombre": "Gran Mercado Mayorista de Lima",
     "codigo": "0212", "variedad": "Cebolla Cabeza Roja", "unidad": "kg", "factor": 50},
    {"sku": "NAR-VAL-25", "mercado": "15011502", "mercado_nombre": "Mercado Mayorista N.º 2 de Frutas",
     "codigo": "0622", "variedad": "Naranja Valencia", "unidad": "kg", "factor": 25},
    {"sku": "ARR-SUP-50", "mercado": "15013704", "mercado_nombre": "Mercado de Productores de Santa Anita",
     "codigo": "0401", "variedad": "Arroz Superior", "unidad": "kg", "factor": 50},
    {"sku": "AZU-RUB-50", "mercado": "15013704", "mercado_nombre": "Mercado de Productores de Santa Anita",
     "codigo": "1005", "variedad": "Azucar Rubia Nacional ( Granel)", "unidad": "kg", "factor": 50},
    {"sku": "ACE-VEG-12", "mercado": "15013704", "mercado_nombre": "Mercado de Productores de Santa Anita",
     "codigo": "1001", "variedad": "Aceite Cocinero 12 X 900 Ml", "unidad": "litro", "factor": 10.8},
    {"sku": "LEC-EVA-24", "mercado": "15013704", "mercado_nombre": "Mercado de Productores de Santa Anita",
     "codigo": "1104", "variedad": "Leche Ideal Azul / Calcio 400gr X 48 Latas", "unidad": "lata", "factor": 24},
]


def consultar(mercado: str, codigo: str, desde: date, hasta: date) -> list[list[str]]:
    """Una consulta «intervalo de tiempo» del SISAP: devuelve las filas de la tabla HTML."""
    f = lambda d: d.strftime("%d/%m/%Y")
    datos = [("mercado", mercado), ("variables[]", "precio_prom"), ("variables[]", "volumen"),
             ("fecha", f(hasta)), ("desde", f(desde)), ("hasta", f(hasta)),
             ("anios[]", str(hasta.year)), ("meses[]", f"{hasta.month:02d}"), ("semanas[]", "1"),
             ("productos[]", codigo), ("periodicidad", "intervalo"),
             ("__ajax_carga_final", "consulta"), ("ajax", "true")]
    cuerpo = urllib.parse.urlencode(datos).encode()
    pedido = urllib.request.Request(URL, data=cuerpo, headers={"User-Agent": "Junto-APF3 (proyecto universitario UTP)"})
    for intento in range(3):
        try:
            with urllib.request.urlopen(pedido, timeout=120) as r:
                texto = r.read().decode("latin-1")
            break
        except OSError:
            if intento == 2:
                raise
            time.sleep(5)
    limpiar = lambda c: re.sub(r"\s+", " ", html.unescape(re.sub(r"<.*?>", "", c))).strip()
    return [[limpiar(c) for c in re.findall(r"<td.*?</td>", tr, flags=re.S)]
            for tr in re.findall(r"<tr.*?</tr>", texto, flags=re.S)]


def numero(texto: str) -> float | None:
    try:
        return float(texto.replace(",", ""))
    except ValueError:
        return None  # el SISAP escribe «...» cuando ese día no hubo cotización


def descargar(desde_anio: int) -> list[dict]:
    hoy = date.today()
    filas: list[dict] = []
    for p in PRODUCTOS:
        for anio in range(desde_anio, hoy.year + 1):
            desde, hasta = date(anio, 1, 1), min(date(anio, 12, 31), hoy)
            tabla = consultar(p["mercado"], p["codigo"], desde, hasta)
            if len(tabla) < 3:
                print(f"  {p['variedad']} {anio}: sin datos")
                continue
            variedades = tabla[0][1:]
            if p["variedad"] not in variedades:
                print(f"  {p['variedad']} {anio}: el SISAP no publicó esa variedad ({', '.join(variedades)})")
                continue
            # Cada variedad ocupa dos columnas: precio promedio y volumen.
            col = 1 + 2 * variedades.index(p["variedad"])
            n = 0
            for fila in tabla[2:]:
                if len(fila) <= col + 1 or not re.fullmatch(r"\d{2}/\d{2}/\d{4}", fila[0]):
                    continue
                precio = numero(fila[col])
                if precio is None:
                    continue
                filas.append({
                    "fecha": datetime.strptime(fila[0], "%d/%m/%Y").date().isoformat(),
                    "sku": p["sku"], "mercado": p["mercado_nombre"], "variedad_sisap": p["variedad"],
                    "precio_prom": precio, "unidad": p["unidad"], "volumen_t": numero(fila[col + 1]),
                    "factor_paquete": p["factor"], "fuente": FUENTE, "origen": "real",
                })
                n += 1
            print(f"  {p['variedad']} {anio}: {n} días")
            time.sleep(1.0)  # consulta pública: sin prisa
    filas.sort(key=lambda r: (r["sku"], r["fecha"]))
    return filas


def escribir_csv(filas: list[dict]) -> None:
    CSV_SALIDA.parent.mkdir(parents=True, exist_ok=True)
    with CSV_SALIDA.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(filas[0].keys()), lineterminator="\n")
        w.writeheader()
        w.writerows(filas)


def lunes(fecha_iso: str) -> date:
    d = date.fromisoformat(fecha_iso)
    return d - timedelta(days=d.weekday())


def escribir_sql(filas: list[dict]) -> None:
    """Promedio semanal (lunes a domingo) de lo publicado, para la tabla precio_mercado del MVP."""
    semanas: dict[tuple[str, date], list[dict]] = {}
    for r in filas:
        semanas.setdefault((r["sku"], lunes(r["fecha"])), []).append(r)
    q = lambda s: "'" + str(s).replace("'", "''") + "'"
    valores = []
    for (sku, semana), dias in sorted(semanas.items()):
        precios = [d["precio_prom"] for d in dias]
        vol = [d["volumen_t"] for d in dias if d["volumen_t"] is not None]
        d0 = dias[0]
        valores.append(
            f" ({q(sku)}, {q(semana.isoformat())}, {sum(precios) / len(precios):.4f}, {min(precios):.2f}, {max(precios):.2f}, "
            f"{f'{sum(vol):.2f}' if vol else 'NULL'}, {len(dias)}, {q(d0['unidad'])}, {d0['factor_paquete']}, "
            f"{q(d0['mercado'])}, {q(d0['variedad_sisap'])}, {q(FUENTE)})")
    ultimo = max(r["fecha"] for r in filas)
    sql = f"""-- =====================================================================
-- Precios mayoristas REALES de Lima Metropolitana (promedio semanal).
-- Fuente: MIDAGRI, Sistema de Abastecimiento y Precios (SISAP),
-- http://sistemas.midagri.gob.pe/sisap/portal2/mayorista/
-- Datos publicados hasta el {ultimo}. Archivo generado por
-- ml-service/apf3/descargar_precios.py: no lo edites a mano.
-- El detalle diario está en ml-service/apf3/datos/precios_mayoristas_lima.csv.
-- =====================================================================
INSERT INTO precio_mercado (producto_id, semana, precio_prom, precio_min, precio_max, volumen_t, dias, unidad, factor_paquete, mercado, variedad, fuente)
SELECT p.id, v.semana::date, v.precio_prom, v.precio_min, v.precio_max, v.volumen_t, v.dias, v.unidad, v.factor_paquete, v.mercado, v.variedad, v.fuente
FROM (VALUES
{chr(10).join(v + (',' if i < len(valores) - 1 else '') for i, v in enumerate(valores))}
) AS v(sku, semana, precio_prom, precio_min, precio_max, volumen_t, dias, unidad, factor_paquete, mercado, variedad, fuente)
JOIN producto p ON p.sku = v.sku;
"""
    SQL_SALIDA.write_text(sql, encoding="utf-8", newline="\n")


def leer_csv(ruta: Path) -> dict[tuple[str, str], dict]:
    """Copia anterior del CSV, indexada por (sku, fecha)."""
    if not ruta.exists():
        return {}
    with ruta.open(encoding="utf-8") as f:
        return {(r["sku"], r["fecha"]): r for r in csv.DictReader(f)}


def contrastar(anteriores: dict[tuple[str, str], dict], filas: list[dict]) -> dict:
    """Compara la descarga nueva con la copia anterior en las fechas que ambas tienen.

    Es la evidencia de que la parte real del dataset se puede volver a obtener del portal
    oficial: misma fecha, mismo producto, mismo precio publicado.
    """
    nuevas = {(r["sku"], r["fecha"]): r for r in filas}
    comunes = sorted(set(anteriores) & set(nuevas))
    detalle = []
    for clave in comunes:
        a, n = float(anteriores[clave]["precio_prom"]), float(nuevas[clave]["precio_prom"])
        detalle.append({"sku": clave[0], "fecha": clave[1], "precio_anterior": a, "precio_portal": n,
                        "diferencia": round(n - a, 4), "coincide": abs(n - a) < 0.005})
    with CONTRASTE_SALIDA.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["sku", "fecha", "precio_anterior", "precio_portal", "diferencia", "coincide"], lineterminator="\n")
        w.writeheader()
        w.writerows(detalle)
    coinciden = sum(d["coincide"] for d in detalle)
    return {"fechas_comparadas": len(detalle), "coinciden": coinciden,
            "difieren": len(detalle) - coinciden,
            "solo_en_copia_anterior": len(set(anteriores) - set(nuevas)),
            "nuevas_en_el_portal": len(set(nuevas) - set(anteriores))}


def escribir_meta(filas: list[dict], desde: int, contraste: dict | None) -> None:
    """Procedencia de la descarga: qué se consultó, cuándo y la huella del archivo resultante."""
    por_sku: dict[str, dict] = {}
    for r in filas:
        d = por_sku.setdefault(r["sku"], {"variedad_sisap": r["variedad_sisap"], "mercado": r["mercado"], "unidad": r["unidad"],
                                           "dias_con_precio": 0, "dias_con_volumen": 0, "desde": r["fecha"], "hasta": r["fecha"]})
        d["dias_con_precio"] += 1
        d["dias_con_volumen"] += r["volumen_t"] is not None
        d["desde"], d["hasta"] = min(d["desde"], r["fecha"]), max(d["hasta"], r["fecha"])
    meta = {
        "fuente": "Ministerio de Desarrollo Agrario y Riego (MIDAGRI), Sistema de Abastecimiento y Precios (SISAP)",
        "portal": "http://sistemas.midagri.gob.pe/sisap/portal2/mayorista/",
        "consulta": {"url": URL, "metodo": "POST", "periodicidad": "intervalo", "variables": ["precio_prom", "volumen"],
                     "desde_anio": desde, "productos": [{k: p[k] for k in ("sku", "mercado", "codigo", "variedad")} for p in PRODUCTOS]},
        "descargado_en": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "script": "ml-service/apf3/descargar_precios.py",
        "filas": len(filas),
        "sha256_csv": hashlib.sha256(CSV_SALIDA.read_bytes()).hexdigest(),
        "por_producto": por_sku,
        "contraste_con_copia_anterior": contraste,
    }
    META_SALIDA.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--desde", type=int, default=2023, help="primer año a descargar")
    args = ap.parse_args()
    anteriores = leer_csv(CSV_SALIDA)
    print(f"Descargando del SISAP (MIDAGRI) desde {args.desde}…")
    filas = descargar(args.desde)
    if not filas:
        raise SystemExit("El SISAP no devolvió datos. Revisa la conexión e inténtalo de nuevo.")
    contraste = contrastar(anteriores, filas) if anteriores else None
    escribir_csv(filas)
    escribir_sql(filas)
    escribir_meta(filas, args.desde, contraste)
    print(f"{len(filas)} cotizaciones reales, del {filas[0]['fecha'] if filas else ''} al {max(r['fecha'] for r in filas)}")
    if contraste:
        print(f"Contraste con la copia anterior: {contraste['coinciden']} de {contraste['fechas_comparadas']} fechas coinciden; "
              f"{contraste['nuevas_en_el_portal']} fechas nuevas.")
    print(f"  {CSV_SALIDA}\n  {META_SALIDA}\n  {SQL_SALIDA}")
