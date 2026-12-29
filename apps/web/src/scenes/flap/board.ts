import type { Vec2 } from '@vitral/shared/geometry';
import type { SceneTap } from '@vitral/shared/protocol';
import type { RoomName } from '../../render/warpedRenderer';
import { signText } from '../names/font';
import { seededRandom } from '../random';

/** El orden en que giran las plaquitas: de una letra a otra se pasa por todas las del medio, siempre para adelante. */
export const RING = " ABCDEFGHIJKLMNÑOPQRSTUVWXYZ0123456789.,!¡?¿-&:'♥♛";
/** Cuánto tarda una plaquita en pasar a la letra siguiente (s) y cuánto después arranca cada plaquita que la de su izquierda. */
export const STEP = 0.05;
export const STAGGER = 0.04;
/** Cada cuánto cambia el tablero (s). */
export const PERIOD = 12;
/** Plaquitas por renglón: las que hagan falta para el nombre más largo, entre estos topes. */
export const FEWEST = 12;
export const MOST = 16;
/** Lo que tarda como mucho un renglón en terminar de girar (s). */
export const FLIP = (RING.length - 1) * STEP + (MOST - 1) * STAGGER;
/** Un toque llega a la sala un rato después de lo que calcula quien toca: la ayuda deja de invitar este rato antes (s). */
const LATE = 0.3;
/** Lo que se escribe si todavía no hay nombres. */
const FALLBACK = 'VITRAL';

/** Lo que le puede pasar a un vuelo, o a un amigo. Ninguno pasa de `FEWEST` letras. */
export const STATUSES = [
  'EMBARCANDO', 'DEMORADO', 'CANCELADO', 'A HORARIO', 'ULTIMO AVISO', 'EN LA LUNA', 'DURMIENDO', 'SE FUE', 'PERDIDO', 'PUERTA 7',
  'YA VIENE', 'EN EL BAÑO', 'SIN NAFTA', 'DESVIADO', 'ATERRIZO', 'CON TURNO', 'EN PUERTA', 'SIN VALIJA', 'COMIENDO', 'NI IDEA',
];

const fitted = (text: string, tiles: number) => text.slice(0, tiles).padEnd(tiles, ' ');

/** Los nombres ya escritos en plaquitas y por orden de pantalla: se arma una vez por lista, no en cada cuadro. */
interface Roster {
  tiles: number;
  flights: { owner: number; name: string }[];
}
const rosters = new WeakMap<RoomName[], Roster>();
function rosterOf(names: RoomName[]): Roster {
  let roster = rosters.get(names);
  if (!roster) {
    const written = [...names].sort((a, b) => a.number - b.number).map(({ number, name }) => ({ owner: number, name: signText(name.trim() || '?') }));
    const tiles = Math.max(FEWEST, Math.min(MOST, Math.max(0, ...written.map(({ name }) => name.length))));
    roster = { tiles, flights: written.map(({ owner, name }) => ({ owner, name: fitted(name, tiles) })) };
    rosters.set(names, roster);
  }
  return roster;
}

/** Cuántas plaquitas lleva cada renglón para estos nombres. */
export function tilesFor(names: RoomName[]): number {
  return rosterOf(names).tiles;
}

/** El tablero de una pantalla: de quién es el nombre que muestra y sus dos renglones. */
export interface Flight {
  /** Número de pantalla del dueño del nombre, o null si no hay nombres. */
  owner: number | null;
  name: string;
  status: string;
}

/** Los dos renglones de una pantalla en un momento: de qué texto venía cada uno, a cuál va y desde cuándo gira. */
export interface Showing {
  owner: number | null;
  rows: { from: string; to: string; since: number }[];
  /** Si en este turno ya le cambiaron el estado con un toque, y cuándo. */
  rerolled: number | null;
}

export function buildBoard(options: { seed: number; owners: number[]; screens: number }) {
  const { seed, owners } = options;

  const statusIndex = (screen: number, cycle: number) => Math.floor(seededRandom(seed * 131 + screen * 7919 + cycle * 104729 + 17)() * STATUSES.length);

  /** Lo que le toca mostrar a la pantalla `screen` en el turno `cycle` si nadie la toca: los nombres van rotando. */
  const scheduled = (names: RoomName[], screen: number, cycle: number): Flight => {
    const { tiles, flights } = rosterOf(names);
    const status = fitted(STATUSES[statusIndex(screen, cycle)]!, tiles);
    if (!flights.length) return { owner: null, name: fitted(FALLBACK, tiles), status };
    return { ...flights[(screen + cycle) % flights.length]!, status };
  };

  /**
   * El toque que cuenta de la pantalla `screen` en el turno `cycle`: el primero de su dueño con el tablero ya quieto y
   * con tiempo para que las plaquitas terminen de girar antes del cambio siguiente.
   */
  const reroll = (screen: number, cycle: number, taps: SceneTap[]): number | null => {
    const [opens, closes] = [cycle * PERIOD + FLIP, (cycle + 1) * PERIOD - FLIP];
    let first: number | null = null;
    for (const tap of taps) if (tap.device === owners[screen] && tap.at >= opens && tap.at <= closes && (first === null || tap.at < first)) first = tap.at;
    return first;
  };

  /** El estado que deja un toque: otro cualquiera, nunca el que ya estaba. */
  const rerolled = (names: RoomName[], screen: number, cycle: number, at: number): string => {
    const jump = 1 + Math.floor(seededRandom(seed * 53 + screen * 613 + Math.round(at * 1000))() * (STATUSES.length - 1));
    return fitted(STATUSES[(statusIndex(screen, cycle) + jump) % STATUSES.length]!, tilesFor(names));
  };

  /** Con qué quedó la pantalla al terminar el turno `cycle`: el tablero vacío antes del primero. */
  const settled = (names: RoomName[], screen: number, cycle: number, taps: SceneTap[]): Flight => {
    const tiles = tilesFor(names);
    if (cycle < 0) return { owner: null, name: fitted('', tiles), status: fitted('', tiles) };
    const flight = scheduled(names, screen, cycle);
    const tapped = reroll(screen, cycle, taps);
    return tapped === null ? flight : { ...flight, status: rerolled(names, screen, cycle, tapped) };
  };

  const showingAt = (names: RoomName[], screen: number, t: number, taps: SceneTap[]): Showing => {
    const time = Math.max(0, t);
    const cycle = Math.floor(time / PERIOD);
    const start = cycle * PERIOD;
    const [before, flight] = [settled(names, screen, cycle - 1, taps), scheduled(names, screen, cycle)];
    const tapped = reroll(screen, cycle, taps);
    const name = { from: before.name, to: flight.name, since: start };
    if (tapped === null || tapped > time) return { owner: flight.owner, rows: [name, { from: before.status, to: flight.status, since: start }], rerolled: null };
    return { owner: flight.owner, rows: [name, { from: flight.status, to: rerolled(names, screen, cycle, tapped), since: tapped }], rerolled: tapped };
  };

  return {
    showingAt,
    /** Si un toque del dueño de `screen` que hace efecto en `at` cambiaría algo. */
    canReroll(screen: number, at: number, taps: SceneTap[]): boolean {
      if (at < 0) return false;
      const cycle = Math.floor(at / PERIOD);
      return reroll(screen, cycle, taps) === null && at >= cycle * PERIOD + FLIP && at <= (cycle + 1) * PERIOD - FLIP - LATE;
    },
    /** Momentos en (from, to] en que una plaquita de `screen` cae en su lugar: uno por paso, mientras alguna gire. */
    clicksBetween(names: RoomName[], screen: number, from: number, to: number, taps: SceneTap[]): { time: number; last: boolean }[] {
      const clicks: { time: number; last: boolean }[] = [];
      // El primer paso se busca con la misma cuenta con que se cierra la ventana anterior: si no, el redondeo se come alguno.
      let first = Math.max(0, Math.floor(from / STEP));
      while (first * STEP <= from) first++;
      for (let step = first; step * STEP <= to; step++) {
        const time = step * STEP;
        const spinning = (at: number) => {
          const { rows } = showingAt(names, screen, at, taps);
          return rows.some((row) => at - row.since <= FLIP && [...row.to].some((_, tile) => tileAt(row.from, row.to, tile, at - row.since).phase > 0));
        };
        const [was, still] = [spinning(time - STEP / 2), spinning(time + STEP / 2)];
        if (was) clicks.push({ time, last: !still });
      }
      return clicks;
    },
  };
}

/**
 * Qué muestra la plaquita `tile` de un renglón que hace `elapsed` segundos empezó a pasar de `from` a `to`: la letra y
 * por dónde va el giro a la siguiente (0 quieta, hasta 1 justo antes de caer).
 */
export function tileAt(from: string, to: string, tile: number, elapsed: number): { char: string; phase: number } {
  const place = (char: string | undefined) => Math.max(0, RING.indexOf(char ?? ' '));
  const [start, end] = [place(from[tile]), place(to[tile])];
  const steps = (end - start + RING.length) % RING.length;
  const turned = (elapsed - tile * STAGGER) / STEP;
  if (turned <= 0) return { char: RING[start]!, phase: 0 };
  if (turned >= steps) return { char: RING[end]!, phase: 0 };
  const done = Math.floor(turned);
  return { char: RING[(start + done) % RING.length]!, phase: turned - done };
}

/** Dónde va cada LED de cada plaquita de una pantalla. */
export interface Frame {
  /** Punto del lienzo en la fracción (`across`, `down`) de la pantalla, las dos de 0 a 1. */
  at(across: number, down: number): Vec2;
  /** Ancho de la pantalla dividido por su alto. */
  aspect: number;
}

/** El marco de una pantalla: sus esquinas van de arriba a la izquierda en el sentido del reloj. */
export function frameOf(quad: Vec2[]): Frame {
  const [topLeft, topRight, bottomRight, bottomLeft] = quad as [Vec2, Vec2, Vec2, Vec2];
  const mix = (a: Vec2, b: Vec2, k: number): Vec2 => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  const length = (a: Vec2, b: Vec2) => Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
  const [width, height] = [(length(topLeft, topRight) + length(bottomLeft, bottomRight)) / 2, (length(topLeft, bottomLeft) + length(topRight, bottomRight)) / 2];
  return { at: (across, down) => mix(mix(topLeft, topRight, across), mix(bottomLeft, bottomRight, across), down), aspect: height > 0 ? width / height : 0 };
}

/** Una plaquita: su rectángulo en fracciones de la pantalla. */
export interface Tile {
  row: number;
  tile: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Ancho de una plaquita dividido por su alto, y cuánto de cada una queda de margen. */
const SHAPE = 0.68;
const MARGIN = 0.06;

/** Dos renglones de `tiles` plaquitas centrados en una pantalla de proporción `aspect`, lo más grandes que entren. */
export function layout(tiles: number, aspect: number): Tile[] {
  if (!(aspect > 0) || tiles < 1) return [];
  // En fracciones de la pantalla: el ancho de una plaquita sale del lugar que hay, y el alto no puede pasarse de medio tablero.
  const width = Math.min((1 - 2 * MARGIN) / tiles, ((1 - 2 * MARGIN) / 2) * (SHAPE / aspect));
  const height = (width * aspect) / SHAPE;
  const [left, top] = [(1 - width * tiles) / 2, (1 - height * 2) / 2];
  return [0, 1].flatMap((row) => Array.from({ length: tiles }, (_, tile) => ({ row, tile, left: left + tile * width, top: top + row * height, width, height })));
}
