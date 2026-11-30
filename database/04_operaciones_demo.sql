-- =====================================================================
-- Estado operativo DEMO: compras abiertas, por consolidar y en reparto, para
-- recorrer la app. Son registros SIMULADOS (origen = 'simulado').
-- Los precios salen del precio de lista, que es REAL (MIDAGRI-SISAP).
-- =====================================================================

-- ---------- Precio de lista = promedio mayorista real de 4 semanas ---------
-- Precio por kg, litro o lata publicado por el SISAP × lo que trae el paquete.
UPDATE producto p SET precio_unitario = r.precio
FROM (SELECT producto_id, round((avg(precio_prom) * max(factor_paquete))::numeric, 1) AS precio
      FROM (SELECT *, row_number() OVER (PARTITION BY producto_id ORDER BY semana DESC) AS n FROM precio_mercado) x
      WHERE n <= 4 GROUP BY producto_id) r
WHERE r.producto_id = p.id;

-- ---------- Pedidos grupales abiertos (pantalla "Pedidos por completar") -
INSERT INTO pedido_grupal (id, codigo, creador_id, mayorista_id, producto_id, zona_id, estado, meta_unidades, fecha_creacion, fecha_limite, origen) VALUES
 ('ffffffff-0000-0000-0000-000000000001', 'JNT-0101', 'cccccccc-0000-0000-0000-000000000002', 'dddddddd-0000-0000-0000-000000000002', 'eeeeeeee-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'ABIERTO', 50, now() - interval '19 hours', now() + interval '5 hours', 'simulado'),
 ('ffffffff-0000-0000-0000-000000000002', 'JNT-0102', 'cccccccc-0000-0000-0000-000000000003', 'dddddddd-0000-0000-0000-000000000003', 'eeeeeeee-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', 'ABIERTO', 30, now() - interval '10 hours', now() + interval '1 day', 'simulado'),
 ('ffffffff-0000-0000-0000-000000000003', 'JNT-0103', 'cccccccc-0000-0000-0000-000000000005', 'dddddddd-0000-0000-0000-000000000002', 'eeeeeeee-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000003', 'ABIERTO', 40, now() - interval '6 hours',  now() + interval '2 days', 'simulado');

-- ---------- Pedidos cerrados listos para consolidar (demo del ML) --------
-- Dos pedidos de aceite de sectores vecinos: el clustering los junta y el
-- volumen combinado (64 cajas) alcanza el tramo de 7 % de descuento.
INSERT INTO pedido_grupal (id, codigo, creador_id, mayorista_id, producto_id, zona_id, estado, meta_unidades, fecha_creacion, fecha_limite, fecha_cierre, origen) VALUES
 ('ffffffff-0000-0000-0000-000000000004', 'JNT-0098', 'cccccccc-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000001', 'CERRADO', 40, now() - interval '3 days', now() - interval '2 hours', now() - interval '2 hours', 'simulado'),
 ('ffffffff-0000-0000-0000-000000000005', 'JNT-0099', 'cccccccc-0000-0000-0000-000000000006', 'dddddddd-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000003', 'CERRADO', 30, now() - interval '2 days', now() - interval '1 hour',  now() - interval '1 hour', 'simulado');

-- ---------- Pedido ya aceptado y en reparto (seguimiento + entregas) -----
-- 52 sacos de arroz: tramo de 12.5 % de descuento.
INSERT INTO pedido_consolidado (id, mayorista_id, zona_id, total_unidades, monto_bruto, porcentaje_descuento, monto_neto, estado, fecha_consolidacion)
SELECT 'bbbbbbbb-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001',
       52, 52 * precio_unitario, 12.50, 52 * round(precio_unitario * 0.875, 2), 'ACEPTADO', now() - interval '2 days'
FROM producto WHERE id = 'eeeeeeee-0000-0000-0000-000000000005';

INSERT INTO pedido_grupal (id, codigo, creador_id, mayorista_id, producto_id, zona_id, pedido_consolidado_id, estado, meta_unidades, fecha_creacion, fecha_limite, fecha_cierre, fecha_limite_pago, origen) VALUES
 ('ffffffff-0000-0000-0000-000000000006', 'JNT-0091', 'cccccccc-0000-0000-0000-000000000003', 'dddddddd-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-000000000005', '11111111-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'EN_REPARTO', 50, now() - interval '5 days', now() - interval '3 days', now() - interval '3 days 4 hours', now() - interval '1 day', 'simulado');

INSERT INTO participacion (id, pedido_grupal_id, comerciante_id, estado_pago, origen) VALUES
 ('99999999-0001-0000-0000-000000000001', 'ffffffff-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', 'PENDIENTE', 'simulado'),
 ('99999999-0001-0000-0000-000000000002', 'ffffffff-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000002', 'PENDIENTE', 'simulado'),
 ('99999999-0001-0000-0000-000000000003', 'ffffffff-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000003', 'PENDIENTE', 'simulado'),
 ('99999999-0001-0000-0000-000000000004', 'ffffffff-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000004', 'PENDIENTE', 'simulado'),
 ('99999999-0002-0000-0000-000000000001', 'ffffffff-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000002', 'PENDIENTE', 'simulado'),
 ('99999999-0002-0000-0000-000000000002', 'ffffffff-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000003', 'PENDIENTE', 'simulado'),
 ('99999999-0003-0000-0000-000000000001', 'ffffffff-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-000000000005', 'PENDIENTE', 'simulado'),
 ('99999999-0003-0000-0000-000000000002', 'ffffffff-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-000000000006', 'PENDIENTE', 'simulado'),
 ('99999999-0004-0000-0000-000000000001', 'ffffffff-0000-0000-0000-000000000004', 'cccccccc-0000-0000-0000-000000000001', 'PENDIENTE', 'simulado'),
 ('99999999-0004-0000-0000-000000000002', 'ffffffff-0000-0000-0000-000000000004', 'cccccccc-0000-0000-0000-000000000002', 'PENDIENTE', 'simulado'),
 ('99999999-0004-0000-0000-000000000003', 'ffffffff-0000-0000-0000-000000000004', 'cccccccc-0000-0000-0000-000000000004', 'PENDIENTE', 'simulado'),
 ('99999999-0005-0000-0000-000000000001', 'ffffffff-0000-0000-0000-000000000005', 'cccccccc-0000-0000-0000-000000000005', 'PENDIENTE', 'simulado'),
 ('99999999-0005-0000-0000-000000000002', 'ffffffff-0000-0000-0000-000000000005', 'cccccccc-0000-0000-0000-000000000006', 'PENDIENTE', 'simulado'),
 ('99999999-0006-0000-0000-000000000001', 'ffffffff-0000-0000-0000-000000000006', 'cccccccc-0000-0000-0000-000000000001', 'APROBADO', 'simulado'),
 ('99999999-0006-0000-0000-000000000002', 'ffffffff-0000-0000-0000-000000000006', 'cccccccc-0000-0000-0000-000000000002', 'APROBADO', 'simulado'),
 ('99999999-0006-0000-0000-000000000003', 'ffffffff-0000-0000-0000-000000000006', 'cccccccc-0000-0000-0000-000000000003', 'APROBADO', 'simulado'),
 ('99999999-0006-0000-0000-000000000004', 'ffffffff-0000-0000-0000-000000000006', 'cccccccc-0000-0000-0000-000000000004', 'APROBADO', 'simulado');

-- Cantidades pedidas; el precio es el de lista, salvo en el pedido ya aceptado (con su 12.5 % de descuento).
INSERT INTO item_pedido (participacion_id, producto_id, cantidad, precio_unitario)
SELECT v.participacion::uuid, p.id, v.cantidad,
       CASE WHEN v.participacion LIKE '99999999-0006-%' THEN round(p.precio_unitario * 0.875, 2) ELSE p.precio_unitario END
FROM (VALUES
 ('99999999-0001-0000-0000-000000000001', 'PAP-CAN-50',  8), ('99999999-0001-0000-0000-000000000002', 'PAP-CAN-50', 12),
 ('99999999-0001-0000-0000-000000000003', 'PAP-CAN-50', 10), ('99999999-0001-0000-0000-000000000004', 'PAP-CAN-50', 11),
 ('99999999-0002-0000-0000-000000000001', 'NAR-VAL-25', 10), ('99999999-0002-0000-0000-000000000002', 'NAR-VAL-25',  9),
 ('99999999-0003-0000-0000-000000000001', 'CEB-ROJ-50', 10), ('99999999-0003-0000-0000-000000000002', 'CEB-ROJ-50',  7),
 ('99999999-0004-0000-0000-000000000001', 'ACE-VEG-12', 14), ('99999999-0004-0000-0000-000000000002', 'ACE-VEG-12', 12),
 ('99999999-0004-0000-0000-000000000003', 'ACE-VEG-12', 10), ('99999999-0005-0000-0000-000000000001', 'ACE-VEG-12', 16),
 ('99999999-0005-0000-0000-000000000002', 'ACE-VEG-12', 12),
 ('99999999-0006-0000-0000-000000000001', 'ARR-SUP-50',  2), ('99999999-0006-0000-0000-000000000002', 'ARR-SUP-50', 20),
 ('99999999-0006-0000-0000-000000000003', 'ARR-SUP-50', 15), ('99999999-0006-0000-0000-000000000004', 'ARR-SUP-50', 15)
) AS v(participacion, sku, cantidad) JOIN producto p ON p.sku = v.sku;

UPDATE participacion pa SET subtotal = s.total
FROM (SELECT participacion_id, SUM(cantidad * precio_unitario) AS total FROM item_pedido GROUP BY 1) s
WHERE s.participacion_id = pa.id;

INSERT INTO oferta (pedido_consolidado_id, mayorista_id, porcentaje_descuento, monto_final, estado, fecha_respuesta)
SELECT id, mayorista_id, porcentaje_descuento, monto_neto, 'ACEPTADA', now() - interval '2 days'
FROM pedido_consolidado WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001';

-- Cada socio paga a la cooperativa su parte más el aporte al fondo (2 %).
UPDATE participacion SET aporte = round(subtotal * 0.02, 2) WHERE pedido_grupal_id = 'ffffffff-0000-0000-0000-000000000006';

INSERT INTO pago (participacion_id, monto, metodo, estado, pasarela, id_transaccion_externa, fecha)
SELECT id, subtotal + aporte, 'YAPE', 'APROBADO', 'fake', 'demo_' || left(id::text, 8), now() - interval '1 day 6 hours'
FROM participacion WHERE pedido_grupal_id = 'ffffffff-0000-0000-0000-000000000006';

INSERT INTO entrega (pedido_consolidado_id, fecha_programada, estado, direccion) VALUES
 ('bbbbbbbb-0000-0000-0000-000000000001', current_date, 'EN_CAMINO', 'Mercado Unicachi, puerta principal');

-- ---------- Notificaciones de ejemplo -----------------------------------
INSERT INTO notificacion (usuario_id, titulo, mensaje, tipo, referencia) VALUES
 ('cccccccc-0000-0000-0000-000000000001', 'Tu arroz está en camino', 'Distribuidora Sol entrega hoy entre 2:00 y 4:00 p. m.', 'ENTREGA', 'ffffffff-0000-0000-0000-000000000006'),
 ('cccccccc-0000-0000-0000-000000000001', 'Faltan 9 sacos para la meta', 'La compra de papa Canchán cierra en 5 horas.', 'PEDIDO', 'ffffffff-0000-0000-0000-000000000001');
