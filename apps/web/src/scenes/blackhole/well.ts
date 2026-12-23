import type { Vec2 } from '@vitral/shared/geometry';

/** Tamaños del agujero relativos a la escala de las pantallas. */
export const HORIZON = 0.1;
/** Cuánto tira de la malla: a esta distancia (en radios) la malla ya corrida es del orden del radio. */
export const PULL = 0.35;
/** Cuánto retuerce la malla cerca del horizonte (radianes en el horizonte). */
export const SWIRL = 1.2;
/** Hasta dónde llega el disco de acreción, en radios de horizonte. */
export const DISC_EDGE = 4.2;

export interface Hole {
  center: Vec2;
  horizon: number;
  pull: number;
}

const centerOf = (quad: Vec2[]): Vec2 => ({ x: quad.reduce((s, p) => s + p.x, 0) / quad.length, y: quad.reduce((s, p) => s + p.y, 0) / quad.length });

/**
 * El agujero queda quieto en el medio de la pantalla más cercana al centro del armado: siempre se ve entero en una
 * pantalla, y la malla se deforma alrededor, también en las vecinas.
 */
export function placeHole(screens: Vec2[][], scale: number): Hole {
  const centers = screens.map(centerOf);
  const xs = centers.map((c) => c.x);
  const ys = centers.map((c) => c.y);
  const middle = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const chosen = centers.reduce((best, c, i) => (Math.hypot(c.x - middle.x, c.y - middle.y) < Math.hypot(centers[best]!.x - middle.x, centers[best]!.y - middle.y) ? i : best), 0);
  const quad = screens[chosen]!;
  const halfSide = Math.min(Math.max(...quad.map((p) => p.x)) - Math.min(...quad.map((p) => p.x)), Math.max(...quad.map((p) => p.y)) - Math.min(...quad.map((p) => p.y))) / 2;
  // En una pantalla angosta el agujero se achica para que el disco entre entero.
  const horizon = Math.min(HORIZON * scale, (0.95 * halfSide) / DISC_EDGE);
  return { center: centers[chosen]!, horizon, pull: (PULL / HORIZON) * horizon };
}

/**
 * Distancia en la malla que se ve a `distance` del centro, como en una lente gravitatoria: siempre crece (la malla
 * nunca se pliega), lejos casi no cambia y cerca del horizonte se estira sin límite, así las líneas se aprietan. Por
 * dentro del anillo de radio `pull` se ve, dada vuelta, la malla del otro lado del agujero.
 */
export function stretchOf(hole: Hole, distance: number): number {
  return distance - (hole.pull * hole.pull) / distance;
}

/** Punto de la malla (el espacio sin deformar) que se ve en `p`, estirado y girado. El shader hace la misma cuenta. */
export function gridPointAt(hole: Hole, p: Vec2): Vec2 {
  const dx = p.x - hole.center.x;
  const dy = p.y - hole.center.y;
  const distance = Math.max(Math.hypot(dx, dy), 1e-6);
  const stretched = stretchOf(hole, distance);
  const twist = (SWIRL * hole.horizon) / Math.max(distance, hole.horizon);
  const [c, s] = [Math.cos(twist), Math.sin(twist)];
  const [ux, uy] = [dx / distance, dy / distance];
  return { x: (ux * c - uy * s) * stretched, y: (ux * s + uy * c) * stretched };
}

/** Materia que cae: da vueltas cada vez más rápido mientras se acerca al horizonte, y ahí se apaga. */
export interface Infall {
  /** Distancia al centro (en radios de horizonte) y ángulo. */
  radius: number;
  angle: number;
  glow: number;
}

/** Cuánto tarda en caer cada pedazo desde el borde y cuántos caen a la vez. */
export const FALL_TIME = 7;
export const STREAMS = 48;

export function infallAt(stream: number, t: number): Infall {
  // Cada pedazo arranca en otro momento y desde otro lado, sin formar una fila.
  const hash = (k: number) => {
    const x = Math.sin(stream * 12.9898 + k * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const phase = hash(1);
  const u = (((t / FALL_TIME + phase) % 1) + 1) % 1;
  // Cae despacio al principio y se apura al final, como en una órbita que se cierra.
  const radius = 1 + 7 * (1 - u) ** 1.6;
  const angle = hash(2) * Math.PI * 2 + 6 * u + 14 * u ** 3;
  const glow = Math.min(1, u / 0.15) * Math.min(1, (radius - 1) / 0.4);
  return { radius, angle, glow };
}
