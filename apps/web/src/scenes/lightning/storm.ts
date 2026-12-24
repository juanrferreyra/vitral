import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_INTERVAL_MS, type SceneTap } from '@vitral/shared/protocol';
import { seededRandom } from '../random';

/** Cada tanto puede caer un rayo del programa. */
const SLOT = 0.7;
const CHANCE = 0.26;
/** Cuántos de esos caen de las nubes al suelo en vez de saltar entre pantallas. */
const STRIKES = 0.5;
/** Cuánto se ve un rayo: baja, destella, vuelve a descargar un par de veces y se apaga. */
export const BOLT_LIFE = 0.65;
/** Lo que tarda en bajar el trazo que abre el camino, antes del destello (s). */
export const LEADER = 0.07;
/** Relámpagos entre nubes, sin rayo: cada tanto uno ilumina un pedazo de cielo. Cuánto duran y cuántos puede haber. */
const SHEET_SLOT = 1.3;
const SHEET_CHANCE = 0.4;
export const SHEET_LIFE = 0.5;
export const MAX_SHEETS = Math.ceil(SHEET_LIFE / SHEET_SLOT + 1);
/** Rayos de toque: uno por pantalla en cada tramo y no más que TAPS_PER_SLOT entre todas. */
export const TAP_SLOT = 1.2;
export const TAPS_PER_SLOT = 8;
/** Lo más que puede haber a la vez: uno del programa por SLOT y TAPS_PER_SLOT de toques por tramo. */
export const MAX_BOLTS = Math.ceil(BOLT_LIFE / SLOT + 1) + TAPS_PER_SLOT * Math.ceil(BOLT_LIFE / TAP_SLOT + 1);
/** Vecinas de cada pantalla: las siguientes en el camino y las más cercanas. */
const NEAREST = 2;
/** Cuánto más allá del círculo que rodea su pantalla puede caer el punto tocado. */
const TAP_MARGIN = 0.05;
/** Cuántas veces se parte cada tramo del rayo a la mitad (2^n segmentos), cuántas ramas salen y cuántas ramitas de cada una. */
const DEPTH = 6;
const BRANCHES = 5;
const TWIGS = 2;
/** Puntos de un rayo: los del canal principal, sus ramas y sus ramitas. */
export const BOLT_POINTS = 2 ** DEPTH + 1 + BRANCHES * (2 ** (DEPTH - 2) + 1) + BRANCHES * TWIGS * (2 ** (DEPTH - 3) + 1);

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

/** Relámpago entre nubes: ilumina el cielo alrededor de `at` hasta `reach`, sin que se vea el rayo. */
export interface Sheet {
  start: number;
  at: Vec2;
  reach: number;
  seed: number;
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

/** Punto de una pantalla: `u` de izquierda a derecha y `v` de arriba a abajo, de 0 a 1. */
function pointAt(quad: Vec2[], u: number, v: number): Vec2 {
  const top = { x: quad[0]!.x + (quad[1]!.x - quad[0]!.x) * u, y: quad[0]!.y + (quad[1]!.y - quad[0]!.y) * u };
  const bottom = { x: quad[3]!.x + (quad[2]!.x - quad[3]!.x) * u, y: quad[3]!.y + (quad[2]!.y - quad[3]!.y) * u };
  return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
}

/** Punto al azar dentro de una pantalla, lejos de los bordes. */
const pointIn = (quad: Vec2[], random: () => number): Vec2 => pointAt(quad, 0.2 + 0.6 * random(), 0.2 + 0.6 * random());

/**
 * Tormenta: rayos que caen de arriba abajo de una pantalla o saltan entre pantallas vecinas, y relámpagos entre nubes.
 * El programa sale de la semilla (todas las pantallas arman el mismo); los toques de los dueños de las pantallas
 * suman rayos que salen del punto tocado hacia una vecina.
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
    // La mitad cae de las nubes al suelo, de arriba abajo de una pantalla; el resto salta entre pantallas vecinas.
    if (single || random() < STRIKES) {
      const screen = Math.floor(random() * screens.length);
      const [from, to] = [pointAt(screens[screen]!, 0.15 + 0.7 * random(), 0.03 + 0.07 * random()), pointAt(screens[screen]!, 0.15 + 0.7 * random(), 0.88 + 0.08 * random())];
      const upright = from.y <= to.y ? { from, to } : { from: to, to: from };
      return [{ start, ...upright, screens: [screen, screen], seed: Math.floor(random() * 2 ** 31), device: null }];
    }
    const [a, b] = pairs[Math.floor(random() * pairs.length)]!;
    const bolt = random() < 0.5 ? boltBetween(a, b, start, random, null) : boltBetween(b, a, start, random, null);
    // Cae de arriba hacia abajo: el canal es más grueso de donde sale.
    const flipped: Bolt = { ...bolt, from: bolt.to, to: bolt.from, screens: [bolt.screens[1], bolt.screens[0]] };
    return [bolt.from.y <= bolt.to.y ? bolt : flipped];
  };

  const sizes = screens.map((quad) => Math.max(...quad.map((p) => distance(p, centerOf(quad)))));
  const slotSheets = (k: number): Sheet[] => {
    const random = seededRandom(mix(seed ^ 0x1b873593, k));
    if (random() >= SHEET_CHANCE) return [];
    const screen = Math.floor(random() * screens.length);
    return [{ start: k * SHEET_SLOT + random() * SHEET_SLOT, at: pointIn(screens[screen]!, random), reach: sizes[screen]! * (0.5 + 0.6 * random()), seed: Math.floor(random() * 2 ** 31) }];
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
    /** El medio de cada pantalla. */
    centers: screens.map(centerOf),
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
    /** Relámpagos entre nubes que empiezan en (from, to]. */
    sheetsBetween(from: number, to: number): Sheet[] {
      if (to <= from) return [];
      const sheets: Sheet[] = [];
      for (let k = Math.max(0, Math.floor(from / SHEET_SLOT)); k <= Math.floor(to / SHEET_SLOT); k++) sheets.push(...slotSheets(k));
      return sheets.filter((sheet) => sheet.start > from && sheet.start <= to);
    },
    /** Rayos que se ven en `t`. */
    boltsAt(t: number, taps: SceneTap[]): Bolt[] {
      return storm.boltsBetween(t - BOLT_LIFE, t, taps);
    },
  };
  return storm;
}

export type Storm = ReturnType<typeof buildStorm>;

/** Un trazo del rayo: sus puntos, cuánto pesa (1 el canal principal, menos las ramas) y en qué punto del canal nace. */
export interface Stroke {
  points: Vec2[];
  weight: number;
  /** A qué altura del canal principal sale (0 donde nace el rayo, 1 donde cae): antes de que el trazo llegue ahí no se ve. */
  starts: number;
}

/**
 * Forma del rayo: el tramo recto se parte a la mitad una y otra vez corriendo el medio hacia un costado, cada vez menos.
 * Del canal salen ramas que siguen bajando abiertas hacia un lado, y de cada rama, ramitas. Siempre la misma para el
 * mismo rayo.
 */
export function boltShape(bolt: Bolt): Stroke[] {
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
      offset *= 0.55;
    }
    return points;
  };
  /** Un trazo que sale de un punto de otro, abierto hacia un costado de su rumbo. */
  const offshoot = (parent: Vec2[], at: number, length: number, depth: number): Vec2[] => {
    const k = Math.min(parent.length - 2, Math.floor(at * (parent.length - 1)));
    const [from, ahead] = [parent[k]!, parent[Math.min(parent.length - 1, k + 4)]!];
    const angle = Math.atan2(ahead.y - from.y, ahead.x - from.x) + (random() < 0.5 ? -1 : 1) * (0.35 + 0.5 * random());
    return jagged(from, { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length }, 0.2, depth);
  };
  const whole = distance(bolt.from, bolt.to);
  const main = jagged(bolt.from, bolt.to, 0.16, DEPTH);
  const strokes: Stroke[] = [{ points: main, weight: 1, starts: 0 }];
  for (let branch = 0; branch < BRANCHES; branch++) {
    const at = 0.12 + 0.68 * random();
    const points = offshoot(main, at, whole * (0.14 + 0.26 * random()), DEPTH - 2);
    strokes.push({ points, weight: 0.5, starts: at });
    for (let twig = 0; twig < TWIGS; twig++) strokes.push({ points: offshoot(points, 0.2 + 0.6 * random(), whole * (0.05 + 0.09 * random()), DEPTH - 3), weight: 0.26, starts: at });
  }
  return strokes;
}

/**
 * Brillo del canal principal `since` segundos después de caer: tenue mientras baja abriendo camino, un destello fuerte
 * cuando llega, dos descargas más por el mismo camino y un resplandor que se apaga.
 */
export function boltGlow(since: number): number {
  if (since < 0 || since >= BOLT_LIFE) return 0;
  if (since < LEADER) return 0.3;
  const after = since - LEADER;
  const strike = Math.exp(-after * 22);
  const again = (at: number, level: number) => (after >= at ? level * Math.exp(-(after - at) * 26) : 0);
  const ember = 0.16 * (1 - since / BOLT_LIFE);
  return Math.min(1, strike + again(0.14, 0.75) + again(0.27, 0.5) + ember);
}

/** Brillo de las ramas: se ven mientras baja y con el primer destello; las descargas siguientes van solo por el canal. */
export function branchGlow(since: number): number {
  if (since < 0 || since >= BOLT_LIFE) return 0;
  return since < LEADER ? 0.3 : 0.8 * Math.exp(-(since - LEADER) * 16);
}

/** Hasta dónde llegó el trazo que baja (0..1 del canal): después del destello se ve entero. */
export function boltReach(since: number): number {
  return Math.min(1, Math.max(0, since / LEADER));
}

/** Brillo de un relámpago entre nubes `since` segundos después de empezar: titila dos o tres veces, cada una distinto. */
export function sheetGlow(sheet: Sheet, since: number): number {
  if (since < 0 || since >= SHEET_LIFE) return 0;
  const random = seededRandom(sheet.seed);
  let glow = 0;
  for (let pulse = 0; pulse < 3; pulse++) {
    const [at, level] = [random() * SHEET_LIFE * 0.6, 0.35 + 0.65 * random()];
    if (since >= at) glow += level * Math.exp(-(since - at) * 18);
  }
  return Math.min(1, glow);
}
