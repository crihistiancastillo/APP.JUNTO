export type Rol = "COMERCIANTE" | "MAYORISTA" | "ADMINISTRADOR";
export type EstadoPedido =
  | "ABIERTO" | "CERRADO" | "CONSOLIDADO" | "OFERTA_ACEPTADA"
  | "PAGADO" | "EN_REPARTO" | "ENTREGADO" | "CANCELADO";

export type Usuario = {
  id: string; nombre: string; email: string; rol: Rol; zona_id: string | null; es_directiva?: boolean;
  /** Entró con una contraseña temporal de la gerencia: debe crear la suya antes de seguir. */
  debe_cambiar_password?: boolean;
};

export type ZonaRegistro = { id: string; nombre: string; distrito: string };

export type Tramo = { cantidad_minima: number; cantidad_maxima: number | null; porcentaje: number };

export type Producto = {
  id: string; sku: string; nombre: string; categoria: string; unidad_medida: string;
  precio_unitario: number; stock?: number; disponible?: boolean; imagen_url: string | null; activo: boolean; unidades_por_paquete: number; unidad_venta: string;
  mayorista?: string; mayorista_id: string; tramos: Tramo[]; comprometidas?: number;
};

export type PedidoGrupal = {
  id: string; codigo: string; estado: EstadoPedido; etiqueta_estado: string;
  meta_unidades: number; unidades: number; progreso: number; participantes: number;
  fecha_limite: string; fecha_creacion: string; zona: string; zona_id: string;
  mayorista: string; mayorista_id: string; puedo_cerrar: boolean; fecha_cierre: string | null; nota: string | null;
  producto_id: string; producto: string; unidad_medida: string; imagen_url: string | null;
  precio_lista: number; precio_meta: number | null; descuento_maximo: number;
  siguiente_tramo: { faltan: number; porcentaje: number } | null; tramos: Tramo[];
  fecha_limite_pago?: string | null;
  mi_participacion?: { id: string; subtotal: number; aporte?: number; total_a_pagar?: number; estado_pago: string; mis_unidades?: number; items?: any[]; fecha_union?: string; fecha_pago?: string | null } | null;
};

/** Última cotización mayorista real del producto (MIDAGRI-SISAP): sustenta el precio de lista. */
export type ReferenciaPrecio = { fuente: string; mercado: string; variedad: string; unidad: string; precio: number; semana: string };

export type EtapaCronograma = {
  clave: "apertura" | "cierre" | "respuesta" | "pago" | "entrega";
  titulo: string; detalle: string; fecha: string | null; es_plazo: boolean;
  estado: "hecho" | "actual" | "pendiente" | "cancelado";
};

/** Quién le compra a quién en una compra grupal. */
export type Cadena = {
  mayorista: { razon_social: string; ruc: string; comprobante: string };
  cooperativa: { razon_social: string; nombre_corto: string; ruc: string; aporte_pct: number };
  socio: { nombre_comercial: string; ruc: string; regimen: string; comprobante: string; emite: string } | null;
};

export type Cooperativa = {
  razon_social: string; nombre_corto: string; ruc: string; direccion: string; aporte_pct: number;
  dias_max_abierta: number; horas_respuesta: number; horas_pago: number; dias_max_entrega: number; duracion_max_dias: number;
  acceso_por_plataforma: "estricto" | "libre";
  /** Medios de pago habilitados por la pasarela (con Culqi real: solo Yape y tarjeta). */
  medios_pago?: MetodoPago[];
  pagos_simulados?: boolean;
  cuenta_transferencia?: { banco: string; numero: string; cci: string; titular: string; demo: boolean } | null;
};

export type MetodoPago = "YAPE" | "PLIN" | "TARJETA" | "TRANSFERENCIA";

export type Notificacion = {
  id: string; titulo: string; mensaje: string; tipo: string; referencia: string | null; leida: boolean; fecha_envio: string;
};
