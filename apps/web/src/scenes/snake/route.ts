import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_INTERVAL_MS, type SceneTap } from '@vitral/shared/protocol';
import { seededRandom } from '../random';

/** Cada cuánto se come una fruta: a tiempo fijo, así un toque cambia solo los tramos cercanos y no todo lo que sigue. */
export const SEG = 2.2;
/** Frutas seguidas en la misma pantalla antes de pasar a la siguiente del camino. */
const PER_SCREEN = 2;
/** Cuánto hacia atrás se mira el recorrido de la cabeza para armar el cuerpo. */
export const TRAIL_TIME = 4 * SEG;
/** Hasta cuánto atrás un toque puede cambiar lo que se ve. */
export const RELEVANT = TRAIL_TIME + 6 * SEG;
/** Frutas por vuelta de crecimiento: después la serpiente vuelve a achicarse y empieza de nuevo. */
export const CYCLE = 30;
/** Largo del cuerpo (relativo a la escala) al empezar y lo que suma cada fruta. */
const BASE = 0.4;
const GROW = 0.045;
/** Cuánto se mece de costado mientras avanza (relativo a la escala) y cuántas veces por tramo. */
const SLITHER = 0.05;
const WAVES = 2;

export interface Fruit {
  at: Vec2;
  /** Turno en que se la come (en `index * SEG`). */
  index: number;
  /** Quién la puso tocando su pantalla, o null si es del recorrido. */
  device: number | null;
  /** Desde cuándo se ve. */
  since: number;
}

export interface RouteOptions {
  screens: Vec2[][];
  seed: number;
  owners: number[];
  scale: number;
}

const mix = (seed: number, k: number) => (Math.imul(seed ^ 0x2f6b1a93, 0x9e3779b1) + Math.imul(k + 1, 0x85ebca77)) >>> 0;

/** Punto al azar dentro de una pantalla, lejos de los bordes: en toda su anchura, o solo en su mitad izquierda o derecha. */
function pointIn(quad: Vec2[], random: () => number, half: 'left' | 'right' | null = null): Vec2 {
  const [from, span] = half === 'left' ? [0.1, 0.32] : half === 'right' ? [0.58, 0.32] : [0.15, 0.7];
  const [u, v] = [from + span * random(), 0.2 + 0.6 * random()];
  const top = { x: quad[0]!.x + (quad[1]!.x - quad[0]!.x) * u, y: quad[0]!.y + (quad[1]!.y - quad[0]!.y) * u };
  const bottom = { x: quad[3]!.x + (quad[2]!.x - quad[3]!.x) * u, y: quad[3]!.y + (quad[2]!.y - quad[3]!.y) * u };
  return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
}

/** Catmull-Rom uniforme: pasa por p1 y p2 con tangentes suaves, así la cabeza no dobla en seco en cada fruta. */
function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, u: number): Vec2 {
  const [u2, u3] = [u * u, u * u * u];
  const along = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (3 * b - a - 3 * c + d) * u3);
  return { x: along(p0.x, p1.x, p2.x, p3.x), y: along(p0.y, p1.y, p2.y, p3.y) };
}

/** Pantalla en la que caen las frutas del turno `m`: recorre el camino y, si es abierto, vuelve. */
function tour(m: number, count: number, closed: boolean): number {
  if (count === 1) return 0;
  const period = closed ? count : 2 * (count - 1);
  const k = ((m % period) + period) % period;
  return k < count ? k : period - k;
}

/**
 * Serpiente: va de fruta en fruta y se come una cada SEG segundos. Las frutas del recorrido salen de la semilla; las
 * que pone cada dueño tocando su pantalla toman el primer turno libre que todavía no movió a la serpiente. Todo sale de
 * la semilla y de la lista de toques, igual en todas las pantallas.
 */
export function buildRoute({ screens, seed, owners, scale }: RouteOptions, closed = true) {
  const routeFruit = (index: number): Fruit => {
    const random = seededRandom(mix(seed, index));
    // Las dos frutas de cada pantalla van en mitades distintas: si cayeran juntas, la serpiente quedaría casi quieta.
    const half = ((index % PER_SCREEN) + PER_SCREEN) % PER_SCREEN === 0 ? 'left' : 'right';
    return { at: pointIn(screens[tour(Math.floor(index / PER_SCREEN), screens.length, closed)]!, random, half), index, device: null, since: (index - 2) * SEG };
  };

  /**
   * Turnos que toman las frutas tocadas. La fruta del turno k ya mueve a la cabeza desde (k − 2)·SEG (la curva mira dos
   * frutas adelante), así que un toque toma el primer turno que todavía no empezó a cambiar el recorrido. Si otro lo
   * tomó antes, no pone nada: cada turno depende solo de los toques de su tramo, sin cadenas que lleguen lejos atrás.
   */
  const claims = (taps: SceneTap[]) => {
    const taken = new Map<number, Fruit>();
    for (const tap of [...taps].sort((a, b) => a.at - b.at || a.device - b.device)) {
      const screen = owners.indexOf(tap.device);
      const slot = slotFor(tap.at);
      if (screen < 0 || tap.at < 0 || taken.has(slot)) continue;
      const random = seededRandom(mix(seed ^ 0x51ed270b, Math.round(tap.at * 1000) * 64 + tap.device));
      taken.set(slot, { at: pointIn(screens[screen]!, random), index: slot, device: tap.device, since: tap.at });
    }
    return taken;
  };

  /**
   * Los toques que pueden cambiar algo en `t`: su fruta mueve a la cabeza hasta 4 tramos después y el cuerpo mira
   * TRAIL_TIME atrás. Se deja un tramo más para que, si se corta en el medio de un turno, el toque que pierde no gane.
   */
  const relevant = (t: number, taps: SceneTap[]) => taps.filter((tap) => tap.at > t - RELEVANT);

  const makeFruitAt = (taken: Map<number, Fruit>) => (index: number) => taken.get(index) ?? routeFruit(index);

  /** Cabeza en `t`; antes de 0 sigue el recorrido hacia atrás, así antes del play ya se ve el cuerpo entero. */
  const headWith = (fruitAt: (index: number) => Fruit, t: number): Vec2 => {
    const k = Math.floor(t / SEG) + 1;
    const u = t / SEG - (k - 1);
    const [p0, p1, p2, p3] = [k - 2, k - 1, k, k + 1].map((index) => fruitAt(index).at) as [Vec2, Vec2, Vec2, Vec2];
    const point = catmullRom(p0, p1, p2, p3, u);
    // Se mece de costado, con la onda en cero en cada fruta para que la boca llegue justo.
    const ahead = catmullRom(p0, p1, p2, p3, Math.min(1, u + 0.01));
    const behind = catmullRom(p0, p1, p2, p3, Math.max(0, u - 0.01));
    const length = Math.hypot(ahead.x - behind.x, ahead.y - behind.y) || 1;
    const side = Math.sin(u * WAVES * Math.PI) * SLITHER * scale;
    return { x: point.x - ((ahead.y - behind.y) / length) * side, y: point.y + ((ahead.x - behind.x) / length) * side };
  };

  return {
    /** Frutas que se ven en `t`: la que viene y las siguientes que ya están puestas. */
    fruitsAt(t: number, taps: SceneTap[]): Fruit[] {
      const fruitAt = makeFruitAt(claims(relevant(t, taps)));
      const next = Math.floor(Math.max(0, t) / SEG) + 1;
      return Array.from({ length: 4 }, (_, k) => fruitAt(next + k)).filter((fruit) => fruit.since <= t);
    },
    /** Cabeza en `t` y el recorrido hacia atrás que sigue el cuerpo, con el momento en que la cabeza pasó por ahí. */
    bodyAt(t: number, taps: SceneTap[], step: number): { at: Vec2; time: number }[] {
      const fruitAt = makeFruitAt(claims(relevant(t, taps)));
      const time = Math.max(0, t);
      const points: { at: Vec2; time: number }[] = [];
      let travelled = 0;
      const length = lengthAt(time) * scale;
      let previous = headWith(fruitAt, time);
      points.push({ at: previous, time });
      for (let back = step; back <= TRAIL_TIME && travelled < length; back += step) {
        const at = headWith(fruitAt, time - back);
        travelled += Math.hypot(at.x - previous.x, at.y - previous.y);
        points.push({ at, time: time - back });
        previous = at;
      }
      return points;
    },
    /** Frutas que se come en (from, to]. */
    eatenBetween(from: number, to: number, taps: SceneTap[]): Fruit[] {
      if (to <= from) return [];
      const fruitAt = makeFruitAt(claims(relevant(from, taps)));
      const eaten: Fruit[] = [];
      for (let index = Math.max(1, Math.floor(from / SEG) + 1); index * SEG <= to; index++) if (index * SEG > from) eaten.push(fruitAt(index));
      return eaten;
    },
    /** Si un toque de `device` en `at` pondría una fruta (y si la sala lo aceptaría). */
    canPlace(device: number, at: number, taps: SceneTap[]): boolean {
      if (taps.some((tap) => tap.device === device && tap.at > at - TAP_INTERVAL_MS / 1000)) return false;
      const candidate = { device, at };
      const taken = claims([...relevant(at, taps).filter((tap) => tap.at < at), candidate]);
      return [...taken.values()].some((fruit) => fruit.device === device && fruit.since === at);
    },
    head(t: number, taps: SceneTap[]): Vec2 {
      return headWith(makeFruitAt(claims(relevant(t, taps))), t);
    },
  };
}

export type Route = ReturnType<typeof buildRoute>;

/** Turno que toma un toque en `at`. */
export const slotFor = (at: number) => Math.ceil(at / SEG) + 2;

/** Tramos que tarda en achicarse al cerrar una vuelta. */
const SHRINK = 3;

/** Largo del cuerpo (en escalas) en `t`: crece con cada fruta y, al cerrar una vuelta, se achica de a poco. */
export function lengthAt(t: number): number {
  const eaten = Math.max(0, Math.floor(t / SEG));
  const inCycle = eaten % CYCLE;
  const grown = BASE + GROW * inCycle;
  if (eaten < CYCLE || inCycle >= SHRINK) return grown;
  const u = (Math.max(0, t) / SEG - (eaten - inCycle)) / SHRINK;
  return Math.max(grown, BASE + GROW * (CYCLE - 1) * (1 - u));
}
