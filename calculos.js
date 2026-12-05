// Stock y pedidos del lado del celular. Parte de lo último que mandó la planilla
// (listar, que ya trae todo calculado por el Apps Script) y le suma lo que todavía
// está en la cola, así la app muestra todo al día aunque no haya señal.
// Las reglas son las mismas que en Code.gs:
//  - stock = producción − ventas, contando solo fechas desde "Stock desde";
//  - entregado = suma de las ventas con el ID del pedido; faltan nunca es menos de 0.

export const esVenta = (tipo, categoria) => tipo === 'Ingreso' && String(categoria).startsWith('Venta');

const porFecha = (a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);

/** Recalcula entregado, faltan, avance, estado y entregadoEl a partir de las entregas. */
export function completarPedido(p) {
  const entregas = (p.entregas || []).slice().sort(porFecha);
  const entregado = entregas.reduce((s, e) => s + (Number(e.cantidad) || 0), 0);
  const cantidad = Number(p.cantidad) || 0;
  const faltan = Math.max(cantidad - entregado, 0);
  return {
    ...p,
    entregas,
    entregado,
    faltan,
    avance: cantidad > 0 ? Math.min(entregado / cantidad, 1) : 1,
    estado: faltan > 0 ? 'pendiente' : 'entregado',
    entregadoEl: faltan === 0 && entregas.length ? entregas[entregas.length - 1].fecha : null
  };
}

/**
 * datos: respuesta de listar (o null). items: la cola (cola.items()). productos: los de Config.
 * Devuelve { stockDesde, stock: [{ producto, producido, vendido, stock }], producciones, pedidos }.
 * Lo que viene de la cola lleva pendiente: true.
 */
export function combinar(datos, items, productos) {
  const d = datos || {};
  const stockDesde = d.stockDesde || '';
  const cuenta = (fecha) => !stockDesde || fecha >= stockDesde;

  const stock = new Map();
  (d.stock || []).forEach((s) => stock.set(s.producto, { producto: s.producto, producido: s.producido, vendido: s.vendido }));
  productos.forEach((p) => { if (!stock.has(p.nombre)) stock.set(p.nombre, { producto: p.nombre, producido: 0, vendido: 0 }); });

  const pedidos = new Map((d.pedidos || []).map((p) => [p.id, { ...p, entregas: (p.entregas || []).slice() }]));

  // Lo que la planilla ya tiene no se suma dos veces (por ejemplo, si llegó pero
  // la respuesta se perdió y todavía está en la cola).
  const conocidos = new Set();
  (d.movimientos || []).forEach((m) => conocidos.add(m.id));
  (d.producciones || []).forEach((p) => conocidos.add(p.id));
  (d.pedidos || []).forEach((p) => (p.entregas || []).forEach((e) => conocidos.add(e.id)));

  // Primero pedidos nuevos y cambios, en el orden de la cola.
  for (const { clase, datos: x } of items) {
    if (clase === 'pedido' && !pedidos.has(x.id)) {
      pedidos.set(x.id, { ...x, cargadoEl: '', entregas: [], pendiente: true });
    } else if (clase === 'edicion' && pedidos.has(x.id)) {
      const { cliente, producto, cantidad, fechaEntrega, canal, nota } = x;
      pedidos.set(x.id, { ...pedidos.get(x.id), cliente, producto, cantidad, fechaEntrega, canal, nota, editadoSinEnviar: true });
    }
  }

  // Después producción y ventas.
  const produccionesPendientes = [];
  for (const { clase, datos: x } of items) {
    if (conocidos.has(x.id)) continue;
    if (clase === 'produccion') {
      if (stock.has(x.producto) && cuenta(x.fecha)) stock.get(x.producto).producido += Number(x.cantidad) || 0;
      produccionesPendientes.push({ ...x, cargadoEl: '', pendiente: true });
    } else if (clase === 'movimiento' && esVenta(x.tipo, x.categoria)) {
      if (stock.has(x.producto) && cuenta(x.fecha)) stock.get(x.producto).vendido += Number(x.cantidad) || 0;
      if (x.pedidoId && pedidos.has(x.pedidoId)) {
        pedidos.get(x.pedidoId).entregas.push({
          id: x.id, fecha: x.fecha, cantidad: Number(x.cantidad) || 0, cargadoPor: x.cargadoPor, pendiente: true
        });
      }
    }
  }

  return {
    stockDesde,
    stock: [...stock.values()].map((s) => ({ ...s, stock: s.producido - s.vendido })),
    producciones: produccionesPendientes.reverse().concat(d.producciones || []),
    pedidos: [...pedidos.values()].map(completarPedido)
  };
}

/** Pendientes por fecha de entrega (los vencidos quedan primero solos). */
export function pendientesDe(pedidos) {
  return pedidos.filter((p) => p.estado === 'pendiente').sort((a, b) => {
    const fa = a.fechaEntrega || '9999', fb = b.fechaEntrega || '9999';
    if (fa !== fb) return fa < fb ? -1 : 1;
    const ca = a.cargadoEl || '9999', cb = b.cargadoEl || '9999'; // los sin enviar, al final del día
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });
}

/** Entregados cuya última entrega cae en el mes ("AAAA-MM"), el más reciente primero. */
export function entregadosDelMes(pedidos, mes) {
  return pedidos
    .filter((p) => p.estado === 'entregado' && p.entregadoEl && p.entregadoEl.slice(0, 7) === mes)
    .sort((a, b) => (a.entregadoEl < b.entregadoEl ? 1 : a.entregadoEl > b.entregadoEl ? -1 : 0));
}

export const vencido = (p, hoy) => p.estado === 'pendiente' && Boolean(p.fechaEntrega) && p.fechaEntrega < hoy;

/** Totales de los pendientes: cuántos pedidos, bolsas pedidas, entregadas y que faltan. */
export function resumenPedidos(pendientes) {
  return pendientes.reduce((r, p) => ({
    cantidad: r.cantidad + 1,
    pedidas: r.pedidas + (Number(p.cantidad) || 0),
    entregadas: r.entregadas + Math.min(p.entregado, Number(p.cantidad) || 0),
    faltan: r.faltan + p.faltan
  }), { cantidad: 0, pedidas: 0, entregadas: 0, faltan: 0 });
}

/** Por producto: stock disponible contra las bolsas que faltan entregar en los pendientes. */
export function cobertura(stock, pendientes) {
  return stock.map((s) => {
    const faltan = pendientes.filter((p) => p.producto === s.producto).reduce((n, p) => n + p.faltan, 0);
    return {
      producto: s.producto,
      disponible: s.stock,
      faltan,
      alcanza: faltan === 0 || s.stock >= faltan,
      fraccion: faltan > 0 ? Math.max(0, Math.min(s.stock / faltan, 1)) : 1
    };
  });
}
