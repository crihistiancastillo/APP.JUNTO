-- =====================================================================
-- Ventas al público DEMO de las últimas 12 semanas: SIMULADAS (origen = 'simulado').
-- Lo que cada socio registre en la app queda como origen = 'real'.
-- Cada socio vende por unidad (kg, botella, lata) lo que compró por mayor,
-- más o menos al ritmo con que compra, probando distintos precios. Con estos
-- registros el ML aprende cuánto cae la venta cuando sube el precio y cuánto
-- venderá cada socio. Elasticidad simulada: lo fresco admite más recargo.
-- =====================================================================
SELECT setseed(0.29);

INSERT INTO venta_minorista (comerciante_id, producto_id, unidades, precio_unitario, fecha, origen)
SELECT cp.comerciante_id, cp.producto_id,
       GREATEST(1, round(
         cp.base * power(v.ratio / 1.3, cp.elasticidad)
         * (1 + 0.012 * (12 - s.semana))                       -- la venta crece un poco cada semana
         * exp(0.15 * (random() + random() + random() - 1.5) * 2)))::int,
       round((cp.costo_unidad * v.ratio)::numeric, 1),
       LEAST(now() - interval '1 hour',
             date_trunc('week', now()) - (s.semana || ' weeks')::interval
             -- de 8 a. m. a 7 p. m. de Lima (UTC-5)
             + (floor(random() * 7) || ' days')::interval + ((13 + floor(random() * 11)) || ' hours')::interval),
       'simulado'
FROM (
  -- Lo que cada socio compró en la cooperativa: vende por semana lo que compra por semana (en 3 ventas).
  SELECT pa.comerciante_id, p.id AS producto_id,
         GREATEST(p.unidades_por_paquete * 0.1,
                  COALESCE(SUM(i.cantidad) FILTER (WHERE pa.estado_pago = 'APROBADO' AND pa.fecha_union >= now() - interval '26 weeks'), 0)
                  * p.unidades_por_paquete / 26.0 / 3) AS base,
         p.precio_unitario * 0.9 / p.unidades_por_paquete AS costo_unidad,
         CASE p.categoria WHEN 'Frutas y verduras' THEN -2.7 WHEN 'Lácteos y huevos' THEN -5.0 ELSE -4.0 END AS elasticidad
  FROM participacion pa JOIN item_pedido i ON i.participacion_id = pa.id JOIN producto p ON p.id = i.producto_id
  GROUP BY pa.comerciante_id, p.id
) cp
CROSS JOIN generate_series(0, 11) AS s(semana)
CROSS JOIN LATERAL (
  -- Dos a cuatro ventas por semana, cada una a un precio entre 15 % y 65 % sobre el costo.
  SELECT 1.15 + random() * 0.5 + 0 * cp.base AS ratio FROM generate_series(1, 2 + floor(random() * 3)::int)
) v;
