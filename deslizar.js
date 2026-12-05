// Deslizar una fila hacia la izquierda descubre "Eliminar" (como en WhatsApp).
// Sirve para todas las listas: historial, producción y pedidos. Hay una sola
// fila abierta a la vez en toda la app.

const ANCHO_ELIMINAR = 96; // igual que --ancho-eliminar en styles.css
const BORDE_SISTEMA = 24;  // los bordes de la pantalla quedan para el gesto "atrás" del sistema

const datoDeFila = new WeakMap();
let abierta = null;        // la única fila con "Eliminar" a la vista
let gesto = null;
let ignorarClicHasta = 0;  // el clic que termina un arrastre (o que cierra una fila) no cuenta

export function cerrarFila() {
  if (abierta) abierta.classList.remove('abierta');
  abierta = null;
}

function abrirFila(li) {
  if (abierta && abierta !== li) cerrarFila();
  li.classList.add('abierta');
  abierta = li;
}

/** Arma una fila deslizable: "frente" tapa el botón Eliminar hasta que se la desliza. */
export function filaDeslizable(dato, frente, clase = '') {
  const li = document.createElement('li');
  if (clase) li.className = clase;
  datoDeFila.set(li, dato);

  const eliminar = document.createElement('button');
  eliminar.type = 'button';
  eliminar.className = 'fila-eliminar';
  eliminar.textContent = 'Eliminar';

  frente.classList.add('fila-frente');
  li.append(eliminar, frente);
  return li;
}

/** Antes de rearmar una lista: la fila abierta o el gesto en curso de esa lista se olvidan. */
export function olvidarFilas(ul) {
  if (abierta && ul.contains(abierta)) abierta = null;
  if (gesto && ul.contains(gesto.li)) gesto = null;
}

/**
 * Activa el gesto en una lista.
 * alEliminar(dato): se tocó "Eliminar". alTocar(dato, evento): se tocó una fila cerrada.
 */
export function activarLista(ul, { alEliminar, alTocar = null }) {
  // La fila tiene touch-action: pan-y, así que el scroll vertical lo maneja el
  // navegador (y nos avisa con pointercancel) y acá solo llegan los arrastres horizontales.
  ul.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const li = e.target.closest('li');
    if (!li || !datoDeFila.has(li) || e.target.closest('.fila-eliminar')) return;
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

  ul.addEventListener('pointermove', (e) => {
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

  const terminar = (e) => {
    if (!gesto || e.pointerId !== gesto.id) return;
    const g = gesto;
    gesto = null;
    if (!g.activo) return;
    g.frente.style.transition = '';
    g.frente.style.transform = '';
    ignorarClicHasta = Date.now() + 350;
    // Hace falta menos recorrido para seguir el gesto que para arrepentirse.
    const abrir = g.base === 0 ? g.pos < -ANCHO_ELIMINAR / 3 : g.pos < -ANCHO_ELIMINAR * 2 / 3;
    if (abrir) abrirFila(g.li);
    else if (abierta === g.li) cerrarFila();
  };
  ul.addEventListener('pointerup', terminar);
  ul.addEventListener('pointercancel', terminar);

  ul.addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li || !datoDeFila.has(li)) return;
    if (e.target.closest('.fila-eliminar')) {
      alEliminar(datoDeFila.get(li));
      return;
    }
    if (Date.now() < ignorarClicHasta) return;
    if (abierta === li) { cerrarFila(); return; }
    if (alTocar) alTocar(datoDeFila.get(li), e);
  });

  // Con teclado no se puede deslizar: al enfocar "Eliminar" la fila se abre sola.
  ul.addEventListener('focusin', (e) => {
    const boton = e.target.closest('.fila-eliminar');
    if (boton) abrirFila(boton.closest('li'));
  });
}

// Tocar fuera de la fila abierta la cierra (y ese toque no abre otra cosa).
document.addEventListener('pointerdown', (e) => {
  if (abierta && !abierta.contains(e.target)) {
    cerrarFila();
    ignorarClicHasta = Date.now() + 350;
  }
}, true);
