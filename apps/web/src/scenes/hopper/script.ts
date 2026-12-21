import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import type { SoundEvent, SoundKind } from '../../audio/cues';
import { seededRandom } from '../random';

/** Plataforma de una pantalla: el personaje entra por `entry` y sale por `exit`. */
export interface Platform {
  entry: Vec2;
  exit: Vec2;
}

/** Cómo pasa de una pantalla a la siguiente. */
export type Crossing = 'hop' | 'long' | 'spring' | 'cannon' | 'portal' | 'zip';
export type JumpStyle = 'hop' | 'long' | 'spring' | 'cannon' | 'hurdle' | 'bounce';

/** Lo que lo lanza en un salto: un resorte o un cañón (índice en la lista correspondiente del guion). */
export interface Launch {
  kind: 'spring' | 'cannon';
  index: number;
}

export type Segment =
  | { kind: 'run'; start: number; duration: number; from: Vec2; to: Vec2 }
  | { kind: 'crouch'; start: number; duration: number; at: Vec2; launch: Launch | null }
  | { kind: 'jump'; start: number; duration: number; from: Vec2; to: Vec2; rise: number; style: JumpStyle; launch: Launch | null }
  | { kind: 'land'; start: number; duration: number; at: Vec2; stomp: boolean }
  | { kind: 'warp'; start: number; duration: number; from: Vec2; to: Vec2 }
  | { kind: 'zip'; start: number; duration: number; from: Vec2; to: Vec2 }
  | { kind: 'celebrate'; start: number; duration: number; at: Vec2 };

/** Omit distributivo: cada variante de la unión pierde `start` por separado. */
type Unstarted<T> = T extends unknown ? Omit<T, 'start'> : never;

export interface Cannon {
  /** Apoyo sobre el piso. */
  base: Vec2;
  /** Boca del caño, de donde sale disparado. */
  mouth: Vec2;
  /** Dirección del caño (radianes en el lienzo). */
  angle: number;
  /** Momento del disparo dentro de la vuelta. */
  fire: number;
}

export interface Portal {
  from: Vec2;
  to: Vec2;
  /** Momentos en que entra por uno y sale por el otro, dentro de la vuelta. */
  enter: number;
  exit: number;
}

/** Bicho que camina sobre un piso hasta que el personaje le cae encima. */
export interface Critter {
  stomp: Vec2;
  /** Dirección del piso: camina de un lado al otro sobre ella. */
  direction: Vec2;
  range: number;
  time: number;
}

export interface Coin {
  at: Vec2;
  /** Cuándo la agarra, dentro de la vuelta. */
  time: number;
}

export interface HopperScript {
  platforms: Platform[];
  springs: Vec2[];
  cannons: Cannon[];
  portals: Portal[];
  /** Tirolesas: punta alta y punta baja del cable. */
  ziplines: { from: Vec2; to: Vec2 }[];
  /** Pinches sobre el piso, con la inclinación del piso. */
  spikes: { at: Vec2; angle: number }[];
  critters: Critter[];
  coins: Coin[];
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
/** Largo del caño del cañón y altura de su eje sobre el piso (× tamaño). */
export const CANNON_LENGTH = 0.75;
export const CANNON_AXLE = 0.32;
/** Alto del bicho (× tamaño): ahí cae el personaje. */
export const CRITTER_HEIGHT = 0.42;
/** Altura del cable de la tirolesa sobre los pies (× tamaño). */
export const ZIP_HEIGHT = 1.5;
/** En un portal: hasta esta fracción se achica al entrar; desde esta otra crece al salir. */
const WARP_IN = 0.35;
const WARP_OUT = 0.6;
/** El bicho va y viene con este período (s). */
const CRITTER_STEP = 2.6;

export type Action = 'run' | 'crouch' | 'air' | 'land' | 'cheer' | 'hang';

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
  /** Tamaño: baja a 0 al meterse en un portal o en el cañón. */
  scale: number;
  action: Action;
}

const UP: Vec2 = { x: 0, y: -1 };
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: Vec2, b: Vec2, u: number): Vec2 => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
const offset = (p: Vec2, direction: Vec2, k: number): Vec2 => ({ x: p.x + direction.x * k, y: p.y + direction.y * k });
const unit = (a: Vec2, b: Vec2): Vec2 => {
  const length = distance(a, b) || 1;
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
};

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
  /** Elige qué obstáculos y qué forma de cruzar los huecos largos toca, igual en todos los dispositivos. */
  seed?: number;
}

type Feature = 'spikes' | 'critter' | 'coins';
const FEATURES: Feature[] = ['spikes', 'critter', 'coins'];
const FAR_CROSSINGS: Crossing[] = ['spring', 'cannon', 'portal'];

export function buildScript({ screens, closed, scale, seed = 0 }: ScriptOptions): HopperScript {
  const size = scale * 0.22;
  const gravity = scale * 7;
  const runSpeed = scale * 0.75;
  const random = seededRandom(seed);
  const platforms = orientPlatforms(screens.map(platformEdge));
  const segments: Segment[] = [];
  const springs: Vec2[] = [];
  const cannons: Cannon[] = [];
  const portals: Portal[] = [];
  const ziplines: HopperScript['ziplines'] = [];
  const spikes: HopperScript['spikes'] = [];
  const critters: Critter[] = [];
  const coins: Coin[] = [];
  let clock = 0;
  const push = (segment: Unstarted<Segment>) => {
    segments.push({ ...segment, start: clock } as Segment);
    clock += segment.duration;
  };
  const run = (from: Vec2, to: Vec2) => push({ kind: 'run', duration: Math.max(0.15, distance(from, to) / runSpeed), from, to });

  // Los huecos largos se cruzan de a turnos con resorte, cañón y portal; los pisos alternan obstáculos.
  let farTurn = Math.floor(random() * FAR_CROSSINGS.length);
  const nextFar = () => FAR_CROSSINGS[farTurn++ % FAR_CROSSINGS.length]!;
  let featureTurn = Math.floor(random() * FEATURES.length);

  const crossingFor = (from: Vec2, to: Vec2): Crossing => {
    // Una caída larga no necesita resorte: lo que cuenta es el avance horizontal y cuánto hay que subir.
    const span = Math.abs(to.x - from.x) / scale;
    const climb = (from.y - to.y) / scale;
    if (climb > 0.7 || span > 2.2) return nextFar();
    if (-climb > 0.3 && span > 0.5) return 'zip';
    return span > 0.7 ? 'long' : 'hop';
  };

  /** Punto a esta fracción del piso contando desde la salida, sin pasar de `max` del largo. */
  const fromExit = (platform: Platform, length: number, max: number) =>
    lerp(platform.exit, platform.entry, Math.min(max, length / (distance(platform.entry, platform.exit) || 1)));

  const takeoffFor = (platform: Platform, crossing: Crossing): Vec2 => {
    switch (crossing) {
      // El resorte entra entero en el piso: se despega un poco antes de la punta.
      case 'spring':
        return fromExit(platform, SPRING_HALF_WIDTH * size, 0.4);
      case 'cannon':
        return fromExit(platform, 0.55 * size, 0.4);
      case 'portal':
        return fromExit(platform, 0.45 * size, 0.4);
      case 'zip':
        return fromExit(platform, 0.3 * size, 0.4);
      default:
        return platform.exit;
    }
  };

  /** Tiro parabólico que sube `apex` por encima del más alto de los dos extremos (y crece hacia abajo en el lienzo). */
  const ballistic = (from: Vec2, to: Vec2, apex: number) => {
    const rise = from.y - (Math.min(from.y, to.y) - apex);
    const fall = to.y - (Math.min(from.y, to.y) - apex);
    return { rise, duration: Math.sqrt((2 * rise) / gravity) + Math.sqrt((2 * fall) / gravity) };
  };
  const apexFor = (style: JumpStyle, from: Vec2, to: Vec2) => {
    switch (style) {
      case 'hop':
        return 0.22 * scale;
      case 'long':
        return 0.4 * scale;
      case 'hurdle':
        return 0.5 * size;
      case 'bounce':
        return 0.7 * size;
      default:
        return Math.max(0.9, (Math.abs(to.x - from.x) / scale) * 0.35) * scale;
    }
  };
  const jump = (from: Vec2, to: Vec2, style: JumpStyle, launch: Launch | null = null) => {
    const { rise, duration } = ballistic(from, to, apexFor(style, from, to));
    push({ kind: 'jump', duration, from, to, rise, style, launch });
  };

  const cross = (takeoff: Vec2, target: Vec2, crossing: Crossing) => {
    switch (crossing) {
      case 'hop':
      case 'long':
        push({ kind: 'crouch', duration: crossing === 'long' ? 0.14 : 0.06, at: takeoff, launch: null });
        jump(takeoff, target, crossing);
        push({ kind: 'land', duration: crossing === 'hop' ? 0.12 : 0.2, at: target, stomp: false });
        return;
      case 'spring': {
        const launch: Launch = { kind: 'spring', index: springs.push(takeoff) - 1 };
        push({ kind: 'crouch', duration: 0.45, at: takeoff, launch });
        jump(offset(takeoff, UP, -SPRING_DEPTH * size), target, 'spring', launch);
        push({ kind: 'land', duration: 0.2, at: target, stomp: false });
        return;
      }
      case 'cannon': {
        // El caño apunta adonde sale el tiro, y el tiro sale de la boca del caño: se ajustan uno al otro.
        const axle = offset(takeoff, UP, CANNON_AXLE * size);
        let angle = -Math.PI / 2;
        let mouth = offset(axle, UP, CANNON_LENGTH * size);
        for (let k = 0; k < 4; k++) {
          const { rise, duration } = ballistic(mouth, target, apexFor('cannon', mouth, target));
          angle = Math.atan2(-Math.sqrt(2 * gravity * rise), (target.x - mouth.x) / duration);
          mouth = offset(axle, { x: Math.cos(angle), y: Math.sin(angle) }, CANNON_LENGTH * size);
        }
        const launch: Launch = { kind: 'cannon', index: cannons.length };
        push({ kind: 'crouch', duration: 0.7, at: takeoff, launch });
        cannons.push({ base: takeoff, mouth, angle, fire: clock });
        jump(mouth, target, 'cannon', launch);
        push({ kind: 'land', duration: 0.2, at: target, stomp: false });
        return;
      }
      case 'portal': {
        const duration = 1;
        portals.push({ from: takeoff, to: target, enter: clock, exit: clock + WARP_OUT * duration });
        push({ kind: 'warp', duration, from: takeoff, to: target });
        return;
      }
      case 'zip': {
        ziplines.push({ from: offset(takeoff, UP, ZIP_HEIGHT * size), to: offset(target, UP, ZIP_HEIGHT * size) });
        push({ kind: 'crouch', duration: 0.1, at: takeoff, launch: null });
        push({ kind: 'zip', duration: Math.max(0.5, distance(takeoff, target) / (runSpeed * 1.6)), from: takeoff, to: target });
        push({ kind: 'land', duration: 0.15, at: target, stomp: false });
        return;
      }
    }
  };

  /** Corre de `from` a `to` sorteando el obstáculo que le toque a este piso, si entra. */
  const runAcross = (from: Vec2, to: Vec2, feature: Feature | null) => {
    const length = distance(from, to);
    const direction = unit(from, to);
    const middle = lerp(from, to, 0.5);
    if (feature === 'spikes' && length >= 3.4 * size) {
      const [before, after] = [offset(middle, direction, -size), offset(middle, direction, size)];
      run(from, before);
      push({ kind: 'crouch', duration: 0.06, at: before, launch: null });
      jump(before, after, 'hurdle');
      push({ kind: 'land', duration: 0.12, at: after, stomp: false });
      run(after, to);
      spikes.push({ at: middle, angle: Math.atan2(direction.y, direction.x) });
    } else if (feature === 'critter' && length >= 3.8 * size) {
      const [before, after] = [offset(middle, direction, -1.3 * size), offset(middle, direction, 1.3 * size)];
      const top = offset(middle, UP, CRITTER_HEIGHT * size);
      run(from, before);
      push({ kind: 'crouch', duration: 0.06, at: before, launch: null });
      jump(before, top, 'hurdle');
      critters.push({ stomp: middle, direction, range: Math.min(0.9 * size, length / 2 - 0.5 * size), time: clock });
      push({ kind: 'land', duration: 0.1, at: top, stomp: true });
      jump(top, after, 'bounce');
      push({ kind: 'land', duration: 0.12, at: after, stomp: false });
      run(after, to);
    } else if (feature === 'coins' && length >= 2.4 * size) {
      const start = clock;
      run(from, to);
      const duration = clock - start;
      for (const fraction of [0.3, 0.5, 0.7]) {
        coins.push({ at: offset(lerp(from, to, fraction), UP, 0.55 * size), time: start + duration * fraction });
      }
    } else {
      run(from, to);
    }
  };

  const openEnd = !(closed && platforms.length > 1);
  let goal: Vec2 | null = null;

  platforms.forEach((platform, i) => {
    const isLast = i === platforms.length - 1;
    const target = (platforms[i + 1] ?? platforms[0]!).entry;
    // En un camino abierto, la vuelta al principio siempre cruza todo: con resorte, cañón o portal.
    const crossing = isLast && openEnd ? nextFar() : crossingFor(platform.exit, target);
    const takeoff = takeoffFor(platform, crossing);
    if (isLast && openEnd) {
      // La bandera queda antes de lo que lo lleva de vuelta.
      goal = fromExit(platform, 1.9 * size, 0.75);
      runAcross(platform.entry, goal, FEATURES[featureTurn++ % FEATURES.length]!);
      push({ kind: 'celebrate', duration: 1.4, at: goal });
      run(goal, takeoff);
    } else {
      runAcross(platform.entry, takeoff, FEATURES[featureTurn++ % FEATURES.length]!);
    }
    cross(takeoff, target, crossing);
  });

  const script: HopperScript = {
    platforms,
    springs,
    cannons,
    portals,
    ziplines,
    spikes,
    critters,
    coins,
    goal,
    segments,
    period: clock,
    size,
    gravity,
    ...orientation(segments),
  };
  // Monedas en el aire de los saltos, donde pasa el cuerpo; las que caen entre pantallas no se verían.
  for (const segment of segments) {
    if (segment.kind !== 'jump' || segment.style === 'hop') continue;
    for (const fraction of [0.3, 0.5, 0.7]) {
      const time = segment.start + segment.duration * fraction;
      const at = bodyCenter(poseAt(script, time), size);
      if (screens.some((quad) => insideQuad(quad, at))) coins.push({ at, time });
    }
  }
  coins.sort((a, b) => a.time - b.time);
  return script;
}

/** Centro del cuerpo: medio cuerpo por encima de los pies, según la inclinación. */
export function bodyCenter(pose: Pose, size: number): Vec2 {
  return { x: pose.position.x + Math.sin(pose.tilt) * 0.5 * size, y: pose.position.y - Math.cos(pose.tilt) * 0.5 * size };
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
  const around = (i: number, step: 1 | -1, k: number) => segments[(((i + step * k) % n) + n) % n]!;
  const nearestMove = (i: number, step: 1 | -1) => {
    for (let k = 1; k <= n; k++) {
      const s = around(i, step, k);
      if (s.kind === 'run' || s.kind === 'jump' || s.kind === 'zip') return s;
    }
    return null;
  };
  const nearestRunTilt = (i: number, step: 1 | -1) => {
    for (let k = 1; k <= n; k++) {
      const s = around(i, step, k);
      if (s.kind === 'run') return runTilt(s.from, s.to);
      if (s.kind === 'jump' || s.kind === 'zip' || s.kind === 'warp') return 0;
    }
    return 0;
  };
  const facings = segments.map((s, i): 1 | -1 => {
    if (s.kind === 'run' || s.kind === 'jump' || s.kind === 'zip') return facingOf(s.from, s.to);
    // Al portal entra mirando hacia donde venía corriendo.
    const move = nearestMove(i, s.kind === 'warp' ? -1 : 1);
    return move ? facingOf(move.from, move.to) : 1;
  });
  const tilts = segments.map((s, i) => {
    if (s.kind === 'run') return runTilt(s.from, s.to);
    if (s.kind === 'crouch') return nearestRunTilt(i, -1);
    if (s.kind === 'land') return nearestRunTilt(i, 1);
    // Festeja sobre el mismo piso que viene recorriendo.
    if (s.kind === 'celebrate') return nearestRunTilt(i, -1);
    // Entra al portal con la inclinación del piso que venía recorriendo; la de salida la da el segmento siguiente.
    if (s.kind === 'warp') return nearestRunTilt(i, -1);
    return 0;
  });
  return { facings, tilts };
}

/** Tiempo dentro de la vuelta. */
export function loopTime(script: HopperScript, t: number): number {
  return ((t % script.period) + script.period) % script.period;
}

function segmentAt(script: HopperScript, t: number): { segment: Segment; index: number; u: number; local: number } {
  const time = loopTime(script, t);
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
  const still = { facing, tilt, stride: 0, airborne: false, spin: 0, scale: 1 };
  switch (segment.kind) {
    case 'run': {
      const travelled = distance(segment.from, segment.to) * u;
      return {
        ...still,
        position: lerp(segment.from, segment.to, u),
        squash: 1 + Math.sin((travelled / script.size) * 2 * Math.PI) * 0.04,
        stride: (travelled / script.size) * Math.PI * 1.6,
        action: 'run',
      };
    }
    case 'crouch': {
      if (segment.launch?.kind === 'cannon') {
        // Se agacha y se zambulle en el caño: sube en arco hasta la boca mientras se achica.
        const dive = Math.max(0, (u - 0.4) / 0.6);
        const { mouth } = script.cannons[segment.launch.index]!;
        const position = lerp(segment.at, mouth, dive);
        const squash = dive > 0 ? 1 : 1 - 0.3 * Math.sin((Math.PI / 2) * (u / 0.4));
        return { ...still, position: { x: position.x, y: position.y - Math.sin(Math.PI * dive) * 0.4 * script.size }, squash, airborne: dive > 0, scale: 1 - dive, action: dive > 0 ? 'air' : 'crouch' };
      }
      // Sobre un resorte, la tapa (y el personaje) se hunden a medida que se comprime.
      const sink = segment.launch?.kind === 'spring' ? u * SPRING_DEPTH * script.size : 0;
      return { ...still, position: { x: segment.at.x, y: segment.at.y + sink }, squash: 1 - 0.3 * Math.sin((Math.PI / 2) * u), action: 'crouch' };
    }
    case 'jump': {
      const vy = Math.sqrt(2 * script.gravity * segment.rise);
      const n = script.tilts.length;
      const before = script.tilts[(index - 1 + n) % n]!;
      const after = script.tilts[(index + 1) % n]!;
      const turns = segment.style === 'spring' ? 1 : segment.style === 'cannon' ? 2 : 0;
      return {
        ...still,
        position: {
          x: segment.from.x + (segment.to.x - segment.from.x) * u,
          y: segment.from.y - vy * local + (script.gravity * local * local) / 2,
        },
        tilt: before + (after - before) * u,
        squash: 1 + 0.18 * Math.sin(Math.PI * Math.min(1, u * 3)) * (1 - u),
        stride: Math.PI / 2,
        airborne: true,
        spin: u * Math.PI * 2 * turns * facing,
        // Del cañón sale disparado y se agranda de golpe.
        scale: segment.style === 'cannon' ? Math.min(1, local / 0.12) : 1,
        action: 'air',
      };
    }
    case 'land':
      return { ...still, position: segment.at, squash: 1 - 0.35 * Math.sin(Math.PI * u), action: 'land' };
    case 'warp': {
      // Gira y se achica en un portal, no se ve un momento y aparece creciendo en el otro.
      const entering = u < (WARP_IN + WARP_OUT) / 2;
      const scale = u < WARP_IN ? 1 - u / WARP_IN : u > WARP_OUT ? (u - WARP_OUT) / (1 - WARP_OUT) : 0;
      return {
        ...still,
        position: entering ? segment.from : segment.to,
        facing: entering ? facing : script.facings[(index + 1) % script.facings.length]!,
        tilt: entering ? tilt : script.tilts[(index + 1) % script.tilts.length]!,
        squash: 1,
        airborne: true,
        spin: (entering ? u / WARP_IN : (1 - u) / (1 - WARP_OUT)) * Math.PI * 2 * facing,
        scale,
        action: 'air',
      };
    }
    case 'zip': {
      // Arranca despacio y va tomando velocidad; se hamaca un poco hacia atrás. En rampas pasa de la inclinación de un
      // piso a la del otro sin saltos.
      const ease = 0.35 * u + 0.65 * u * u;
      const n = script.tilts.length;
      const [before, after] = [script.tilts[(index - 1 + n) % n]!, script.tilts[(index + 1) % n]!];
      return {
        ...still,
        position: lerp(segment.from, segment.to, ease),
        tilt: before + (after - before) * u - facing * 0.22 * Math.sin(Math.PI * u),
        squash: 1.05,
        airborne: true,
        action: 'hang',
      };
    }
    case 'celebrate': {
      const hop = Math.abs(Math.sin(u * Math.PI * 3));
      return {
        ...still,
        position: { x: segment.at.x, y: segment.at.y - hop * script.size * 0.5 },
        facing: Math.floor(u * 6) % 2 === 0 ? 1 : -1,
        squash: 1 + hop * 0.1,
        airborne: hop > 0.05,
        action: 'cheer',
      };
    }
  }
}

/** Cuánto está comprimido cada resorte (0 = suelto, 1 = a fondo, negativo = rebote al soltarse). */
export function springCompression(script: HopperScript, t: number, spring: number): number {
  const { segment, u, local } = segmentAt(script, t);
  const mine = (segment.kind === 'crouch' || segment.kind === 'jump') && segment.launch?.kind === 'spring' && segment.launch.index === spring;
  if (!mine) return 0;
  if (segment.kind === 'crouch') return u;
  return local < 0.5 ? -Math.sin(local * 18) * Math.exp(-local * 7) * 0.6 : 0;
}

/** Segundos desde el último disparo del cañón dentro de la vuelta (Infinity si todavía no disparó). */
export function sinceFire(script: HopperScript, t: number, cannon: number): number {
  const since = loopTime(script, t) - script.cannons[cannon]!.fire;
  return since >= 0 ? since : Infinity;
}

/** Dónde está el bicho, hacia dónde camina y cuán aplastado (1 = entero) y visible está. */
export function critterAt(script: HopperScript, t: number, index: number): { position: Vec2; facing: 1 | -1; flat: number; opacity: number } {
  const critter = script.critters[index]!;
  const time = loopTime(script, t);
  if (time < critter.time) {
    // Va y viene de forma que justo cuando le caen encima pasa por el punto del pisotón.
    const phase = ((time - critter.time) / CRITTER_STEP) * Math.PI * 2;
    const walking = critter.direction.x * Math.cos(phase);
    // Reaparece de a poco al empezar cada vuelta.
    return { position: offset(critter.stomp, critter.direction, critter.range * Math.sin(phase)), facing: walking >= 0 ? 1 : -1, flat: 1, opacity: Math.min(1, time / 0.4) };
  }
  const since = time - critter.time;
  return { position: critter.stomp, facing: critter.direction.x >= 0 ? 1 : -1, flat: 0.3, opacity: since < 0.6 ? 1 : Math.max(0, 1 - (since - 0.6) / 0.3) };
}

/** Moneda: visible (con su opacidad) o cuánto hace que la agarró, para el destello. */
export function coinState(script: HopperScript, t: number, index: number): { opacity: number; since: number | null } {
  const coin = script.coins[index]!;
  const time = loopTime(script, t);
  if (time < coin.time) return { opacity: Math.min(1, time / 0.5), since: null };
  return { opacity: 0, since: time - coin.time };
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
    if (segment.kind === 'jump' || segment.kind === 'zip' || segment.kind === 'warp') return null;
  }
  return null;
}

const JUMP_SOUNDS: Record<JumpStyle, SoundKind> = { hop: 'hop', hurdle: 'hop', bounce: 'hop', long: 'longJump', spring: 'spring', cannon: 'cannon' };

/** Sonidos de una vuelta del guion: saltos según su tipo, aterrizajes, portales, tirolesas, monedas y el festejo. */
export function scriptSounds(script: HopperScript): SoundEvent[] {
  const moves = script.segments.flatMap((segment): SoundEvent[] => {
    switch (segment.kind) {
      case 'jump':
        return [{ kind: JUMP_SOUNDS[segment.style], time: segment.start, at: segment.from }];
      case 'land':
        return [{ kind: segment.stomp ? 'stomp' : 'land', time: segment.start, at: segment.at }];
      case 'warp':
        // Suena en la pantalla por donde entra y en la pantalla por donde sale.
        return [
          { kind: 'portal', time: segment.start, at: segment.from },
          { kind: 'portal', time: segment.start + WARP_OUT * segment.duration, at: segment.to },
        ];
      case 'zip':
        return [{ kind: 'zip', time: segment.start, at: segment.from }];
      case 'celebrate':
        return [{ kind: 'goal', time: segment.start, at: segment.at }];
      default:
        return [];
    }
  });
  const coins = script.coins.map((coin): SoundEvent => ({ kind: 'coin', time: coin.time, at: coin.at }));
  return [...moves, ...coins].sort((a, b) => a.time - b.time);
}

/** Hacia dónde flamea la bandera: hacia donde venía corriendo. */
export function goalFacing(script: HopperScript): 1 | -1 {
  const last = script.platforms[script.platforms.length - 1]!;
  return facingOf(last.entry, last.exit);
}
