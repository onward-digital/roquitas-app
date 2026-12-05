// Cola local de lo que falta mandar a la planilla: movimientos, producción,
// pedidos y cambios de pedidos. Todo pasa primero por acá y se borra recién
// cuando la planilla lo confirma. Como cada cosa lleva su ID, reintentar nunca
// duplica filas. Se manda en orden: un pedido cargado sin señal sale antes que
// sus entregas y que sus cambios.

import * as api from './api.js';

const CLAVE = 'roquitas.cola';

// Qué acción del Apps Script manda cada clase de registro.
const ENVIO = {
  movimiento: api.agregar,
  produccion: api.agregarProduccion,
  pedido: api.agregarPedido,
  edicion: api.editarPedido
};

// Errores por los que reintentar no sirve: el registro sale de la cola y se avisa.
const RECHAZOS = ['DATOS_INVALIDOS', 'PEDIDO_ELIMINADO'];

let contador = 0;
const nuevaClave = () => `${Date.now().toString(36)}-${(contador++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** La v5 guardaba movimientos sueltos: se leen como { clase: 'movimiento', datos }. */
function normalizar(x) {
  if (x && typeof x === 'object' && ENVIO[x.clase] && x.datos && x.cid) return x;
  return { clase: 'movimiento', cid: 'mov-' + (x && x.id), datos: x };
}

function leer() {
  try {
    const lista = JSON.parse(localStorage.getItem(CLAVE) || '[]');
    return Array.isArray(lista) ? lista.filter((x) => x && typeof x === 'object').map(normalizar) : [];
  } catch (err) {
    return [];
  }
}

function guardar(lista) {
  localStorage.setItem(CLAVE, JSON.stringify(lista));
}

/** Todo lo pendiente, en el orden en que se va a mandar: [{ clase, cid, datos }]. */
export function items() {
  return leer();
}

/** Los datos pendientes de una clase ("movimiento", "produccion", "pedido", "edicion"). */
export function datos(clase) {
  return leer().filter((x) => x.clase === clase).map((x) => x.datos);
}

/** Agrega al final de la cola. Devuelve la clave del registro en la cola. */
export function encolar(clase, datosNuevos) {
  if (!ENVIO[clase]) throw new Error('Clase desconocida: ' + clase);
  const lista = leer();
  const cid = nuevaClave();
  lista.push({ clase, cid, datos: datosNuevos });
  guardar(lista);
  return cid;
}

export function sigue(cid) {
  return leer().some((x) => x.cid === cid);
}

/** Saca de la cola lo que todavía no se envió (por clase e ID). */
export function quitar(clase, id) {
  guardar(leer().filter((x) => !(x.clase === clase && x.datos.id === id)));
}

/**
 * Producción, pedidos, cambios de pedidos y ventas que entregan un pedido
 * necesitan el Apps Script 1.1.0: el anterior no las conoce y las rechazaría.
 */
export function necesitaScriptNuevo(item) {
  return item.clase !== 'movimiento' || Boolean(item.datos.pedidoId);
}

let enviando = null;

/**
 * Manda los pendientes en orden. Se detiene ante el primer problema que no sea
 * del registro en sí (sin señal, PIN, error de la planilla) y los deja en la cola.
 * Si scriptNuevo es false, retiene lo que necesita el script 1.1.0.
 * Devuelve { enviados, retenidos, rechazados: [{ clase, datos, codigo, mensaje }], error }.
 */
export function enviar(pin, scriptNuevo) {
  if (!enviando) {
    enviando = enviarTodo(pin, scriptNuevo).finally(() => { enviando = null; });
  }
  return enviando;
}

async function enviarTodo(pin, scriptNuevo) {
  const resultado = { enviados: 0, retenidos: 0, rechazados: [], error: null };
  for (const item of leer()) {
    if (!scriptNuevo && necesitaScriptNuevo(item)) {
      resultado.retenidos++;
      continue;
    }
    try {
      await ENVIO[item.clase](pin, item.datos);
      resultado.enviados++;
    } catch (err) {
      if (!RECHAZOS.includes(err.codigo)) {
        resultado.error = err;
        break;
      }
      // La planilla lo rechazó por sus datos (o el pedido ya no existe): reintentar no lo va a arreglar.
      resultado.rechazados.push({ clase: item.clase, datos: item.datos, codigo: err.codigo, mensaje: err.message });
    }
    guardar(leer().filter((x) => x.cid !== item.cid));
  }
  return resultado;
}
