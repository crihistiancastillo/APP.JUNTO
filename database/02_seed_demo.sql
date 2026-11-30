-- =====================================================================
-- Datos DEMO de la MiPYME del proyecto: comerciantes del Mercado Unicachi
-- (usuario central: puesto de abarrotes 102), organizados como cooperativa.
--
-- Qué es real y qué es simulado (consigna APF3: todo lo simulado se rotula):
--   REAL      precios mayoristas de Lima (03_precios_reales.sql, MIDAGRI-SISAP)
--             y, desde que se usa la app, todo lo que registran los usuarios.
--   SIMULADO  personas, puestos, RUC y transacciones de este archivo y de los
--             archivos 04 a 06: llevan origen = 'simulado'. Los nombres son
--             seudónimos (Ley N.º 29733: no se publican datos personales reales);
--             el RUC es inventado, con dígito verificador válido.
--
-- Los UUID son fijos. Las contraseñas de prueba están en api/src/credenciales.ts.
-- Ubicación del mercado: aproximada (Comas, Lima Norte). Ajusta el distrito y
-- las coordenadas si tu mercado Unicachi es otro.
-- =====================================================================
SELECT setseed(0.42);

-- ---------- Cooperativa: compra a los mayoristas a nombre de sus socios ----
INSERT INTO cooperativa (razon_social, nombre_corto, ruc, direccion, aporte_pct, dias_max_abierta, horas_respuesta, horas_pago, dias_max_entrega)
VALUES ('Cooperativa de Servicios Múltiples Junto Ltda.', 'Cooperativa Junto', '20619876548',
        'Mercado Unicachi, oficina de la administración, Comas', 2, 7, 24, 48, 3);

-- ---------- Zonas: sectores del mercado (en la app, "comunidades") --------
INSERT INTO zona (id, nombre, distrito, latitud, longitud, radio_km) VALUES
 ('11111111-0000-0000-0000-000000000001', 'Mercado Unicachi · Sector A', 'Comas', -11.9362, -77.0652, 0.5),
 ('11111111-0000-0000-0000-000000000002', 'Mercado Unicachi · Sector C', 'Comas', -11.9366, -77.0646, 0.5),
 ('11111111-0000-0000-0000-000000000003', 'Mercado Unicachi · Sector B', 'Comas', -11.9358, -77.0658, 0.5);

-- ---------- Cuentas con acceso (seudónimos) -------------------------------
INSERT INTO usuario (id, nombre, email, telefono, rol, origen) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000001', 'Crihistian Castillo', 'gerencia.cooperativajunto@gmail.com', '+51 901 245 780', 'ADMINISTRADOR', 'simulado'),
 ('cccccccc-0000-0000-0000-000000000001', 'Zahid Paredes',       'zahid.paredes@gmail.com',             '+51 987 654 321', 'COMERCIANTE', 'simulado'),
 ('cccccccc-0000-0000-0000-000000000002', 'Geremy Gutarra',      'geremy.gutarra@gmail.com',            '+51 986 111 222', 'COMERCIANTE', 'simulado'),
 ('cccccccc-0000-0000-0000-000000000003', 'Carmen Huamán Ríos',  'carmenhuaman.rios@outlook.com',       '+51 985 333 444', 'COMERCIANTE', 'simulado'),
 ('cccccccc-0000-0000-0000-000000000004', 'José Torres León',    'josetorres.leon@gmail.com',           '+51 984 555 666', 'COMERCIANTE', 'simulado'),
 ('cccccccc-0000-0000-0000-000000000005', 'Ana Flores Cárdenas', 'anaflores.cardenas@hotmail.com',      '+51 983 777 888', 'COMERCIANTE', 'simulado'),
 ('cccccccc-0000-0000-0000-000000000006', 'Pedro Rojas Silva',   'pedrorojas.silva@gmail.com',          '+51 982 999 000', 'COMERCIANTE', 'simulado'),
 ('dddddddd-0000-0000-0000-000000000001', 'Julio Sihue',         'distribuidorasol.ventas@gmail.com',   '+51 981 123 456', 'MAYORISTA', 'simulado'),
 ('dddddddd-0000-0000-0000-000000000002', 'Marta Ccori Huallpa', 'agroandes.pedidos@hotmail.com',       '+51 980 654 321', 'MAYORISTA', 'simulado'),
 ('dddddddd-0000-0000-0000-000000000003', 'Jorge Medina Lazo',   'vallefresco.ventas@outlook.com',      '+51 979 222 333', 'MAYORISTA', 'simulado');

-- RUC 10 = persona natural con negocio. NRUS solo emite boletas y tiene tope de compras mensuales.
-- El puesto 102 (abarrotes) es el usuario central del diagnóstico.
INSERT INTO comerciante (usuario_id, ruc, razon_social, nombre_comercial, tipo_negocio, direccion, latitud, longitud, zona_id, regimen_tributario, categoria_nrus, rubro) VALUES
 ('cccccccc-0000-0000-0000-000000000001', '10456789019', 'Zahid Paredes',        'Abarrotes Zahid',   'PUESTO_MERCADO', 'Mercado Unicachi, puesto 102', -11.9362, -77.0652, '11111111-0000-0000-0000-000000000001', 'NRUS', 2,    'ABARROTES'),
 ('cccccccc-0000-0000-0000-000000000002', '10467890129', 'Geremy Gutarra',       'Bodega Don Geremy', 'PUESTO_MERCADO', 'Mercado Unicachi, puesto 105', -11.9362, -77.0653, '11111111-0000-0000-0000-000000000001', 'RMT',  NULL, 'ABARROTES'),
 ('cccccccc-0000-0000-0000-000000000003', '10478901238', 'Carmen Huamán Ríos',   'Frutería Carmen',   'PUESTO_MERCADO', 'Mercado Unicachi, puesto 117', -11.9363, -77.0651, '11111111-0000-0000-0000-000000000001', 'NRUS', 1,    'FRUTAS'),
 ('cccccccc-0000-0000-0000-000000000004', '10489012346', 'José Torres León',     'Bodega Torres',     'PUESTO_MERCADO', 'Mercado Unicachi, puesto 110', -11.9361, -77.0652, '11111111-0000-0000-0000-000000000001', 'RER',  NULL, 'ABARROTES'),
 ('cccccccc-0000-0000-0000-000000000005', '10490123453', 'Ana Flores Cárdenas',  'Minimarket Ana',    'PUESTO_MERCADO', 'Mercado Unicachi, puesto 151', -11.9358, -77.0658, '11111111-0000-0000-0000-000000000003', 'RMT',  NULL, 'ABARROTES'),
 ('cccccccc-0000-0000-0000-000000000006', '10401234565', 'Pedro Rojas Silva',    'Bodega Rojas',      'PUESTO_MERCADO', 'Mercado Unicachi, puesto 156', -11.9359, -77.0657, '11111111-0000-0000-0000-000000000003', 'NRUS', 2,    'ABARROTES');

-- Consejo de administración de cada sector (directiva): los únicos socios que inician compras grupales.
UPDATE comerciante SET es_directiva = true
WHERE usuario_id IN ('cccccccc-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000005');

-- ---------- Otros 22 puestos asociados (simulados, sin acceso a la app) ----
-- Completan la escala del Contrato de Datos de APF2 (150 a 300 registros en
-- tres semanas): 28 puestos entre abarrotes, verduras y frutas. No tienen
-- nombre de persona ni contraseña: solo aportan historial simulado.
CREATE TABLE _puesto_sim (puesto INT, zona UUID, rubro TEXT, regimen TEXT, cat SMALLINT);
INSERT INTO _puesto_sim VALUES
 (103, '11111111-0000-0000-0000-000000000001', 'ABARROTES', 'NRUS', 2), (104, '11111111-0000-0000-0000-000000000001', 'ABARROTES', 'NRUS', 1),
 (106, '11111111-0000-0000-0000-000000000001', 'ABARROTES', 'RER', NULL), (107, '11111111-0000-0000-0000-000000000001', 'ABARROTES', 'NRUS', 2),
 (108, '11111111-0000-0000-0000-000000000001', 'ABARROTES', 'RMT', NULL), (109, '11111111-0000-0000-0000-000000000001', 'ABARROTES', 'NRUS', 2),
 (111, '11111111-0000-0000-0000-000000000001', 'VERDURAS', 'NRUS', 1),   (112, '11111111-0000-0000-0000-000000000001', 'VERDURAS', 'NRUS', 2),
 (113, '11111111-0000-0000-0000-000000000001', 'VERDURAS', 'NRUS', 1),   (114, '11111111-0000-0000-0000-000000000001', 'FRUTAS', 'NRUS', 1),
 (115, '11111111-0000-0000-0000-000000000001', 'ABARROTES', 'NRUS', 2), (116, '11111111-0000-0000-0000-000000000001', 'VERDURAS', 'RER', NULL),
 (152, '11111111-0000-0000-0000-000000000003', 'ABARROTES', 'NRUS', 2), (153, '11111111-0000-0000-0000-000000000003', 'ABARROTES', 'NRUS', 1),
 (154, '11111111-0000-0000-0000-000000000003', 'ABARROTES', 'RER', NULL), (155, '11111111-0000-0000-0000-000000000003', 'ABARROTES', 'NRUS', 2),
 (157, '11111111-0000-0000-0000-000000000003', 'ABARROTES', 'NRUS', 2), (158, '11111111-0000-0000-0000-000000000003', 'VERDURAS', 'NRUS', 1),
 (159, '11111111-0000-0000-0000-000000000003', 'VERDURAS', 'NRUS', 2),   (160, '11111111-0000-0000-0000-000000000003', 'VERDURAS', 'NRUS', 1),
 (161, '11111111-0000-0000-0000-000000000003', 'FRUTAS', 'NRUS', 1),     (162, '11111111-0000-0000-0000-000000000003', 'ABARROTES', 'RMT', NULL);

INSERT INTO usuario (id, nombre, email, rol, origen)
SELECT ('cccccccc-0000-0000-0001-' || lpad(puesto::text, 12, '0'))::uuid, 'Titular del puesto ' || puesto,
       'puesto' || puesto || '@simulado.junto.pe', 'COMERCIANTE', 'simulado'
FROM _puesto_sim;

INSERT INTO comerciante (usuario_id, ruc, razon_social, nombre_comercial, tipo_negocio, direccion, latitud, longitud, zona_id, regimen_tributario, categoria_nrus, rubro)
SELECT ('cccccccc-0000-0000-0001-' || lpad(s.puesto::text, 12, '0'))::uuid,
       -- RUC inventado con dígito verificador válido (módulo 11).
       b.base || (((11 - ((SELECT sum(substr(b.base, i, 1)::int * (ARRAY[5,4,3,2,7,6,5,4,3,2])[i]) FROM generate_series(1, 10) i) % 11)) % 10))::text,
       'Titular del puesto ' || s.puesto, 'Puesto ' || s.puesto || ' · ' || initcap(s.rubro), 'PUESTO_MERCADO',
       'Mercado Unicachi, puesto ' || s.puesto, z.latitud, z.longitud, s.zona, s.regimen, s.cat, s.rubro
FROM _puesto_sim s
JOIN zona z ON z.id = s.zona
CROSS JOIN LATERAL (SELECT '10' || lpad((42000000 + s.puesto * 7919)::text, 8, '0') AS base) b;
DROP TABLE _puesto_sim;

INSERT INTO mayorista (usuario_id, ruc, razon_social, direccion_almacen) VALUES
 ('dddddddd-0000-0000-0000-000000000001', '20512345671', 'Distribuidora Sol S.A.C.', 'Mercado de Productores de Santa Anita, pabellón de abarrotes'),
 ('dddddddd-0000-0000-0000-000000000002', '20603456786', 'AgroAndes E.I.R.L.',       'Gran Mercado Mayorista de Lima, Santa Anita'),
 ('dddddddd-0000-0000-0000-000000000003', '20545678901', 'Valle Fresco S.A.C.',      'Mercado Mayorista N.º 2 de Frutas, La Victoria');

INSERT INTO consentimiento_datos (usuario_id, finalidad, version_politica)
SELECT id, 'Gestión de compras colectivas y notificaciones', '2026.1' FROM usuario;

-- ---------- Catálogo y descuentos por volumen ---------------------------
-- El precio de lista se reemplaza por el promedio mayorista REAL de las últimas
-- cuatro semanas (04_operaciones_demo.sql). Cada producto corresponde a una
-- cotización del SISAP: ver ml-service/apf3/descargar_precios.py.
INSERT INTO producto (id, mayorista_id, sku, nombre, categoria, unidad_medida, precio_unitario, stock, imagen_url, unidades_por_paquete, unidad_venta) VALUES
 ('eeeeeeee-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000002', 'PAP-CAN-50', 'Papa Canchán seleccionada', 'Frutas y verduras', 'saco 50 kg',  95.00, 400, 'https://images.unsplash.com/photo-1644761749152-f5d7371b1561?auto=format&fit=crop&w=900&q=85', 50, 'kg'),
 ('eeeeeeee-0000-0000-0000-000000000002', 'dddddddd-0000-0000-0000-000000000003', 'NAR-VAL-25', 'Naranja Valencia jugosa',   'Frutas y verduras', 'jaba 25 kg',  25.00, 250, 'https://images.unsplash.com/photo-1659356413086-b98e1b07f16e?auto=format&fit=crop&w=900&q=85', 25, 'kg'),
 ('eeeeeeee-0000-0000-0000-000000000003', 'dddddddd-0000-0000-0000-000000000002', 'CEB-ROJ-50', 'Cebolla roja premium',      'Frutas y verduras', 'malla 50 kg', 100.00, 300, 'https://images.unsplash.com/photo-1678294076687-adbfd71176e8?auto=format&fit=crop&w=900&q=85', 50, 'kg'),
 ('eeeeeeee-0000-0000-0000-000000000004', 'dddddddd-0000-0000-0000-000000000001', 'ACE-VEG-12', 'Aceite vegetal x 12',       'Abarrotes',         'caja 12 × 900 ml', 85.00, 500, NULL, 12, 'botella'),
 ('eeeeeeee-0000-0000-0000-000000000005', 'dddddddd-0000-0000-0000-000000000001', 'ARR-SUP-50', 'Arroz superior',            'Abarrotes',         'saco 50 kg', 115.00, 600, NULL, 50, 'kg'),
 ('eeeeeeee-0000-0000-0000-000000000006', 'dddddddd-0000-0000-0000-000000000001', 'AZU-RUB-50', 'Azúcar rubia nacional',     'Abarrotes',         'saco 50 kg', 150.00, 450, NULL, 50, 'kg'),
 ('eeeeeeee-0000-0000-0000-000000000007', 'dddddddd-0000-0000-0000-000000000001', 'LEC-EVA-24', 'Leche evaporada x 24',      'Lácteos y huevos',  'caja 24 latas', 83.00, 350, NULL, 24, 'lata');

INSERT INTO descuento_volumen (producto_id, cantidad_minima, cantidad_maxima, porcentaje) VALUES
 ('eeeeeeee-0000-0000-0000-000000000001', 10, 24,   10.00), ('eeeeeeee-0000-0000-0000-000000000001', 25, 49, 18.00), ('eeeeeeee-0000-0000-0000-000000000001', 50, NULL, 28.00),
 ('eeeeeeee-0000-0000-0000-000000000002', 10, 29,   12.00), ('eeeeeeee-0000-0000-0000-000000000002', 30, NULL, 30.00),
 ('eeeeeeee-0000-0000-0000-000000000003', 15, 39,   15.00), ('eeeeeeee-0000-0000-0000-000000000003', 40, NULL, 27.00),
 ('eeeeeeee-0000-0000-0000-000000000004', 20, 59,    4.00), ('eeeeeeee-0000-0000-0000-000000000004', 60, NULL,  7.00),
 ('eeeeeeee-0000-0000-0000-000000000005', 20, 49,    6.00), ('eeeeeeee-0000-0000-0000-000000000005', 50, NULL, 12.50),
 ('eeeeeeee-0000-0000-0000-000000000006', 20, 39,    6.00), ('eeeeeeee-0000-0000-0000-000000000006', 40, NULL, 13.00),
 ('eeeeeeee-0000-0000-0000-000000000007', 30, 79,    8.00), ('eeeeeeee-0000-0000-0000-000000000007', 80, NULL, 14.00);
