import { insideQuad, type SampledPath, type Vec2 } from '@vitral/shared/geometry';
import { TAP_INTERVAL_MS, type SceneTap } from '@vitral/shared/protocol';

/** Cuánto dura un efecto y cuánto avanza una ola por segundo (en escalas). */
export const PULSE_LIFE = 4;
const PULSE_SPEED = 1.4;
/**
 * En cada tramo de PULSE_LIFE segundos entran PER_SLOT efectos, los primeros; los demás no salen. Así nunca hay más de
 * MAX_PULSES a la vez y ninguno se corta en el medio, y cada tramo se decide solo con sus toques.
 */
const PER_SLOT = 4;
export const MAX_PULSES = 2 * PER_SLOT;

/**
 * Lo que puede hacer un toque. Los cinco primeros se van turnando con cada toque corto; mantener apretado junta luz y
 * la suelta en un estallido, y arrastrar lanza una corriente hacia donde se arrastró.
 */
export const EFFECTS = ['wave', 'ring', 'shoal', 'swirl', 'flash', 'burst', 'current'] as const;
export type EffectKind = (typeof EFFECTS)[number];
const TAP_EFFECTS = 5;
/** Desde cuánto apretado (s) es un toque largo, cuánto hace falta para el estallido más grande, y desde cuánto arrastre (en escalas). */
export const HOLD_FROM = 0.4;
const HOLD_FULL = 2;
export const DRAG_FROM = 0.2;
const DRAG_FULL = 1.2;
/** Lo que se corre el tono del color de la pantalla de un toque al siguiente (vueltas de la rueda de color). */
const HUE_STEP = 0.045;
/** Cuánto se abre por segundo el anillo de un toque (en escalas) y qué grosor tiene. */
export const RING_SPEED = 1.1;
export const RING_WIDTH = 0.12;

export interface Pulse {
  /** Dónde arranca, como fracción del camino (0..1), y en el lienzo. */
  origin: number;
  at: Vec2;
  start: number;
  device: number;
  kind: EffectKind;
  /** De 0 a 1: cuánto se mantuvo apretado o cuán largo fue el arrastre. Los toques cortos valen 0. */
  power: number;
  /** Hacia dónde va lo que avanza para un solo lado: 1 río abajo, −1 río arriba. */
  direction: number;
  /** Cuánto se corre el tono respecto del color de la pantalla. */
  hue: number;
}

/** Lo que hace falta saber del río para ubicar un toque. */
export interface River {
  path: SampledPath;
  screens: Vec2[][];
  owners: number[];
  origins: number[];
  scale: number;
}

const centerOf = (quad: Vec2[]): Vec2 => ({ x: quad.reduce((sum, p) => sum + p.x, 0) / quad.length, y: quad.reduce((sum, p) => sum + p.y, 0) / quad.length });

/** Muestra del camino más cercana a un punto. */
function nearest(path: SampledPath, to: Vec2): number {
  let best = 0;
  let closest = Infinity;
  path.points.forEach((p, i) => {
    const distance = (p.x - to.x) * (p.x - to.x) + (p.y - to.y) * (p.y - to.y);
    if (distance < closest) [best, closest] = [i, distance];
  });
  return best;
}

const fractionOf = (path: SampledPath, sample: number) => sample / Math.max(1, path.closed ? path.points.length : path.points.length - 1);

/** Fracción del camino más cercana al centro de cada pantalla: de ahí sale el efecto de un toque sin punto. */
export function originsFor(path: SampledPath, screens: Vec2[][]): number[] {
  return screens.map((quad) => fractionOf(path, nearest(path, centerOf(quad))));
}

/** Cuánto avanza una ola por segundo, como fracción del camino. */
export const pulseSpeed = (scale: number, length: number) => (PULSE_SPEED * scale) / Math.max(length, 1e-9);

/** Toques de dueños que lanzan un efecto: los primeros PER_SLOT de cada tramo. */
function launching(taps: SceneTap[], owners: number[]): SceneTap[] {
  const perSlot = new Map<number, number>();
  return [...taps]
    .filter((tap) => owners.includes(tap.device))
    .sort((a, b) => a.at - b.at || a.device - b.device)
    .filter((tap) => {
      const slot = Math.floor(tap.at / PULSE_LIFE);
      const count = perSlot.get(slot) ?? 0;
      perSlot.set(slot, count + 1);
      return count < PER_SLOT;
    });
}

/**
 * El efecto de un toque. Sale de donde se tocó si fue en la pantalla de quien tocó (si no, de su centro), y qué hace
 * depende del gesto y del momento: como quien entra tarde no recibe los toques viejos, no puede depender de cuántos hubo.
 */
export function pulseOf(tap: SceneTap, river: River): Pulse {
  const screen = river.owners.indexOf(tap.device);
  const quad = river.screens[screen]!;
  const touched = tap.gesture && insideQuad(quad, tap.gesture.from) ? tap.gesture.from : null;
  const sample = touched ? nearest(river.path, touched) : -1;
  const origin = touched ? fractionOf(river.path, sample) : river.origins[screen]!;
  const hue = ((((Math.floor(tap.at * 7) + tap.device) % 5) + 5) % 5 - 2) * HUE_STEP;
  const base = { origin, at: touched ?? centerOf(quad), start: tap.at, device: tap.device, hue };
  const dragged = tap.gesture ? { x: tap.gesture.to.x - tap.gesture.from.x, y: tap.gesture.to.y - tap.gesture.from.y } : { x: 0, y: 0 };
  const length = Math.sqrt(dragged.x * dragged.x + dragged.y * dragged.y);
  if (touched && river.scale > 0 && length >= DRAG_FROM * river.scale) {
    // Río abajo o río arriba, según para qué lado del camino apunta el arrastre.
    const count = river.path.points.length;
    const [before, after] = [river.path.points[river.path.closed ? (sample + count - 1) % count : Math.max(0, sample - 1)]!, river.path.points[river.path.closed ? (sample + 1) % count : Math.min(count - 1, sample + 1)]!];
    const downstream = dragged.x * (after.x - before.x) + dragged.y * (after.y - before.y) >= 0;
    return { ...base, kind: 'current', power: Math.min(1, length / (DRAG_FULL * river.scale)), direction: downstream ? 1 : -1 };
  }
  if (tap.gesture && tap.gesture.hold >= HOLD_FROM) {
    return { ...base, kind: 'burst', power: 0.3 + 0.7 * Math.min(1, (tap.gesture.hold - HOLD_FROM) / (HOLD_FULL - HOLD_FROM)), direction: 1 };
  }
  // Con un segundo o más entre toques, el siguiente casi nunca repite el efecto del anterior.
  const turn = (((Math.floor(tap.at) + 2 * tap.device) % TAP_EFFECTS) + TAP_EFFECTS) % TAP_EFFECTS;
  return { ...base, kind: EFFECTS[turn]!, power: 0, direction: 1 };
}

/** Efectos que se ven en `t`. Se miran los toques desde el principio del tramo del más viejo que puede verse. */
export function pulsesAt(t: number, taps: SceneTap[], river: River): Pulse[] {
  const earliest = Math.floor((t - PULSE_LIFE) / PULSE_LIFE) * PULSE_LIFE;
  return launching(taps.filter((tap) => tap.at >= earliest && tap.at <= t), river.owners)
    .filter((tap) => t < tap.at + PULSE_LIFE)
    .map((tap) => pulseOf(tap, river));
}

/** Si un toque de `device` en `at` lanzaría un efecto (y si la sala lo aceptaría: espera un segundo entre toques). */
export function canPulse(device: number, at: number, taps: SceneTap[], owners: number[]): boolean {
  const earlier = taps.filter((tap) => tap.at <= at);
  if (earlier.some((tap) => tap.device === device && tap.at > at - TAP_INTERVAL_MS / 1000)) return false;
  const candidate = { device, at };
  return launching([...earlier.filter((tap) => tap.at >= Math.floor(at / PULSE_LIFE) * PULSE_LIFE), candidate], owners).includes(candidate);
}

/**
 * Brillo de un efecto en el punto `u` del camino. El shader hace la misma cuenta. El anillo no sigue el camino sino
 * que se abre en el lienzo: su brillo es ringGlow.
 */
export function pulseGlow(pulse: Pulse, u: number, t: number, speed: number, width: number, closed: boolean): number {
  const age = t - pulse.start;
  if (age < 0 || age >= PULSE_LIFE || pulse.kind === 'ring') return 0;
  const along = closed ? ((((u - pulse.origin + 0.5) % 1) + 1) % 1) - 0.5 : u - pulse.origin;
  const [apart, fade, reach] = [Math.abs(along), 1 - age / PULSE_LIFE, speed * age];
  const bell = (front: number) => Math.exp(-front * front);
  /** Un frente que avanza para un solo lado y deja una estela que se apaga detrás, sin pasar para atrás de donde salió. */
  const comet = (ahead: number, front: number, tail: number) => Math.min(1, Math.max(0, ahead / width + 1)) * (front > 0 ? bell(front) : Math.exp(front * tail));
  switch (pulse.kind) {
    case 'wave':
      return bell((apart - reach) / width) * fade;
    case 'flash':
      return 1.5 * bell((apart - 3.5 * reach) / (0.5 * width)) * fade;
    case 'shoal':
      return comet(along, (along - 1.6 * reach) / width, 0.6) * fade;
    case 'swirl':
      return 0.6 * bell(apart / (1.5 * width)) * fade;
    case 'burst':
      return (1 + pulse.power) * bell((apart - reach) / (width * (1 + 1.5 * pulse.power))) * fade;
    case 'current':
      return comet(along * pulse.direction, (along * pulse.direction - (0.8 + 1.6 * pulse.power) * reach) / (2 * width), 0.4) * fade;
  }
}

/** Brillo del anillo de un toque en un punto del lienzo: un círculo que se abre desde donde se tocó. */
export function ringGlow(pulse: Pulse, p: Vec2, t: number, scale: number): number {
  const age = t - pulse.start;
  if (age < 0 || age >= PULSE_LIFE || pulse.kind !== 'ring') return 0;
  const away = Math.sqrt((p.x - pulse.at.x) * (p.x - pulse.at.x) + (p.y - pulse.at.y) * (p.y - pulse.at.y));
  const front = (away - RING_SPEED * scale * age) / (RING_WIDTH * scale);
  return Math.exp(-front * front) * (1 - age / PULSE_LIFE);
}
