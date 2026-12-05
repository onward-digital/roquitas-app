// Formato argentino para montos y fechas.

const NUMERO = new Intl.NumberFormat('es-AR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

/** 1234.5 → "$ 1.234,50" · -80 → "-$ 80,00" */
export function monto(n) {
  const v = Number(n) || 0;
  return (v < 0 ? '-' : '') + '$ ' + NUMERO.format(Math.abs(v));
}

/**
 * Interpreta lo que escribe la persona: "1.234,56", "1234,56", "1234.56", "4.500", "$ 4500".
 * Devuelve NaN si no es un número.
 */
export function parsearMonto(texto) {
  let t = String(texto ?? '').replace(/[\s$]/g, '');
  if (t === '') return NaN;
  if (t.includes(',')) {
    t = t.replace(/\./g, '').replace(',', '.');      // punto = miles, coma = decimales
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, '');                        // "4.500" son cuatro mil quinientos
  }
  t = t.replace(/\.$/, '');                          // "1.500," mientras se escribe la coma
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

/** "1250000" → "1.250.000" */
function agruparMiles(digitos) {
  return digitos.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Número para mostrar dentro de un campo editable: 4500 → "4.500", 4500.5 → "4.500,50". */
export function paraCampo(n) {
  const v = Math.round(Math.abs(Number(n) || 0) * 100) / 100;
  const entero = agruparMiles(String(Math.trunc(v)));
  return Number.isInteger(v) ? entero : entero + ',' + v.toFixed(2).split('.')[1];
}

/**
 * Formato argentino de un monto mientras se escribe: "1250000,5" → "1.250.000,5".
 * - Los puntos de miles los pone la app; un punto escrito a mano se ignora.
 * - La coma es el decimal: una sola y con 2 decimales como máximo.
 * - Sin ceros a la izquierda ("05" → "5"); ",5" pasa a "0,5".
 * Recibe el texto del campo y la posición del cursor en ese texto, y devuelve
 * { texto, cursor } con el cursor después de los mismos dígitos que antes, así
 * no salta al final cuando aparece o desaparece un punto.
 */
export function formatearEscritura(valor, cursor) {
  const chars = []; // dígitos y la coma, con marca de si estaban antes del cursor
  for (let i = 0; i < valor.length; i++) {
    const c = valor[i];
    if ((c >= '0' && c <= '9') || (c === ',' && !chars.some((x) => x.c === ','))) {
      chars.push({ c, antes: i < cursor });
    }
  }
  const iComa = chars.findIndex((x) => x.c === ',');
  const coma = iComa === -1 ? null : chars[iComa];
  let entero = iComa === -1 ? chars : chars.slice(0, iComa);
  const decimales = iComa === -1 ? [] : chars.slice(iComa + 1, iComa + 3);

  while (entero.length > 1 && entero[0].c === '0') entero = entero.slice(1);
  if (!entero.length && coma) entero = [{ c: '0', antes: coma.antes }];

  const final = entero.concat(coma ? [coma] : [], decimales);
  let texto = agruparMiles(entero.map((x) => x.c).join(''));
  if (coma) texto += ',' + decimales.map((x) => x.c).join('');

  // Lo que estaba antes del cursor sigue siendo un prefijo: se cuenta y se ubica.
  const n = final.filter((x) => x.antes).length;
  let pos = 0;
  for (let vistos = 0; pos < texto.length && vistos < n; pos++) {
    if (texto[pos] !== '.') vistos++;
  }
  return { texto, cursor: pos };
}

const dos = (n) => String(n).padStart(2, '0');

/** Fecha de hoy según el celular, como "AAAA-MM-DD". */
export function hoy() {
  const d = new Date();
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

/** Mes actual como "AAAA-MM". */
export function mesActual() {
  return hoy().slice(0, 7);
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
  'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "2026-11" → "noviembre 2026" */
export function nombreMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return `${MESES[m - 1]} ${a}`;
}

/** "2026-11-13" + n días → "AAAA-MM-DD" */
export function sumarDias(fecha, n) {
  const [a, m, d] = fecha.split('-').map(Number);
  const x = new Date(a, m - 1, d + n);
  return `${x.getFullYear()}-${dos(x.getMonth() + 1)}-${dos(x.getDate())}`;
}

/** "2026-12" → "Diciembre" (con el año si no es el actual: "Diciembre 2025") */
export function tituloMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  const nombre = MESES[m - 1].charAt(0).toUpperCase() + MESES[m - 1].slice(1);
  return a === new Date().getFullYear() ? nombre : `${nombre} ${a}`;
}

/** "2026-12-05" → "05/12/2026" */
export function fechaLarga(fecha) {
  const [a, m, d] = fecha.split('-');
  return `${d}/${m}/${a}`;
}

/** Fecha de entrega: "Hoy", "Mañana", "Ayer" o "08/12" (con el año si no es el actual). */
export function fechaEntrega(fecha) {
  if (!fecha) return 'Sin fecha';
  const h = hoy();
  if (fecha === h) return 'Hoy';
  if (fecha === sumarDias(h, 1)) return 'Mañana';
  if (fecha === sumarDias(h, -1)) return 'Ayer';
  const [a, m, d] = fecha.split('-');
  return Number(a) === new Date().getFullYear() ? `${d}/${m}` : `${d}/${m}/${a}`;
}

/** Momento guardado (ISO) → "de las 14:32" si es de hoy, o "del 04/12 a las 14:32". */
export function deLas(iso) {
  const x = new Date(iso);
  if (isNaN(x.getTime())) return '';
  const horaTexto = `${dos(x.getHours())}:${dos(x.getMinutes())}`;
  const dia = `${x.getFullYear()}-${dos(x.getMonth() + 1)}-${dos(x.getDate())}`;
  return dia === hoy() ? `de las ${horaTexto}` : `del ${dos(x.getDate())}/${dos(x.getMonth() + 1)} a las ${horaTexto}`;
}

/** 1 → "1 bolsa", 20 → "20 bolsas" */
export function bolsas(n) {
  return `${n} ${Math.abs(n) === 1 ? 'bolsa' : 'bolsas'}`;
}

/** 0.995 → "99%" (hacia abajo: 199 de 200 no es 100%) */
export function porcentaje(fraccion) {
  return `${Math.floor((Number(fraccion) || 0) * 100 + 1e-9)}%`;
}

/** "2026-11-13" → "Hoy", "Ayer" o "13/11/2026" */
export function fechaCorta(fecha) {
  if (fecha === hoy()) return 'Hoy';
  const ayer = new Date();
  ayer.setDate(ayer.getDate() - 1);
  const [a, m, d] = fecha.split('-').map(Number);
  if (ayer.getFullYear() === a && ayer.getMonth() + 1 === m && ayer.getDate() === d) return 'Ayer';
  return `${dos(d)}/${dos(m)}/${a}`;
}
