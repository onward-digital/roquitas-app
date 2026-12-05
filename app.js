// Roquitas — pantallas, navegación, formularios e historial.
// La planilla es la única base de datos. En el celular se guardan el PIN, el
// nombre, los precios de referencia, la cola de lo que falta enviar y una copia
// de la última respuesta de la planilla (solo para mostrarla sin señal).

import * as api from './api.js';
import * as cola from './cola.js';
import {
  combinar, completarPedido, pendientesDe, entregadosDelMes, vencido, resumenPedidos, cobertura, esVenta
} from './calculos.js';
import { filaDeslizable, activarLista, cerrarFila, olvidarFilas } from './deslizar.js';
import {
  monto, parsearMonto, paraCampo, formatearEscritura, hoy, mesActual, nombreMes, fechaCorta,
  tituloMes, fechaLarga, fechaEntrega, deLas, bolsas, porcentaje
} from './formato.js';

const $ = (id) => document.getElementById(id);

// Se muestra en el pie de Inicio: así se ve qué código está corriendo de verdad.
// Subila junto con CACHE en sw.js (roquitas-v6 → v6).
const VERSION = 'v6';

// Producción, pedidos y entregas necesitan el Apps Script 1.1.0 o más nuevo.
const SCRIPT_NECESARIO = [1, 1, 0];

const LS = {
  pin: 'roquitas.pin',
  nombre: 'roquitas.nombre',
  config: 'roquitas.config',
  datos: 'roquitas.datos'
};
const PERSONAS = ['Mili', 'Diego'];
const FILTROS = ['Todo', 'Ingresos', 'Egresos'];
const CANALES = ['Minorista', 'Mayorista'];
const VENTAS = ['Venta minorista', 'Venta mayorista'];
const TABS = ['inicio', 'movimientos', 'stock', 'pedidos'];

// Se usa solo hasta que la planilla manda la configuración real (pestaña Config).
const CONFIG_BASE = {
  productos: [
    { nombre: 'Bolsa 100g', minorista: 4500, mayorista: 4000 },
    { nombre: 'Bolsa 250g', minorista: 10000, mayorista: 8800 }
  ],
  categorias: {
    Ingreso: ['Venta minorista', 'Venta mayorista', 'Otro ingreso'],
    Egreso: ['Materia prima', 'Packaging', 'Gasto', 'Retiro de ahorro', 'Publicidad', 'Otro egreso']
  },
  medios: ['Efectivo', 'Virtual']
};

const estado = {
  pin: localStorage.getItem(LS.pin) || '',
  nombre: localStorage.getItem(LS.nombre) || '',
  config: leerConfigGuardada(),
  datos: null,        // última respuesta de listar (mes actual)
  datosEl: '',        // cuándo llegó, para "Sin conexión · datos de las 14:32"
  porMes: {},         // listar de otros meses (Movimientos y Entregados), solo en memoria
  trayendo: {},
  vista: 'ingreso',
  mesMov: mesActual(),
  mesPed: mesActual(),
  fichaId: '',        // pedido abierto en la ficha
  fichaUltimo: null,
  cargando: false,
  repetir: false,
  sinConexion: false
};

function leerConfigGuardada() {
  try {
    const c = JSON.parse(localStorage.getItem(LS.config) || 'null');
    if (c && Array.isArray(c.productos) && c.productos.length && c.categorias && c.medios) return c;
  } catch (err) { /* se usa la base */ }
  return CONFIG_BASE;
}

function leerDatosGuardados() {
  try {
    const g = JSON.parse(localStorage.getItem(LS.datos) || 'null');
    if (g && g.datos && g.datos.ok && Array.isArray(g.datos.movimientos)) {
      estado.datos = g.datos;
      estado.datosEl = g.el || '';
    }
  } catch (err) { /* sin copia: se espera a la planilla */ }
}

function guardarDatos() {
  if (!estado.datos) return;
  try {
    localStorage.setItem(LS.datos, JSON.stringify({ datos: estado.datos, el: estado.datosEl }));
  } catch (err) { /* sin lugar: la app sigue, solo que sin copia */ }
}

/** ¿La planilla ya tiene el Apps Script 1.1.0 o más nuevo? */
function scriptNuevo() {
  const v = String((estado.datos && estado.datos.version) || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < SCRIPT_NECESARIO.length; i++) {
    if ((v[i] || 0) !== SCRIPT_NECESARIO[i]) return (v[i] || 0) > SCRIPT_NECESARIO[i];
  }
  return true;
}

// ---------------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------------

/** Botones donde uno solo queda elegido. */
function grupo(contenedor, opciones, elegido, alElegir) {
  contenedor.replaceChildren(...opciones.map((op) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'boton';
    b.textContent = op;
    b.dataset.valor = op;
    b.setAttribute('aria-pressed', String(op === elegido));
    b.addEventListener('click', () => alElegir(op));
    return b;
  }));
}

/** Crea un elemento con clase y texto (o hijos). */
function el(etiqueta, clase = '', contenido = null) {
  const e = document.createElement(etiqueta);
  if (clase) e.className = clase;
  if (Array.isArray(contenido)) e.append(...contenido.filter(Boolean));
  else if (contenido !== null && contenido !== undefined) e.textContent = contenido;
  return e;
}

const etiquetaPendiente = (texto = 'sin enviar') => el('span', 'pendiente', texto);

/** Anillo de avance. fraccion de 0 a 1. */
function anillo(fraccion, { texto = '', sub = '', color = '', tam = 56 } = {}) {
  const f = Math.max(0, Math.min(Number(fraccion) || 0, 1));
  const caja = el('div', 'anillo' + (color ? ' ' + color : '') + (f >= 1 ? ' lleno' : ''));
  caja.style.setProperty('--tam', tam + 'px');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('aria-hidden', 'true');
  const circulo = (clase) => {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '18');
    c.setAttribute('cy', '18');
    c.setAttribute('r', '15.9155'); // circunferencia 100: el avance va directo en porcentaje
    c.setAttribute('class', clase);
    return c;
  };
  svg.append(circulo('anillo-fondo'));
  if (f > 0) {
    const arco = circulo('anillo-arco');
    arco.setAttribute('stroke-dasharray', `${f * 100} 100`);
    svg.append(arco);
  }
  caja.append(svg, el('div', 'anillo-centro', [texto !== '' ? el('strong', '', texto) : null, sub ? el('small', '', sub) : null]));
  return caja;
}

let relojAviso = 0;
function aviso(texto, malo = false) {
  const caja = $('aviso');
  caja.textContent = texto;
  caja.classList.toggle('malo', malo);
  caja.hidden = false;
  clearTimeout(relojAviso);
  relojAviso = setTimeout(() => { caja.hidden = true; }, malo ? 6000 : 3500);
}

function nuevoId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

const corto = (producto) => String(producto).replace(/^bolsa\s+/i, '');
const productos = () => estado.config.productos;
const mesDatos = () => (estado.datos ? estado.datos.mes : mesActual());

/** Stock y pedidos al día: lo último de la planilla más lo que está en la cola. */
function calcular() {
  return combinar(estado.datos, cola.items(), productos());
}

// ---------------------------------------------------------------------------
// Navegación: barra de abajo, "atrás" de Android y gesto de atrás del iPhone
// ---------------------------------------------------------------------------
// Inicio es la base del historial. Ir de Inicio a otra pestaña agrega un paso;
// pasar entre las otras pestañas lo reemplaza. Así, "atrás" desde cualquier
// pestaña vuelve a Inicio y desde Inicio sale de la app. Los formularios y la
// ficha agregan un paso: "atrás" (o guardar) vuelve a donde estaba.

const posiciones = {};

function mostrar(vista) {
  if (estado.vista !== vista) posiciones[estado.vista] = window.scrollY;
  estado.vista = vista;
  document.querySelectorAll('.vista').forEach((v) => { v.hidden = v.id !== 'vista-' + vista; });
  const conBarra = TABS.includes(vista);
  document.body.classList.toggle('con-barra', conBarra);
  $('barra-tabs').hidden = !conBarra;
  $('barra-tabs').querySelectorAll('button').forEach((b) => {
    if (b.dataset.tab === vista) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  // El cartel de estado (sin conexión, sin enviar…) va debajo del título de la pestaña.
  if (conBarra) $('vista-' + vista).querySelector('header').after($('estado'));
  cerrarFila();
}

function irATab(tab) {
  if (tab === estado.vista) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (tab === 'inicio') { history.back(); return; } // Inicio siempre está debajo
  if (estado.vista === 'inicio') history.pushState({ vista: tab }, '');
  else history.replaceState({ vista: tab }, '');
  mostrar(tab);
  pintar();
  window.scrollTo(0, 0);
}

function abrirPantalla(vista, { reemplazar = false } = {}) {
  if (reemplazar) history.replaceState({ vista }, '');
  else history.pushState({ vista }, '');
  mostrar(vista);
  window.scrollTo(0, 0);
}

const volver = () => history.back();

window.addEventListener('popstate', (e) => {
  cerrarConfirmacion(false);
  if (!estado.pin) return;
  let vista = (e.state && e.state.vista) || 'inicio';
  if (vista === 'ingreso' || !$('vista-' + vista)) vista = 'inicio';
  mostrar(vista);
  pintar();
  window.scrollTo(0, posiciones[vista] || 0);
});

$('barra-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) irATab(b.dataset.tab);
});
document.querySelectorAll('.volver').forEach((b) => b.addEventListener('click', volver));

// ---------------------------------------------------------------------------
// Primera vez: PIN y nombre
// ---------------------------------------------------------------------------

let nombreElegido = '';

function pintarIngreso() {
  grupo($('ingreso-nombre'), PERSONAS, nombreElegido, (n) => { nombreElegido = n; pintarIngreso(); });
}

$('form-ingreso').addEventListener('submit', async (e) => {
  e.preventDefault();
  const error = $('ingreso-error');
  const boton = $('ingreso-boton');
  const pin = $('ingreso-pin').value.trim();
  error.textContent = '';
  if (!pin) { error.textContent = 'Falta el PIN.'; return; }
  if (!nombreElegido) { error.textContent = 'Elegí quién carga.'; return; }

  boton.disabled = true;
  boton.textContent = 'Verificando…';
  try {
    const datos = await api.listar(pin, mesActual());
    estado.pin = pin;
    estado.nombre = nombreElegido;
    localStorage.setItem(LS.pin, pin);
    localStorage.setItem(LS.nombre, nombreElegido);
    $('ingreso-pin').value = '';
    recibirDatos(datos);
    entrar();
    refrescar(); // por si quedaron cosas sin enviar de antes
  } catch (err) {
    error.textContent = err.codigo === 'SIN_CONEXION'
      ? 'No hay conexión. La primera vez hace falta señal para verificar el PIN.'
      : err.message;
  } finally {
    boton.disabled = false;
    boton.textContent = 'Entrar';
  }
});

function entrar() {
  history.replaceState({ vista: 'inicio' }, '');
  mostrar('inicio');
  pintar();
}

function salir(mensaje = '') {
  localStorage.removeItem(LS.pin);
  localStorage.removeItem(LS.nombre);
  localStorage.removeItem(LS.datos);
  estado.pin = '';
  estado.nombre = '';
  estado.datos = null;
  estado.datosEl = '';
  estado.porMes = {};
  nombreElegido = '';
  pintarIngreso();
  $('ingreso-error').textContent = mensaje;
  mostrar('ingreso');
}

$('btn-salir').addEventListener('click', () => {
  const n = cola.items().length;
  const extra = n ? ` Hay ${n} registro(s) sin enviar: quedan guardados y se mandan cuando vuelvas a entrar.` : '';
  if (confirm('¿Salir? Vas a tener que poner el PIN de nuevo.' + extra)) salir();
});

// ---------------------------------------------------------------------------
// Datos de la planilla
// ---------------------------------------------------------------------------

function recibirDatos(datos) {
  estado.datos = datos;
  estado.datosEl = new Date().toISOString();
  estado.sinConexion = false;
  if (datos.config && Array.isArray(datos.config.productos) && datos.config.productos.length) {
    estado.config = datos.config;
    localStorage.setItem(LS.config, JSON.stringify(datos.config));
  }
  guardarDatos();
}

let enCurso = null;

/** Manda lo pendiente y vuelve a leer la planilla. Si ya hay una vuelta en curso, pide otra al terminar. */
function refrescar() {
  if (!estado.pin) return Promise.resolve();
  if (enCurso) { estado.repetir = true; return enCurso; }
  enCurso = (async () => {
    do {
      estado.repetir = false;
      await unaVuelta();
    } while (estado.repetir && estado.pin);
  })().finally(() => { enCurso = null; });
  return enCurso;
}

const QUE_ES = {
  movimiento: 'un movimiento',
  produccion: 'una producción',
  pedido: 'un pedido',
  edicion: 'un cambio de pedido'
};

async function unaVuelta() {
  estado.cargando = true;
  pintarEstado();
  try {
    const r = await cola.enviar(estado.pin, scriptNuevo());
    r.rechazados.forEach((x) => aviso(x.codigo === 'PEDIDO_ELIMINADO'
      ? 'Este pedido fue eliminado.'
      : `La planilla rechazó ${QUE_ES[x.clase]}: ${x.mensaje}`, true));
    if (r.error) throw r.error;
    recibirDatos(await api.listar(estado.pin, mesActual()));
    estado.porMes = {}; // los otros meses se vuelven a pedir al mirarlos
    // Si lo retenido esperaba el script nuevo y ahora está, otra vuelta lo manda.
    if (r.retenidos && scriptNuevo()) estado.repetir = true;
  } catch (err) {
    if (err.codigo === 'SIN_CONEXION') {
      estado.sinConexion = true;
    } else if (err.codigo === 'PIN_INCORRECTO') {
      salir('El PIN ya no es correcto. Ponelo de nuevo.');
    } else {
      aviso(err.message, true);
    }
  } finally {
    estado.cargando = false;
    pintar();
  }
}

/** Trae un mes que no es el actual (para Movimientos o Entregados). */
async function traerMes(mes) {
  if (estado.trayendo[mes] || !estado.pin) return;
  estado.trayendo[mes] = true;
  try {
    estado.porMes[mes] = await api.listar(estado.pin, mes);
  } catch (err) {
    estado.porMes[mes] = { error: true };
    if (err.codigo === 'SIN_CONEXION') estado.sinConexion = true;
    else if (err.codigo === 'PIN_INCORRECTO') { salir('El PIN ya no es correcto. Ponelo de nuevo.'); return; }
    else aviso(err.message, true);
  } finally {
    estado.trayendo[mes] = false;
  }
  pintar();
}

/** Respuesta de listar para un mes: la del mes actual o la de otro mes (si ya llegó). */
function datosDelMes(mes) {
  if (estado.datos && mes === estado.datos.mes) return { datos: estado.datos };
  // El mes actual lo trae refrescar().
  if (mes === mesActual()) return { mensaje: estado.sinConexion ? 'Sin conexión y sin datos guardados.' : 'Cargando…' };
  const d = estado.porMes[mes];
  if (d && d.ok) return { datos: d };
  if (d && d.error) return { mensaje: estado.sinConexion ? 'Sin conexión: para ver otro mes hace falta señal.' : 'No pude traer ese mes.' };
  if (!estado.pin) return { mensaje: '' };
  if (!navigator.onLine) return { mensaje: 'Sin conexión: para ver otro mes hace falta señal.' };
  traerMes(mes);
  return { mensaje: 'Cargando…' };
}

// ---------------------------------------------------------------------------
// Pintar
// ---------------------------------------------------------------------------

function pintar() {
  if (!estado.pin) return;
  const v = calcular();
  pintarEstado();
  pintarInicio(v);
  pintarHistInicio();
  pintarMovimientos();
  pintarStock(v);
  pintarPedidos(v);
  if (estado.vista === 'ficha') pintarFicha(v);
  pintarClientes(v);
}

function pintarEstado() {
  const items = cola.items();
  const n = items.length;
  const retenidos = estado.datos && !scriptNuevo() ? items.filter(cola.necesitaScriptNuevo).length : 0;
  const partes = [];
  if (estado.sinConexion) {
    partes.push(estado.datos && estado.datosEl ? `Sin conexión · datos ${deLas(estado.datosEl)}.` : 'Sin conexión.');
  }
  if (n) partes.push(n === 1 ? 'Hay 1 registro sin enviar.' : `Hay ${n} registros sin enviar.`);
  if (retenidos && !estado.sinConexion) {
    partes.push('La producción y los pedidos se mandan cuando la planilla tenga el script nuevo (1.1.0).');
  } else if (n) {
    partes.push('Se manda solo cuando haya señal.');
  }
  if (!partes.length && estado.cargando) partes.push('Actualizando…');
  $('estado').textContent = partes.join(' ');
  $('estado').hidden = partes.length === 0;
}

function ponerMonto(id, valor) {
  const e = $(id);
  e.textContent = valor === undefined ? '—' : monto(valor);
  e.classList.toggle('negativo', Number(valor) < 0);
}

// Inicio ---------------------------------------------------------------------

function pintarInicio(v) {
  $('mes').textContent = nombreMes(mesDatos());
  $('quien').textContent = `Cargando como ${estado.nombre} · ${VERSION}`;

  const t = estado.datos ? estado.datos.totales : {};
  ponerMonto('t-ventas', t.ventas);
  ponerMonto('t-ganancia', t.ganancia);
  ponerMonto('t-caja', t.cajaMes);
  ponerMonto('t-ahorro', t.ahorroAcumulado);
  $('t-caja-sub').textContent = estado.datos ? 'Acumulada: ' + monto(t.cajaAcumulada) : 'ingresos − egresos';
  $('t-ahorro-sub').textContent = estado.datos ? 'Este mes: ' + monto(t.ahorroMes) : '';

  $('inicio-stock').replaceChildren(...v.stock.map((s) => {
    const b = el('button', 'tarjeta', [
      el('span', 'rotulo', 'Stock ' + corto(s.producto)),
      el('strong', s.stock < 0 ? 'negativo' : '', estado.datos ? String(s.stock) : '—'),
      el('span', 'sub', Math.abs(s.stock) === 1 ? 'bolsa' : 'bolsas')
    ]);
    b.type = 'button';
    b.addEventListener('click', () => irATab('stock'));
    return b;
  }));

  pintarResumenPedidos($('inicio-pedidos'), v, true);
}

function pintarResumenPedidos(caja, v, conVerTodos) {
  const r = resumenPedidos(pendientesDe(v.pedidos));
  const hijos = [
    el('span', 'rotulo', 'Pedidos pendientes'),
    anillo(r.pedidas ? r.entregadas / r.pedidas : 1, {
      texto: String(r.faltan), sub: r.faltan === 1 ? 'falta' : 'faltan', tam: 72, color: r.cantidad ? '' : 'verde'
    }),
    el('strong', 'cuenta', String(r.cantidad)),
    el('span', 'sub', r.cantidad
      ? `${r.entregadas} de ${bolsas(r.pedidas)} entregadas`
      : 'No hay pedidos pendientes')
  ];
  // Rótulo y número a la izquierda, anillo a la derecha ocupando las dos filas.
  hijos[1].style.gridRow = '1 / span 3';
  hijos[1].style.gridColumn = '2';
  if (conVerTodos) {
    const ver = el('button', 'enlace ver-todos', 'Ver todos →');
    ver.type = 'button';
    ver.addEventListener('click', () => irATab('pedidos'));
    hijos.push(ver);
  }
  caja.replaceChildren(...hijos);
}

// Historiales (Inicio y Movimientos) -----------------------------------------

function tituloMov(m) {
  if (esVenta(m.tipo, m.categoria)) {
    return `${m.cantidad} × ${m.producto}` + (m.cliente ? ` · ${m.cliente}` : '');
  }
  return m.detalle || m.categoria;
}

function filaMovimiento(m) {
  const titulo = el('div', 'titulo', tituloMov(m));
  if (m.pendiente) titulo.append(etiquetaPendiente());
  const texto = el('div', 'texto', [
    titulo,
    el('div', 'datos', [fechaCorta(m.fecha), m.categoria, m.medioPago, m.cargadoPor].filter(Boolean).join(' · '))
  ]);
  if (m.pedidoId) texto.append(el('div', 'datos', 'Entrega de un pedido'));
  if (esVenta(m.tipo, m.categoria) && m.detalle) texto.append(el('div', 'datos', m.detalle));

  const egreso = m.tipo === 'Egreso';
  const valor = el('div', 'monto ' + (egreso ? 'egreso-m' : 'ingreso-m'), monto(egreso ? -m.monto : m.monto));
  return filaDeslizable(m, el('div', '', [texto, valor]));
}

/**
 * Movimientos de un mes, con los que están sin enviar arriba.
 * Inicio muestra todos los sin enviar; Movimientos, solo los de ese mes.
 */
function movimientosDe(mes, todosLosPendientes) {
  const pendientes = cola.datos('movimiento').filter((m) => todosLosPendientes || String(m.fecha).slice(0, 7) === mes);
  const ids = new Set(pendientes.map((m) => m.id));
  const { datos, mensaje } = datosDelMes(mes);
  const enviados = (datos ? datos.movimientos : []).filter((m) => !ids.has(m.id));
  return {
    todos: pendientes.slice().reverse().map((m) => ({ ...m, pendiente: true })).concat(enviados),
    mensaje: datos ? '' : mensaje
  };
}

function crearHistorial(prefijo, obtener) {
  const filtros = $(prefijo + '-filtros');
  const buscar = $(prefijo + '-buscar');
  const lista = $(prefijo + '-lista');
  const vacia = $(prefijo + '-vacia');
  const st = { filtro: 'Todo', busqueda: '' };

  function pintarH() {
    grupo(filtros, FILTROS, st.filtro, (f) => { st.filtro = f; pintarH(); });
    const { todos, mensaje } = obtener();
    const busca = st.busqueda.trim().toLowerCase();
    const visibles = todos.filter((m) => {
      if (st.filtro === 'Ingresos' && m.tipo !== 'Ingreso') return false;
      if (st.filtro === 'Egresos' && m.tipo !== 'Egreso') return false;
      if (!busca) return true;
      return [m.detalle, m.cliente, m.producto, m.categoria, m.medioPago, m.cargadoPor, fechaCorta(m.fecha)]
        .join(' ').toLowerCase().includes(busca);
    });
    olvidarFilas(lista);
    lista.replaceChildren(...visibles.map(filaMovimiento));
    vacia.hidden = visibles.length > 0;
    if (!visibles.length) {
      vacia.textContent = mensaje || (todos.length
        ? 'No hay movimientos que coincidan.'
        : (estado.datos ? 'Todavía no hay movimientos este mes.' : 'Sin datos por ahora.'));
    }
  }

  buscar.addEventListener('input', () => { st.busqueda = buscar.value; pintarH(); });
  activarLista(lista, { alEliminar: (m) => eliminar('movimiento', m) });
  return pintarH;
}

const pintarHistInicio = crearHistorial('h', () => movimientosDe(mesDatos(), true));
const pintarHistMov = crearHistorial('m', () => movimientosDe(estado.mesMov, false));

function pintarMovimientos() {
  $('m-mes').textContent = tituloMes(estado.mesMov);
  $('m-mes-input').value = estado.mesMov;
  pintarHistMov();
}

/** El botón del calendario abre el selector de mes del celular. */
function selectorMes(input, alCambiar) {
  input.addEventListener('change', () => {
    if (/^\d{4}-\d{2}$/.test(input.value)) alCambiar(input.value);
  });
  input.addEventListener('click', () => {
    try { if (input.showPicker) input.showPicker(); } catch (err) { /* el toque ya lo abre */ }
  });
}

selectorMes($('m-mes-input'), (mes) => { estado.mesMov = mes; pintar(); window.scrollTo(0, 0); });

// Stock ------------------------------------------------------------------------

function pintarStock(v) {
  $('stock-desde').textContent = v.stockDesde
    ? `Desde el ${fechaLarga(v.stockDesde)}`
    : (estado.datos ? 'Falta "Stock desde" en Config: cuenta todo lo cargado.' : '');

  $('stock-tarjetas').replaceChildren(...v.stock.map((s) => el('div', 'tarjeta', [
    el('span', 'rotulo', s.producto),
    el('strong', 'cuenta' + (s.stock < 0 ? ' negativo' : ''), estado.datos ? String(s.stock) : '—'),
    el('span', 'sub', Math.abs(s.stock) === 1 ? 'bolsa' : 'bolsas'),
    el('span', 'sub', `Producidas ${s.producido} · Vendidas ${s.vendido}`)
  ])));

  const lista = $('prod-lista');
  olvidarFilas(lista);
  lista.replaceChildren(...v.producciones.map((p) => {
    const titulo = el('div', 'titulo', p.producto);
    if (p.pendiente) titulo.append(etiquetaPendiente());
    const datos = [fechaCorta(p.fecha), p.cargadoPor];
    if (v.stockDesde && p.fecha < v.stockDesde) datos.push('no cuenta para el stock');
    return filaDeslizable(p, el('div', '', [
      el('div', 'texto', [titulo, el('div', 'datos', datos.filter(Boolean).join(' · '))]),
      el('div', 'monto ingreso-m', `+${p.cantidad}`)
    ]));
  }));
  $('prod-vacia').hidden = v.producciones.length > 0;
}

activarLista($('prod-lista'), { alEliminar: (p) => eliminar('produccion', p) });
$('btn-producir').addEventListener('click', () => abrirProduccion());
$('btn-actualizar-stock').addEventListener('click', refrescar);

// Pedidos ------------------------------------------------------------------------

function pintarPedidos(v) {
  const h = hoy();
  $('ped-mes').textContent = tituloMes(estado.mesPed);
  $('ped-mes-input').value = estado.mesPed;
  pintarResumenPedidos($('ped-resumen'), v, false);

  const pendientes = pendientesDe(v.pedidos);
  const lista = $('ped-lista');
  olvidarFilas(lista);
  lista.replaceChildren(...pendientes.map((p) => filaPedido(p, h)));
  $('ped-vacia').hidden = pendientes.length > 0;

  $('ped-cobertura').replaceChildren(...cobertura(v.stock, pendientes).map((c) => el('div', 'tarjeta', [
    anillo(c.fraccion, { texto: c.faltan ? porcentaje(c.fraccion) : '✓', color: c.alcanza ? 'verde' : '', tam: 52 }),
    el('div', '', [
      el('span', 'rotulo', corto(c.producto)),
      el('strong', 'cuenta' + (c.disponible < 0 ? ' negativo' : ''), `${estado.datos ? c.disponible : '—'} / ${c.faltan}`),
      el('span', 'sub', !c.faltan ? 'Sin pedidos pendientes'
        : c.alcanza ? 'El stock alcanza' : `Faltan producir ${c.faltan - Math.max(c.disponible, 0)}`)
    ])
  ])));

  // Entregados del mes elegido.
  let entregados = [];
  let mensaje = '';
  if (estado.mesPed === mesDatos()) {
    entregados = entregadosDelMes(v.pedidos, estado.mesPed);
  } else {
    const r = datosDelMes(estado.mesPed);
    if (r.datos) entregados = entregadosDelMes((r.datos.pedidos || []).map(completarPedido), estado.mesPed);
    else mensaje = r.mensaje;
  }
  $('ped-entregados-titulo').textContent = `Entregados · ${tituloMes(estado.mesPed)}` + (mensaje ? '' : ` (${entregados.length})`);
  const listaE = $('ped-entregados-lista');
  olvidarFilas(listaE);
  listaE.replaceChildren(...entregados.map((p) => filaEntregado(p)));
  $('ped-entregados-vacia').hidden = entregados.length > 0;
  $('ped-entregados-vacia').textContent = mensaje || 'No hay pedidos entregados en este mes.';
}

function filaPedido(p, h) {
  const tarde = vencido(p, h);
  const titulo = el('div', 'titulo', p.cliente);
  if (p.pendiente || p.editadoSinEnviar) titulo.append(etiquetaPendiente());
  const fecha = el('span', tarde ? 'fecha-vencida' : '', tarde ? `${fechaEntrega(p.fechaEntrega)} · vencido` : fechaEntrega(p.fechaEntrega));
  const texto = el('div', 'texto', [
    titulo,
    el('div', 'datos', [`${bolsas(p.cantidad)} · ${corto(p.producto)} · `, fecha]),
    p.nota ? el('div', 'datos nota', p.nota) : null
  ]);
  const entregar = el('button', 'boton chico claro entregar', 'Entregar');
  entregar.type = 'button';
  entregar.dataset.accion = 'entregar';
  texto.append(entregar);
  const lado = el('div', 'lado', [
    anillo(p.avance, { texto: porcentaje(p.avance), tam: 52, color: tarde ? 'rojo' : '' }),
    el('span', 'faltan', `${p.faltan} ${p.faltan === 1 ? 'falta' : 'faltan'}`)
  ]);
  return filaDeslizable(p, el('div', '', [texto, lado]), tarde ? 'vencido' : '');
}

function filaEntregado(p) {
  const titulo = el('div', 'titulo', p.cliente);
  if (p.pendiente || p.editadoSinEnviar) titulo.append(etiquetaPendiente());
  return filaDeslizable(p, el('div', '', [
    el('div', 'texto', [
      titulo,
      el('div', 'datos', `${bolsas(p.cantidad)} · ${corto(p.producto)} · Entregado ${fechaCorta(p.entregadoEl).toLowerCase()}`)
    ]),
    el('div', 'cuantos', `${p.entregado} de ${p.cantidad}`)
  ]));
}

function tocarPedido(p, e) {
  if (e.target.closest('[data-accion="entregar"]')) abrirEntrega(p);
  else abrirFicha(p);
}

activarLista($('ped-lista'), { alEliminar: (p) => eliminar('pedido', p), alTocar: tocarPedido });
activarLista($('ped-entregados-lista'), { alEliminar: (p) => eliminar('pedido', p), alTocar: (p) => abrirFicha(p) });
$('btn-nuevo-pedido').addEventListener('click', () => abrirPedido());
selectorMes($('ped-mes-input'), (mes) => { estado.mesPed = mes; $('ped-entregados').open = true; pintar(); });

function pintarClientes(v) {
  const vistos = new Set();
  const nombres = [];
  const sumar = (c) => {
    const n = String(c || '').trim();
    if (n && !vistos.has(n.toLowerCase())) { vistos.add(n.toLowerCase()); nombres.push(n); }
  };
  v.pedidos.forEach((p) => sumar(p.cliente));
  cola.datos('movimiento').forEach((m) => sumar(m.cliente));
  (estado.datos ? estado.datos.movimientos : []).forEach((m) => sumar(m.cliente));
  $('clientes').replaceChildren(...nombres.slice(0, 40).map((c) => {
    const o = document.createElement('option');
    o.value = c;
    return o;
  }));
}

// Ficha de un pedido ---------------------------------------------------------------

function buscarPedido(v, id) {
  const actual = v.pedidos.find((p) => p.id === id);
  if (actual) return actual;
  for (const d of Object.values(estado.porMes)) {
    const p = d && d.ok && (d.pedidos || []).find((x) => x.id === id);
    if (p) return completarPedido(p);
  }
  return null;
}

function abrirFicha(p) {
  estado.fichaId = p.id;
  estado.fichaUltimo = p;
  abrirPantalla('ficha');
  pintarFicha(calcular());
}

function pintarFicha(v) {
  const caja = $('ficha');
  let p = buscarPedido(v, estado.fichaId);
  // Un entregado de otro mes puede no estar mientras se vuelve a pedir ese mes.
  if (!p && estado.fichaUltimo && estado.fichaUltimo.estado === 'entregado' && !estado.porMes[estado.mesPed]) {
    p = estado.fichaUltimo;
  }
  if (!p) {
    caja.replaceChildren(el('p', 'suave eliminado', 'Este pedido fue eliminado.'));
    return;
  }
  estado.fichaUltimo = p;

  const titulo = el('h2', '', p.cliente);
  if (p.pendiente || p.editadoSinEnviar) titulo.append(etiquetaPendiente());
  const tarde = vencido(p, hoy());
  const cabeza = el('div', 'ficha-cabeza', [
    anillo(p.avance, { texto: porcentaje(p.avance), tam: 76, color: p.estado === 'entregado' ? 'verde' : tarde ? 'rojo' : '' }),
    el('div', '', [
      titulo,
      el('div', 'suave', `${p.entregado} de ${bolsas(p.cantidad)} entregadas`),
      el('div', p.faltan ? (tarde ? 'negativo' : '') : 'ingreso-m',
        p.faltan ? `Faltan ${p.faltan}` + (tarde ? ' · vencido' : '') : 'Entregado')
    ])
  ]);

  const fila = (dt, dd) => el('div', '', [el('dt', '', dt), el('dd', '', dd)]);
  const datos = el('dl', 'datos-ficha', [
    fila('Producto', p.producto),
    fila('Cantidad', bolsas(p.cantidad)),
    fila('Fecha de entrega', p.fechaEntrega ? `${fechaEntrega(p.fechaEntrega)} · ${fechaLarga(p.fechaEntrega)}` : '—'),
    fila('Canal', p.canal),
    p.nota ? fila('Nota', p.nota) : null,
    fila('Cargado por', p.cargadoPor || '—')
  ]);

  const entregas = el('ul', 'entregas', p.entregas.map((e) => el('li', '', [
    el('span', '', [`${fechaCorta(e.fecha)} · ${e.cargadoPor || ''}`, e.pendiente ? etiquetaPendiente() : null]),
    el('span', 'cuantos', bolsas(e.cantidad))
  ])));

  const botones = el('div', 'ficha-botones');
  if (p.faltan > 0) {
    const entregar = el('button', 'boton principal grande', 'Entregar');
    entregar.type = 'button';
    entregar.addEventListener('click', () => abrirEntrega(p));
    botones.append(entregar);
  }
  const editar = el('button', 'boton grande', 'Editar');
  editar.type = 'button';
  editar.addEventListener('click', () => abrirPedido(p));
  botones.append(editar);

  caja.replaceChildren(
    cabeza,
    datos,
    el('h2', 'subtitulo', 'Entregas'),
    p.entregas.length ? entregas : el('p', 'suave', 'Todavía no hay entregas.'),
    botones
  );
}

// ---------------------------------------------------------------------------
// Confirmación propia de la app
// ---------------------------------------------------------------------------

let resolverConfirmacion = null;

/** Devuelve una promesa con true (aceptó) o false. */
function confirmar({ titulo, detalle = '', datos = '', valor = '', claseValor = '', texto = '', si = 'Eliminar', peligro = true }) {
  $('confirmar-titulo').textContent = titulo;
  $('confirmar-resumen').hidden = !detalle;
  $('confirmar-detalle').textContent = detalle;
  $('confirmar-datos').textContent = datos;
  $('confirmar-monto').textContent = valor;
  $('confirmar-monto').className = 'monto ' + claseValor;
  $('confirmar-texto').hidden = !texto;
  $('confirmar-texto').textContent = texto;
  $('confirmar-si').textContent = si;
  $('confirmar-si').className = 'boton ' + (peligro ? 'peligro' : 'principal');
  $('confirmar').hidden = false;
  $('confirmar-no').focus();
  return new Promise((resolver) => { resolverConfirmacion = resolver; });
}

function cerrarConfirmacion(acepta) {
  if (!resolverConfirmacion) return;
  $('confirmar').hidden = true;
  const resolver = resolverConfirmacion;
  resolverConfirmacion = null;
  resolver(acepta);
}

$('confirmar-no').addEventListener('click', () => cerrarConfirmacion(false));
$('confirmar-si').addEventListener('click', () => cerrarConfirmacion(true));
$('confirmar').addEventListener('click', (e) => { if (e.target === e.currentTarget) cerrarConfirmacion(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarConfirmacion(false); });

// ---------------------------------------------------------------------------
// Eliminar (movimientos, producción y pedidos)
// ---------------------------------------------------------------------------

const BORRAR = { movimiento: api.borrar, produccion: api.borrarProduccion, pedido: api.borrarPedido };

function textosEliminar(clase, x) {
  if (clase === 'movimiento') {
    const egreso = x.tipo === 'Egreso';
    return {
      titulo: '¿Eliminar este movimiento?',
      detalle: tituloMov(x),
      datos: [fechaCorta(x.fecha), x.categoria, x.cargadoPor].filter(Boolean).join(' · '),
      valor: monto(egreso ? -x.monto : x.monto),
      claseValor: egreso ? 'egreso-m' : 'ingreso-m',
      texto: x.pedidoId ? 'Es la entrega de un pedido: el pedido va a volver a mostrar lo que falta.' : '',
      listo: 'Movimiento eliminado.'
    };
  }
  if (clase === 'produccion') {
    return {
      titulo: '¿Eliminar esta producción?',
      detalle: x.producto,
      datos: [fechaCorta(x.fecha), x.cargadoPor].filter(Boolean).join(' · '),
      valor: `+${x.cantidad}`,
      claseValor: 'ingreso-m',
      listo: 'Producción eliminada.'
    };
  }
  return {
    titulo: '¿Eliminar este pedido?',
    detalle: x.cliente,
    datos: `${bolsas(x.cantidad)} · ${corto(x.producto)} · entrega ${fechaEntrega(x.fechaEntrega).toLowerCase()}`,
    valor: `${x.entregado} de ${x.cantidad}`,
    texto: x.entregado ? 'Las ventas ya anotadas no se borran.' : '',
    listo: 'Pedido eliminado.'
  };
}

async function eliminar(clase, x) {
  const t = textosEliminar(clase, x);
  const acepta = await confirmar(t);
  cerrarFila();
  if (!acepta) return;

  // Si justo se estaba enviando la cola, se espera para saber dónde quedó.
  if (enCurso) await enCurso;

  // Todavía no llegó a la planilla: se borra solo del celular.
  if (cola.items().some((it) => it.clase === clase && it.datos.id === x.id)) {
    cola.quitar(clase, x.id);
    if (clase === 'pedido') cola.quitar('edicion', x.id);
    pintar();
    aviso(t.listo);
    return;
  }

  if (!navigator.onLine) { aviso('Necesitás conexión para eliminar.', true); return; }
  aviso('Eliminando…');
  try {
    await BORRAR[clase](estado.pin, x.id, estado.nombre);
  } catch (err) {
    if (err.codigo === 'SIN_CONEXION') aviso('Necesitás conexión para eliminar.', true);
    else if (err.codigo === 'PIN_INCORRECTO') salir('El PIN ya no es correcto. Ponelo de nuevo.');
    else aviso(err.message, true);
    return;
  }
  if (clase === 'pedido') cola.quitar('edicion', x.id); // un cambio pendiente ya no tiene a qué aplicarse
  quitarDeDatos(clase, x);
  pintar();
  aviso(t.listo);
  refrescar();
}

/** Lo eliminado sale ya mismo de lo que se muestra; después la planilla manda todo recalculado. */
function quitarDeDatos(clase, x) {
  const fuentes = [estado.datos, ...Object.values(estado.porMes)].filter((d) => d && d.ok);
  const d0 = estado.datos;
  const cuenta = (fecha) => d0 && (!d0.stockDesde || fecha >= d0.stockDesde);
  const ajustar = (producto, campo, n) => {
    const s = d0 && (d0.stock || []).find((y) => y.producto === producto);
    if (s) { s[campo] -= n; s.stock = s.producido - s.vendido; }
  };
  if (clase === 'movimiento') {
    const contado = d0 && esVenta(x.tipo, x.categoria) && cuenta(x.fecha) && !x.pendiente;
    fuentes.forEach((d) => {
      d.movimientos = d.movimientos.filter((m) => m.id !== x.id);
      (d.pedidos || []).forEach((p) => { p.entregas = (p.entregas || []).filter((e) => e.id !== x.id); });
    });
    if (contado) ajustar(x.producto, 'vendido', Number(x.cantidad) || 0);
  } else if (clase === 'produccion') {
    fuentes.forEach((d) => { d.producciones = (d.producciones || []).filter((p) => p.id !== x.id); });
    if (cuenta(x.fecha)) ajustar(x.producto, 'producido', Number(x.cantidad) || 0);
  } else {
    fuentes.forEach((d) => { d.pedidos = (d.pedidos || []).filter((p) => p.id !== x.id); });
  }
  guardarDatos();
}

// ---------------------------------------------------------------------------
// Contadores (− número +)
// ---------------------------------------------------------------------------

function contador({ input, menos, mas, max, vacio = false, alCambiar = () => {} }) {
  const leer = () => parseInt(String(input.value).replace(/\D/g, ''), 10) || 0;
  const poner = (n) => {
    const v = Math.min(max, Math.max(0, n));
    input.value = v > 0 ? String(v) : (vacio ? '' : '1');
    alCambiar();
  };
  menos.addEventListener('click', () => poner(Math.max(vacio ? 0 : 1, leer() - 1)));
  mas.addEventListener('click', () => poner(leer() + 1));
  input.addEventListener('input', () => {
    const limpio = String(input.value).replace(/\D/g, '').slice(0, String(max).length);
    if (limpio !== input.value) input.value = limpio;
    alCambiar();
  });
  input.addEventListener('blur', () => poner(leer()));
  return { leer, poner };
}

// ---------------------------------------------------------------------------
// Anotar un movimiento (y entregar un pedido)
// ---------------------------------------------------------------------------

const form = { tipo: 'Ingreso', categoria: '', producto: '', medioPago: '', pedido: null };

const cantMov = contador({
  input: $('f-cantidad'), menos: $('f-menos'), mas: $('f-mas'), max: 9999, alCambiar: () => pintarTotal()
});

function abrirAnotar() {
  prepararAnotar(null);
  abrirPantalla('anotar');
}

/** Entregar: el formulario de venta con los datos del pedido. Todo se puede cambiar. */
function abrirEntrega(p) {
  prepararAnotar(p);
  abrirPantalla('anotar');
}

function prepararAnotar(pedido) {
  const c = estado.config;
  form.pedido = pedido;
  form.tipo = 'Ingreso';
  form.categoria = c.categorias.Ingreso[0];
  form.producto = c.productos[0].nombre;
  form.medioPago = c.medios[0];
  cantMov.poner(1);
  $('f-fecha').value = hoy();
  $('f-cliente').value = '';
  $('f-detalle').value = '';
  ponerValor($('f-monto'), '');
  $('f-error').textContent = '';

  if (pedido) {
    form.categoria = pedido.canal === 'Mayorista' ? 'Venta mayorista' : 'Venta minorista';
    if (c.productos.some((x) => x.nombre === pedido.producto)) form.producto = pedido.producto;
    cantMov.poner(Math.max(pedido.faltan, 1));
    $('f-cliente').value = pedido.cliente;
    $('f-entrega').textContent = `Entrega del pedido de ${pedido.cliente} · ${pedido.faltan === 1 ? 'falta 1' : `faltan ${pedido.faltan}`}`;
  }
  $('f-titulo').textContent = pedido ? 'Entregar pedido' : 'Anotar un movimiento';
  $('f-entrega').hidden = !pedido;
  $('f-tipo').hidden = Boolean(pedido);
  $('btn-produccion').hidden = Boolean(pedido);
  ponerPrecioSugerido();
  pintarForm();
}

function precioSugerido() {
  const p = estado.config.productos.find((x) => x.nombre === form.producto);
  if (!p) return 0;
  return form.categoria === 'Venta mayorista' ? p.mayorista : p.minorista;
}

function ponerPrecioSugerido() {
  ponerValor($('f-precio'), paraCampo(precioSugerido()));
}

// Campos de plata: separador de miles mientras se escribe ----------------------

const valorPrevio = new WeakMap(); // último texto formateado de cada campo

function ponerValor(input, texto) {
  input.value = texto;
  valorPrevio.set(input, texto);
}

/**
 * Formato de miles mientras se escribe. Funciona solo con el evento "input":
 * lee el valor y el cursor del propio campo, sin importar qué tecla se apretó
 * (los teclados virtuales de iOS y Android no mandan teclas confiables).
 * "beforeinput" se usa únicamente para borrar sobre un punto de miles.
 */
function campoPlata(input, alCambiar = () => {}) {
  const aplicar = (valor, cursor) => {
    const r = formatearEscritura(valor, cursor);
    if (input.value !== r.texto) input.value = r.texto;
    if (document.activeElement === input) {
      try { input.setSelectionRange(r.cursor, r.cursor); } catch (err) { /* sin cursor, el valor igual queda bien */ }
    }
    valorPrevio.set(input, r.texto);
    alCambiar();
  };

  // Borrar un punto de miles no tendría efecto (el formato lo vuelve a poner):
  // en su lugar se borra el dígito de al lado.
  input.addEventListener('beforeinput', (e) => {
    const atras = e.inputType === 'deleteContentBackward';
    const adelante = e.inputType === 'deleteContentForward';
    if ((!atras && !adelante) || !e.cancelable) return;
    const a = input.selectionStart;
    if (a === null || a !== input.selectionEnd) return;
    const v = input.value;
    if (atras && a >= 2 && v[a - 1] === '.') {
      e.preventDefault();
      aplicar(v.slice(0, a - 2) + v.slice(a - 1), a - 2);
    } else if (adelante && v[a] === '.' && a + 1 < v.length) {
      e.preventDefault();
      aplicar(v.slice(0, a + 1) + v.slice(a + 2), a);
    }
  });

  input.addEventListener('input', (e) => {
    const previo = valorPrevio.get(input) ?? '';
    let valor = input.value;
    let cursor = input.selectionStart ?? valor.length;
    // Por si el navegador no dejó cancelar el borrado en beforeinput y el punto ya se fue.
    const borroUnPunto = valor.length === previo.length - 1 && cursor === input.selectionEnd &&
      previo[cursor] === '.' && previo.slice(0, cursor) + previo.slice(cursor + 1) === valor;
    if (borroUnPunto) {
      if (e.inputType === 'deleteContentForward') {
        valor = valor.slice(0, cursor) + valor.slice(cursor + 1);
      } else if (cursor > 0) {
        valor = valor.slice(0, cursor - 1) + valor.slice(cursor);
        cursor--;
      }
    }
    aplicar(valor, cursor);
  });

  input.addEventListener('focus', () => valorPrevio.set(input, input.value));

  // Un monto pegado puede venir con punto decimal ("1234.56"): se interpreta entero.
  input.addEventListener('paste', (e) => {
    const n = parsearMonto(e.clipboardData ? e.clipboardData.getData('text') : '');
    if (!Number.isFinite(n)) return; // pegado normal; el formateo limpia lo que no sea número
    e.preventDefault();
    const pegado = paraCampo(n).replace(/\./g, '');
    const a = input.selectionStart ?? input.value.length;
    const b = input.selectionEnd ?? a;
    aplicar(input.value.slice(0, a) + pegado + input.value.slice(b), a + pegado.length);
  });

  // Una coma sin decimales al salir del campo no aporta nada.
  input.addEventListener('blur', () => {
    if (input.value.endsWith(',')) {
      ponerValor(input, input.value.slice(0, -1));
      alCambiar();
    }
  });
}

function pintarForm() {
  const c = estado.config;
  grupo($('f-tipo'), ['Ingreso', 'Egreso'], form.tipo, (v) => {
    form.tipo = v;
    form.categoria = c.categorias[v][0];
    ponerPrecioSugerido();
    pintarForm();
  });
  // Una entrega es siempre una venta.
  const categorias = form.pedido ? VENTAS : c.categorias[form.tipo];
  grupo($('f-categorias'), categorias, form.categoria, (v) => {
    form.categoria = v;
    ponerPrecioSugerido(); // minorista y mayorista tienen distinto precio
    pintarForm();
  });

  const venta = esVenta(form.tipo, form.categoria);
  $('campos-venta').hidden = !venta;
  $('campos-otro').hidden = venta;
  if (!venta) return;

  grupo($('f-productos'), c.productos.map((p) => p.nombre), form.producto, (v) => {
    form.producto = v;
    ponerPrecioSugerido();
    pintarForm();
  });
  grupo($('f-medios'), c.medios, form.medioPago, (v) => { form.medioPago = v; pintarForm(); });
  pintarTotal();
}

function pintarTotal() {
  const precio = parsearMonto($('f-precio').value);
  const cantidad = cantMov.leer();
  $('f-total').textContent = monto(cantidad > 0 && precio > 0 ? cantidad * precio : 0);
}

campoPlata($('f-precio'), pintarTotal);
campoPlata($('f-monto'));

$('form-mov').addEventListener('submit', (e) => {
  e.preventDefault();
  const error = $('f-error');
  error.textContent = '';

  const fecha = $('f-fecha').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { error.textContent = 'Falta la fecha.'; return; }

  const mov = {
    id: nuevoId(),
    fecha,
    tipo: form.tipo,
    categoria: form.categoria,
    detalle: $('f-detalle').value.trim(),
    cliente: '',
    producto: '',
    cantidad: null,
    precioUnitario: null,
    monto: 0,
    medioPago: '',
    cargadoPor: estado.nombre,
    pedidoId: ''
  };

  let alerta = '';
  if (esVenta(form.tipo, form.categoria)) {
    const precio = parsearMonto($('f-precio').value);
    const cantidad = cantMov.leer();
    if (!(cantidad > 0)) { error.textContent = 'La cantidad tiene que ser 1 o más.'; return; }
    if (!(precio > 0)) { error.textContent = 'Revisá el precio unitario.'; return; }
    mov.cliente = $('f-cliente').value.trim();
    mov.producto = form.producto;
    mov.cantidad = cantidad;
    mov.precioUnitario = precio;
    mov.monto = Math.round(cantidad * precio * 100) / 100;
    mov.medioPago = form.medioPago;
    if (form.pedido) mov.pedidoId = form.pedido.id;

    // No se bloquea la venta: solo se avisa si el stock quedaría negativo.
    const v = calcular();
    const s = v.stock.find((x) => x.producto === mov.producto);
    if (estado.datos && s && (!v.stockDesde || fecha >= v.stockDesde) && s.stock - cantidad < 0) {
      alerta = `Stock insuficiente: quedarían ${s.stock - cantidad} bolsas`;
    }
  } else {
    const valor = parsearMonto($('f-monto').value);
    if (!(valor > 0)) { error.textContent = 'Poné el monto.'; return; }
    mov.monto = Math.round(valor * 100) / 100;
  }

  // Primero se guarda en el celular; después se intenta mandar.
  const cid = cola.encolar('movimiento', mov);
  volver();
  despuesDeGuardar(cid, form.pedido ? 'Listo, entrega anotada.' : 'Listo, quedó anotado.', alerta);
});

/** Avisa cómo quedó lo que se acaba de guardar en la cola. */
function despuesDeGuardar(cid, listo, alerta = '') {
  pintar();
  if (alerta) aviso(alerta, true);
  refrescar().then(() => {
    if (!cola.sigue(cid)) aviso(alerta || listo, Boolean(alerta));
    else if (estado.sinConexion) aviso((alerta ? alerta + '. ' : '') + 'Quedó guardado en el celular. Se manda cuando haya señal.', Boolean(alerta));
    else if (estado.datos && !scriptNuevo()) aviso('Quedó guardado en el celular. Se manda cuando la planilla tenga el script nuevo.');
    // Si sigue pendiente por otro motivo, ya se mostró el error de la planilla.
  });
}

$('btn-anotar').addEventListener('click', abrirAnotar);
$('btn-actualizar').addEventListener('click', refrescar);
$('btn-produccion').addEventListener('click', () => abrirProduccion({ reemplazar: true }));

// ---------------------------------------------------------------------------
// Registrar producción
// ---------------------------------------------------------------------------

const formProd = { producto: '' };
const cantProd = contador({ input: $('p-cantidad'), menos: $('p-menos'), mas: $('p-mas'), max: 100000, vacio: true });

function abrirProduccion({ reemplazar = false } = {}) {
  formProd.producto = productos()[0].nombre;
  $('p-cantidad').value = '';
  $('p-fecha').value = hoy();
  const desde = calcular().stockDesde;
  if (desde) $('p-fecha').min = desde;
  else $('p-fecha').removeAttribute('min');
  $('p-error').textContent = '';
  pintarFormProd();
  // Desde "Anotar un movimiento" reemplaza ese paso: "atrás" vuelve a la pestaña.
  abrirPantalla('produccion', { reemplazar });
}

function pintarFormProd() {
  grupo($('p-productos'), productos().map((p) => p.nombre), formProd.producto, (v) => {
    formProd.producto = v;
    pintarFormProd();
  });
}

$('form-prod').addEventListener('submit', (e) => {
  e.preventDefault();
  const error = $('p-error');
  error.textContent = '';
  const fecha = $('p-fecha').value;
  const cantidad = cantProd.leer();
  const desde = calcular().stockDesde;
  if (!(cantidad > 0)) { error.textContent = 'Poné cuántas unidades se fabricaron.'; return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { error.textContent = 'Falta la fecha.'; return; }
  if (desde && fecha < desde) {
    error.textContent = `La fecha no puede ser anterior al ${fechaLarga(desde)} ("Stock desde" en Config).`;
    return;
  }
  const prod = { id: nuevoId(), fecha, producto: formProd.producto, cantidad, cargadoPor: estado.nombre };
  const cid = cola.encolar('produccion', prod);
  volver();
  despuesDeGuardar(cid, `Listo: +${cantidad} ${prod.producto}.`);
});

// ---------------------------------------------------------------------------
// Registrar o editar un pedido
// ---------------------------------------------------------------------------

const formPed = { id: '', editando: false, producto: '', canal: 'Minorista' };
const cantPed = contador({ input: $('o-cantidad'), menos: $('o-menos'), mas: $('o-mas'), max: 99999 });

function abrirPedido(p = null) {
  formPed.editando = Boolean(p);
  formPed.id = p ? p.id : nuevoId();
  formPed.producto = p && productos().some((x) => x.nombre === p.producto) ? p.producto : productos()[0].nombre;
  formPed.canal = p && CANALES.includes(p.canal) ? p.canal : 'Minorista';
  $('o-cliente').value = p ? p.cliente : '';
  cantPed.poner(p ? p.cantidad : 1);
  $('o-fecha').value = p && p.fechaEntrega ? p.fechaEntrega : hoy();
  $('o-nota').value = p ? p.nota || '' : '';
  $('o-error').textContent = '';
  $('o-titulo').textContent = p ? 'Editar pedido' : 'Registrar pedido';
  $('o-guardar').textContent = p ? 'Guardar cambios' : 'Guardar pedido';
  pintarFormPed();
  abrirPantalla('pedido');
}

function pintarFormPed() {
  grupo($('o-productos'), productos().map((p) => p.nombre), formPed.producto, (v) => { formPed.producto = v; pintarFormPed(); });
  grupo($('o-canal'), CANALES, formPed.canal, (v) => { formPed.canal = v; pintarFormPed(); });
}

$('form-ped').addEventListener('submit', async (e) => {
  e.preventDefault();
  const error = $('o-error');
  error.textContent = '';
  const datos = {
    id: formPed.id,
    cliente: $('o-cliente').value.trim(),
    producto: formPed.producto,
    cantidad: cantPed.leer(),
    fechaEntrega: $('o-fecha').value,
    canal: formPed.canal,
    nota: $('o-nota').value.trim(),
    cargadoPor: estado.nombre
  };
  if (!datos.cliente) { error.textContent = 'Falta el cliente.'; return; }
  if (!(datos.cantidad > 0)) { error.textContent = 'La cantidad tiene que ser 1 o más.'; return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datos.fechaEntrega)) { error.textContent = 'Falta la fecha de entrega.'; return; }

  if (!formPed.editando) {
    const cid = cola.encolar('pedido', datos);
    volver();
    despuesDeGuardar(cid, 'Listo, pedido guardado.');
    return;
  }

  const actual = buscarPedido(calcular(), datos.id);
  if (!actual) {
    aviso('Este pedido fue eliminado.', true);
    volver();
    return;
  }
  // Si con la cantidad nueva ya no falta nada, se avisa antes de guardar.
  const quedaEntregado = actual.entregado > 0 &&
    (datos.cantidad < actual.entregado || (datos.cantidad === actual.entregado && actual.faltan > 0));
  if (quedaEntregado) {
    const acepta = await confirmar({
      titulo: '¿Guardar los cambios?',
      texto: `Ya se entregaron ${bolsas(actual.entregado)}; el pedido va a quedar como entregado.`,
      si: 'Guardar',
      peligro: false
    });
    if (!acepta) return;
  }
  const cid = cola.encolar('edicion', datos);
  volver();
  despuesDeGuardar(cid, 'Listo, pedido actualizado.');
});

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------

window.addEventListener('online', refrescar);
window.addEventListener('offline', () => { estado.sinConexion = true; pintarEstado(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refrescar();
});

const esLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
if ('serviceWorker' in navigator && !esLocal) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* la app funciona igual */ });
}

if (estado.pin && estado.nombre) {
  leerDatosGuardados();
  if (!navigator.onLine) estado.sinConexion = true;
  entrar();
  refrescar();
} else {
  pintarIngreso();
  if (!api.apiConfigurada()) {
    $('ingreso-error').textContent = 'Falta configurar la app: pegá la URL de la web app en config.js.';
  }
  mostrar('ingreso');
}
