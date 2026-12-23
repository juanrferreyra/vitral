import type { Vec2 } from '@vitral/shared/geometry';
import type { RoomName } from '../../render/warpedRenderer';
import { GLYPH_HEIGHT, glyphColumns, signText } from './font';

/** Columnas de LEDs por segundo que avanza el cartel. */
export const SPEED = 9;
/** Filas del cartel: las de la letra más una arriba y otra abajo, para que la ola tenga lugar. */
export const ROWS = GLYPH_HEIGHT + 2;
/** Parte del alto de cada pantalla que ocupa el cartel. */
const BAND = 0.6;
/** Separación entre nombres, a cada lado del corazón. */
const GAP = 3;
/** Lo que se escribe si todavía no hay nombres. */
const FALLBACK = 'VITRAL';

/** Una columna del mensaje: qué filas se prenden y de quién es (null para los separadores). */
export interface MessageColumn {
  bits: number;
  owner: number | null;
}

/** Los nombres uno atrás del otro, cada uno de quien lo escribió, separados por corazones. Se repite en loop. */
export function messageOf(names: RoomName[]): MessageColumn[] {
  const sorted = [...names].sort((a, b) => a.number - b.number);
  const parts = sorted.length ? sorted.map(({ number, name }) => ({ owner: number as number | null, text: signText(name.trim() || '?') })) : [{ owner: null, text: FALLBACK }];
  const columns: MessageColumn[] = [];
  const blank = (count: number) => columns.push(...Array.from({ length: count }, () => ({ bits: 0, owner: null })));
  for (const { owner, text } of parts) {
    [...text].forEach((char, i) => {
      if (i > 0) blank(1);
      columns.push(...glyphColumns(char).map((bits) => ({ bits, owner })));
    });
    blank(GAP);
    columns.push(...glyphColumns('♥').map((bits) => ({ bits, owner: null })));
    blank(GAP);
  }
  return columns;
}

/** Pedazo del cartel que se ve en una pantalla. */
export interface Panel {
  /** Columna del cartel entero donde empieza esta pantalla, y cuántas entran en ella. */
  offset: number;
  columns: number;
  /** Posición en el lienzo de la columna `column` de esta pantalla (puede tener fracción) y la fila `row` (0 = arriba). */
  at(column: number, row: number): Vec2;
  pitch: number;
}

/** Desde dónde hasta dónde cubre la pantalla la recta horizontal `y`, o null si no la toca. */
function spanAt(quad: Vec2[], y: number, axis: 'x' | 'y' = 'x'): [number, number] | null {
  const other = axis === 'x' ? 'y' : 'x';
  const hits: number[] = [];
  quad.forEach((a, i) => {
    const b = quad[(i + 1) % quad.length]!;
    if ((a[other] - y) * (b[other] - y) > 0 || a[other] === b[other]) return;
    hits.push(a[axis] + ((y - a[other]) / (b[other] - a[other])) * (b[axis] - a[axis]));
  });
  return hits.length ? [Math.min(...hits), Math.max(...hits)] : null;
}

/** Cuánto sube o baja la ola como mucho, en filas. */
export const WAVE = 0.9;

/**
 * Un solo cartel horizontal en el lienzo, con LEDs del mismo tamaño en todas partes: cada pantalla muestra las
 * columnas que caen sobre ella. Así las letras cruzan los huecos a su ritmo, sin importar el orden del camino ni cómo
 * esté girada cada pantalla, y en las pantallas apiladas se lee lo mismo.
 */
export function panelsFor(screens: Vec2[][]): Panel[] {
  const centers = screens.map((quad) => ({ x: quad.reduce((sum, p) => sum + p.x, 0) / quad.length, y: quad.reduce((sum, p) => sum + p.y, 0) / quad.length }));
  const heights = screens.map((quad, i) => {
    const span = spanAt(quad, centers[i]!.x, 'y');
    return span ? span[1] - span[0] : 0;
  });
  // La franja ocupa un poco más de la mitad del alto de la pantalla más baja, y los LEDs son cuadrados. Una pantalla
  // aplastada (sin alto) no cuenta: no muestra nada, pero no achica el cartel de las demás.
  const usable = heights.filter((height) => height > 1e-9);
  const pitch = usable.length ? (Math.min(...usable) * BAND) / ROWS : 0;
  const left = Math.min(...screens.flat().map((p) => p.x));
  const half = (ROWS / 2 + WAVE) * pitch;
  return screens.map((quad, i) => {
    const center = centers[i]!;
    const [top, bottom] = [spanAt(quad, center.y - half), spanAt(quad, center.y + half)];
    const from = top && bottom ? Math.max(top[0], bottom[0]) : 0;
    const to = top && bottom ? Math.min(top[1], bottom[1]) : 0;
    const offset = pitch > 0 && heights[i]! > 1e-9 ? Math.ceil((from - left) / pitch) : 0;
    const columns = pitch > 0 && heights[i]! > 1e-9 ? Math.max(0, Math.floor((to - left) / pitch) - offset) : 0;
    const at = (column: number, row: number): Vec2 => ({ x: left + (offset + column + 0.5) * pitch, y: center.y + (row + 0.5 - ROWS / 2) * pitch });
    return { offset, columns, at, pitch };
  });
}

/** Columna del mensaje que se ve en la columna `column` del cartel entero en el segundo `t`. */
export function messageColumnAt(message: MessageColumn[], column: number, t: number): MessageColumn {
  const index = Math.floor(column + Math.max(0, t) * SPEED);
  return message[((index % message.length) + message.length) % message.length]!;
}

/** Cuánto sube o baja cada columna: una ola que recorre el cartel. En filas. */
export function waveAt(column: number, t: number): number {
  return Math.sin((column / 24) * 2 * Math.PI - Math.max(0, t) * 2.2);
}
