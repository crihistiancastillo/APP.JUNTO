-- =====================================================================
-- Historial SIMULADO de compras colectivas (origen = 'simulado'), calibrado
-- con los precios mayoristas REALES del MIDAGRI-SISAP (tabla precio_mercado).
--
-- Unidad: una fila por puesto, producto y semana (su parte en el lote semanal).
-- Es el dataset del Contrato de Datos de APF2: id_pedido, id_comerciante,
-- id_producto, cantidad_solicitada, fecha_registro, estado_lote.
--
-- Procedimiento (documentado en docs/APF3.md):
--   cantidad = base del producto × tamaño del puesto × afinidad puesto-producto
--              × estacionalidad × efecto del precio real × ruido
--   · tamaño del puesto      uniforme 0.7 a 1.5 (máximo 0.8 en el NRUS cat. 1 y 1.15 en la cat. 2,
--                            para respetar su tope mensual de compras)
--   · afinidad               uniforme 0.75 a 1.25
--   · estacionalidad         semanas de pago (día 15 y fin de mes), feriados nacionales,
--                            campaña navideña, Fiestas Patrias y verano (naranja)
--   · efecto del precio      (precio real de la semana anterior / promedio real de las
--                            8 semanas previas) ^ −elasticidad, entre 0.6 y 1.6
--   · ruido                  lognormal del puesto (σ = 0.18) y del mercado (σ = 0.06)
--   · stock                  si un puesto pidió de más una semana, a la siguiente pide menos
--                            (el ruido del puesto resta 0.45 del de la semana anterior)
--   · participación          el puesto pide esa semana con probabilidad 0.90
--   · adopción               los puestos se asocian entre 180 y 20 semanas atrás
--   · lote fallido           si el volumen no llega al primer tramo de descuento, se cancela
--   · pago fuera de plazo    5 % de las partes (pierden su lugar, sin cobro)
-- Los multiplicadores de estacionalidad y las elasticidades son SUPUESTOS del equipo:
-- hay que confirmarlos con el puesto 102 y reemplazarlos por lo que muestren las
-- compras reales que capture el MVP.
-- Semilla: los números salen de md5('junto-apf3-2026|clave'), así que el historial
-- es el mismo cada vez que se crea la base y solo crece con las semanas nuevas.
-- =====================================================================

CREATE OR REPLACE FUNCTION junto_u(clave TEXT) RETURNS DOUBLE PRECISION LANGUAGE sql IMMUTABLE AS $$
  SELECT (('x' || substr(md5('junto-apf3-2026|' || clave), 1, 8))::bit(32)::bigint) / 4294967296.0
$$;
-- Normal estándar (Box-Muller).
CREATE OR REPLACE FUNCTION junto_z(clave TEXT) RETURNS DOUBLE PRECISION LANGUAGE sql IMMUTABLE AS $$
  SELECT sqrt(-2 * ln(greatest(junto_u(clave || '|a'), 1e-9))) * cos(2 * pi() * junto_u(clave || '|b'))
$$;

-- ---------- Calendario real: feriados nacionales del Perú -----------------
CREATE TABLE _sim_feriado AS
SELECT make_date(a, m, d) AS fecha
FROM generate_series(2023, 2027) a
CROSS JOIN (VALUES (1,1), (5,1), (6,7), (6,29), (7,23), (7,28), (7,29), (8,6), (8,30), (10,8), (11,1), (12,8), (12,9), (12,25)) AS f(m, d)
UNION ALL  -- Jueves y Viernes Santo
SELECT v::date FROM (VALUES ('2023-04-06'), ('2023-04-07'), ('2024-03-28'), ('2024-03-29'), ('2025-04-17'), ('2025-04-18'),
                            ('2026-04-02'), ('2026-04-03'), ('2027-03-25'), ('2027-03-26')) AS s(v);

-- ---------- Semanas del historial (lunes), hasta la última semana completa -
CREATE TABLE _sim_semana AS
SELECT s.semana::date AS semana,
       (SELECT count(*) FROM generate_series(s.semana, s.semana + interval '6 days', interval '1 day') d
         WHERE extract(day FROM d) = 15 OR extract(day FROM d + interval '1 day') = 1)::int AS dias_pago,
       (SELECT count(*) FROM _sim_feriado f WHERE f.fecha BETWEEN s.semana::date AND s.semana::date + 6)::int AS feriados,
       (EXISTS (SELECT 1 FROM generate_series(s.semana, s.semana + interval '6 days', interval '1 day') d
                WHERE extract(month FROM d) = 12 AND extract(day FROM d) BETWEEN 8 AND 31))::int AS navidad,
       (EXISTS (SELECT 1 FROM generate_series(s.semana, s.semana + interval '6 days', interval '1 day') d
                WHERE extract(month FROM d) = 7 AND extract(day FROM d) = 28))::int AS patrias,
       (extract(month FROM s.semana) IN (1, 2, 3))::int AS verano
FROM generate_series(
       GREATEST(date_trunc('week', now()) - interval '130 weeks',
                (SELECT min(semana) + 70 FROM precio_mercado)::timestamptz),   -- 10 semanas de precios previos
       date_trunc('week', now()) - interval '1 week', interval '1 week') AS s(semana);

-- ---------- Precio real por semana (si falta una semana, vale la anterior) -
CREATE TABLE _sim_precio AS
SELECT x.*, lag(x.precio) OVER w AS precio_ant,
       avg(x.precio) OVER (w ROWS BETWEEN 9 PRECEDING AND 2 PRECEDING) AS media8
FROM (SELECT p.id AS producto_id, s.semana::date AS semana, pm.precio_prom::float8 AS precio, pm.factor_paquete::float8 AS factor
      FROM producto p
      CROSS JOIN generate_series((SELECT min(semana) FROM precio_mercado)::timestamp,
                                 date_trunc('week', now())::timestamp, interval '1 week') AS s(semana)
      CROSS JOIN LATERAL (SELECT precio_prom, factor_paquete FROM precio_mercado m
                          WHERE m.producto_id = p.id AND m.semana <= s.semana::date ORDER BY m.semana DESC LIMIT 1) pm) x
WINDOW w AS (PARTITION BY x.producto_id ORDER BY x.semana);

-- ---------- Puestos: tamaño y semana en que se asociaron -------------------
CREATE TABLE _sim_socio AS
SELECT c.usuario_id, c.zona_id, c.rubro,
       LEAST(0.7 + 0.8 * junto_u(c.usuario_id::text || '|tam'),
             CASE WHEN c.regimen_tributario <> 'NRUS' THEN 9 WHEN c.categoria_nrus = 1 THEN 0.8 ELSE 1.15 END) AS tam,  -- el NRUS tiene tope de compras
       (date_trunc('week', now()) - make_interval(weeks => CASE
          WHEN c.es_directiva THEN 400                                            -- fundadores
          WHEN u.email LIKE '%@simulado.junto.pe' THEN 20 + floor(junto_u(c.usuario_id::text || '|ing') * 160)::int
          ELSE 40 + floor(junto_u(c.usuario_id::text || '|ing') * 30)::int        -- cuentas con acceso: 40 a 70 semanas
        END))::date AS ingreso
FROM comerciante c JOIN usuario u ON u.id = c.usuario_id;

-- ---------- Parámetros por producto y por rubro ----------------------------
CREATE TABLE _sim_param AS
SELECT p.id AS producto_id, row_number() OVER (ORDER BY p.sku) AS idx, v.*
FROM (VALUES
 --  sku,        base, elast, quincena, feriado, navidad, patrias, verano
 ('ARR-SUP-50',  2.6,  0.40,  0.22,     0.06,    0.20,    0.15,    0.00),
 ('AZU-RUB-50',  1.6,  0.40,  0.18,     0.06,    0.45,    0.15,    0.00),
 ('ACE-VEG-12',  2.2,  0.50,  0.22,     0.06,    0.25,    0.15,    0.00),
 ('LEC-EVA-24',  2.4,  0.30,  0.18,     0.06,    0.55,    0.10,    0.00),
 ('PAP-CAN-50',  4.5,  0.80,  0.08,     0.08,    0.15,    0.20,    0.00),
 ('CEB-ROJ-50',  2.4,  0.70,  0.08,     0.08,    0.15,    0.20,    0.00),
 ('NAR-VAL-25',  5.0,  0.90,  0.05,     0.00,    0.00,    0.05,    0.25)
) AS v(sku, base, elast, s_quincena, s_feriado, s_navidad, s_patrias, s_verano)
JOIN producto p ON p.sku = v.sku;

CREATE TABLE _sim_lleva AS  -- probabilidad de que un puesto de ese rubro venda el producto
SELECT * FROM (VALUES
 ('ABARROTES', 'ARR-SUP-50', 0.95), ('ABARROTES', 'AZU-RUB-50', 0.90), ('ABARROTES', 'ACE-VEG-12', 0.90),
 ('ABARROTES', 'LEC-EVA-24', 0.85), ('ABARROTES', 'PAP-CAN-50', 0.15), ('ABARROTES', 'CEB-ROJ-50', 0.15),
 ('VERDURAS',  'PAP-CAN-50', 0.95), ('VERDURAS',  'CEB-ROJ-50', 0.90), ('VERDURAS',  'NAR-VAL-25', 0.25),
 ('VERDURAS',  'ARR-SUP-50', 0.10), ('FRUTAS',    'NAR-VAL-25', 0.95)
) AS v(rubro, sku, prob);

-- ---------- Lo que pidió cada puesto cada semana ---------------------------
CREATE TABLE _sim_part AS
SELECT s.semana, pa.producto_id, pa.idx, so.usuario_id AS comerciante_id, so.zona_id,
       round((pr.precio * pr.factor)::numeric, 1) AS precio_lista,
       GREATEST(1, round(
         pa.base * so.tam * (0.75 + 0.5 * junto_u(so.usuario_id::text || pa.sku || '|af'))
         * (1 + pa.s_quincena * s.dias_pago) * (1 + pa.s_feriado * LEAST(s.feriados, 1))
         * (1 + pa.s_navidad * s.navidad) * (1 + pa.s_patrias * s.patrias) * (1 + pa.s_verano * s.verano)
         * LEAST(1.6, GREATEST(0.6, power(pr.precio_ant / pr.media8, -pa.elast)))
         * exp(0.18 * (junto_z(so.usuario_id::text || pa.sku || s.semana::text)
                       - 0.45 * junto_z(so.usuario_id::text || pa.sku || (s.semana - 7)::text)))
         * exp(0.06 * junto_z(pa.sku || s.semana::text))
       ))::int AS cantidad,
       junto_u(so.usuario_id::text || pa.sku || s.semana::text || '|pago') AS u_pago,
       junto_u(so.usuario_id::text || pa.sku || s.semana::text || '|hora') AS u_hora
FROM _sim_semana s
CROSS JOIN _sim_param pa
JOIN _sim_precio pr ON pr.producto_id = pa.producto_id AND pr.semana = s.semana
JOIN _sim_socio so ON so.ingreso <= s.semana
JOIN _sim_lleva l ON l.rubro = so.rubro AND l.sku = pa.sku
WHERE junto_u(so.usuario_id::text || pa.sku || '|lleva') < l.prob
  AND junto_u(so.usuario_id::text || pa.sku || s.semana::text || '|va') < 0.90;

-- ---------- Consolidado semanal por producto: tramo de descuento -----------
CREATE TABLE _sim_cons AS
SELECT t.semana, t.producto_id, md5('cons|' || t.semana || t.producto_id)::uuid AS id, t.pedidas, t.zonas, t.zona_unica,
       (SELECT max(d.porcentaje) FROM descuento_volumen d WHERE d.producto_id = t.producto_id AND d.cantidad_minima <= t.pedidas) AS dcto,
       (SELECT min(d.cantidad_minima) FROM descuento_volumen d WHERE d.producto_id = t.producto_id) AS minimo,
       (t.semana::timestamp + interval '13 hours') AT TIME ZONE 'UTC' AS abre   -- lunes, 8 a. m. de Lima
FROM (SELECT semana, producto_id, sum(cantidad)::int AS pedidas, count(DISTINCT zona_id)::int AS zonas,
             (array_agg(DISTINCT zona_id))[1] AS zona_unica
      FROM _sim_part GROUP BY 1, 2) t;

INSERT INTO pedido_consolidado (id, mayorista_id, zona_id, total_unidades, monto_bruto, porcentaje_descuento, monto_neto, estado, cluster_id, fecha_consolidacion)
SELECT c.id, p.mayorista_id, CASE WHEN c.zonas = 1 THEN c.zona_unica END, 0, 0, c.dcto, 0, 'ACEPTADO', 0, c.abre + interval '3 days 2 hours'
FROM _sim_cons c JOIN producto p ON p.id = c.producto_id
WHERE c.dcto IS NOT NULL;

-- ---------- Un lote por sector, producto y semana --------------------------
INSERT INTO pedido_grupal (id, codigo, creador_id, mayorista_id, producto_id, zona_id, pedido_consolidado_id, estado, meta_unidades,
                           fecha_creacion, fecha_limite, fecha_cierre, fecha_limite_pago, origen)
SELECT md5('lote|' || t.semana || t.producto_id || t.zona_id)::uuid,
       'H' || to_char(t.semana, 'IYIW') || '-' || t.idx || CASE WHEN z.nombre LIKE '%Sector A' THEN 'A' WHEN z.nombre LIKE '%Sector B' THEN 'B' ELSE 'C' END,
       (SELECT usuario_id FROM comerciante d WHERE d.zona_id = t.zona_id ORDER BY d.es_directiva DESC, d.usuario_id LIMIT 1),
       p.mayorista_id, t.producto_id, t.zona_id, CASE WHEN c.dcto IS NOT NULL THEN c.id END,
       CASE WHEN c.dcto IS NOT NULL THEN 'ENTREGADO' ELSE 'CANCELADO' END::estado_pedido,
       GREATEST(c.minimo, round(t.pedidas * (0.9 + 0.3 * junto_u('meta' || t.semana || t.producto_id || t.zona_id)))::int),
       c.abre, c.abre + interval '3 days', c.abre + interval '3 days',
       CASE WHEN c.dcto IS NOT NULL THEN c.abre + interval '5 days 2 hours' END, 'simulado'
FROM (SELECT semana, producto_id, idx, zona_id, sum(cantidad)::int AS pedidas FROM _sim_part GROUP BY 1, 2, 3, 4) t
JOIN _sim_cons c ON c.semana = t.semana AND c.producto_id = t.producto_id
JOIN producto p ON p.id = t.producto_id
JOIN zona z ON z.id = t.zona_id;

-- ---------- La parte de cada puesto ----------------------------------------
-- Con descuento si el lote llegó al volumen mayorista; 5 % no paga a tiempo y pierde su lugar.
CREATE TABLE _sim_fila AS
SELECT md5('part|' || a.semana || a.producto_id || a.comerciante_id)::uuid AS id,
       md5('lote|' || a.semana || a.producto_id || a.zona_id)::uuid AS lote_id,
       a.*, c.id AS cons_id, c.dcto, c.abre,
       CASE WHEN c.dcto IS NULL THEN a.precio_lista ELSE round(a.precio_lista * (1 - c.dcto / 100), 2) END AS precio,
       CASE WHEN c.dcto IS NULL THEN 'PENDIENTE' WHEN a.u_pago < 0.05 THEN 'VENCIDO' ELSE 'APROBADO' END AS estado_pago
FROM _sim_part a JOIN _sim_cons c ON c.semana = a.semana AND c.producto_id = a.producto_id;

INSERT INTO participacion (id, pedido_grupal_id, comerciante_id, fecha_union, subtotal, aporte, estado_pago, origen)
SELECT id, lote_id, comerciante_id, abre + make_interval(mins => (u_hora * 60 * 60)::int),
       cantidad * precio, CASE WHEN dcto IS NULL THEN 0 ELSE round(cantidad * precio * 0.02, 2) END,
       estado_pago::estado_pago, 'simulado'
FROM _sim_fila;

INSERT INTO item_pedido (participacion_id, producto_id, cantidad, precio_unitario)
SELECT id, producto_id, cantidad, precio FROM _sim_fila;

INSERT INTO pago (participacion_id, monto, metodo, estado, pasarela, id_transaccion_externa, fecha)
SELECT id, cantidad * precio + round(cantidad * precio * 0.02, 2),
       (ARRAY['YAPE', 'YAPE', 'PLIN', 'TARJETA', 'TRANSFERENCIA'])[1 + floor(u_hora * 5)::int]::metodo_pago,
       'APROBADO', 'fake', 'sim_' || left(id::text, 8), abre + interval '3 days 4 hours' + make_interval(mins => (u_pago * 40 * 60)::int)
FROM _sim_fila WHERE estado_pago = 'APROBADO';

-- Totales de cada consolidado con lo efectivamente pagado.
UPDATE pedido_consolidado pc SET total_unidades = t.unidades, monto_bruto = t.bruto, monto_neto = t.neto
FROM (SELECT cons_id, sum(cantidad)::int AS unidades, sum(cantidad * precio_lista) AS bruto, sum(cantidad * precio) AS neto
      FROM _sim_fila WHERE estado_pago = 'APROBADO' GROUP BY 1) t
WHERE t.cons_id = pc.id;

INSERT INTO entrega (pedido_consolidado_id, fecha_programada, fecha_entrega, estado, direccion)
SELECT id, (abre + interval '6 days')::date, abre + interval '6 days 2 hours', 'ENTREGADA', 'Mercado Unicachi, puerta principal'
FROM _sim_cons WHERE dcto IS NOT NULL;

-- Historial semanal por sector (lo mismo que la app registra al entregar).
INSERT INTO historial_demanda (zona_id, producto_id, semana, cantidad)
SELECT zona_id, producto_id, semana, sum(cantidad)::int
FROM _sim_fila WHERE estado_pago = 'APROBADO' GROUP BY 1, 2, 3;

DROP TABLE _sim_fila, _sim_cons, _sim_part, _sim_lleva, _sim_param, _sim_socio, _sim_precio, _sim_semana, _sim_feriado;
DROP FUNCTION junto_z(TEXT);
DROP FUNCTION junto_u(TEXT);
