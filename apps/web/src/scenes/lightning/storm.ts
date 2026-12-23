import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_INTERVAL_MS, type SceneTap } from '@vitral/shared/protocol';
import { seededRandom } from '../random';

/** Cada tanto puede caer un rayo del programa. */
const SLOT = 0.7;
const CHANCE = 0.45;
/** Cuánto se ve un rayo: destella, parpadea un par de veces y se apaga. */
export const BOLT_LIFE = 0.55;
/** Rayos de toque: uno por pantalla en cada tramo y no más que TAPS_PER_SLOT entre todas. */
export const TAP_SLOT = 1.2;
export const TAPS_PER_SLOT = 8;
/** Lo más que puede haber a la vez: uno del programa por SLOT y TAPS_PER_SLOT de toques por tramo. */
export const MAX_BOLTS = Math.ceil(BOLT_LIFE / SLOT + 1) + TAPS_PER_SLOT * Math.ceil(BOLT_LIFE / TAP_SLOT + 1);
/** Vecinas de cada pantalla: las siguientes en el camino y las más cercanas. */
const NEAREST = 2;
/** Cuánto más allá del círculo que rodea su pantalla puede caer el punto tocado. */
const TAP_MARGIN = 0.05;
/** Cuántas veces se parte cada tramo del rayo a la mitad (2^n segmentos) y cuántas ramas salen. */
const DEPTH = 6;
const BRANCHES = 3;
/** Tramos de un rayo: el principal más las ramas. */
export const BOLT_SEGMENTS = 2 ** DEPTH + BRANCHES * 2 ** (DEPTH - 2);

export interface Bolt {
  /** Momento en que cae. */
  start: number;
  from: Vec2;
  to: Vec2;
  /** Pantallas que une (índices de `screens`). */
  screens: [number, number];
  seed: number;
  /** Quién lo lanzó tocando su pantalla, o null si cayó solo. */
  device: number | null;
}

export interface StormOptions {
  screens: Vec2[][];
  seed: number;
  owners: number[];
}

const centerOf = (quad: Vec2[]): Vec2 => ({ x: quad.reduce((s, p) => s + p.x, 0) / quad.length, y: quad.reduce((s, p) => s + p.y, 0) / quad.length });
const mix = (seed: number, k: number) => (Math.imul(seed ^ 0x6c8e9cf5, 0x9e3779b1) + Math.imul(k + 1, 0x85ebca77)) >>> 0;
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Pares de pantallas vecinas: las consecutivas en el orden del camino y, para cada una, las más cercanas. */
export function neighborPairs(screens: Vec2[][]): [number, number][] {
  const centers = screens.map(centerOf);
  const keys = new Set<string>();
  const pairs: [number, number][] = [];
  const link = (a: number, b: number) => {
    const [i, j] = a < b ? [a, b] : [b, a];
    if (i === j || keys.has(`${i}-${j}`)) return;
    keys.add(`${i}-${j}`);
    pairs.push([i, j]);
  };
  for (let i = 0; i + 1 < screens.length; i++) link(i, i + 1);
  centers.forEach((c, i) => {
    centers
      .map((other, j) => ({ j, d: distance(c, other) }))
      .filter(({ j }) => j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, NEAREST)
      .forEach(({ j }) => link(i, j));
  });
  return pairs;
}

/** Punto al azar dentro de una pantalla, lejos de los bordes. */
function pointIn(quad: Vec2[], random: () => number): Vec2 {
  const [u, v] = [0.2 + 0.6 * random(), 0.2 + 0.6 * random()];
  const top = { x: quad[0]!.x + (quad[1]!.x - quad[0]!.x) * u, y: quad[0]!.y + (quad[1]!.y - quad[0]!.y) * u };
  const bottom = { x: quad[3]!.x + (quad[2]!.x - quad[3]!.x) * u, y: quad[3]!.y + (quad[2]!.y - quad[3]!.y) * u };
  return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
}

/**
 * Tormenta: rayos que saltan entre pantallas vecinas, del programa que sale de la semilla (todas las pantallas arman
 * el mismo) y de los toques de los dueños de las pantallas, que salen del punto tocado hacia una vecina.
 */
export function buildStorm({ screens, seed, owners }: StormOptions) {
  const pairs = neighborPairs(screens);
  const single = screens.length === 1;
  // La pantalla pudo girar después de calibrar: gire como gire, sigue dentro del círculo que la rodea.
  const reach = screens.map((quad) => {
    const middle = centerOf(quad);
    return { middle, radius: Math.max(...quad.map((p) => distance(p, middle))) * (1 + TAP_MARGIN) };
  });
  const onScreen = (screen: number, p: Vec2) => distance(p, reach[screen]!.middle) <= reach[screen]!.radius;

  const boltBetween = (a: number, b: number, start: number, random: () => number, device: number | null): Bolt => ({
    start,
    from: pointIn(screens[a]!, random),
    to: pointIn(screens[b]!, random),
    screens: [a, b],
    seed: Math.floor(random() * 2 ** 31),
    device,
  });

  const slotBolts = (k: number): Bolt[] => {
    const random = seededRandom(mix(seed, k));
    if (random() >= CHANCE) return [];
    const start = k * SLOT + random() * SLOT;
    // Con una sola pantalla el rayo cruza la misma.
    const [a, b] = single ? [0, 0] : pairs[Math.floor(random() * pairs.length)]!;
    return [random() < 0.5 ? boltBetween(a, b, start, random, null) : boltBetween(b, a, start, random, null)];
  };

  /** Toques que lanzan un rayo: el primero de cada pantalla en su tramo, hasta llenar el tramo. */
  const launching = (taps: SceneTap[]) => {
    const accepted: SceneTap[] = [];
    const perSlot = new Map<number, Set<number>>();
    for (const tap of [...taps].sort((a, b) => a.at - b.at || a.device - b.device)) {
      if (owners.indexOf(tap.device) < 0) continue;
      const slot = Math.floor(tap.at / TAP_SLOT);
      const devices = perSlot.get(slot) ?? new Set<number>();
      perSlot.set(slot, devices);
      if (devices.has(tap.device) || devices.size >= TAPS_PER_SLOT) continue;
      devices.add(tap.device);
      accepted.push(tap);
    }
    return accepted;
  };

  const tapBolt = (tap: SceneTap): Bolt => {
    const screen = owners.indexOf(tap.device);
    const random = seededRandom(mix(seed ^ 0x3c6ef372, Math.round(tap.at * 1000) * 64 + tap.device));
    const options = pairs.filter((pair) => pair.includes(screen)).map(([a, b]) => (a === screen ? b : a));
    const target = options.length ? options[Math.floor(random() * options.length)]! : screen;
    const bolt = boltBetween(screen, target, tap.at, random, tap.device);
    // El punto al azar se sortea igual, así el resto del rayo no depende de dónde se tocó.
    const touched = tap.gesture?.from;
    return touched && onScreen(screen, touched) ? { ...bolt, from: { x: touched.x, y: touched.y } } : bolt;
  };

  const storm = {
    pairs,
    /** Rayos que caen en (from, to]. */
    boltsBetween(from: number, to: number, taps: SceneTap[]): Bolt[] {
      if (to <= from) return [];
      const bolts: Bolt[] = [];
      for (let k = Math.max(0, Math.floor(from / SLOT)); k <= Math.floor(to / SLOT); k++) bolts.push(...slotBolts(k));
      // Se miran los toques del tramo entero del primero que podría entrar: la decisión depende de los anteriores del tramo.
      const earliest = Math.floor(from / TAP_SLOT) * TAP_SLOT;
      for (const tap of launching(taps.filter((tap) => tap.at >= earliest && tap.at <= to))) bolts.push(tapBolt(tap));
      return bolts.filter((bolt) => bolt.start > from && bolt.start <= to);
    },
    /** Si un toque de `device` en `at` lanzaría un rayo con estos toques ya hechos (y si la sala lo aceptaría). */
    canLaunch(device: number, at: number, taps: SceneTap[]): boolean {
      if (taps.some((tap) => tap.device === device && tap.at > at - TAP_INTERVAL_MS / 1000)) return false;
      const candidate = { device, at };
      return launching([...taps.filter((tap) => tap.at < at), candidate]).includes(candidate);
    },
    /** Rayos que se ven en `t`. */
    boltsAt(t: number, taps: SceneTap[]): Bolt[] {
      return storm.boltsBetween(t - BOLT_LIFE, t, taps);
    },
  };
  return storm;
}

export type Storm = ReturnType<typeof buildStorm>;

/**
 * Forma del rayo: el tramo recto se parte a la mitad una y otra vez corriendo el medio hacia un costado, cada vez menos.
 * De algunos puntos salen ramas más cortas. Siempre la misma para el mismo rayo.
 */
export function boltShape(bolt: Bolt): Vec2[][] {
  const random = seededRandom(bolt.seed);
  const jagged = (from: Vec2, to: Vec2, roughness: number, depth: number): Vec2[] => {
    let points = [from, to];
    let offset = distance(from, to) * roughness;
    for (let level = 0; level < depth; level++) {
      const next: Vec2[] = [points[0]!];
      for (let i = 0; i + 1 < points.length; i++) {
        const [a, b] = [points[i]!, points[i + 1]!];
        const length = distance(a, b) || 1;
        const shift = (random() * 2 - 1) * offset;
        next.push({ x: (a.x + b.x) / 2 - ((b.y - a.y) / length) * shift, y: (a.y + b.y) / 2 + ((b.x - a.x) / length) * shift }, b);
      }
      points = next;
      offset /= 2;
    }
    return points;
  };
  const main = jagged(bolt.from, bolt.to, 0.22, DEPTH);
  const branches = Array.from({ length: BRANCHES }, () => {
    const at = main[Math.floor((0.2 + 0.6 * random()) * (main.length - 1))]!;
    const length = distance(bolt.from, bolt.to) * (0.15 + 0.2 * random());
    const angle = Math.atan2(bolt.to.y - bolt.from.y, bolt.to.x - bolt.from.x) + (random() < 0.5 ? -1 : 1) * (0.4 + 0.6 * random());
    return jagged(at, { x: at.x + Math.cos(angle) * length, y: at.y + Math.sin(angle) * length }, 0.3, DEPTH - 2);
  });
  return [main, ...branches];
}

/** Brillo del rayo `since` segundos después de caer: un golpe fuerte, dos parpadeos y se apaga. */
export function boltGlow(since: number): number {
  if (since < 0 || since >= BOLT_LIFE) return 0;
  const u = since / BOLT_LIFE;
  const flicker = since < 0.06 ? 1 : since < 0.12 ? 0.25 : since < 0.2 ? 0.9 : since < 0.26 ? 0.3 : 0.75;
  return flicker * (1 - u) ** 1.2;
}
