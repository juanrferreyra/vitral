import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { TAP_INTERVAL_MS, type SceneTap } from '@vitral/shared/protocol';
import { seededRandom } from '../random';

/** Cada tanto puede salir un cohete: uno por turno como mucho, salvo en el final de cada ciclo. */
const SLOT = 0.8;
const CHANCE = 0.55;
/** Cada CYCLE segundos, los últimos FINALE son el gran final: sale un cohete por turno, a veces dos. */
export const CYCLE = 45;
export const FINALE = 6;
/** Vuelo del cohete (s): sube frenando hasta donde explota. */
const FLIGHT = [1.3, 2.0] as const;
/**
 * Cohetes de toque: en cada tramo de TAP_SLOT segundos cada pantalla lanza uno como mucho y entre todas TAPS_PER_SLOT;
 * si no, con muchas personas tocando no entrarían todas las chispas. Un toque que se pasa no lanza nada. Se decide por
 * tramos fijos para que dependa solo de los toques de ese tramo, aunque la sala descarte los viejos.
 */
export const TAP_SLOT = 1.7;
export const TAPS_PER_SLOT = 8;

/**
 * Tipos de explosión, como las carcasas de verdad: la peonía (una bola de puntos), el crisantemo (la misma bola con
 * estelas), el sauce y la palmera (que caen dejando una cola larga), el anillo, saturno (bola con anillo), el pistilo
 * (una bola chica de otro color adentro), la que cambia de color, la que titila y la que termina crepitando.
 */
export type BurstKind = 'peony' | 'chrysanthemum' | 'willow' | 'palm' | 'ring' | 'saturn' | 'pistil' | 'changing' | 'strobe' | 'crackle';

interface Style {
  /** Chispas, cuánto duran (s) y cuánto mide la explosión respecto de una común. */
  stars: number;
  life: number;
  reach: number;
  /** Freno (1/s): cuanto más alto, antes llegan a su radio y se quedan flotando. */
  drag: number;
  /** Velocidad con que terminan cayendo, en radios por segundo. */
  sink: number;
  /** Puntos de la estela de cada chispa, cada cuánto (s), y el tamaño de la chispa. */
  trail: number;
  step: number;
  size: number;
}

const STYLES: Record<BurstKind, Style> = {
  peony: { stars: 110, life: 1.7, reach: 1, drag: 3.2, sink: 0.1, trail: 6, step: 0.012, size: 1 },
  chrysanthemum: { stars: 120, life: 2.3, reach: 1.05, drag: 2.8, sink: 0.14, trail: 14, step: 0.014, size: 1 },
  willow: { stars: 80, life: 3.6, reach: 1.15, drag: 2.2, sink: 0.42, trail: 22, step: 0.03, size: 0.9 },
  palm: { stars: 16, life: 2.6, reach: 1.1, drag: 2.4, sink: 0.3, trail: 26, step: 0.022, size: 1.5 },
  ring: { stars: 64, life: 1.8, reach: 1, drag: 3.2, sink: 0.1, trail: 5, step: 0.012, size: 1.1 },
  saturn: { stars: 130, life: 1.9, reach: 1.05, drag: 3.1, sink: 0.1, trail: 5, step: 0.012, size: 1 },
  pistil: { stars: 140, life: 2.0, reach: 1, drag: 3, sink: 0.12, trail: 6, step: 0.012, size: 1 },
  changing: { stars: 120, life: 2.3, reach: 1.05, drag: 2.9, sink: 0.13, trail: 10, step: 0.014, size: 1 },
  strobe: { stars: 70, life: 3.0, reach: 0.9, drag: 3.4, sink: 0.12, trail: 1, step: 0.02, size: 1.3 },
  crackle: { stars: 110, life: 2.4, reach: 0.95, drag: 3, sink: 0.16, trail: 8, step: 0.014, size: 0.9 },
};
const SHOW_KINDS = Object.keys(STYLES) as BurstKind[];
/** Las que lanza un toque: las que muestran bien el color de quien tocó y duran poco. */
const TAP_KINDS: BurstKind[] = ['peony', 'chrysanthemum', 'ring', 'saturn', 'pistil', 'changing'];
/** Colores de pirotecnia: rojo, verde, azul, violeta, naranja, rosa, celeste, limón, dorado y plateado. */
const COLORS = ['#ff3a2f', '#3dff6e', '#4d7bff', '#b36bff', '#ff8a2a', '#ff5fa8', '#55e0ff', '#fff27a', '#ffc46b', '#eef2ff'];
const GOLD = '#ffc46b';
const SILVER = '#eef2ff';
const WHITE = '#ffffff';
/** Radio de una explosión común, entre estos dos (relativos a la escala): varias veces más que una casa del fondo. */
const RADIUS = [0.2, 0.34] as const;

const longestOf = (kinds: BurstKind[]) => Math.max(...kinds.map((kind) => STYLES[kind].life));
/** Puntos de luz de la explosión que más tiene, con sus estelas. */
export const MOST_BURST_LIGHTS = Math.max(...SHOW_KINDS.map((kind) => STYLES[kind].stars * STYLES[kind].trail));
/** Lo más que dura un cohete, del despegue a la última chispa (la más larga es la del sauce). */
export const ROCKET_LIFETIME = FLIGHT[1] + longestOf(SHOW_KINDS);
/** Lo más que puede haber del programa a la vez: un turno por SLOT, dos cohetes por turno en el final. */
export const MAX_SHOW_ROCKETS = 2 * Math.ceil(ROCKET_LIFETIME / SLOT + 1);
/** Lo que dura un cohete de toque. */
const TAP_FLIGHT = 1.1;
const TAP_LIFE = TAP_FLIGHT + longestOf(TAP_KINDS);
/** Lo más que puede haber de toques a la vez: un cohete vive en hasta tres tramos. */
export const MAX_TAP_ROCKETS = TAPS_PER_SLOT * Math.ceil(TAP_LIFE / TAP_SLOT + 1);
/** A qué altura de su pantalla explota un cohete de toque que no dice dónde, y entre cuáles puede elegir uno que sí. */
const TAP_HEIGHT = 0.35;
const AIM_HEIGHTS = [0.06, 0.72] as const;

export interface Burst {
  kind: BurstKind;
  /** Colores de las chispas, como los entiende THREE.Color. */
  colors: string[];
  /** Hasta dónde llegan las chispas (unidades del lienzo). */
  radius: number;
  /** Cuánto duran las chispas (s). */
  life: number;
  seed: number;
}

export interface Rocket {
  /** Momento de reproducción en que sale. */
  launch: number;
  flight: number;
  from: Vec2;
  to: Vec2;
  burst: Burst;
  /** Quién lo lanzó tocando su pantalla, o null si salió solo. */
  device: number | null;
}

export interface ShowOptions {
  screens: Vec2[][];
  scale: number;
  seed: number;
  owners: number[];
}

const centerOf = (quad: Vec2[]): Vec2 => ({ x: quad.reduce((s, p) => s + p.x, 0) / quad.length, y: quad.reduce((s, p) => s + p.y, 0) / quad.length });
const heightOf = (quad: Vec2[]) => Math.max(...quad.map((p) => p.y)) - Math.min(...quad.map((p) => p.y));
const widthOf = (quad: Vec2[]) => Math.max(...quad.map((p) => p.x)) - Math.min(...quad.map((p) => p.x));
const mix = (seed: number, k: number) => (Math.imul(seed ^ 0x2545f491, 0x9e3779b1) + Math.imul(k + 1, 0x85ebca77)) >>> 0;

/** Punto de salida al pie de una pantalla, debajo de `x` si se puede: entre los techos de la ciudad. */
function baseOf(quad: Vec2[], x: number): Vec2 {
  const xs = quad.map((p) => p.x);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const bottom = Math.max(...quad.map((p) => p.y));
  return { x: Math.min(Math.max(x, left + 0.1 * (right - left)), right - 0.1 * (right - left)), y: bottom - 0.05 * heightOf(quad) };
}

/** La explosión de un cohete: del programa (`own` null) o de un toque, con el color de quien tocó. */
function burstFor(random: () => number, scale: number, own: string | null): Burst {
  const kinds = own === null ? SHOW_KINDS : TAP_KINDS;
  const kind = kinds[Math.floor(random() * kinds.length)]!;
  const first = Math.floor(random() * COLORS.length);
  const second = (first + 1 + Math.floor(random() * (COLORS.length - 1))) % COLORS.length;
  const silver = random() < 0.3;
  const colors =
    own !== null ? [own, WHITE]
    : kind === 'willow' || kind === 'palm' ? [silver ? SILVER : GOLD]
    : kind === 'strobe' ? [silver ? COLORS[first]! : SILVER]
    : kind === 'crackle' ? [GOLD, WHITE]
    : [COLORS[first]!, COLORS[second]!];
  return {
    kind,
    colors,
    radius: scale * (RADIUS[0] + random() * (RADIUS[1] - RADIUS[0])) * STYLES[kind].reach,
    life: STYLES[kind].life,
    seed: Math.floor(random() * 2 ** 31),
  };
}

/**
 * Fuegos artificiales: un programa de cohetes que sale de la semilla (cada pantalla arma el mismo) más los que lanzan
 * los dueños de las pantallas tocándolas, que salen de su pantalla con su color.
 */
export function buildShow({ screens, scale, seed, owners }: ShowOptions) {
  const centers = screens.map(centerOf);

  /** Cohetes de un turno del programa. */
  const slotRockets = (k: number): Rocket[] => {
    const random = seededRandom(mix(seed, k));
    const start = k * SLOT;
    const finale = start % CYCLE >= CYCLE - FINALE;
    const count = finale ? (random() < 0.4 ? 2 : 1) : random() < CHANCE ? 1 : 0;
    return Array.from({ length: count }, () => {
      const target = Math.floor(random() * screens.length);
      const quad = screens[target]!;
      const center = centers[target]!;
      // Explota sobre la pantalla elegida aunque sea más chica que las demás.
      const spread = Math.min(2 * scale, 0.8 * widthOf(quad));
      const to = { x: center.x + (random() - 0.5) * spread, y: center.y + (0.1 - random() * 0.45) * heightOf(quad) };
      // Sale de la pantalla que está más abajo y más cerca, así sube hacia donde explota.
      const below = centers
        .map((c, i) => ({ i, cost: Math.abs(c.x - to.x) + (c.y < to.y ? 10 * scale : 0) }))
        .sort((a, b) => a.cost - b.cost)[0]!.i;
      return {
        launch: start + random() * SLOT,
        flight: FLIGHT[0] + random() * (FLIGHT[1] - FLIGHT[0]),
        from: baseOf(screens[below]!, to.x),
        to,
        burst: burstFor(random, scale, null),
        device: null,
      };
    });
  };

  /**
   * Cohete que lanza un toque: sale del pie de la pantalla de quien tocó y explota donde tocó, si fue en el cielo de su
   * pantalla; si no, arriba del medio.
   */
  const tapRocket = (tap: SceneTap, color: string): Rocket | null => {
    const screen = owners.indexOf(tap.device);
    if (screen < 0) return null;
    const random = seededRandom(mix(seed ^ 0x51ed27, Math.round(tap.at * 1000) * 64 + tap.device));
    const quad = screens[screen]!;
    const [top, height] = [Math.min(...quad.map((p) => p.y)), heightOf(quad)];
    const touched = tap.gesture?.from;
    const aimed = touched && insideQuad(quad, touched) && touched.y >= top + AIM_HEIGHTS[0] * height && touched.y <= top + AIM_HEIGHTS[1] * height;
    const to = aimed ? { x: touched.x, y: touched.y } : { x: centers[screen]!.x, y: top + TAP_HEIGHT * height };
    return { launch: tap.at, flight: TAP_FLIGHT, from: baseOf(quad, to.x), to, burst: burstFor(random, scale, color), device: tap.device };
  };

  const longest = ROCKET_LIFETIME;
  /** Toques que lanzan un cohete: el primero de cada pantalla en su tramo, hasta llenar el tramo. */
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
  return {
    centers,
    /** Si un toque de `device` en `at` lanzaría un cohete con estos toques ya hechos (y si la sala lo aceptaría). */
    canLaunch(device: number, at: number, taps: SceneTap[]): boolean {
      if (taps.some((tap) => tap.device === device && tap.at > at - TAP_INTERVAL_MS / 1000)) return false;
      const candidate = { device, at };
      return launching([...taps.filter((tap) => tap.at < at), candidate]).includes(candidate);
    },
    /** Cohetes en vuelo o con chispas en `t`: los del programa y los de los toques. */
    rocketsAt(t: number, taps: SceneTap[], colorOf: (device: number) => string): Rocket[] {
      const rockets: Rocket[] = [];
      for (let k = Math.max(0, Math.floor((t - longest) / SLOT)); k <= Math.floor(t / SLOT); k++) rockets.push(...slotRockets(k));
      for (const tap of launching(taps.filter((tap) => tap.at > t - longest - TAP_SLOT))) {
        if (tap.at > t || tap.at < t - longest) continue;
        const rocket = tapRocket(tap, colorOf(tap.device));
        if (rocket) rockets.push(rocket);
      }
      return rockets.filter((rocket) => t >= rocket.launch && t < rocket.launch + rocket.flight + rocket.burst.life);
    },
  };
}

export type Show = ReturnType<typeof buildShow>;

/** Avance del cohete en su vuelo (0..1): sale rápido y frena al llegar arriba. */
export function rocketAt(rocket: Rocket, t: number): Vec2 | null {
  const u = (t - rocket.launch) / rocket.flight;
  if (u < 0 || u >= 1) return null;
  const eased = 1 - (1 - u) ** 2;
  const wiggle = Math.sin(u * 9 + rocket.burst.seed) * 0.012 * rocket.burst.radius * (1 - u);
  return { x: rocket.from.x + (rocket.to.x - rocket.from.x) * eased + wiggle, y: rocket.from.y + (rocket.to.y - rocket.from.y) * eased };
}

/** Una chispa de la explosión: lo que no cambia mientras dura. */
export interface Star {
  /** Hacia dónde sale y hasta dónde llega, en radios de la explosión. */
  reach: Vec2;
  /** Índice en `burst.colors`, y el que toma después de `turns` (fracción de su vida), si cambia. */
  color: number;
  next: number;
  turns: number;
  /** En qué fracción de la vida de la explosión se apaga. */
  ends: number;
  /** Si titila: cada cuánto (s) y con qué desfase. Cero si no. */
  blinks: number;
  phase: number;
  /** Cuánto brilla respecto de las demás (0..1): las de adelante se ven más que las de atrás. */
  bright: number;
}

/** Cuánto dura el chispazo blanco con que termina cada chispa de las que crepitan (s). */
const POP = 0.07;
/** Cuándo empieza a crepitar una explosión de esas, como fracción de su vida. */
export const CRACKLES_AT = 0.5;

/** Las chispas de una explosión: siempre las mismas para la misma explosión. */
export function starsOf(burst: Burst): Star[] {
  const random = seededRandom(burst.seed);
  const style = STYLES[burst.kind];
  const other = burst.colors.length > 1 ? 1 : 0;
  // Un anillo visto de costado es una elipse: cada uno sale con su inclinación.
  const [squash, tilt] = [0.3 + 0.7 * random(), random() * Math.PI];
  const onRing = (k: number, of: number): Vec2 => {
    const angle = (k / of) * Math.PI * 2 + random() * 0.04;
    const [x, y] = [Math.cos(angle), Math.sin(angle) * squash];
    return { x: x * Math.cos(tilt) - y * Math.sin(tilt), y: x * Math.sin(tilt) + y * Math.cos(tilt) };
  };
  // Una esfera vista de frente: muchas chispas cerca del borde y algunas hacia el centro.
  const onBall = (size: number): Vec2 => {
    const angle = random() * Math.PI * 2;
    const depth = random() * 2 - 1;
    const reach = Math.sqrt(1 - depth * depth) * (0.9 + 0.1 * random()) * size;
    return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach };
  };
  const ringed = burst.kind === 'saturn' ? 48 : burst.kind === 'ring' ? style.stars : 0;
  const inner = burst.kind === 'pistil' ? 44 : 0;
  return Array.from({ length: style.stars }, (_, k): Star => {
    const inRing = k < ringed;
    const inPistil = !inRing && k < ringed + inner;
    const reach = inRing ? onRing(k, ringed) : onBall(inPistil ? 0.42 : burst.kind === 'saturn' ? 0.55 : 1);
    const color = (burst.kind === 'saturn' && inRing) || inPistil ? other : 0;
    return {
      reach,
      color,
      next: burst.kind === 'changing' || burst.kind === 'crackle' ? other : color,
      turns: burst.kind === 'changing' ? 0.4 + 0.12 * random() : 2,
      ends: burst.kind === 'crackle' ? CRACKLES_AT + (0.95 - CRACKLES_AT) * random() : 0.72 + 0.28 * random(),
      blinks: burst.kind === 'strobe' ? 0.14 + 0.16 * random() : 0,
      phase: random(),
      bright: 0.55 + 0.45 * random(),
    };
  });
}

/** Cuánto se abrió la explosión (en radios) y cuánto cayó (en unidades del lienzo) `since` segundos después. */
export function burstMotion(burst: Burst, since: number): { open: number; fall: number } {
  const style = STYLES[burst.kind];
  const open = 1 - Math.exp(-style.drag * since);
  // Con el aire frenándolas, las chispas caen cada vez más parejo, no cada vez más rápido.
  return { open, fall: style.sink * burst.radius * (since - open / style.drag) };
}

/** Brillo (0..1) y color de una chispa `since` segundos después de explotar. */
export function starLight(burst: Burst, star: Star, since: number): { glow: number; color: number } {
  const lasts = burst.life * star.ends;
  if (since < 0 || since >= lasts) return { glow: 0, color: star.color };
  const u = since / lasts;
  // Las que crepitan terminan con un chispazo blanco.
  if (burst.kind === 'crackle') return lasts - since < POP ? { glow: 1, color: star.next } : { glow: 0.5 * (1 - 0.6 * u) * star.bright, color: star.color };
  const blink = star.blinks > 0 && (since / star.blinks + star.phase) % 1 > 0.35 ? 0.06 : 1;
  // Cada chispa centellea un poco por su cuenta mientras se apaga.
  const sparkle = 0.85 + 0.15 * Math.sin(since * 31 + star.phase * 40);
  return { glow: (1 - u ** 2) * blink * sparkle * star.bright, color: u >= star.turns ? star.next : star.color };
}

/** Cómo se dibuja la estela de cada chispa de una explosión: cuántos puntos, cada cuánto (s), y el tamaño de la chispa. */
export function trailOf(burst: Burst): { points: number; step: number; size: number } {
  const style = STYLES[burst.kind];
  return { points: style.trail, step: style.step, size: style.size };
}

export interface Spark {
  at: Vec2;
  /** Índice en `burst.colors`. */
  color: number;
  /** Brillo (0..1). */
  glow: number;
}

/** Chispas de la explosión `since` segundos después de explotar: salen del centro, frenan y caen apagándose. */
export function sparksAt(burst: Burst, center: Vec2, since: number, stars = starsOf(burst)): Spark[] {
  if (since < 0 || since >= burst.life) return [];
  const { open, fall } = burstMotion(burst, since);
  return stars.map((star) => ({
    at: { x: center.x + star.reach.x * burst.radius * open, y: center.y + star.reach.y * burst.radius * open + fall },
    ...starLight(burst, star, since),
  }));
}
