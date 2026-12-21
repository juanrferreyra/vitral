import type { Vec2 } from '@vitral/shared/geometry';
import type { SoundEvent, SoundKind } from '../../audio/cues';

/** Plataforma de una pantalla: el personaje entra por `entry` y sale por `exit`. */
export interface Platform {
  entry: Vec2;
  exit: Vec2;
}

export type JumpStyle = 'hop' | 'long' | 'spring';

export type Segment =
  | { kind: 'run'; start: number; duration: number; from: Vec2; to: Vec2 }
  | { kind: 'crouch'; start: number; duration: number; at: Vec2; spring: number | null }
  | { kind: 'jump'; start: number; duration: number; from: Vec2; to: Vec2; rise: number; style: JumpStyle; spring: number | null }
  | { kind: 'land'; start: number; duration: number; at: Vec2 }
  | { kind: 'celebrate'; start: number; duration: number; at: Vec2 };

/** Omit distributivo: cada variante de la unión pierde `start` por separado. */
type Unstarted<T> = T extends unknown ? Omit<T, 'start'> : never;

export interface HopperScript {
  platforms: Platform[];
  springs: Vec2[];
  /** Meta con bandera (solo en caminos abiertos). */
  goal: Vec2 | null;
  segments: Segment[];
  /** Duración de una vuelta completa: el guion se repite. */
  period: number;
  /** Alto del personaje en el lienzo. */
  size: number;
  gravity: number;
  /** Hacia dónde mira y cuánto se inclina el personaje en cada segmento (precalculado: se consulta en cada frame). */
  facings: (1 | -1)[];
  tilts: number[];
}

/** Los resortes están hundidos en el piso, como una cama elástica: la tapa baja esto (× tamaño) a fondo. */
export const SPRING_DEPTH = 0.3;
/** Medio ancho de la cama elástica (× tamaño). */
export const SPRING_HALF_WIDTH = 0.36;

export interface Pose {
  /** Punto de apoyo de los pies. */
  position: Vec2;
  /** 1 mira a la derecha, -1 a la izquierda. */
  facing: 1 | -1;
  /** Inclinación del cuerpo (radianes, sentido horario en el lienzo). */
  tilt: number;
  /** < 1 aplastado, > 1 estirado. */
  squash: number;
  /** Fase de las piernas al correr (radianes). */
  stride: number;
  airborne: boolean;
  /** Voltereta: giro alrededor del centro del cuerpo, aparte de la inclinación (que pivota en los pies). */
  spin: number;
}

const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: Vec2, b: Vec2, u: number): Vec2 => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });

function centroid(quad: Vec2[]): Vec2 {
  return { x: quad.reduce((s, p) => s + p.x, 0) / quad.length, y: quad.reduce((s, p) => s + p.y, 0) / quad.length };
}

/**
 * El piso de cada pantalla es su borde "de abajo" visto desde el director (el que más apunta hacia +y del lienzo),
 * metido hacia adentro para que el personaje se vea entero. Si la pantalla está rotada, el piso queda en rampa.
 */
export function platformEdge(quad: Vec2[]): [Vec2, Vec2] {
  const c = centroid(quad);
  let best: [Vec2, Vec2] = [quad[3]!, quad[2]!];
  let bestScore = -Infinity;
  for (let i = 0; i < quad.length; i++) {
    const p = quad[i]!;
    const q = quad[(i + 1) % quad.length]!;
    const mid = lerp(p, q, 0.5);
    const score = (mid.y - c.y) / (distance(mid, c) || 1);
    if (score > bestScore) {
      bestScore = score;
      best = [p, q];
    }
  }
  const inset = (p: Vec2) => lerp(p, c, 0.3);
  return [inset(best[0]), inset(best[1])];
}

/** Orienta cada piso según el recorrido: se entra por la punta más cercana a la pantalla anterior. */
function orientPlatforms(edges: [Vec2, Vec2][]): Platform[] {
  const platforms: Platform[] = [];
  edges.forEach(([p, q], i) => {
    if (i === 0) {
      const next = edges[1];
      if (!next) return platforms.push({ entry: p, exit: q });
      const target = lerp(next[0], next[1], 0.5);
      return platforms.push(distance(p, target) < distance(q, target) ? { entry: q, exit: p } : { entry: p, exit: q });
    }
    const previous = platforms[i - 1]!.exit;
    platforms.push(distance(p, previous) <= distance(q, previous) ? { entry: p, exit: q } : { entry: q, exit: p });
  });
  return platforms;
}

export interface ScriptOptions {
  /** Contornos de las pantallas en el orden del recorrido. */
  screens: Vec2[][];
  closed: boolean;
  /** Tamaño típico de una pantalla en el lienzo. */
  scale: number;
}

export function buildScript({ screens, closed, scale }: ScriptOptions): HopperScript {
  const size = scale * 0.22;
  const gravity = scale * 7;
  const runSpeed = scale * 0.75;
  const platforms = orientPlatforms(screens.map(platformEdge));
  const segments: Segment[] = [];
  const springs: Vec2[] = [];
  let clock = 0;
  const push = (segment: Unstarted<Segment>) => {
    segments.push({ ...segment, start: clock } as Segment);
    clock += segment.duration;
  };
  const run = (from: Vec2, to: Vec2) => push({ kind: 'run', duration: Math.max(0.15, distance(from, to) / runSpeed), from, to });

  const styleFor = (from: Vec2, to: Vec2): JumpStyle => {
    // Una caída larga no necesita resorte: lo que cuenta es el avance horizontal y cuánto hay que subir.
    const span = Math.abs(to.x - from.x) / scale;
    const climb = (from.y - to.y) / scale;
    return climb > 0.7 || span > 2.2 ? 'spring' : span > 0.7 ? 'long' : 'hop';
  };

  /** Punto a esta fracción del piso contando desde la salida, sin pasar de `max` del largo. */
  const fromExit = (platform: Platform, length: number, max: number) =>
    lerp(platform.exit, platform.entry, Math.min(max, length / (distance(platform.entry, platform.exit) || 1)));

  const jump = (from: Vec2, to: Vec2, style: JumpStyle) => {
    const apex = { hop: 0.22, long: 0.4, spring: Math.max(0.9, (Math.abs(to.x - from.x) / scale) * 0.35) }[style] * scale;
    const spring = style === 'spring' ? springs.push(from) - 1 : null;
    push({ kind: 'crouch', duration: style === 'spring' ? 0.45 : style === 'long' ? 0.14 : 0.06, at: from, spring });
    if (spring !== null) from = { x: from.x, y: from.y + SPRING_DEPTH * size };
    // Sube `rise` por encima del más alto de los dos extremos (y crece hacia abajo en el lienzo).
    const rise = from.y - (Math.min(from.y, to.y) - apex);
    const fall = to.y - (Math.min(from.y, to.y) - apex);
    const duration = Math.sqrt((2 * rise) / gravity) + Math.sqrt((2 * fall) / gravity);
    push({ kind: 'jump', duration, from, to, rise, style, spring });
    push({ kind: 'land', duration: style === 'hop' ? 0.12 : 0.2, at: to });
  };

  const openEnd = !(closed && platforms.length > 1);
  let goal: Vec2 | null = null;

  platforms.forEach((platform, i) => {
    const isLast = i === platforms.length - 1;
    const target = (platforms[i + 1] ?? platforms[0]!).entry;
    // En un camino abierto, la vuelta al principio es siempre un súper salto que atraviesa todo por el aire.
    const style = isLast && openEnd ? 'spring' : styleFor(platform.exit, target);
    // El resorte entra entero en el piso: se despega un poco antes de la punta.
    const takeoff = style === 'spring' ? fromExit(platform, SPRING_HALF_WIDTH * size, 0.4) : platform.exit;
    if (isLast && openEnd) {
      // La bandera queda antes del resorte de la vuelta.
      goal = fromExit(platform, (SPRING_HALF_WIDTH + 0.9) * size, 0.75);
      run(platform.entry, goal);
      push({ kind: 'celebrate', duration: 1.4, at: goal });
      run(goal, takeoff);
    } else {
      run(platform.entry, takeoff);
    }
    jump(takeoff, target, style);
  });

  return { platforms, springs, goal, segments, period: clock, size, gravity, ...orientation(segments) };
}

const facingOf = (from: Vec2, to: Vec2): 1 | -1 => (to.x >= from.x ? 1 : -1);

/** Inclinación del piso al correr: a medias, queda más simpático que pegado perpendicular. Igual en ambos sentidos. */
function runTilt(from: Vec2, to: Vec2): number {
  const slope = Math.atan2(to.y - from.y, to.x - from.x);
  return (facingOf(from, to) === 1 ? slope : slope - Math.PI * Math.sign(slope || 1)) * 0.5;
}

/**
 * Agacharse y aterrizar heredan la inclinación de la carrera vecina; en el aire se interpola entre una y otra:
 * en una rampa el cuerpo no se endereza de golpe.
 */
function orientation(segments: Segment[]): { facings: (1 | -1)[]; tilts: number[] } {
  const n = segments.length;
  const nearestMove = (i: number, step: 1 | -1) => {
    for (let k = 1; k <= n; k++) {
      const s = segments[(((i + step * k) % n) + n) % n]!;
      if (s.kind === 'run' || s.kind === 'jump') return s;
    }
    return null;
  };
  const nearestRunTilt = (i: number, step: 1 | -1) => {
    for (let k = 1; k <= n; k++) {
      const s = segments[(((i + step * k) % n) + n) % n]!;
      if (s.kind === 'run') return runTilt(s.from, s.to);
      if (s.kind === 'jump') return 0;
    }
    return 0;
  };
  const facings = segments.map((s, i): 1 | -1 => {
    if (s.kind === 'run' || s.kind === 'jump') return facingOf(s.from, s.to);
    const next = nearestMove(i, 1);
    return next ? facingOf(next.from, next.to) : 1;
  });
  const tilts = segments.map((s, i) => {
    if (s.kind === 'run') return runTilt(s.from, s.to);
    if (s.kind === 'crouch') return nearestRunTilt(i, -1);
    if (s.kind === 'land') return nearestRunTilt(i, 1);
    // Festeja sobre el mismo piso que viene recorriendo.
    if (s.kind === 'celebrate') return nearestRunTilt(i, -1);
    return 0;
  });
  return { facings, tilts };
}

function segmentAt(script: HopperScript, t: number): { segment: Segment; index: number; u: number; local: number } {
  const time = ((t % script.period) + script.period) % script.period;
  let low = 0;
  let high = script.segments.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (script.segments[mid]!.start <= time) low = mid;
    else high = mid - 1;
  }
  const segment = script.segments[low]!;
  const local = time - segment.start;
  return { segment, index: low, local, u: Math.min(1, local / segment.duration) };
}

export function poseAt(script: HopperScript, t: number): Pose {
  const { segment, index, u, local } = segmentAt(script, t);
  const facing = script.facings[index]!;
  const tilt = script.tilts[index]!;
  switch (segment.kind) {
    case 'run': {
      const travelled = distance(segment.from, segment.to) * u;
      return {
        position: lerp(segment.from, segment.to, u),
        facing,
        tilt,
        squash: 1 + Math.sin((travelled / script.size) * 2 * Math.PI) * 0.04,
        stride: (travelled / script.size) * Math.PI * 1.6,
        airborne: false,
        spin: 0,
      };
    }
    case 'crouch': {
      // Sobre un resorte, la tapa (y el personaje) se hunden a medida que se comprime.
      const sink = segment.spring === null ? 0 : u * SPRING_DEPTH * script.size;
      return {
        position: { x: segment.at.x, y: segment.at.y + sink },
        facing,
        tilt,
        squash: 1 - 0.3 * Math.sin((Math.PI / 2) * u),
        stride: 0,
        airborne: false,
        spin: 0,
      };
    }
    case 'jump': {
      const vy = Math.sqrt(2 * script.gravity * segment.rise);
      const n = script.tilts.length;
      const before = script.tilts[(index - 1 + n) % n]!;
      const after = script.tilts[(index + 1) % n]!;
      const spin = segment.style === 'spring' ? u * Math.PI * 2 * facing : 0;
      return {
        position: {
          x: segment.from.x + (segment.to.x - segment.from.x) * u,
          y: segment.from.y - vy * local + (script.gravity * local * local) / 2,
        },
        facing,
        tilt: before + (after - before) * u,
        squash: 1 + 0.18 * Math.sin(Math.PI * Math.min(1, u * 3)) * (1 - u),
        stride: Math.PI / 2,
        airborne: true,
        spin,
      };
    }
    case 'land':
      return { position: segment.at, facing, tilt, squash: 1 - 0.35 * Math.sin(Math.PI * u), stride: 0, airborne: false, spin: 0 };
    case 'celebrate': {
      const hop = Math.abs(Math.sin(u * Math.PI * 3));
      return {
        position: { x: segment.at.x, y: segment.at.y - hop * script.size * 0.5 },
        facing: Math.floor(u * 6) % 2 === 0 ? 1 : -1,
        tilt,
        squash: 1 + hop * 0.1,
        stride: 0,
        airborne: hop > 0.05,
        spin: 0,
      };
    }
  }
}

/** Cuánto está comprimido cada resorte (0 = suelto, 1 = a fondo, negativo = rebote al soltarse). */
export function springCompression(script: HopperScript, t: number, spring: number): number {
  const { segment, u, local } = segmentAt(script, t);
  if (segment.kind === 'crouch' && segment.spring === spring) return u;
  if (segment.kind === 'jump' && segment.spring === spring && local < 0.5) return -Math.sin(local * 18) * Math.exp(-local * 7) * 0.6;
  return 0;
}

/** Último aterrizaje y cuánto pasó desde entonces (para la polvareda): se busca hacia atrás hasta el último salto. */
export function lastLanding(script: HopperScript, t: number): { at: Vec2; since: number } | null {
  const { index, local } = segmentAt(script, t);
  const n = script.segments.length;
  let since = local;
  for (let k = 0; k < n; k++) {
    const segment = script.segments[(index - k + n) % n]!;
    if (k > 0) since += segment.duration;
    // `since` se mide desde el comienzo del aterrizaje, así que incluye su propia duración.
    if (segment.kind === 'land') return { at: segment.at, since };
    if (segment.kind === 'jump') return null;
  }
  return null;
}

const JUMP_SOUNDS: Record<JumpStyle, SoundKind> = { hop: 'hop', long: 'longJump', spring: 'spring' };

/** Sonidos de una vuelta del guion: cada salto según su tipo, cada aterrizaje y el festejo en la meta. */
export function scriptSounds(script: HopperScript): SoundEvent[] {
  return script.segments.flatMap((segment): SoundEvent[] => {
    switch (segment.kind) {
      case 'jump':
        return [{ kind: JUMP_SOUNDS[segment.style], time: segment.start, at: segment.from }];
      case 'land':
        return [{ kind: 'land', time: segment.start, at: segment.at }];
      case 'celebrate':
        return [{ kind: 'goal', time: segment.start, at: segment.at }];
      default:
        return [];
    }
  });
}

/** Hacia dónde flamea la bandera: hacia donde venía corriendo. */
export function goalFacing(script: HopperScript): 1 | -1 {
  const last = script.platforms[script.platforms.length - 1]!;
  return facingOf(last.entry, last.exit);
}
