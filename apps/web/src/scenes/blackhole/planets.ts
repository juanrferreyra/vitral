import type { Vec2 } from '@vitral/shared/geometry';
import type { SceneTap } from '@vitral/shared/protocol';
import { HOLD_FULL, isLaunch, SETTLE_CAP, SETTLE_KNEE, settledDepth, stretchAt, toSheet, type Camera, type Dent } from './well';

/**
 * Física de los planetas. Todas las pantallas tienen que llegar al mismo planeta en el mismo lugar sin mandarse
 * posiciones, y una órbita cerca de un pozo es caótica: cualquier diferencia en el último decimal termina en un planeta
 * tragado en una pantalla y escapando en otra. Por eso se simula con paso fijo desde el lanzamiento y solo con sumas,
 * restas, productos, divisiones y raíces, que el estándar de punto flotante obliga a dar igual en todos los navegadores.
 */

/** Paso de la simulación, en segundos. */
export const STEP = 1 / 120;
/** Lo más que vive un planeta: después se apaga, así la sala puede olvidar su toque. */
export const PLANET_LIFE = 150;
/** El planeta sale con la velocidad que recorre la flecha, del punto apoyado al soltado, en este tiempo (s). */
export const AIM_TIME = 1.2;
/** Qué fracción de la flecha, desde donde se apoyó el dedo, se usa para medir hacia dónde y qué tan rápido sale. */
const AIM_PROBE = 0.1;
/** Lo más rápido que puede salir un planeta, en pantallas típicas (vistas sobre la malla) por segundo. */
export const MAX_LAUNCH = 1.5;
/** La estela: cada cuántos pasos deja una marca y cuántas guarda (unos 8 s de recorrido). */
export const TRAIL_EVERY = 15;
export const TRAIL_MARKS = 64;
/** Tamaño del planeta (en las mismas unidades que la masa de un toque): crece mientras se mantiene apretado. */
export const PLANET_SIZE = { least: 0.3, most: 0.7 };
/** Cuánto acelera la pendiente de la malla, relativo a la escala por segundo al cuadrado. */
export const PULL = 0.8;
/** Se lo traga un pozo cuando llega a esta fracción del fondo del pozo. */
export const CAPTURE = 0.3;

export interface Planet {
  device: number;
  born: number;
  /** Dónde arranca y con qué velocidad, en la malla. */
  start: Vec2;
  velocity: Vec2;
  size: number;
}

export type Ending = 'swallowed' | 'escaped' | 'faded';

/** Por dónde va un planeta: el paso, su lugar y velocidad, la pendiente que lo empuja y, si ya terminó, cómo y dónde. */
export interface Flight {
  step: number;
  at: Vec2;
  velocity: Vec2;
  pull: Vec2;
  /** Lo hundida que está la malla donde va, sin contar su propio hoyito. */
  depth: number;
  /**
   * Por dónde pasó: una marca cada TRAIL_EVERY pasos, las últimas TRAIL_MARKS, cada una con lo hundida que estaba la
   * malla ahí en ese momento. La estela queda donde pasó el planeta aunque después la malla cambie.
   */
  trail: Mark[];
  end: { kind: Ending; step: number; at: Vec2; depth: number } | null;
}

export interface Mark extends Vec2 {
  step: number;
  depth: number;
}

/** Parte de la malla de donde un planeta todavía puede volver; si sale, escapó. */
export interface Bounds {
  left: number;
  right: number;
  near: number;
  far: number;
}

export interface Sky {
  /** Pozos de la malla en cada instante: los mismos, en el mismo orden, que se dibujan. */
  dentsAt: (time: number) => Dent[];
  deepest: number;
  bounds: Bounds;
  /** Aceleración por unidad de pendiente. */
  pull: number;
}

export function planetSize(hold: number): number {
  return PLANET_SIZE.least + (PLANET_SIZE.most - PLANET_SIZE.least) * Math.min(Math.max(hold, 0) / HOLD_FULL, 1);
}

/**
 * Planeta que lanza un toque: sale de donde se apoyó el dedo, sobre la malla ya hundida, hacia donde se soltó. Null si
 * el toque deja una masa quieta o cae del otro lado del horizonte.
 */
export function launchOf(tap: SceneTap, scale: number, camera: Camera, sky: Sky): Planet | null {
  if (!tap.gesture || !isLaunch(tap.gesture, scale)) return null;
  const { from, to, hold } = tap.gesture;
  // La flecha se mide en su primer tramo: hacia el horizonte la malla se estira tanto que, entera, daría cualquier cosa.
  // Si aun ese tramo pasa el horizonte, se acorta hasta que caiga en la malla: la dirección es la misma.
  const flatFrom = toSheet(camera, from, 0);
  if (!flatFrom) return null;
  let probed = AIM_PROBE;
  let flatProbe = toSheet(camera, { x: from.x + (to.x - from.x) * probed, y: from.y + (to.y - from.y) * probed }, 0);
  for (let tries = 0; !flatProbe && tries < 30; tries++) {
    probed /= 2;
    flatProbe = toSheet(camera, { x: from.x + (to.x - from.x) * probed, y: from.y + (to.y - from.y) * probed }, 0);
  }
  if (!flatProbe) return null;
  const sunk = slopeAt(sky.dentsAt(tap.at), flatFrom, sky.deepest).depth;
  const start = toSheet(camera, from, sunk) ?? flatFrom;
  const velocity = { x: (flatProbe.x - flatFrom.x) / (probed * AIM_TIME), y: (flatProbe.y - flatFrom.y) / (probed * AIM_TIME) };
  const fastest = MAX_LAUNCH * scale * stretchAt(camera, from);
  const speed2 = velocity.x * velocity.x + velocity.y * velocity.y;
  if (speed2 > fastest * fastest) {
    const slower = fastest / Math.sqrt(speed2);
    velocity.x *= slower;
    velocity.y *= slower;
  }
  return { device: tap.device, born: tap.at, start, velocity, size: planetSize(hold) };
}

/**
 * Hondura de la malla en `p`, ya frenada como se dibuja, y su pendiente: hacia dónde se hunde más. Es el gradiente
 * exacta de `depthOf` sumada y pasada por `settledDepth`, la misma que usa el shader para iluminar.
 */
export function slopeAt(dents: Dent[], p: Vec2, deepest: number): { depth: number; x: number; y: number } {
  let [depth, x, y] = [0, 0, 0];
  for (const dent of dents) {
    const dx = p.x - dent.center.x;
    const dy = p.y - dent.center.y;
    const r2 = dx * dx + dy * dy;
    const reach2 = dent.reach * dent.reach;
    if (r2 >= reach2) continue;
    const fade = 1 - r2 / reach2;
    const soft = r2 + dent.core * dent.core;
    const root = Math.sqrt(soft);
    const strength = dent.depth * dent.core;
    depth += (strength * fade * fade) / root;
    const perR2 = strength * ((-2 * fade) / (reach2 * root) - (fade * fade) / (2 * root * soft));
    x += 2 * dx * perR2;
    y += 2 * dy * perR2;
  }
  const knee = SETTLE_KNEE * deepest;
  if (depth > knee) {
    const over = 1 + (depth - knee) / (SETTLE_CAP * deepest - knee);
    const flatten = 1 / (over * over);
    x *= flatten;
    y *= flatten;
  }
  // Apunta hacia donde la hondura crece: el planeta acelera para ese lado, cuesta abajo.
  return { depth: settledDepth(depth, deepest), x, y };
}

export function startFlight(planet: Planet, sky: Sky): Flight {
  const slope = slopeAt(sky.dentsAt(planet.born), planet.start, sky.deepest);
  return { step: 0, at: { ...planet.start }, velocity: { ...planet.velocity }, pull: { x: slope.x, y: slope.y }, depth: slope.depth, trail: [{ ...planet.start, step: 0, depth: slope.depth }], end: null };
}

/**
 * Avanza el vuelo hasta el último paso que no pasa de `until`, en el lugar: leapfrog (medio empujón, avance, medio
 * empujón), que conserva la energía y no deja que una órbita se deshaga sola por error numérico.
 */
export function fly(planet: Planet, sky: Sky, flight: Flight, until: number, most = Infinity): Flight {
  const last = Math.min(Math.floor((until - planet.born) / STEP), Math.round(PLANET_LIFE / STEP));
  const kick = (sky.pull * STEP) / 2;
  for (let budget = most; flight.step < last && !flight.end && budget > 0; budget--) {
    const half = { x: flight.velocity.x + flight.pull.x * kick, y: flight.velocity.y + flight.pull.y * kick };
    const at = { x: flight.at.x + half.x * STEP, y: flight.at.y + half.y * STEP };
    const step = flight.step + 1;
    const dents = sky.dentsAt(planet.born + step * STEP);
    const slope = slopeAt(dents, at, sky.deepest);
    flight.step = step;
    flight.at = at;
    flight.pull = { x: slope.x, y: slope.y };
    flight.depth = slope.depth;
    flight.velocity = { x: half.x + slope.x * kick, y: half.y + slope.y * kick };
    if (step % TRAIL_EVERY === 0) {
      flight.trail.push({ x: at.x, y: at.y, step, depth: slope.depth });
      if (flight.trail.length > TRAIL_MARKS) flight.trail.shift();
    }
    const swallowed = dents.some((dent) => {
      const [dx, dy] = [at.x - dent.center.x, at.y - dent.center.y];
      return dx * dx + dy * dy < CAPTURE * CAPTURE * dent.core * dent.core;
    });
    const { left, right, near, far } = sky.bounds;
    const escaped = !(at.x >= left && at.x <= right && at.y >= near && at.y <= far);
    const kind: Ending | null = swallowed ? 'swallowed' : escaped ? 'escaped' : step >= Math.round(PLANET_LIFE / STEP) ? 'faded' : null;
    if (kind) flight.end = { kind, step, at, depth: slope.depth };
  }
  return flight;
}

/** Colores de un planeta (el de fondo y el de sus manchas) y dibujos posibles: franjas, manchas o remolinos. */
export const PALETTE: readonly (readonly [string, string])[] = [
  ['#e8a55a', '#9c5a2a'],
  ['#6fb7e8', '#e8f4ff'],
  ['#d0604a', '#6e2a20'],
  ['#7fcf8a', '#2f7d5a'],
  ['#b48be8', '#573a96'],
  ['#ecd27a', '#a8843a'],
  ['#58d6c9', '#1d6f7a'],
  ['#f08fb5', '#94395f'],
];
export const PATTERNS = 3;
export type Look = { base: string; accent: string; pattern: number; tilt: number };

/**
 * Cómo se ve un planeta. Sale de dónde se apoyó el dedo, que se sabe desde antes de soltarlo y llega igual a todas
 * las pantallas: así el que crece bajo el dedo ya es el que va a salir, y todas lo dibujan igual.
 */
export function lookOf(from: Vec2): Look {
  const words = new Uint32Array(new Float64Array([from.x, from.y]).buffer);
  let hash = 0x811c9dc5;
  for (const word of words) hash = Math.imul(hash ^ word, 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = (hash ^ (hash >>> 12)) >>> 0;
  const [base, accent] = PALETTE[hash % PALETTE.length]!;
  return { base, accent, pattern: 1 + ((hash >>> 8) % PATTERNS), tilt: ((hash >>> 16) % 1024) / 1024 };
}
