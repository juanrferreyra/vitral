import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, type SceneTap } from '@vitral/shared/protocol';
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

/** Una columna del mensaje. */
export interface MessageColumn {
  bits: number;
  /** De quién es la letra (null para los huecos y los separadores). */
  owner: number | null;
  /** A quién alienta un toque acá: el nombre, sus huecos y el separador que le sigue. Null si no hay nombres. */
  fan: number | null;
  /** Con qué letra del nombre se mueve (-1 en el separador) y si es la corona de quien va ganando. */
  letter: number;
  crown: boolean;
}

/**
 * Los nombres uno atrás del otro, cada uno de quien lo escribió, separados por corazones. Se repite en loop. Quien va
 * ganando (`leader`) lleva una corona adelante, en el lugar del corazón: así el cartel no cambia de largo.
 */
export function messageOf(names: RoomName[], leader: number | null = null): MessageColumn[] {
  const sorted = [...names].sort((a, b) => a.number - b.number);
  const parts = sorted.length ? sorted.map(({ number, name }) => ({ owner: number as number | null, text: signText(name.trim() || '?') })) : [{ owner: null, text: FALLBACK }];
  const columns: MessageColumn[] = [];
  parts.forEach(({ owner, text }, part) => {
    // El hueco entre dos letras se mueve con la de antes: así los LEDs apagados no quedan a otra altura.
    const blank = (count: number, letter = -1) => columns.push(...Array.from({ length: count }, () => ({ bits: 0, owner: null, fan: owner, letter, crown: false })));
    [...text].forEach((char, letter) => {
      if (letter > 0) blank(1, letter - 1);
      columns.push(...glyphColumns(char).map((bits) => ({ bits, owner, fan: owner, letter, crown: false })));
    });
    const crown = leader !== null && parts[(part + 1) % parts.length]!.owner === leader;
    blank(GAP);
    columns.push(...glyphColumns(crown ? '♛' : '♥').map((bits) => ({ bits, owner: null, fan: owner, letter: -1, crown })));
    blank(GAP);
  });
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

/** Cuánto sube o baja una columna como mucho, en filas. */
export const WAVE = 1.4;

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

/** Cuánto sube o baja cada columna: una ola que recorre el cartel. Entre -1 y 1. */
export function waveAt(column: number, t: number): number {
  return Math.sin((column / 24) * 2 * Math.PI - Math.max(0, t) * 2.2);
}

/** Cómo se mueve cada nombre: en ola, a los saltitos letra por letra, latiendo quieto o hamacándose con los colores del arcoíris. */
export const STYLES = ['wave', 'hop', 'pulse', 'rainbow'] as const;
export type Style = (typeof STYLES)[number];

/** Parte del recorrido que usa un nombre al que nadie alienta: el resto se lo gana con la hinchada. */
const CALM = 0.55;

/**
 * Cuánto sube (positivo) o baja la columna `column` del cartel, que es de la letra `letter` de un nombre, entre -1 y 1.
 * `heat` (0 a 1) es cuánto lo vienen alentando: se mueve más. `kick` (0 a 1) es el salto de un aliento recién llegado.
 */
export function liftOf(style: Style, column: number, letter: number, t: number, heat: number, kick: number): number {
  const time = Math.max(0, t);
  const reach = CALM + (1 - CALM) * heat;
  const moved =
    style === 'hop' && letter >= 0
      ? Math.abs(Math.sin(time * 3.4 - letter * 0.7)) * 2 - 1
      : style === 'pulse'
        ? 0.25 * Math.sin(time * 1.3)
        : style === 'rainbow'
          ? Math.sin(time * 1.7 - column / 60)
          : waveAt(column, t);
  return Math.max(-1, Math.min(1, moved * reach + kick * (1 - Math.abs(moved * reach))));
}

/** Columna del cartel entero en la que cae el punto `x` del lienzo, o null si el cartel no se pudo armar. */
export function columnOf(panels: Panel[], x: number): number | null {
  const panel = panels.find(({ pitch }) => pitch > 0);
  if (!panel) return null;
  const left = panel.at(0, 0).x - (panel.offset + 0.5) * panel.pitch;
  return Math.floor((x - left) / panel.pitch);
}

/** Alguien alentó a un nombre. */
export interface Cheer {
  /** A quién. */
  owner: number;
  time: number;
  at: Vec2;
}

/** Cuánto atrás se cuentan los alientos para ver quién va ganando (s): menos de lo que la sala guarda los toques. */
export const COUNTED = 45;
/** Cuánto le dura a un nombre el envión de un aliento (s), y cuántos seguidos lo llevan al máximo. */
export const WARM = 8;
const HOTTEST = 4;

/**
 * A quién alentó cada toque: al nombre que pasaba por donde se tocó. El toque hace efecto un rato después de apoyar el
 * dedo, y el cartel no para: se mira qué había ahí cuando se tocó.
 */
export function cheersFrom(taps: SceneTap[], message: MessageColumn[], panels: Panel[]): Cheer[] {
  return taps.flatMap((tap) => {
    const at = tap.gesture?.to;
    const column = at ? columnOf(panels, at.x) : null;
    if (!at || column === null) return [];
    const owner = messageColumnAt(message, column, tap.at - TAP_LEAD_MS / 1000).fan;
    return owner === null ? [] : [{ owner, time: tap.at, at }];
  });
}

/** Cuántos alientos lleva cada nombre en el último rato. */
export function scoresAt(cheers: Cheer[], t: number): Map<number, number> {
  const scores = new Map<number, number>();
  for (const { owner, time } of cheers) if (time <= t && time > t - COUNTED) scores.set(owner, (scores.get(owner) ?? 0) + 1);
  return scores;
}

/** Quién va ganando: el más alentado del último rato. En un empate, nadie: la corona se gana sola. */
export function leaderAt(cheers: Cheer[], t: number): number | null {
  const ranked = [...scoresAt(cheers, t)].sort((a, b) => b[1] - a[1]);
  return ranked.length && ranked[0]![1] > (ranked[1]?.[1] ?? 0) ? ranked[0]![0] : null;
}

/** Qué tan encendida está la hinchada de un nombre (0 a 1): cada aliento suma y se va apagando. */
export function heatAt(cheers: Cheer[], owner: number, t: number): number {
  const warmth = cheers.reduce((sum, cheer) => (cheer.owner === owner && cheer.time <= t && cheer.time > t - WARM ? sum + 1 - (t - cheer.time) / WARM : sum), 0);
  return Math.min(1, warmth / HOTTEST);
}

/** Segundos desde el último aliento a un nombre, o null si no tuvo ninguno. */
export function sinceCheer(cheers: Cheer[], owner: number, t: number): number | null {
  const last = cheers.reduce((latest, cheer) => (cheer.owner === owner && cheer.time <= t ? Math.max(latest, cheer.time) : latest), -Infinity);
  return last === -Infinity ? null : t - last;
}
