/**
 * Roquitas — backend de la app (Google Apps Script vinculado a la planilla).
 *
 * doPost recibe JSON como text/plain (evita el preflight de CORS):
 *   { pin, accion: "agregar", movimiento: {...} }       una venta puede traer pedidoId
 *   { pin, accion: "listar", mes: "2026-11", limite: 100 }
 *   { pin, accion: "borrar", id, borradoPor }
 *   { pin, accion: "agregarProduccion", produccion: {...} }
 *   { pin, accion: "borrarProduccion", id, borradoPor }
 *   { pin, accion: "agregarPedido", pedido: {...} }
 *   { pin, accion: "editarPedido", pedido: {...} }
 *   { pin, accion: "borrarPedido", id, borradoPor }
 * doGet es solo un chequeo de vida: el PIN nunca viaja en la URL.
 *
 * El PIN vive en Propiedades del script (clave PIN), nunca en el código.
 * Stock y avance de los pedidos se calculan acá, en listar (no con fórmulas).
 */

// La app retiene producción y pedidos en su cola hasta ver 1.1.0 o más.
const VERSION = '1.1.0';

const HOJA_MOV = 'Movimientos';
const HOJA_CONFIG = 'Config';
const HOJA_COSTOS = 'Costos y Precios';
const HOJA_VENTAS = 'VENTAS';
const HOJA_RESPALDO = 'VENTAS (respaldo)';
const HOJA_RESUMEN = 'Resumen mensual';
const HOJA_ELIMINADOS = 'Eliminados';
const HOJA_PRODUCCION = 'Producción';
const HOJA_PROD_ELIMINADA = 'Producción eliminada';
const HOJA_PEDIDOS = 'Pedidos';
const HOJA_PED_ELIMINADOS = 'Pedidos eliminados';

// Columnas de "Movimientos" (A..O). El orden es parte del contrato con las fórmulas
// (VENTAS lee A:N, así que lo nuevo va siempre al final).
const ENCABEZADOS_MOV = [
  'ID', 'Cargado el', 'Fecha', 'Tipo', 'Categoría', 'Detalle', 'Cliente/Canal',
  'Producto', 'Cantidad', 'Precio Unitario', 'Monto', 'Medio de Pago',
  'Cargado por', 'Costo Unitario', 'Pedido ID'
];
const ENCABEZADOS_PRODUCCION = ['ID', 'Cargado el', 'Fecha', 'Producto', 'Cantidad', 'Cargado por'];
const ENCABEZADOS_PEDIDOS = [
  'ID', 'Cargado el', 'Cliente', 'Producto', 'Cantidad', 'Fecha de entrega', 'Canal', 'Nota', 'Cargado por'
];
const ENCABEZADOS_BAJA = ['Eliminado el', 'Eliminado por'];

const CATEGORIAS = {
  Ingreso: ['Venta minorista', 'Venta mayorista', 'Otro ingreso'],
  Egreso: ['Materia prima', 'Packaging', 'Gasto', 'Retiro de ahorro', 'Publicidad', 'Otro egreso']
};
const CAT_MAYORISTA = 'Venta mayorista';
const CAT_RETIRO = 'Retiro de ahorro';
const MEDIOS = ['Efectivo', 'Virtual'];
const PERSONAS = ['Mili', 'Diego'];
const CANALES = ['Minorista', 'Mayorista'];
const ETIQUETA_STOCK_DESDE = 'Stock desde';
const MAX_UNIDADES = 100000;

const FORMATO_FECHA = 'dd/mm/yyyy';
const FORMATO_FECHA_HORA = 'dd/mm/yyyy hh:mm';
const FORMATO_PESOS = '"$"#,##0.00';

// Bloqueo temporal por PIN incorrecto.
const MAX_FALLOS = 5;
const BLOQUEO_SEG = 15 * 60;

/**
 * Pestañas donde escribe la app: dónde van sus filas eliminadas y el formato
 * de cada columna (1 = A). "creable": la crea sola si falta.
 */
const TABLAS = {
  movimiento: {
    hoja: HOJA_MOV, eliminados: HOJA_ELIMINADOS, encabezados: ENCABEZADOS_MOV, creable: false,
    formatos: [[2, FORMATO_FECHA_HORA], [3, FORMATO_FECHA], [10, FORMATO_PESOS], [11, FORMATO_PESOS],
      [14, FORMATO_PESOS]]
  },
  produccion: {
    hoja: HOJA_PRODUCCION, eliminados: HOJA_PROD_ELIMINADA, encabezados: ENCABEZADOS_PRODUCCION, creable: true,
    formatos: [[2, FORMATO_FECHA_HORA], [3, FORMATO_FECHA], [5, '0']]
  },
  pedido: {
    hoja: HOJA_PEDIDOS, eliminados: HOJA_PED_ELIMINADOS, encabezados: ENCABEZADOS_PEDIDOS, creable: true,
    formatos: [[2, FORMATO_FECHA_HORA], [5, '0'], [6, FORMATO_FECHA]]
  }
};

const ACCIONES = {
  agregar: function (s) { return agregar_(s.movimiento); },
  listar: function (s) { return listar_(s); },
  borrar: function (s) { return borrar_(s, TABLAS.movimiento); },
  agregarProduccion: function (s) { return agregarProduccion_(s.produccion); },
  borrarProduccion: function (s) { return borrar_(s, TABLAS.produccion); },
  agregarPedido: function (s) { return agregarPedido_(s.pedido); },
  editarPedido: function (s) { return editarPedido_(s.pedido); },
  borrarPedido: function (s) { return borrar_(s, TABLAS.pedido); }
};

function doGet() {
  return responder_({ ok: true, version: VERSION });
}

function doPost(e) {
  let solicitud;
  try {
    solicitud = JSON.parse(e.postData.contents);
  } catch (err) {
    return responder_(error_('DATOS_INVALIDOS', 'El pedido no es un JSON válido.'));
  }
  try {
    if (!solicitud || typeof solicitud !== 'object') {
      return responder_(error_('DATOS_INVALIDOS', 'El pedido está vacío.'));
    }
    const errorPin = chequearPin_(solicitud.pin);
    if (errorPin) return responder_(errorPin);

    const accion = Object.prototype.hasOwnProperty.call(ACCIONES, solicitud.accion)
      ? ACCIONES[solicitud.accion]
      : null;
    if (!accion) return responder_(error_('DATOS_INVALIDOS', 'Acción desconocida.'));
    return responder_(accion(solicitud));
  } catch (err) {
    console.error(err);
    return responder_(error_('ERROR_INTERNO', String((err && err.message) || err)));
  }
}

// ---------------------------------------------------------------------------
// PIN
// ---------------------------------------------------------------------------

/**
 * Devuelve null si el PIN es correcto, o un objeto de error.
 * Tras MAX_FALLOS intentos fallidos bloquea a todos por BLOQUEO_SEG (el caché
 * vence solo, así que el bloqueo es temporal). Mientras dura, ni el PIN correcto
 * pasa: si pasara, el bloqueo no frenaría a quien está probando PINs.
 */
function chequearPin_(pin) {
  const cache = CacheService.getScriptCache();
  if (cache.get('pin_bloqueado')) {
    return error_('DEMASIADOS_INTENTOS',
      'Hubo demasiados intentos con un PIN incorrecto. Probá de nuevo en 15 minutos.');
  }
  const pinReal = PropertiesService.getScriptProperties().getProperty('PIN');
  if (!pinReal) {
    return error_('ERROR_INTERNO', 'Falta configurar el PIN en las Propiedades del script.');
  }
  if (typeof pin === 'string' && pin === pinReal) return null;

  const fallos = Number(cache.get('pin_fallos') || 0) + 1;
  if (fallos >= MAX_FALLOS) {
    cache.put('pin_bloqueado', '1', BLOQUEO_SEG);
    cache.remove('pin_fallos');
    return error_('DEMASIADOS_INTENTOS',
      'Hubo demasiados intentos con un PIN incorrecto. Probá de nuevo en 15 minutos.');
  }
  cache.put('pin_fallos', String(fallos), BLOQUEO_SEG);
  return error_('PIN_INCORRECTO', 'El PIN no es correcto.');
}

// ---------------------------------------------------------------------------
// Movimientos
// ---------------------------------------------------------------------------

function agregar_(m) {
  if (!m || typeof m !== 'object') return invalido_('Falta el movimiento.');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();

  const id = texto_(m.id, 64);
  if (!id) return invalido_('Falta el ID del movimiento.');
  const fecha = fechaValida_(m.fecha, tz);
  if (!fecha) return invalido_('La fecha tiene que ser AAAA-MM-DD y existir.');

  const tipo = m.tipo;
  if (!CATEGORIAS[tipo]) return invalido_('El tipo tiene que ser Ingreso o Egreso.');
  const categoria = m.categoria;
  if (CATEGORIAS[tipo].indexOf(categoria) === -1) {
    return invalido_('La categoría no corresponde a un ' + tipo.toLowerCase() + '.');
  }
  const cargadoPor = persona_(m.cargadoPor);
  if (!cargadoPor) return invalido_('Falta quién carga (Mili o Diego).');

  const detalle = texto_(m.detalle, 300);
  const esVenta = esVenta_(tipo, categoria);

  // Una venta puede ser la entrega de un pedido. No se revisa que el pedido
  // exista: si lo eliminaron mientras la venta esperaba sin señal, la venta
  // (que es plata) se guarda igual.
  const pedidoId = texto_(m.pedidoId, 64);
  if (pedidoId && !esVenta) return invalido_('Solo una venta puede ser la entrega de un pedido.');

  let cliente = '', producto = '', cantidad = '', precio = '', costo = '', medio = '';
  let monto;

  if (esVenta) {
    const p = producto_(ss, m.producto);
    if (!p) return invalido_('El producto no existe en la pestaña Config.');
    producto = p.nombre;

    cantidad = unidades_(m.cantidad);
    if (!cantidad) return invalido_('La cantidad tiene que ser un número entero mayor a cero.');
    precio = Number(m.precioUnitario);
    if (!(precio > 0) || precio > 1e9) return invalido_('El precio unitario tiene que ser mayor a cero.');
    if (MEDIOS.indexOf(m.medioPago) === -1) return invalido_('Falta el medio de pago.');
    medio = m.medioPago;
    cliente = texto_(m.cliente, 120);

    // El monto de una venta lo calcula el servidor.
    monto = redondear_(cantidad * precio);

    // Costo congelado al momento de la venta.
    if (!(p.costo > 0)) {
      return error_('ERROR_INTERNO',
        'No pude leer el costo unitario de "' + producto + '" en la pestaña Config.');
    }
    costo = p.costo;
  } else {
    monto = redondear_(Number(m.monto));
    if (!(monto > 0) || monto > 1e12) return invalido_('El monto tiene que ser mayor a cero.');
    if (m.medioPago) {
      if (MEDIOS.indexOf(m.medioPago) === -1) return invalido_('El medio de pago no es válido.');
      medio = m.medioPago;
    }
  }

  return insertar_(ss, TABLAS.movimiento, id, [id, new Date(), fecha, tipo, categoria, detalle,
    cliente, producto, cantidad, precio, monto, medio, cargadoPor, costo, pedidoId]);
}

// ---------------------------------------------------------------------------
// Producción (no mueve plata: solo suma stock)
// ---------------------------------------------------------------------------

function agregarProduccion_(p) {
  if (!p || typeof p !== 'object') return invalido_('Falta la producción.');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();

  const id = texto_(p.id, 64);
  if (!id) return invalido_('Falta el ID de la producción.');
  const fecha = fechaValida_(p.fecha, tz);
  if (!fecha) return invalido_('La fecha tiene que ser AAAA-MM-DD y existir.');
  const producto = producto_(ss, p.producto);
  if (!producto) return invalido_('El producto no existe en la pestaña Config.');
  const cantidad = unidades_(p.cantidad);
  if (!cantidad) return invalido_('La cantidad tiene que ser un número entero mayor a cero.');
  const cargadoPor = persona_(p.cargadoPor);
  if (!cargadoPor) return invalido_('Falta quién carga (Mili o Diego).');

  return insertar_(ss, TABLAS.produccion, id,
    [id, new Date(), fecha, producto.nombre, cantidad, cargadoPor]);
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

function agregarPedido_(p) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const v = validarPedido_(ss, p);
  if (v.error) return v.error;
  const d = v.datos;
  return insertar_(ss, TABLAS.pedido, d.id, [d.id, new Date(), d.cliente, d.producto, d.cantidad,
    d.fechaEntrega, d.canal, d.nota, d.cargadoPor]);
}

/**
 * Cambia cliente, producto, cantidad, fecha de entrega, canal y nota de un pedido.
 * El ID no cambia, así las entregas siguen vinculadas. "Cargado el" y "Cargado por"
 * quedan como estaban. Si el pedido ya no está (lo eliminó el otro celular),
 * responde PEDIDO_ELIMINADO.
 */
function editarPedido_(p) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const v = validarPedido_(ss, p);
  if (v.error) return v.error;
  const d = v.datos;

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const hoja = ss.getSheetByName(HOJA_PEDIDOS);
    const fila = hoja ? buscarFila_(hoja, d.id) : 0;
    if (!fila) return error_('PEDIDO_ELIMINADO', 'Este pedido fue eliminado.');
    hoja.getRange(fila, 3, 1, 6).setValues([[d.cliente, d.producto, d.cantidad, d.fechaEntrega, d.canal, d.nota]]);
    hoja.getRange(fila, 5).setNumberFormat('0');
    hoja.getRange(fila, 6).setNumberFormat(FORMATO_FECHA);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { ok: true, id: d.id };
}

/** Devuelve { datos } con el pedido limpio, o { error } con la respuesta para la app. */
function validarPedido_(ss, p) {
  if (!p || typeof p !== 'object') return { error: invalido_('Falta el pedido.') };
  const tz = ss.getSpreadsheetTimeZone();

  const id = texto_(p.id, 64);
  if (!id) return { error: invalido_('Falta el ID del pedido.') };
  const cliente = texto_(p.cliente, 80);
  if (!cliente) return { error: invalido_('Falta el cliente.') };
  const producto = producto_(ss, p.producto);
  if (!producto) return { error: invalido_('El producto no existe en la pestaña Config.') };
  const cantidad = unidades_(p.cantidad);
  if (!cantidad) return { error: invalido_('La cantidad tiene que ser un número entero mayor a cero.') };
  const fechaEntrega = fechaValida_(p.fechaEntrega, tz);
  if (!fechaEntrega) return { error: invalido_('La fecha de entrega tiene que ser AAAA-MM-DD y existir.') };
  if (CANALES.indexOf(p.canal) === -1) return { error: invalido_('El canal tiene que ser Minorista o Mayorista.') };
  const cargadoPor = persona_(p.cargadoPor);
  if (!cargadoPor) return { error: invalido_('Falta quién carga (Mili o Diego).') };

  return {
    datos: {
      id: id, cliente: cliente, producto: producto.nombre, cantidad: cantidad,
      fechaEntrega: fechaEntrega, canal: p.canal, nota: texto_(p.nota, 200), cargadoPor: cargadoPor
    }
  };
}

// ---------------------------------------------------------------------------
// Alta y baja (comunes a las tres pestañas)
// ---------------------------------------------------------------------------

/**
 * Agrega la fila si el ID no está. El chequeo de duplicado y el alta van juntos
 * bajo el mismo candado: si dos pedidos con el mismo ID llegan a la vez, solo uno
 * escribe. Un ID que ya fue eliminado tampoco se vuelve a agregar: así un
 * reintento tardío de la cola de un celular no lo revive.
 */
function insertar_(ss, t, id, fila) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const hoja = hojaEscritura_(ss, t);
    if (buscarFila_(hoja, id)) return { ok: true, id: id, duplicado: true };
    const eliminados = ss.getSheetByName(t.eliminados);
    if (eliminados && buscarFila_(eliminados, id)) return { ok: true, id: id, duplicado: true };
    hoja.appendRow(fila);
    formatearFila_(hoja, hoja.getLastRow(), t.formatos);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { ok: true, id: id, duplicado: false };
}

/**
 * Saca una fila de su pestaña. No la destruye: primero la copia a la pestaña de
 * eliminados (con cuándo y quién) y recién después la borra.
 * Si el ID no está, responde ok con yaBorrado: true, así un reintento no da error.
 * Las pestañas de eliminados no entran en ningún cálculo ni en listar.
 * Eliminar un pedido no toca sus ventas.
 */
function borrar_(solicitud, t) {
  const id = texto_(solicitud.id, 64);
  if (!id) return invalido_('Falta el ID.');
  const borradoPor = persona_(solicitud.borradoPor);
  if (!borradoPor) return invalido_('Falta quién elimina (Mili o Diego).');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const hoja = ss.getSheetByName(t.hoja);
    const fila = hoja ? buscarFila_(hoja, id) : 0;
    if (!fila) return { ok: true, id: id, yaBorrado: true };

    const n = t.encabezados.length;
    const valores = leerFila_(hoja, fila, n).map(function (v) {
      // Un texto editado a mano que empiece con "=" no tiene que volverse fórmula.
      return typeof v === 'string' ? v.replace(/^[=+]+\s*/, '') : v;
    });

    const eliminados = hojaBajas_(ss, t);
    eliminados.appendRow(valores.concat([new Date(), borradoPor]));
    const f = eliminados.getLastRow();
    formatearFila_(eliminados, f, t.formatos.concat([[n + 1, FORMATO_FECHA_HORA]]));

    // Sheets no deja borrar la única fila que queda debajo de los encabezados.
    if (hoja.getMaxRows() - hoja.getFrozenRows() <= 1) hoja.insertRowAfter(hoja.getMaxRows());
    hoja.deleteRow(fila);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { ok: true, id: id, yaBorrado: false };
}

/** La pestaña donde se escribe; las nuevas (Producción, Pedidos) se crean si faltan. */
function hojaEscritura_(ss, t) {
  const hoja = ss.getSheetByName(t.hoja);
  if (hoja) return hoja;
  if (!t.creable) throw new Error('Falta la pestaña "' + t.hoja + '". Hay que correr setup().');
  return crearHoja_(ss, t.hoja, t.encabezados);
}

/** La pestaña de eliminados de una tabla; la crea con sus encabezados si no existe. */
function hojaBajas_(ss, t) {
  const hoja = ss.getSheetByName(t.eliminados);
  if (hoja) {
    if (t === TABLAS.movimiento) migrarEliminados_(hoja);
    return hoja;
  }
  return crearHoja_(ss, t.eliminados, t.encabezados.concat(ENCABEZADOS_BAJA));
}

function crearHoja_(ss, nombre, encabezados) {
  const hoja = ss.insertSheet(nombre, ss.getNumSheets());
  hoja.getRange(1, 1, 1, encabezados.length).setValues([encabezados]).setFontWeight('bold');
  hoja.setFrozenRows(1);
  return hoja;
}

/**
 * "Eliminados" de antes de la versión 1.1 tenía "Eliminado el" en la columna O.
 * Se inserta ahí la columna "Pedido ID" (lo de antes corre a P y Q) para que A..O
 * sea igual que en Movimientos. Devuelve true si la insertó.
 */
function migrarEliminados_(hoja) {
  const col = ENCABEZADOS_MOV.length; // O
  if (hoja.getMaxColumns() < col) return false;
  if (String(hoja.getRange(1, col).getValue()).trim() !== ENCABEZADOS_BAJA[0]) return false;
  hoja.insertColumnBefore(col);
  hoja.getRange(1, col).setValue('Pedido ID').setFontWeight('bold');
  return true;
}

function formatearFila_(hoja, fila, formatos) {
  formatos.forEach(function (f) { hoja.getRange(fila, f[0]).setNumberFormat(f[1]); });
}

/** Número de fila (desde 2) donde está el ID en la columna A, o 0 si no está. */
function buscarFila_(hoja, id) {
  const ultima = hoja.getLastRow();
  if (ultima < 2) return 0;
  const ids = hoja.getRange(2, 1, ultima - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) return i + 2;
  }
  return 0;
}

/** Valores de una fila, completados con '' hasta n columnas. */
function leerFila_(hoja, fila, n) {
  const cols = Math.min(n, hoja.getMaxColumns());
  const valores = hoja.getRange(fila, 1, 1, cols).getValues()[0];
  while (valores.length < n) valores.push('');
  return valores;
}

/** Todas las filas de datos (desde la 2), con n columnas cada una. [] si la pestaña no existe. */
function leerFilas_(hoja, n) {
  if (!hoja) return [];
  const ultima = hoja.getLastRow();
  if (ultima < 2) return [];
  const cols = Math.min(n, hoja.getMaxColumns());
  return hoja.getRange(2, 1, ultima - 1, cols).getValues().map(function (r) {
    while (r.length < n) r.push('');
    return r;
  });
}

// ---------------------------------------------------------------------------
// listar
// ---------------------------------------------------------------------------

/**
 * Totales del mes, movimientos del mes, stock por producto, producción y pedidos.
 * - Stock = producción − ventas, contando solo fechas desde "Stock desde" (Config).
 * - Entregado de un pedido = suma de las ventas con su Pedido ID (cualquier fecha
 *   y producto). Faltan = cantidad − entregado, nunca menos de 0.
 * - Pedidos: todos los pendientes y los entregados cuya última entrega cae en el mes.
 */
function listar_(solicitud) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const dia = function (d) { return Utilities.formatDate(d, tz, 'yyyy-MM-dd'); };
  const momento = function (d) { return esFecha_(d) ? Utilities.formatDate(d, tz, "yyyy-MM-dd'T'HH:mm:ssXXX") : ''; };

  const mes = (typeof solicitud.mes === 'string' && /^\d{4}-\d{2}$/.test(solicitud.mes))
    ? solicitud.mes
    : Utilities.formatDate(new Date(), tz, 'yyyy-MM');
  const limite = Math.min(Math.max(parseInt(solicitud.limite, 10) || 100, 1), 500);

  const productos = leerConfig_(ss);
  const stockDesde = leerStockDesde_(ss, tz);
  const cuentaParaStock = function (fecha) { return !stockDesde || fecha >= stockDesde; };
  const stock = {};
  productos.forEach(function (p) { stock[p.nombre] = { producto: p.nombre, producido: 0, vendido: 0, stock: 0 }; });
  const entregasDe = {};

  let ventas = 0, costoMes = 0, otrosIngresos = 0, egresos = 0;
  let cajaAcumulada = 0, gananciaHistorica = 0, retirosAhorro = 0;
  const movimientos = [];

  leerFilas_(hojaMov_(ss), ENCABEZADOS_MOV.length).forEach(function (r) {
    if (!r[0] || !esFecha_(r[2])) return; // fila vacía o tocada a mano sin fecha válida

    const fecha = dia(r[2]);
    const tipo = String(r[3]);
    const categoria = String(r[4]);
    const producto = String(r[7]);
    const cantidad = r[8] === '' ? null : Number(r[8]);
    const monto = Number(r[10]) || 0;
    const pedidoId = String(r[14]).trim();
    const delMes = fecha.slice(0, 7) === mes;
    const venta = esVenta_(tipo, categoria);

    if (tipo === 'Ingreso') {
      cajaAcumulada += monto;
      if (venta) {
        const costo = (Number(r[8]) || 0) * (Number(r[13]) || 0);
        gananciaHistorica += monto - costo;
        if (delMes) { ventas += monto; costoMes += costo; }
      } else if (delMes) {
        otrosIngresos += monto;
      }
    } else if (tipo === 'Egreso') {
      cajaAcumulada -= monto;
      if (categoria === CAT_RETIRO) retirosAhorro += monto;
      if (delMes) egresos += monto;
    }

    if (venta) {
      if (stock[producto] && cuentaParaStock(fecha)) stock[producto].vendido += Number(cantidad) || 0;
      if (pedidoId) {
        (entregasDe[pedidoId] = entregasDe[pedidoId] || []).push({
          id: String(r[0]), fecha: fecha, cantidad: Number(cantidad) || 0, cargadoPor: String(r[12])
        });
      }
    }

    if (delMes) {
      movimientos.push({
        id: String(r[0]),
        cargadoEl: momento(r[1]),
        fecha: fecha,
        tipo: tipo,
        categoria: categoria,
        detalle: String(r[5]),
        cliente: String(r[6]),
        producto: producto,
        cantidad: cantidad,
        precioUnitario: r[9] === '' ? null : Number(r[9]),
        monto: monto,
        medioPago: String(r[11]),
        cargadoPor: String(r[12]),
        pedidoId: pedidoId,
        orden: movimientos.length
      });
    }
  });
  ordenarRecientes_(movimientos);

  // Producción
  const producciones = [];
  leerFilas_(ss.getSheetByName(HOJA_PRODUCCION), ENCABEZADOS_PRODUCCION.length).forEach(function (r) {
    if (!r[0] || !esFecha_(r[2])) return;
    const fecha = dia(r[2]);
    const producto = String(r[3]).trim();
    const cantidad = Number(r[4]) || 0;
    if (stock[producto] && cuentaParaStock(fecha)) stock[producto].producido += cantidad;
    producciones.push({
      id: String(r[0]), cargadoEl: momento(r[1]), fecha: fecha, producto: producto,
      cantidad: cantidad, cargadoPor: String(r[5]), orden: producciones.length
    });
  });
  ordenarRecientes_(producciones);

  // Pedidos
  const pedidos = [];
  leerFilas_(ss.getSheetByName(HOJA_PEDIDOS), ENCABEZADOS_PEDIDOS.length).forEach(function (r) {
    if (!r[0]) return;
    const id = String(r[0]);
    const cantidad = Number(r[4]) || 0;
    const entregas = (entregasDe[id] || []).sort(function (a, b) {
      return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0;
    });
    const entregado = entregas.reduce(function (s, e) { return s + e.cantidad; }, 0);
    const faltan = Math.max(cantidad - entregado, 0);
    const entregadoEl = faltan === 0 && entregas.length ? entregas[entregas.length - 1].fecha : null;
    const p = {
      id: id,
      cargadoEl: momento(r[1]),
      cliente: String(r[2]),
      producto: String(r[3]).trim(),
      cantidad: cantidad,
      fechaEntrega: esFecha_(r[5]) ? dia(r[5]) : '',
      canal: String(r[6]),
      nota: String(r[7]),
      cargadoPor: String(r[8]),
      entregado: entregado,
      faltan: faltan,
      avance: cantidad > 0 ? Math.round(Math.min(entregado / cantidad, 1) * 10000) / 10000 : 1,
      estado: faltan > 0 ? 'pendiente' : 'entregado',
      entregadoEl: entregadoEl,
      entregas: entregas
    };
    if (p.estado === 'pendiente' || (entregadoEl && entregadoEl.slice(0, 7) === mes)) pedidos.push(p);
  });
  pedidos.sort(function (a, b) {
    if (a.estado !== b.estado) return a.estado === 'pendiente' ? -1 : 1;
    if (a.estado === 'pendiente') {
      const fa = a.fechaEntrega || '9999', fb = b.fechaEntrega || '9999';
      if (fa !== fb) return fa < fb ? -1 : 1;
      return a.cargadoEl < b.cargadoEl ? -1 : a.cargadoEl > b.cargadoEl ? 1 : 0;
    }
    return a.entregadoEl < b.entregadoEl ? 1 : a.entregadoEl > b.entregadoEl ? -1 : 0;
  });

  const ganancia = ventas - costoMes;
  return {
    ok: true,
    version: VERSION,
    mes: mes,
    totales: {
      // Del mes pedido
      ventas: redondear_(ventas),
      costo: redondear_(costoMes),
      ganancia: redondear_(ganancia),               // ventas − costo de lo vendido
      reinversion: redondear_(ganancia / 2),
      ahorroMes: redondear_(ganancia / 2),
      otrosIngresos: redondear_(otrosIngresos),
      egresos: redondear_(egresos),
      cajaMes: redondear_(ventas + otrosIngresos - egresos), // ingresos − egresos
      // Históricos
      cajaAcumulada: redondear_(cajaAcumulada),
      retirosAhorro: redondear_(retirosAhorro),
      // 50% de la ganancia histórica menos los retiros de ahorro
      ahorroAcumulado: redondear_(gananciaHistorica / 2 - retirosAhorro)
    },
    movimientos: movimientos.slice(0, limite),
    stockDesde: stockDesde,
    stock: productos.map(function (p) {
      const s = stock[p.nombre];
      s.stock = s.producido - s.vendido;
      return s;
    }),
    producciones: producciones.slice(0, 100),
    pedidos: pedidos,
    config: {
      productos: productos.map(function (p) {
        return { nombre: p.nombre, minorista: p.minorista, mayorista: p.mayorista };
      }),
      categorias: CATEGORIAS,
      medios: MEDIOS
    }
  };
}

/** Más nuevo primero: por fecha, después por "Cargado el" y, si empatan, el más abajo en la planilla. */
function ordenarRecientes_(lista) {
  lista.sort(function (a, b) {
    if (a.fecha !== b.fecha) return a.fecha < b.fecha ? 1 : -1;
    if (a.cargadoEl !== b.cargadoEl) return a.cargadoEl < b.cargadoEl ? 1 : -1;
    return b.orden - a.orden;
  });
  lista.forEach(function (x) { delete x.orden; });
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

/** Lee productos, precios de referencia y costo unitario de la pestaña Config. */
function leerConfig_(ss) {
  const hoja = ss.getSheetByName(HOJA_CONFIG);
  if (!hoja) throw new Error('Falta la pestaña "' + HOJA_CONFIG + '". Hay que correr setup().');
  const ultima = hoja.getLastRow();
  if (ultima < 2) return [];
  return hoja.getRange(2, 1, ultima - 1, 4).getValues()
    .filter(function (r) { return String(r[0]).trim() !== ''; })
    .map(function (r) {
      return {
        nombre: String(r[0]).trim(),
        minorista: Number(r[1]) || 0,
        mayorista: Number(r[2]) || 0,
        costo: Number(r[3]) || 0
      };
    });
}

/** Producto de Config con ese nombre exacto, o null. */
function producto_(ss, nombre) {
  return leerConfig_(ss).filter(function (x) { return x.nombre === nombre; })[0] || null;
}

/**
 * "Stock desde" de Config como "AAAA-MM-DD", o '' si falta o no es una fecha
 * (en ese caso el stock cuenta todo). Se busca por la etiqueta, no por la celda.
 */
function leerStockDesde_(ss, tz) {
  const hoja = ss.getSheetByName(HOJA_CONFIG);
  if (!hoja) return '';
  const celda = buscarEtiqueta_(hoja, ETIQUETA_STOCK_DESDE);
  if (!celda) return '';
  const v = hoja.getRange(celda.fila, celda.col + 1).getValue();
  if (esFecha_(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return v.trim();
  return '';
}

/** Primera celda cuyo texto es la etiqueta (sin importar mayúsculas), o null. */
function buscarEtiqueta_(hoja, etiqueta) {
  const valores = hoja.getDataRange().getValues();
  const buscada = etiqueta.toLowerCase();
  for (let i = 0; i < valores.length; i++) {
    for (let j = 0; j < valores[i].length; j++) {
      if (String(valores[i][j]).trim().toLowerCase() === buscada) return { fila: i + 1, col: j + 1 };
    }
  }
  return null;
}

function hojaMov_(ss) {
  const hoja = ss.getSheetByName(HOJA_MOV);
  if (!hoja) throw new Error('Falta la pestaña "' + HOJA_MOV + '". Hay que correr setup().');
  return hoja;
}

/** "AAAA-MM-DD" que existe → Date a medianoche en la zona de la planilla; si no, null. */
function fechaValida_(valor, tz) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return null;
  const fecha = Utilities.parseDate(valor, tz, 'yyyy-MM-dd');
  return Utilities.formatDate(fecha, tz, 'yyyy-MM-dd') === valor ? fecha : null;
}

/** Entero entre 1 y MAX_UNIDADES, o 0 si no lo es. */
function unidades_(v) {
  const n = Number(v);
  return n > 0 && Math.floor(n) === n && n <= MAX_UNIDADES ? n : 0;
}

/** "Mili" o "Diego", o '' si no es ninguno. */
function persona_(v) {
  const p = texto_(v, 30);
  return PERSONAS.indexOf(p) === -1 ? '' : p;
}

function esVenta_(tipo, categoria) {
  return tipo === 'Ingreso' && String(categoria).indexOf('Venta') === 0;
}

function esFecha_(v) {
  return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime());
}

/** Texto recortado; sin "=" ni "+" al inicio para que la planilla no lo tome como fórmula. */
function texto_(v, max) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[\r\n\t]+/g, ' ').trim().replace(/^[=+]+\s*/, '').slice(0, max);
}

function redondear_(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function error_(codigo, mensaje) {
  return { ok: false, error: codigo, mensaje: mensaje };
}

function invalido_(mensaje) {
  return error_('DATOS_INVALIDOS', mensaje);
}

function responder_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
