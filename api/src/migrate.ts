/** Cambios de esquema idempotentes: se aplican al arrancar, también sobre bases ya creadas. */
import { CUENTAS_DEMO } from "./credenciales.js";
import { query } from "./db.js";

type Cambio = string | [sql: string, params: unknown[]];

const FOTOS_DEMO: [sku: string, foto: string][] = [
  ["ACE-VEG-12", "photo-1474979266404-7eaacbcd87c5"], // botella de aceite
  ["ARR-SUP-50", "photo-1586201375761-83865001e31c"], // granos de arroz
  ["AZU-RUB-50", "photo-1610725664285-7c57e6eeac3f"], // saco a granel
  ["LEC-EVA-24", "photo-1550583724-b2692b85b150"], // leche
];

const CAMBIOS: Cambio[] = [
  "ALTER TABLE usuario ADD COLUMN IF NOT EXISTS password_hash TEXT",
  "ALTER TABLE usuario ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE usuario ADD COLUMN IF NOT EXISTS ultimo_acceso TIMESTAMPTZ",
  `CREATE TABLE IF NOT EXISTS auditoria (
     id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     admin_id   UUID REFERENCES usuario(id) ON DELETE SET NULL,
     accion     TEXT NOT NULL,
     usuario_id UUID REFERENCES usuario(id) ON DELETE SET NULL,
     detalle    TEXT,
     fecha      TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  "CREATE INDEX IF NOT EXISTS pago_fecha_idx ON pago (fecha) WHERE estado = 'APROBADO'",
  "ALTER TABLE comerciante ADD COLUMN IF NOT EXISTS es_directiva BOOLEAN NOT NULL DEFAULT false",
  "ALTER TABLE pedido_grupal ADD COLUMN IF NOT EXISTS producto_id UUID REFERENCES producto(id)",
  // Cada pedido grupal es de un solo producto, aunque nadie se haya sumado todavía.
  `UPDATE pedido_grupal pg SET producto_id = (
     SELECT i.producto_id FROM participacion pa JOIN item_pedido i ON i.participacion_id = pa.id
     WHERE pa.pedido_grupal_id = pg.id LIMIT 1)
   WHERE pg.producto_id IS NULL`,
  "ALTER TABLE producto ADD COLUMN IF NOT EXISTS unidades_por_paquete INTEGER NOT NULL DEFAULT 1",
  "ALTER TABLE producto ADD COLUMN IF NOT EXISTS unidad_venta TEXT NOT NULL DEFAULT 'unidad'",
  // Presentaciones del catálogo demo; solo se aplica a los productos sin dato.
  `UPDATE producto p SET unidades_por_paquete = d.unidades, unidad_venta = d.unidad
   FROM (VALUES ('PAP-CAN-50', 50, 'kg'), ('NAR-VAL-25', 25, 'kg'), ('CEB-ROJ-50', 50, 'kg'), ('ACE-VEG-12', 12, 'botella'),
                ('ARR-SUP-50', 50, 'kg'), ('AZU-RUB-50', 50, 'kg'), ('LEC-EVA-24', 24, 'lata')) AS d(sku, unidades, unidad)
   WHERE p.sku = d.sku AND p.unidades_por_paquete = 1`,
  // Modelo cooperativo: plazos máximos, aporte al fondo, régimen tributario y ventas al público.
  "ALTER TYPE estado_pago ADD VALUE IF NOT EXISTS 'VENCIDO'",
  `CREATE TABLE IF NOT EXISTS cooperativa (
     id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id), razon_social TEXT NOT NULL, nombre_corto TEXT NOT NULL,
     ruc CHAR(11) NOT NULL, direccion TEXT NOT NULL,
     aporte_pct NUMERIC(4,2) NOT NULL DEFAULT 2 CHECK (aporte_pct >= 0 AND aporte_pct <= 10),
     dias_max_abierta INTEGER NOT NULL DEFAULT 7 CHECK (dias_max_abierta BETWEEN 1 AND 15),
     horas_respuesta INTEGER NOT NULL DEFAULT 24 CHECK (horas_respuesta BETWEEN 1 AND 72),
     horas_pago INTEGER NOT NULL DEFAULT 48 CHECK (horas_pago BETWEEN 1 AND 120),
     dias_max_entrega INTEGER NOT NULL DEFAULT 3 CHECK (dias_max_entrega BETWEEN 1 AND 10)
   )`,
  `INSERT INTO cooperativa (razon_social, nombre_corto, ruc, direccion)
   VALUES ('Cooperativa de Servicios Múltiples Junto Ltda.', 'Cooperativa Junto', '20619876548', 'Av. Angamos Este 1550, Surquillo')
   ON CONFLICT (id) DO NOTHING`,
  `ALTER TABLE comerciante ADD COLUMN IF NOT EXISTS regimen_tributario TEXT NOT NULL DEFAULT 'NRUS'
     CHECK (regimen_tributario IN ('NRUS', 'RER', 'RMT', 'GENERAL'))`,
  "ALTER TABLE comerciante ADD COLUMN IF NOT EXISTS categoria_nrus SMALLINT CHECK (categoria_nrus IN (1, 2))",
  "ALTER TABLE pedido_grupal ADD COLUMN IF NOT EXISTS fecha_limite_pago TIMESTAMPTZ",
  "ALTER TABLE participacion ADD COLUMN IF NOT EXISTS aporte NUMERIC(12,2) NOT NULL DEFAULT 0",
  `CREATE TABLE IF NOT EXISTS venta_minorista (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     comerciante_id UUID NOT NULL REFERENCES comerciante(usuario_id) ON DELETE CASCADE,
     producto_id UUID NOT NULL REFERENCES producto(id),
     unidades INTEGER NOT NULL CHECK (unidades > 0),
     precio_unitario NUMERIC(10,2) NOT NULL CHECK (precio_unitario > 0),
     fecha TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  "CREATE INDEX IF NOT EXISTS venta_minorista_comerciante_id_fecha_idx ON venta_minorista (comerciante_id, fecha)",
  // APF3: rótulo real | simulado, giro del puesto y precios mayoristas reales (MIDAGRI-SISAP).
  ...["usuario", "pedido_grupal", "participacion", "venta_minorista"].map((t) =>
    `ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'real' CHECK (origen IN ('real', 'simulado'))`),
  "ALTER TABLE comerciante ADD COLUMN IF NOT EXISTS rubro TEXT",
  `CREATE TABLE IF NOT EXISTS precio_mercado (
     producto_id UUID NOT NULL REFERENCES producto(id) ON DELETE CASCADE, semana DATE NOT NULL,
     precio_prom NUMERIC(10,4) NOT NULL CHECK (precio_prom > 0), precio_min NUMERIC(10,2), precio_max NUMERIC(10,2),
     volumen_t NUMERIC(12,2), dias SMALLINT NOT NULL, unidad TEXT NOT NULL, factor_paquete NUMERIC(8,2) NOT NULL,
     mercado TEXT NOT NULL, variedad TEXT NOT NULL, fuente TEXT NOT NULL, PRIMARY KEY (producto_id, semana))`,

  // ---------- Versión lista para desplegar ----------
  // Cuentas demo con correos de Gmail, Hotmail y Outlook. Se cambia solo el correo:
  // la contraseña, el historial y las sesiones de cada cuenta se conservan.
  ...CUENTAS_DEMO.map((c): Cambio => ["UPDATE usuario SET email = $2 WHERE id = $1 AND email = $3", [c.id, c.email, c.anterior]]),
  // La gerencia entrega una contraseña temporal; al ingresar con ella se pide crear una nueva.
  "ALTER TABLE usuario ADD COLUMN IF NOT EXISTS debe_cambiar_password BOOLEAN NOT NULL DEFAULT false",
  // «¿Olvidaste tu contraseña?»: la gerencia ve la solicitud y genera la clave temporal.
  `CREATE TABLE IF NOT EXISTS solicitud_acceso (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     usuario_id UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
     estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE', 'ATENDIDA', 'DESCARTADA')),
     fecha TIMESTAMPTZ NOT NULL DEFAULT now(),
     atendida_por UUID REFERENCES usuario(id) ON DELETE SET NULL,
     fecha_atencion TIMESTAMPTZ)`,
  "CREATE UNIQUE INDEX IF NOT EXISTS solicitud_acceso_pendiente_unica ON solicitud_acceso (usuario_id) WHERE estado = 'PENDIENTE'",
  // Ventas por menor (unidad) y por mayor (paquete completo). `unidades` siempre está en la unidad de venta.
  "ALTER TABLE venta_minorista ADD COLUMN IF NOT EXISTS modalidad TEXT NOT NULL DEFAULT 'MENOR' CHECK (modalidad IN ('MENOR', 'MAYOR'))",
  "ALTER TABLE venta_minorista ADD COLUMN IF NOT EXISTS paquetes INTEGER CHECK (paquetes IS NULL OR paquetes > 0)",
  "ALTER TABLE venta_minorista ADD COLUMN IF NOT EXISTS precio_paquete NUMERIC(10,2) CHECK (precio_paquete IS NULL OR precio_paquete > 0)",
  // Inventario del socio: el conteo físico fija el stock; la merma lo descuenta.
  `CREATE TABLE IF NOT EXISTS ajuste_inventario (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     comerciante_id UUID NOT NULL REFERENCES comerciante(usuario_id) ON DELETE CASCADE,
     producto_id UUID NOT NULL REFERENCES producto(id),
     motivo TEXT NOT NULL CHECK (motivo IN ('CONTEO', 'MERMA')),
     unidades INTEGER NOT NULL CHECK ((motivo = 'CONTEO' AND unidades >= 0) OR (motivo = 'MERMA' AND unidades > 0)),
     nota TEXT,
     fecha TIMESTAMPTZ NOT NULL DEFAULT now(),
     origen TEXT NOT NULL DEFAULT 'real' CHECK (origen IN ('real', 'simulado')))`,
  "CREATE INDEX IF NOT EXISTS ajuste_inventario_socio_idx ON ajuste_inventario (comerciante_id, producto_id, fecha)",
  // Inventario inicial de los socios demo: un conteo de hace 8 días que cubre lo vendido desde
  // entonces y deja dos semanas de venta en el anaquel. Desde ahí el stock se mueve solo con
  // lo recibido, lo vendido y los ajustes.
  `INSERT INTO ajuste_inventario (comerciante_id, producto_id, motivo, unidades, nota, fecha, origen)
   SELECT v.comerciante_id, v.producto_id, 'CONTEO',
          (round(SUM(v.unidades) / 6.0) + COALESCE(SUM(v.unidades) FILTER (WHERE v.fecha >= now() - interval '8 days'), 0))::int,
          'Inventario inicial (simulado)', now() - interval '8 days', 'simulado'
   FROM venta_minorista v
   WHERE v.origen = 'simulado' AND v.fecha >= now() - interval '12 weeks'
     AND NOT EXISTS (SELECT 1 FROM ajuste_inventario a WHERE a.comerciante_id = v.comerciante_id)
   GROUP BY v.comerciante_id, v.producto_id`,
  // Foto del producto que sube el mayorista (se sirve en /api/productos/:id/foto).
  `CREATE TABLE IF NOT EXISTS producto_foto (
     producto_id UUID PRIMARY KEY REFERENCES producto(id) ON DELETE CASCADE,
     tipo TEXT NOT NULL CHECK (tipo IN ('image/jpeg', 'image/png', 'image/webp')),
     datos TEXT NOT NULL,
     actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  // Número de operación o banco del pago, y candado contra el doble cobro:
  // mientras un pago está en proceso no se puede iniciar otro de la misma participación.
  "ALTER TABLE pago ADD COLUMN IF NOT EXISTS referencia TEXT",
  "CREATE UNIQUE INDEX IF NOT EXISTS pago_en_proceso_unico ON pago (participacion_id) WHERE estado = 'PENDIENTE'",
  // Fotos de los productos demo que no tenían (Unsplash, licencia libre). Solo si el mayorista no puso otra.
  ...FOTOS_DEMO.map(([sku, foto]): Cambio => [
    "UPDATE producto SET imagen_url = $2 WHERE sku = $1 AND imagen_url IS NULL",
    [sku, `https://images.unsplash.com/${foto}?auto=format&fit=crop&w=900&q=85`],
  ]),

  // ---------- PROY: modelo servido, registro de predicciones y datos reales ----------
  // Configuración del modelo en producción (una fila). umbral NULL = el umbral por defecto del modelo exportado.
  `CREATE TABLE IF NOT EXISTS config_ml (
     id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
     umbral NUMERIC(3,2) CHECK (umbral IS NULL OR umbral BETWEEN 0.05 AND 0.99),
     timeout_ms INTEGER NOT NULL DEFAULT 4000 CHECK (timeout_ms BETWEEN 500 AND 30000),
     forzar_respaldo BOOLEAN NOT NULL DEFAULT false,
     actualizado_por UUID REFERENCES usuario(id) ON DELETE SET NULL,
     actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  "INSERT INTO config_ml (id) VALUES (true) ON CONFLICT (id) DO NOTHING",
  // Cada predicción que ve un usuario queda registrada: entrada, salida, probabilidad, versión del modelo y fecha.
  `CREATE TABLE IF NOT EXISTS prediccion_log (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     fecha TIMESTAMPTZ NOT NULL DEFAULT now(),
     usuario_id UUID REFERENCES usuario(id) ON DELETE SET NULL,
     zona_id UUID REFERENCES zona(id) ON DELETE SET NULL,
     producto_id UUID REFERENCES producto(id) ON DELETE SET NULL,
     semana DATE NOT NULL,
     tipo TEXT NOT NULL CHECK (tipo IN ('EVALUAR_META', 'DEMANDA_SEMANAL')),
     fuente TEXT NOT NULL CHECK (fuente IN ('modelo', 'respaldo')),
     motivo_respaldo TEXT,
     entrada JSONB NOT NULL,
     salida JSONB NOT NULL,
     cantidad_estimada NUMERIC(10,2),
     probabilidad NUMERIC(5,4) CHECK (probabilidad IS NULL OR probabilidad BETWEEN 0 AND 1),
     umbral NUMERIC(3,2),
     decision TEXT,
     modelo_version TEXT NOT NULL,
     latencia_ms INTEGER,
     pedido_grupal_id UUID REFERENCES pedido_grupal(id) ON DELETE SET NULL)`,
  "CREATE INDEX IF NOT EXISTS prediccion_log_fecha_idx ON prediccion_log (fecha DESC)",
  "CREATE INDEX IF NOT EXISTS prediccion_log_tipo_semana_idx ON prediccion_log (tipo, semana)",
  "ALTER TABLE pedido_grupal ADD COLUMN IF NOT EXISTS prediccion_id UUID REFERENCES prediccion_log(id) ON DELETE SET NULL",
  "ALTER TABLE pedido_grupal ADD COLUMN IF NOT EXISTS riesgo_confirmado BOOLEAN NOT NULL DEFAULT false",
  // Compras REALES que el socio copia de su cuaderno, boletas o facturas (condición 5 de la consigna).
  `CREATE TABLE IF NOT EXISTS compra_externa (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     comerciante_id UUID NOT NULL REFERENCES comerciante(usuario_id) ON DELETE CASCADE,
     producto_id UUID NOT NULL REFERENCES producto(id),
     fecha DATE NOT NULL,
     paquetes INTEGER NOT NULL CHECK (paquetes BETWEEN 1 AND 500),
     precio_paquete NUMERIC(10,2) NOT NULL CHECK (precio_paquete > 0 AND precio_paquete <= 5000),
     fuente TEXT NOT NULL CHECK (fuente IN ('CUADERNO', 'BOLETA', 'FACTURA')),
     registrado TIMESTAMPTZ NOT NULL DEFAULT now(),
     origen TEXT NOT NULL DEFAULT 'real' CHECK (origen IN ('real', 'simulado')))`,
  "CREATE INDEX IF NOT EXISTS compra_externa_socio_idx ON compra_externa (comerciante_id, fecha)",
  // Ley N.º 29733: derechos de acceso, rectificación, cancelación y oposición (ARCO).
  `CREATE TABLE IF NOT EXISTS solicitud_arco (
     id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
     usuario_id UUID REFERENCES usuario(id) ON DELETE SET NULL,
     tipo TEXT NOT NULL CHECK (tipo IN ('ACCESO', 'RECTIFICACION', 'CANCELACION', 'OPOSICION')),
     detalle TEXT,
     estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE', 'ATENDIDA', 'RECHAZADA')),
     fecha TIMESTAMPTZ NOT NULL DEFAULT now(),
     respuesta TEXT,
     atendida_por UUID REFERENCES usuario(id) ON DELETE SET NULL,
     fecha_atencion TIMESTAMPTZ)`,
];

export async function migrar() {
  for (const cambio of CAMBIOS) {
    if (typeof cambio === "string") await query(cambio);
    else await query(cambio[0], cambio[1]);
  }
}
