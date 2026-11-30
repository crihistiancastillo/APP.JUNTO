/**
 * Flujos de negocio que cruzan varias clases del diagrama:
 * cierre de pedidos, consolidación por zona (sistema), oferta, pago y entrega.
 */
import { one, pool, query, tx, type Client } from "../db.js";
import { consolidar, descuentoPara, type LineaConsolidable, type Tramo } from "../domain/pricing.js";
import { assertTransicion, type EstadoPedido } from "../domain/orderState.js";
import { conflict, forbidden, HttpError, notFound } from "../middleware/errors.js";
import { mediosDePago, pasarela, type MetodoPago } from "../payments/gateway.js";
import { obtenerCooperativa } from "./cooperativa.js";
import { ml, type GrupoML, type PedidoParaAgrupar } from "./ml.js";
import { notificar } from "./notifications.js";

const soles = (n: number) => `S/ ${n.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fechaLima = (d: Date | string) =>
  new Date(d).toLocaleString("es-PE", { timeZone: "America/Lima", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

async function participantes(pedidoIds: string[], db: Client | typeof pool = pool) {
  return (await query<{ comerciante_id: string }>(
    "SELECT DISTINCT comerciante_id FROM participacion WHERE pedido_grupal_id = ANY($1::uuid[]) AND estado_pago <> 'VENCIDO'",
    [pedidoIds],
    db,
  )).map((r) => r.comerciante_id);
}

async function cambiarEstado(db: Client, pedidoIds: string[], hacia: EstadoPedido) {
  const actuales = await query<{ id: string; estado: EstadoPedido }>(
    "SELECT id, estado FROM pedido_grupal WHERE id = ANY($1::uuid[]) FOR UPDATE",
    [pedidoIds],
    db,
  );
  actuales.forEach((p) => assertTransicion(p.estado, hacia));
  await db.query(
    `UPDATE pedido_grupal SET estado = $2::estado_pedido,
       fecha_cierre = CASE WHEN $2::estado_pedido = 'CERRADO' AND fecha_cierre IS NULL THEN now() ELSE fecha_cierre END
     WHERE id = ANY($1::uuid[])`,
    [pedidoIds, hacia],
  );
}

// ---------------------------------------------------------------------------
// 1. Cierre automático de pedidos vencidos (job del sistema)
// ---------------------------------------------------------------------------
export async function cerrarPedidosVencidos(): Promise<number> {
  const vencidos = await query<{ id: string; codigo: string }>(
    "SELECT id, codigo FROM pedido_grupal WHERE estado = 'ABIERTO' AND fecha_limite <= now()",
  );
  for (const p of vencidos) await cerrarPedido(p.id);
  return vencidos.length;
}

export async function cerrarPedido(pedidoId: string) {
  await tx(async (db) => {
    const p = await one("SELECT * FROM pedido_grupal WHERE id = $1 FOR UPDATE", [pedidoId], db);
    if (!p) throw notFound("El pedido");
    const { unidades } = await one(
      `SELECT COALESCE(SUM(i.cantidad), 0)::int AS unidades
       FROM item_pedido i JOIN participacion pa ON pa.id = i.participacion_id WHERE pa.pedido_grupal_id = $1`,
      [pedidoId],
      db,
    );
    // Sin participantes no hay nada que negociar: se cancela.
    const destino: EstadoPedido = unidades > 0 ? "CERRADO" : "CANCELADO";
    await cambiarEstado(db, [pedidoId], destino);
    await notificar(
      await participantes([pedidoId], db),
      destino === "CERRADO"
        ? { titulo: `Pedido ${p.codigo} cerrado`, mensaje: `Se juntaron ${unidades} unidades. Ahora lo negociamos con el mayorista.`, tipo: "PEDIDO", referencia: pedidoId }
        : { titulo: `Pedido ${p.codigo} cancelado`, mensaje: "Venció sin participantes.", tipo: "PEDIDO", referencia: pedidoId },
      db,
    );
  });
}

// ---------------------------------------------------------------------------
// 2. Consolidar demanda por zona (caso de uso del sistema)
// ---------------------------------------------------------------------------
async function pedidosCerradosSinConsolidar(mayoristaId?: string): Promise<PedidoParaAgrupar[]> {
  return query(
    `SELECT pg.id, pg.mayorista_id, pg.zona_id, z.latitud, z.longitud, pg.fecha_cierre,
            COALESCE(SUM(i.cantidad), 0)::int AS unidades,
            COALESCE(array_agg(DISTINCT i.producto_id) FILTER (WHERE i.producto_id IS NOT NULL), '{}') AS productos
     FROM pedido_grupal pg
     JOIN zona z ON z.id = pg.zona_id
     LEFT JOIN participacion pa ON pa.pedido_grupal_id = pg.id
     LEFT JOIN item_pedido i ON i.participacion_id = pa.id
     WHERE pg.estado = 'CERRADO' AND pg.pedido_consolidado_id IS NULL
       AND ($1::uuid IS NULL OR pg.mayorista_id = $1)
     GROUP BY pg.id, z.latitud, z.longitud`,
    [mayoristaId ?? null],
  );
}

/** Si el servicio de ML no responde, se agrupa por mayorista + zona (regla simple). */
function agruparSinML(pedidos: PedidoParaAgrupar[]): GrupoML[] {
  const grupos = new Map<string, PedidoParaAgrupar[]>();
  for (const p of pedidos) {
    const k = `${p.mayorista_id}|${p.zona_id}`;
    grupos.set(k, [...(grupos.get(k) ?? []), p]);
  }
  return [...grupos.values()].map((ps, i) => ({
    cluster_id: i,
    mayorista_id: ps[0].mayorista_id,
    pedido_ids: ps.map((p) => p.id),
    zonas: [ps[0].zona_id],
    total_unidades: ps.reduce((s, p) => s + p.unidades, 0),
  }));
}

export async function consolidarDemanda(mayoristaId?: string) {
  const pedidos = await pedidosCerradosSinConsolidar(mayoristaId);
  if (!pedidos.length) return [];

  let grupos: GrupoML[];
  try {
    grupos = (await ml.agrupar(pedidos)).grupos;
  } catch (err) {
    console.warn("[consolidar] ML no disponible, agrupando por zona:", (err as Error).message);
    grupos = agruparSinML(pedidos);
  }

  const creados: NonNullable<Awaited<ReturnType<typeof crearConsolidado>>>[] = [];
  for (const g of grupos) {
    const c = await crearConsolidado(g);
    if (c) creados.push(c);
  }
  return creados;
}

/**
 * Regla del MVP (la misma del dataset y del modelo): si el volumen consolidado de un producto no llega al primer
 * tramo de descuento, sus lotes se cancelan. Con 0 % de descuento y el aporte al fondo, el socio pagaría más que
 * comprando solo. Devuelve los ids de pedido que siguen a la negociación.
 */
async function cancelarSinPrimerTramo(db: Client, pedidoIds: string[], lineas: LineaConsolidable[], tramosPorProducto: Record<string, Tramo[]>) {
  const totales = new Map<string, number>();
  for (const l of lineas) totales.set(l.producto_id, (totales.get(l.producto_id) ?? 0) + l.cantidad);
  const sinTramo = new Set([...totales].filter(([pid, q]) => (tramosPorProducto[pid]?.length ?? 0) > 0 && descuentoPara(tramosPorProducto[pid], q) === 0).map(([pid]) => pid));
  if (!sinTramo.size) return { seguir: pedidoIds, sinTramo };
  const pedidos = await query<{ id: string; codigo: string; producto_id: string | null }>(
    "SELECT id, codigo, producto_id FROM pedido_grupal WHERE id = ANY($1::uuid[])", [pedidoIds], db);
  const cancelar = pedidos.filter((p) => p.producto_id && sinTramo.has(p.producto_id));
  if (cancelar.length) {
    const avisar = await participantes(cancelar.map((p) => p.id), db);
    await cambiarEstado(db, cancelar.map((p) => p.id), "CANCELADO");
    for (const p of cancelar) {
      const minimo = Math.min(...(tramosPorProducto[p.producto_id!] ?? []).map((t) => t.cantidad_minima));
      await notificar(avisar, {
        titulo: `Compra ${p.codigo} cancelada`,
        mensaje: `Entre todos los sectores se juntaron ${totales.get(p.producto_id!)} unidades y el mínimo para el descuento es ${minimo}. ` +
          "Sin descuento, con el aporte a la cooperativa pagarías más que comprando solo: no se te cobra nada.",
        tipo: "PEDIDO", referencia: p.id,
      }, db);
    }
  }
  return { seguir: pedidoIds.filter((id) => !cancelar.some((p) => p.id === id)), sinTramo };
}

async function lineasYTramos(pedidoIds: string[], db: Client) {
  const lineas = await query<{ producto_id: string; cantidad: number; precio_lista: number }>(
    `SELECT i.producto_id, i.cantidad, pr.precio_unitario AS precio_lista
     FROM item_pedido i
     JOIN participacion pa ON pa.id = i.participacion_id
     JOIN producto pr ON pr.id = i.producto_id
     WHERE pa.pedido_grupal_id = ANY($1::uuid[])`,
    [pedidoIds],
    db,
  );
  const tramos = await query<Tramo & { producto_id: string }>(
    "SELECT * FROM descuento_volumen WHERE producto_id = ANY($1::uuid[])",
    [[...new Set(lineas.map((l) => l.producto_id))]],
    db,
  );
  const tramosPorProducto: Record<string, Tramo[]> = {};
  for (const t of tramos) (tramosPorProducto[t.producto_id] ??= []).push(t);
  return { lineas, tramosPorProducto };
}

async function crearConsolidado(g: GrupoML) {
  const coop = await obtenerCooperativa();
  return tx(async (db) => {
    const todas = await lineasYTramos(g.pedido_ids, db);
    const { seguir, sinTramo } = await cancelarSinPrimerTramo(db, g.pedido_ids, todas.lineas, todas.tramosPorProducto);
    if (!seguir.length) return null;
    g = { ...g, pedido_ids: seguir };
    const lineas = todas.lineas.filter((l) => !sinTramo.has(l.producto_id));
    const { tramosPorProducto } = todas;
    const r = consolidar(lineas, tramosPorProducto);
    const pc = await one(
      `INSERT INTO pedido_consolidado
         (mayorista_id, zona_id, total_unidades, monto_bruto, porcentaje_descuento, monto_neto, cluster_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [g.mayorista_id, g.zonas.length === 1 ? g.zonas[0] : null, r.total_unidades, r.monto_bruto,
       r.porcentaje_descuento, r.monto_neto, g.cluster_id],
      db,
    );
    await cambiarEstado(db, g.pedido_ids, "CONSOLIDADO");
    await db.query("UPDATE pedido_grupal SET pedido_consolidado_id = $1 WHERE id = ANY($2::uuid[])", [pc.id, g.pedido_ids]);
    await db.query(
      `INSERT INTO oferta (pedido_consolidado_id, mayorista_id, porcentaje_descuento, monto_final)
       VALUES ($1, $2, $3, $4)`,
      [pc.id, g.mayorista_id, r.porcentaje_descuento, r.monto_neto],
    );
    await notificar([g.mayorista_id], {
      titulo: "Nuevo pedido consolidado",
      mensaje: `${coop.nombre_corto} te compra ${r.total_unidades} unidades de ${g.zonas.length} zona(s) por ${soles(r.monto_neto)} (${r.porcentaje_descuento} % dscto.). Responde en ${coop.horas_respuesta} h o la compra se cancela.`,
      tipo: "OFERTA",
      referencia: pc.id,
    }, db);
    return { ...pc, detalle: r.detalle };
  });
}

// ---------------------------------------------------------------------------
// 3. Aceptar o rechazar oferta (Mayorista)
// ---------------------------------------------------------------------------
export async function responderOferta(ofertaId: string, mayoristaId: string, acepta: boolean, motivo?: string) {
  const coop = await obtenerCooperativa();
  return tx(async (db) => {
    const of = await one("SELECT * FROM oferta WHERE id = $1 FOR UPDATE", [ofertaId], db);
    if (!of) throw notFound("La oferta");
    if (of.mayorista_id !== mayoristaId) throw forbidden();
    if (of.estado !== "PENDIENTE") throw conflict("Esta oferta ya fue respondida.");
    if (!acepta && !motivo?.trim()) throw new HttpError(400, "Indica el motivo del rechazo.");

    const pedidoIds = (await query<{ id: string }>(
      "SELECT id FROM pedido_grupal WHERE pedido_consolidado_id = $1", [of.pedido_consolidado_id], db,
    )).map((r) => r.id);

    await db.query(
      "UPDATE oferta SET estado = $2, motivo_rechazo = $3, fecha_respuesta = now() WHERE id = $1",
      [ofertaId, acepta ? "ACEPTADA" : "RECHAZADA", acepta ? null : motivo],
    );
    await db.query("UPDATE pedido_consolidado SET estado = $2 WHERE id = $1",
      [of.pedido_consolidado_id, acepta ? "ACEPTADO" : "RECHAZADO"]);

    if (!acepta) {
      await cambiarEstado(db, pedidoIds, "CANCELADO");
      await notificar(await participantes(pedidoIds, db), {
        titulo: "El mayorista no aceptó el pedido",
        mensaje: `Motivo: ${motivo}. No se te cobró nada.`,
        tipo: "OFERTA",
        referencia: pedidoIds[0],
      }, db);
      return { estado: "RECHAZADA" };
    }

    // Aplica a cada ítem el precio final del tramo alcanzado por el volumen combinado.
    const { lineas, tramosPorProducto } = await lineasYTramos(pedidoIds, db);
    const r = consolidar(lineas, tramosPorProducto);
    for (const d of r.detalle) {
      await db.query(
        `UPDATE item_pedido i SET precio_unitario = $1
         FROM participacion pa
         WHERE pa.id = i.participacion_id AND i.producto_id = $2 AND pa.pedido_grupal_id = ANY($3::uuid[])`,
        [d.precio_final, d.producto_id, pedidoIds],
      );
    }
    // Cada socio paga a la cooperativa su parte al mayorista más el aporte al fondo común.
    await db.query(
      `UPDATE participacion pa SET subtotal = s.total, aporte = round(s.total * $2 / 100, 2)
       FROM (SELECT participacion_id, SUM(cantidad * precio_unitario) AS total FROM item_pedido GROUP BY 1) s
       WHERE s.participacion_id = pa.id AND pa.pedido_grupal_id = ANY($1::uuid[])`,
      [pedidoIds, coop.aporte_pct],
    );
    await cambiarEstado(db, pedidoIds, "OFERTA_ACEPTADA");
    const limitePago = new Date(Date.now() + coop.horas_pago * 3600_000);
    await db.query("UPDATE pedido_grupal SET fecha_limite_pago = $2 WHERE id = ANY($1::uuid[])", [pedidoIds, limitePago]);

    const montos = await query<{ comerciante_id: string; subtotal: number; aporte: number; pedido_grupal_id: string }>(
      "SELECT comerciante_id, subtotal, aporte, pedido_grupal_id FROM participacion WHERE pedido_grupal_id = ANY($1::uuid[])",
      [pedidoIds],
      db,
    );
    for (const m of montos) {
      await notificar([m.comerciante_id], {
        titulo: `¡Descuento conseguido: ${r.porcentaje_descuento} %!`,
        mensaje: `Paga ${soles(m.subtotal + m.aporte)} antes del ${fechaLima(limitePago)} o perderás tu lugar.`,
        tipo: "PAGO",
        referencia: m.pedido_grupal_id,
      }, db);
    }
    return { estado: "ACEPTADA", porcentaje_descuento: r.porcentaje_descuento };
  });
}

// ---------------------------------------------------------------------------
// 4. Pagar su parte del pedido (Comerciante + Pasarela de pago)
// ---------------------------------------------------------------------------
const esDuplicado = (err: any) => err?.code === "23505" || /duplicate key|unique constraint/i.test(err?.message ?? "");

/**
 * Registra el pago «en proceso» antes de cobrar. Es el candado contra el doble cobro: el índice
 * pago_en_proceso_unico impide un segundo pago en proceso, y la fila de la participación se
 * bloquea para que nadie inicie un pago de algo ya pagado. Un candado de más de 10 minutos
 * (la API se reinició en medio del cobro) se libera.
 */
async function abrirPago(participacionId: string, monto: number, metodo: MetodoPago, pasarelaNombre: string, referencia: string | null) {
  const intentar = () => tx(async (db) => {
    const actual = await one("SELECT estado_pago FROM participacion WHERE id = $1 FOR UPDATE", [participacionId], db);
    if (actual.estado_pago === "APROBADO") throw conflict("Esta parte ya está pagada.");
    return one<{ id: string }>(
      `INSERT INTO pago (participacion_id, monto, metodo, estado, pasarela, referencia)
       VALUES ($1, $2, $3, 'PENDIENTE', $4, $5) RETURNING id`,
      [participacionId, monto, metodo, pasarelaNombre, referencia], db);
  });
  try {
    return (await intentar())!;
  } catch (err) {
    if (!esDuplicado(err)) throw err;
    const liberado = await one(
      `UPDATE pago SET estado = 'RECHAZADO' WHERE participacion_id = $1 AND estado = 'PENDIENTE'
         AND fecha < now() - interval '10 minutes' RETURNING id`,
      [participacionId]);
    if (!liberado) throw conflict("Ya hay un pago en proceso para esta compra. Espera unos segundos y revisa el pedido.");
    return (await intentar())!;
  }
}

export async function pagarParticipacion(participacionId: string, comerciante: { id: string; email: string },
                                         metodo: MetodoPago, token: string, referencia: string | null = null) {
  if (!mediosDePago().includes(metodo)) throw new HttpError(400, "Este medio de pago no está disponible.");
  const pa = await one(
    `SELECT pa.*, pg.estado AS estado_pedido, pg.codigo, pg.id AS pedido_id, pg.mayorista_id, pg.fecha_limite_pago
     FROM participacion pa JOIN pedido_grupal pg ON pg.id = pa.pedido_grupal_id WHERE pa.id = $1`,
    [participacionId],
  );
  if (!pa) throw notFound("La participación");
  if (pa.comerciante_id !== comerciante.id) throw forbidden();
  if (pa.estado_pago === "APROBADO") throw conflict("Esta parte ya está pagada.");
  if (pa.estado_pago === "VENCIDO") throw conflict("El plazo de pago venció y perdiste tu lugar en esta compra.");
  if (pa.estado_pedido !== "OFERTA_ACEPTADA") throw conflict("Podrás pagar cuando el mayorista acepte el pedido.");
  if (pa.fecha_limite_pago && new Date(pa.fecha_limite_pago) <= new Date()) throw conflict("El plazo de pago venció.");
  const monto = Math.round((pa.subtotal + pa.aporte) * 100) / 100;

  const gw = pasarela();
  const enProceso = await abrirPago(participacionId, monto, metodo, gw.nombre, referencia);

  // El cobro ocurre fuera de la transacción: nunca mantener locks durante una llamada externa.
  let resultado;
  try {
    resultado = await gw.crearCargo({ montoSoles: monto, token, email: comerciante.email, descripcion: `Cooperativa Junto ${pa.codigo}` });
  } catch (err) {
    console.error("[pago] la pasarela falló:", (err as Error).message);
    await query("UPDATE pago SET estado = 'RECHAZADO' WHERE id = $1", [enProceso.id]);
    throw new HttpError(502, "La pasarela de pago no respondió. No se te cobró; intenta de nuevo en unos minutos.");
  }

  return tx(async (db) => {
    const pago = await one(
      "UPDATE pago SET estado = $2, id_transaccion_externa = $3, fecha = now() WHERE id = $1 RETURNING *",
      [enProceso.id, resultado.aprobado ? "APROBADO" : "RECHAZADO", resultado.idTransaccion],
      db,
    );
    if (!resultado.aprobado) return { pago, mensaje: resultado.mensaje };

    await db.query("UPDATE participacion SET estado_pago = 'APROBADO' WHERE id = $1", [participacionId]);
    const { pendientes } = await one(
      "SELECT count(*)::int AS pendientes FROM participacion WHERE pedido_grupal_id = $1 AND estado_pago NOT IN ('APROBADO', 'VENCIDO')",
      [pa.pedido_id],
      db,
    );
    if (pendientes === 0) {
      await cambiarEstado(db, [pa.pedido_id], "PAGADO");
      await notificar([pa.mayorista_id], {
        titulo: `Pedido ${pa.codigo} pagado`,
        mensaje: "Todos los comercios pagaron. Ya puedes programar la entrega.",
        tipo: "ENTREGA",
        referencia: pa.pedido_id,
      }, db);
    }
    return { pago, mensaje: resultado.mensaje };
  });
}

// ---------------------------------------------------------------------------
// 5. Gestionar entregas (Mayorista)
// ---------------------------------------------------------------------------
export async function programarEntrega(consolidadoId: string, mayoristaId: string, fecha: string, direccion: string) {
  const coop = await obtenerCooperativa();
  const hoy = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10); // fecha de Lima
  const tope = new Date(Date.now() - 5 * 3600_000 + coop.dias_max_entrega * 86_400_000).toISOString().slice(0, 10);
  if (fecha.slice(0, 10) < hoy || fecha.slice(0, 10) > tope) {
    throw new HttpError(400, `La entrega debe programarse entre hoy y los próximos ${coop.dias_max_entrega} días.`);
  }
  return tx(async (db) => {
    const pc = await one("SELECT * FROM pedido_consolidado WHERE id = $1", [consolidadoId], db);
    if (!pc) throw notFound("El pedido consolidado");
    if (pc.mayorista_id !== mayoristaId) throw forbidden();
    if (pc.estado !== "ACEPTADO") throw conflict("Solo se programan entregas de pedidos aceptados.");
    const entrega = await one(
      `INSERT INTO entrega (pedido_consolidado_id, fecha_programada, direccion) VALUES ($1, $2, $3)
       ON CONFLICT (pedido_consolidado_id) DO UPDATE SET fecha_programada = EXCLUDED.fecha_programada,
         direccion = EXCLUDED.direccion RETURNING *`,
      [consolidadoId, fecha, direccion],
      db,
    );
    const pedidoIds = (await query("SELECT id FROM pedido_grupal WHERE pedido_consolidado_id = $1", [consolidadoId], db)).map((r) => r.id);
    await notificar(await participantes(pedidoIds, db), {
      titulo: "Entrega programada",
      mensaje: `Tu pedido llegará el ${new Date(fecha).toLocaleDateString("es-PE")} a ${direccion}.`,
      tipo: "ENTREGA",
      referencia: pedidoIds[0],
    }, db);
    return entrega;
  });
}

export async function actualizarEntrega(entregaId: string, mayoristaId: string, estado: string, evidenciaUrl?: string) {
  return tx(async (db) => {
    const e = await one(
      `SELECT e.*, pc.mayorista_id FROM entrega e JOIN pedido_consolidado pc ON pc.id = e.pedido_consolidado_id
       WHERE e.id = $1 FOR UPDATE OF e`,
      [entregaId],
      db,
    );
    if (!e) throw notFound("La entrega");
    if (e.mayorista_id !== mayoristaId) throw forbidden();
    const pedidos = await query<{ id: string; estado: EstadoPedido }>(
      "SELECT id, estado FROM pedido_grupal WHERE pedido_consolidado_id = $1", [e.pedido_consolidado_id], db,
    );
    // Las compras canceladas (nadie pagó a tiempo) no se despachan ni bloquean al resto.
    const ids = pedidos.filter((p) => p.estado !== "CANCELADO").map((p) => p.id);

    if (estado === "EN_CAMINO") {
      const noPagados = pedidos.filter((p) => !["PAGADO", "CANCELADO"].includes(p.estado));
      if (noPagados.length) throw conflict("Hay pedidos con pagos pendientes; no se pueden despachar todavía.");
      await cambiarEstado(db, ids, "EN_REPARTO");
    }
    if (estado === "ENTREGADA") {
      await cambiarEstado(db, ids.filter((id) => pedidos.find((p) => p.id === id)!.estado === "PAGADO"), "EN_REPARTO");
      await cambiarEstado(db, ids, "ENTREGADO");
      // Retroalimenta al modelo de ML con la demanda real de la semana.
      await db.query(
        `INSERT INTO historial_demanda (zona_id, producto_id, semana, cantidad)
         SELECT pg.zona_id, i.producto_id, date_trunc('week', now())::date, SUM(i.cantidad)
         FROM pedido_grupal pg JOIN participacion pa ON pa.pedido_grupal_id = pg.id AND pa.estado_pago = 'APROBADO'
         JOIN item_pedido i ON i.participacion_id = pa.id
         WHERE pg.id = ANY($1::uuid[]) GROUP BY 1, 2, 3
         ON CONFLICT (zona_id, producto_id, semana) DO UPDATE
           SET cantidad = historial_demanda.cantidad + EXCLUDED.cantidad`,
        [ids],
      );
    }
    const actualizada = await one(
      `UPDATE entrega SET estado = $2::estado_entrega, evidencia_url = COALESCE($3, evidencia_url),
         fecha_entrega = CASE WHEN $2::estado_entrega = 'ENTREGADA' THEN now() ELSE fecha_entrega END
       WHERE id = $1 RETURNING *`,
      [entregaId, estado, evidenciaUrl ?? null],
      db,
    );
    await notificar(await participantes(ids, db), {
      titulo: estado === "ENTREGADA" ? "Pedido entregado" : estado === "EN_CAMINO" ? "Tu pedido está en camino" : "Problema con la entrega",
      mensaje: estado === "FALLIDA" ? "El mayorista reprogramará la entrega." : "Revisa el detalle en Mis pedidos.",
      tipo: "ENTREGA",
      referencia: ids[0],
    }, db);
    return actualizada;
  });
}

// ---------------------------------------------------------------------------
// 6. Plazos máximos (job del sistema): ninguna compra queda abierta para siempre
// ---------------------------------------------------------------------------
/** El mayorista que no responde a tiempo pierde la venta: la compra se cancela sin cobrar a nadie. */
export async function vencerOfertasSinRespuesta(): Promise<number> {
  const coop = await obtenerCooperativa();
  const vencidas = await query<{ id: string; pedido_consolidado_id: string; mayorista_id: string }>(
    `SELECT id, pedido_consolidado_id, mayorista_id FROM oferta
     WHERE estado = 'PENDIENTE' AND fecha_creacion <= now() - make_interval(hours => $1::int)`,
    [coop.horas_respuesta],
  );
  for (const of of vencidas) {
    await tx(async (db) => {
      const motivo = `El mayorista no respondió en ${coop.horas_respuesta} h`;
      await db.query("UPDATE oferta SET estado = 'RECHAZADA', motivo_rechazo = $2, fecha_respuesta = now() WHERE id = $1 AND estado = 'PENDIENTE'", [of.id, motivo]);
      await db.query("UPDATE pedido_consolidado SET estado = 'RECHAZADO' WHERE id = $1", [of.pedido_consolidado_id]);
      const ids = (await query<{ id: string }>("SELECT id FROM pedido_grupal WHERE pedido_consolidado_id = $1", [of.pedido_consolidado_id], db)).map((r) => r.id);
      await cambiarEstado(db, ids, "CANCELADO");
      await notificar(await participantes(ids, db), {
        titulo: "Compra cancelada", mensaje: `${motivo}. No se te cobró nada; la directiva puede abrir otra.`, tipo: "OFERTA", referencia: ids[0],
      }, db);
      await notificar([of.mayorista_id], {
        titulo: "Venta perdida", mensaje: `${motivo} y la compra se canceló.`, tipo: "OFERTA", referencia: of.pedido_consolidado_id,
      }, db);
    });
  }
  return vencidas.length;
}

/**
 * Vence el plazo de pago: quien no pagó pierde su lugar. La compra sigue con quienes pagaron
 * (el mayorista entrega solo lo pagado); si nadie pagó, se cancela.
 */
export async function vencerPagosPendientes(): Promise<number> {
  const vencidos = await query<{ id: string; codigo: string; mayorista_id: string; pedido_consolidado_id: string }>(
    "SELECT id, codigo, mayorista_id, pedido_consolidado_id FROM pedido_grupal WHERE estado = 'OFERTA_ACEPTADA' AND fecha_limite_pago <= now()",
  );
  for (const p of vencidos) {
    await tx(async (db) => {
      const morosos = (await query<{ comerciante_id: string }>(
        `UPDATE participacion SET estado_pago = 'VENCIDO'
         WHERE pedido_grupal_id = $1 AND estado_pago NOT IN ('APROBADO', 'VENCIDO') RETURNING comerciante_id`,
        [p.id], db,
      )).map((r) => r.comerciante_id);
      const { pagados } = await one("SELECT count(*)::int AS pagados FROM participacion WHERE pedido_grupal_id = $1 AND estado_pago = 'APROBADO'", [p.id], db);
      await cambiarEstado(db, [p.id], pagados > 0 ? "PAGADO" : "CANCELADO");
      // El consolidado refleja solo lo que se pagó.
      await db.query(
        `UPDATE pedido_consolidado pc SET total_unidades = s.unidades, monto_neto = s.neto
         FROM (SELECT COALESCE(SUM(i.cantidad), 0)::int AS unidades, COALESCE(SUM(i.cantidad * i.precio_unitario), 0) AS neto
               FROM pedido_grupal pg JOIN participacion pa ON pa.pedido_grupal_id = pg.id AND pa.estado_pago = 'APROBADO'
               JOIN item_pedido i ON i.participacion_id = pa.id WHERE pg.pedido_consolidado_id = $1) s
         WHERE pc.id = $1`,
        [p.pedido_consolidado_id],
      );
      await notificar(morosos, {
        titulo: `Perdiste tu lugar en ${p.codigo}`, mensaje: "Venció el plazo de pago. No se te cobró nada.", tipo: "PAGO", referencia: p.id,
      }, db);
      await notificar([p.mayorista_id], pagados > 0
        ? { titulo: `Pedido ${p.codigo} listo para entregar`, mensaje: `${morosos.length} socio(s) no pagaron a tiempo: entrega solo lo pagado.`, tipo: "ENTREGA", referencia: p.id }
        : { titulo: `Pedido ${p.codigo} cancelado`, mensaje: "Nadie pagó dentro del plazo.", tipo: "ENTREGA", referencia: p.id }, db);
    });
  }
  return vencidos.length;
}
