// Roquitas — pantallas, formulario e historial.
// La planilla es la única base de datos. En el celular solo se guardan el PIN,
// el nombre, los precios de referencia (para poder anotar sin señal) y la cola
// de movimientos pendientes de enviar.

import * as api from './api.js';
import * as cola from './cola.js';
import {
  monto, parsearMonto, paraCampo, formatearEscritura, hoy, mesActual, nombreMes, fechaCorta
} from './formato.js';

const $ = (id) => document.getElementById(id);

// Se muestra en el pie de la pantalla principal: así se ve qué código está corriendo
// de verdad. Subila junto con CACHE en sw.js (roquitas-v5 → v5).
const VERSION = 'v5';

const LS = { pin: 'roquitas.pin', nombre: 'roquitas.nombre', config: 'roquitas.config' };
const PERSONAS = ['Mili', 'Diego'];
const FILTROS = ['Todo', 'Ingresos', 'Egresos'];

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
  datos: null,
  filtro: 'Todo',
  busqueda: '',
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

// ---------------------------------------------------------------------------
// Piezas comunes
// ---------------------------------------------------------------------------

function mostrar(vista) {
  document.querySelectorAll('.vista').forEach((v) => { v.hidden = v.id !== 'vista-' + vista; });
  window.scrollTo(0, 0);
}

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

const esVenta = (tipo, categoria) => tipo === 'Ingreso' && categoria.startsWith('Venta');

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
    mostrar('principal');
    pintar();
    refrescar(); // por si quedaron movimientos sin enviar de antes
  } catch (err) {
    error.textContent = err.codigo === 'SIN_CONEXION'
      ? 'No hay conexión. La primera vez hace falta señal para verificar el PIN.'
      : err.message;
  } finally {
    boton.disabled = false;
    boton.textContent = 'Entrar';
  }
});

function salir(mensaje = '') {
  localStorage.removeItem(LS.pin);
  localStorage.removeItem(LS.nombre);
  estado.pin = '';
  estado.nombre = '';
  estado.datos = null;
  nombreElegido = '';
  pintarIngreso();
  $('ingreso-error').textContent = mensaje;
  mostrar('ingreso');
}

$('btn-salir').addEventListener('click', () => {
  const n = cola.pendientes().length;
  const extra = n ? ` Hay ${n} movimiento(s) sin enviar: quedan guardados y se mandan cuando vuelvas a entrar.` : '';
  if (confirm('¿Salir? Vas a tener que poner el PIN de nuevo.' + extra)) salir();
});

// ---------------------------------------------------------------------------
// Pantalla principal
// ---------------------------------------------------------------------------

function recibirDatos(datos) {
  estado.datos = datos;
  estado.sinConexion = false;
  if (datos.config && Array.isArray(datos.config.productos) && datos.config.productos.length) {
    estado.config = datos.config;
    localStorage.setItem(LS.config, JSON.stringify(datos.config));
  }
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

async function unaVuelta() {
  estado.cargando = true;
  pintarEstado();
  try {
    const r = await cola.enviar(estado.pin);
    r.rechazados.forEach((x) => aviso('La planilla rechazó un movimiento: ' + x.mensaje, true));
    if (r.error) throw r.error;
    recibirDatos(await api.listar(estado.pin, mesActual()));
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

function pintarEstado() {
  const n = cola.pendientes().length;
  const partes = [];
  if (estado.sinConexion) partes.push('Sin conexión.');
  if (n) partes.push(n === 1 ? 'Hay 1 movimiento sin enviar.' : `Hay ${n} movimientos sin enviar.`);
  if (n) partes.push('Se manda solo cuando haya señal.');
  if (!partes.length && estado.cargando) partes.push('Actualizando…');
  $('estado').textContent = partes.join(' ');
  $('estado').hidden = partes.length === 0;
}

function ponerMonto(id, valor) {
  const el = $(id);
  el.textContent = valor === undefined ? '—' : monto(valor);
  el.classList.toggle('negativo', Number(valor) < 0);
}

function pintar() {
  if (!estado.pin) return;
  pintarEstado();
  $('mes').textContent = nombreMes(estado.datos ? estado.datos.mes : mesActual());
  $('quien').textContent = `Cargando como ${estado.nombre} · ${VERSION}`;

  const t = estado.datos ? estado.datos.totales : {};
  ponerMonto('t-ventas', t.ventas);
  ponerMonto('t-ganancia', t.ganancia);
  ponerMonto('t-caja', t.cajaMes);
  ponerMonto('t-ahorro', t.ahorroAcumulado);
  $('t-caja-sub').textContent = estado.datos ? 'Acumulada: ' + monto(t.cajaAcumulada) : 'ingresos − egresos';
  $('t-ahorro-sub').textContent = estado.datos ? 'Este mes: ' + monto(t.ahorroMes) : '';

  grupo($('filtros'), FILTROS, estado.filtro, (f) => { estado.filtro = f; pintar(); });
  pintarLista();
}

function pintarLista() {
  abierta = null; // la lista se arma de nuevo: todas las filas quedan cerradas
  gesto = null;
  const pendientes = cola.pendientes();
  const idsPendientes = new Set(pendientes.map((m) => m.id));
  const enviados = (estado.datos ? estado.datos.movimientos : []).filter((m) => !idsPendientes.has(m.id));
  const todos = pendientes.slice().reverse().map((m) => ({ ...m, pendiente: true })).concat(enviados);

  const busca = estado.busqueda.trim().toLowerCase();
  const visibles = todos.filter((m) => {
    if (estado.filtro === 'Ingresos' && m.tipo !== 'Ingreso') return false;
    if (estado.filtro === 'Egresos' && m.tipo !== 'Egreso') return false;
    if (!busca) return true;
    return [m.detalle, m.cliente, m.producto, m.categoria, m.medioPago, m.cargadoPor, fechaCorta(m.fecha)]
      .join(' ').toLowerCase().includes(busca);
  });

  $('lista').replaceChildren(...visibles.map(filaMovimiento));

  const vacia = $('lista-vacia');
  vacia.hidden = visibles.length > 0;
  if (!visibles.length) {
    vacia.textContent = todos.length
      ? 'No hay movimientos que coincidan.'
      : (estado.datos ? 'Todavía no hay movimientos. Anotá el primero.' : 'Sin datos por ahora.');
  }

  // Clientes ya usados, para sugerirlos al anotar una venta.
  const clientes = [...new Set(todos.map((m) => m.cliente).filter(Boolean))].slice(0, 30);
  $('clientes').replaceChildren(...clientes.map((c) => {
    const o = document.createElement('option');
    o.value = c;
    return o;
  }));
}

function tituloMov(m) {
  if (esVenta(m.tipo, m.categoria)) {
    return `${m.cantidad} × ${m.producto}` + (m.cliente ? ` · ${m.cliente}` : '');
  }
  return m.detalle || m.categoria;
}

function filaMovimiento(m) {
  const li = document.createElement('li');
  movDeFila.set(li, m);

  // Queda tapado por la fila; se descubre al deslizarla hacia la izquierda.
  const eliminar = document.createElement('button');
  eliminar.type = 'button';
  eliminar.className = 'fila-eliminar';
  eliminar.textContent = 'Eliminar';

  const frente = document.createElement('div');
  frente.className = 'fila-frente';

  const texto = document.createElement('div');
  texto.className = 'texto';

  const titulo = document.createElement('div');
  titulo.className = 'titulo';
  titulo.textContent = tituloMov(m);
  if (m.pendiente) {
    const p = document.createElement('span');
    p.className = 'pendiente';
    p.textContent = 'sin enviar';
    titulo.append(p);
  }

  const datos = document.createElement('div');
  datos.className = 'datos';
  datos.textContent = [fechaCorta(m.fecha), m.categoria, m.medioPago, m.cargadoPor]
    .filter(Boolean).join(' · ');

  texto.append(titulo, datos);
  if (esVenta(m.tipo, m.categoria) && m.detalle) {
    const d = document.createElement('div');
    d.className = 'datos';
    d.textContent = m.detalle;
    texto.append(d);
  }

  const valor = document.createElement('div');
  const egreso = m.tipo === 'Egreso';
  valor.className = 'monto ' + (egreso ? 'egreso-m' : 'ingreso-m');
  valor.textContent = monto(egreso ? -m.monto : m.monto);

  frente.append(texto, valor);
  li.append(eliminar, frente);
  return li;
}

$('buscar').addEventListener('input', (e) => { estado.busqueda = e.target.value; pintarLista(); });
$('btn-actualizar').addEventListener('click', refrescar);

// ---------------------------------------------------------------------------
// Eliminar un movimiento: deslizar la fila hacia la izquierda
// ---------------------------------------------------------------------------

const ANCHO_ELIMINAR = 96; // igual que --ancho-eliminar en styles.css
const BORDE_SISTEMA = 24;  // los bordes de la pantalla quedan para el gesto "atrás" del sistema
const movDeFila = new WeakMap();
let abierta = null;        // la única fila con "Eliminar" a la vista
let gesto = null;
let finArrastre = 0;

function cerrarFila() {
  if (abierta) abierta.classList.remove('abierta');
  abierta = null;
}

function abrirFila(li) {
  if (abierta && abierta !== li) cerrarFila();
  li.classList.add('abierta');
  abierta = li;
}

const lista = $('lista');

// La fila tiene touch-action: pan-y, así que el scroll vertical lo maneja el
// navegador (y nos avisa con pointercancel) y acá solo llegan los arrastres horizontales.
lista.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const li = e.target.closest('li');
  if (!li || e.target.closest('.fila-eliminar')) return;
  if (e.clientX < BORDE_SISTEMA || e.clientX > window.innerWidth - BORDE_SISTEMA) return;
  gesto = {
    li,
    frente: li.querySelector('.fila-frente'),
    id: e.pointerId,
    x0: e.clientX,
    y0: e.clientY,
    base: li === abierta ? -ANCHO_ELIMINAR : 0,
    pos: 0,
    activo: false
  };
});

lista.addEventListener('pointermove', (e) => {
  if (!gesto || e.pointerId !== gesto.id) return;
  const dx = e.clientX - gesto.x0;
  const dy = e.clientY - gesto.y0;
  if (!gesto.activo) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    if (Math.abs(dy) >= Math.abs(dx)) { gesto = null; return; } // es un scroll, no un deslizamiento
    gesto.activo = true;
    if (abierta && abierta !== gesto.li) cerrarFila();
    gesto.frente.style.transition = 'none';
    try { gesto.li.setPointerCapture(e.pointerId); } catch (err) { /* sigue sin captura */ }
  }
  gesto.pos = Math.max(-ANCHO_ELIMINAR, Math.min(0, gesto.base + dx));
  gesto.frente.style.transform = `translateX(${gesto.pos}px)`;
});

function terminarGesto(e) {
  if (!gesto || e.pointerId !== gesto.id) return;
  const g = gesto;
  gesto = null;
  if (!g.activo) return;
  g.frente.style.transition = '';
  g.frente.style.transform = '';
  finArrastre = Date.now();
  // Hace falta menos recorrido para seguir el gesto que para arrepentirse.
  const abrir = g.base === 0 ? g.pos < -ANCHO_ELIMINAR / 3 : g.pos < -ANCHO_ELIMINAR * 2 / 3;
  if (abrir) abrirFila(g.li);
  else if (abierta === g.li) cerrarFila();
}
lista.addEventListener('pointerup', terminarGesto);
lista.addEventListener('pointercancel', terminarGesto);

// Tocar fuera de la fila abierta la cierra.
document.addEventListener('pointerdown', (e) => {
  if (abierta && !abierta.contains(e.target)) cerrarFila();
}, true);

lista.addEventListener('click', (e) => {
  const boton = e.target.closest('.fila-eliminar');
  if (boton) {
    const m = movDeFila.get(boton.closest('li'));
    if (m) eliminar(m);
    return;
  }
  if (Date.now() - finArrastre < 350) return; // el clic que cierra el arrastre no cuenta
  if (abierta && abierta.contains(e.target)) cerrarFila();
});

// Con teclado no se puede deslizar: al enfocar "Eliminar" la fila se abre sola.
lista.addEventListener('focusin', (e) => {
  const boton = e.target.closest('.fila-eliminar');
  if (boton) abrirFila(boton.closest('li'));
});

// Confirmación propia de la app ----------------------------------------------

let resolverConfirmacion = null;

function confirmarEliminar(m) {
  const egreso = m.tipo === 'Egreso';
  $('confirmar-detalle').textContent = tituloMov(m);
  $('confirmar-datos').textContent = [fechaCorta(m.fecha), m.categoria, m.cargadoPor].filter(Boolean).join(' · ');
  $('confirmar-monto').textContent = monto(egreso ? -m.monto : m.monto);
  $('confirmar-monto').className = 'monto ' + (egreso ? 'egreso-m' : 'ingreso-m');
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

async function eliminar(m) {
  const acepta = await confirmarEliminar(m);
  cerrarFila();
  if (!acepta) return;

  // Si justo se estaba enviando la cola, se espera para saber dónde quedó el movimiento.
  if (enCurso) await enCurso;

  // Todavía no llegó a la planilla: se borra solo del celular.
  if (cola.pendientes().some((x) => x.id === m.id)) {
    cola.quitar(m.id);
    pintar();
    aviso('Movimiento eliminado.');
    return;
  }

  if (!navigator.onLine) { aviso('Necesitás conexión para eliminar.', true); return; }
  aviso('Eliminando…');
  try {
    await api.borrar(estado.pin, m.id, estado.nombre);
  } catch (err) {
    if (err.codigo === 'SIN_CONEXION') aviso('Necesitás conexión para eliminar.', true);
    else if (err.codigo === 'PIN_INCORRECTO') salir('El PIN ya no es correcto. Ponelo de nuevo.');
    else aviso(err.message, true);
    return;
  }
  // Sale del historial ya mismo; los totales del mes se vuelven a pedir a la planilla.
  if (estado.datos) {
    estado.datos.movimientos = estado.datos.movimientos.filter((x) => x.id !== m.id);
  }
  pintar();
  aviso('Movimiento eliminado.');
  refrescar();
}

// ---------------------------------------------------------------------------
// Anotar un movimiento
// ---------------------------------------------------------------------------

const form = { tipo: 'Ingreso', categoria: '', producto: '', cantidad: 1, medioPago: '' };

function abrirAnotar() {
  const c = estado.config;
  form.tipo = 'Ingreso';
  form.categoria = c.categorias.Ingreso[0];
  form.producto = c.productos[0].nombre;
  form.cantidad = 1;
  form.medioPago = c.medios[0];
  $('f-fecha').value = hoy();
  $('f-cliente').value = '';
  $('f-detalle').value = '';
  ponerValor($('f-monto'), '');
  $('f-error').textContent = '';
  ponerPrecioSugerido();
  pintarForm();
  mostrar('anotar');
  history.pushState({ vista: 'anotar' }, '');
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
  grupo($('f-categorias'), c.categorias[form.tipo], form.categoria, (v) => {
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
  $('f-cantidad').value = String(form.cantidad);
  pintarTotal();
}

function pintarTotal() {
  const precio = parsearMonto($('f-precio').value);
  const total = form.cantidad > 0 && precio > 0 ? form.cantidad * precio : 0;
  $('f-total').textContent = monto(total);
}

function cambiarCantidad(n) {
  form.cantidad = Math.max(1, Math.min(9999, n));
  $('f-cantidad').value = String(form.cantidad);
  pintarTotal();
}

$('f-menos').addEventListener('click', () => cambiarCantidad(form.cantidad - 1));
$('f-mas').addEventListener('click', () => cambiarCantidad(form.cantidad + 1));
$('f-cantidad').addEventListener('input', (e) => {
  const n = parseInt(e.target.value.replace(/\D/g, ''), 10);
  form.cantidad = n > 0 ? Math.min(9999, n) : 0;
  pintarTotal();
});
$('f-cantidad').addEventListener('blur', () => cambiarCantidad(form.cantidad || 1));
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
    cargadoPor: estado.nombre
  };

  if (esVenta(form.tipo, form.categoria)) {
    const precio = parsearMonto($('f-precio').value);
    if (!(form.cantidad > 0)) { error.textContent = 'La cantidad tiene que ser 1 o más.'; return; }
    if (!(precio > 0)) { error.textContent = 'Revisá el precio unitario.'; return; }
    mov.cliente = $('f-cliente').value.trim();
    mov.producto = form.producto;
    mov.cantidad = form.cantidad;
    mov.precioUnitario = precio;
    mov.monto = Math.round(form.cantidad * precio * 100) / 100;
    mov.medioPago = form.medioPago;
  } else {
    const valor = parsearMonto($('f-monto').value);
    if (!(valor > 0)) { error.textContent = 'Poné el monto.'; return; }
    mov.monto = Math.round(valor * 100) / 100;
  }

  // Primero se guarda en el celular; después se intenta mandar.
  cola.encolar(mov);
  history.back();
  mostrar('principal');
  pintar();
  refrescar().then(() => {
    const sigue = cola.pendientes().some((m) => m.id === mov.id);
    if (!sigue) aviso('Listo, quedó anotado.');
    else if (estado.sinConexion) aviso('Quedó guardado en el celular. Se manda cuando haya señal.');
    // Si sigue pendiente por otro motivo, ya se mostró el error de la planilla.
  });
});

$('btn-anotar').addEventListener('click', abrirAnotar);
$('btn-volver').addEventListener('click', () => history.back());
window.addEventListener('popstate', () => {
  cerrarConfirmacion(false);
  if (estado.pin) { mostrar('principal'); pintar(); }
});

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------

window.addEventListener('online', refrescar);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refrescar();
});

const esLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
if ('serviceWorker' in navigator && !esLocal) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* la app funciona igual */ });
}

if (estado.pin && estado.nombre) {
  mostrar('principal');
  pintar();
  refrescar();
} else {
  pintarIngreso();
  if (!api.apiConfigurada()) {
    $('ingreso-error').textContent = 'Falta configurar la app: pegá la URL de la web app en config.js.';
  }
  mostrar('ingreso');
}
