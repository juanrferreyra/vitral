import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_INTERVAL_MS, type SceneTap } from '@vitral/shared/protocol';
import { seededRandom } from '../random';

/** Cada tanto puede salir un cohete: uno por turno como mucho, salvo en el final de cada ciclo. */
const SLOT = 0.8;
const CHANCE = 0.55;
/** Cada CYCLE segundos, los últimos FINALE son el gran final: sale un cohete por turno, a veces dos. */
export const CYCLE = 45;
export const FINALE = 6;
/** Vuelo del cohete (s): sube frenando hasta donde explota. */
const FLIGHT = [1.1, 1.7] as const;
/**
 * Cohetes de toque: en cada tramo de TAP_SLOT segundos cada pantalla lanza uno como mucho y entre todas TAPS_PER_SLOT;
 * si no, con muchas personas tocando no entrarían todas las chispas. Un toque que se pasa no lanza nada. Se decide por
 * tramos fijos para que dependa solo de los toques de ese tramo, aunque la sala descarte los viejos.
 */
export const TAP_SLOT = 1.7;
export const TAPS_PER_SLOT = 8;
/** Lo más que puede haber del programa a la vez: un turno por SLOT, dos cohetes por turno en el final. */
export const MAX_SHOW_ROCKETS = 2 * Math.ceil((FLIGHT[1] + 3.6) / SLOT + 1);
/** Lo que dura un cohete de toque: vuela y explota como una peonía. */
const TAP_FLIGHT = 1.1;
const TAP_LIFE = TAP_FLIGHT + 2.3;
/** Lo más que puede haber de toques a la vez: un cohete vive en hasta tres tramos. */
export const MAX_TAP_ROCKETS = TAPS_PER_SLOT * Math.ceil(TAP_LIFE / TAP_SLOT + 1);
/** Lo más que dura un cohete, del despegue a la última chispa (la más larga es la del sauce). */
export const ROCKET_LIFETIME = FLIGHT[1] + 3.6;
/** Freno de las chispas (1/s): cuanto más alto, antes llegan a su radio y se quedan flotando. */
const DRAG = 2.6;

export type BurstKind = 'peony' | 'ring' | 'willow' | 'twoTone' | 'glitter';
const KINDS: BurstKind[] = ['peony', 'peony', 'ring', 'willow', 'twoTone', 'glitter'];

export interface Burst {
  kind: BurstKind;
  /** Colores de las chispas, como los entiende THREE.Color. */
  colors: string[];
  /** Hasta dónde llegan las chispas (unidades del lienzo). */
  radius: number;
  particles: number;
  /** Cuánto duran las chispas (s). */
  life: number;
  /** Cuánto caen (unidades del lienzo por s²). */
  gravity: number;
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

/** Punto de salida al pie de una pantalla, debajo de `x` si se puede. */
function baseOf(quad: Vec2[], x: number): Vec2 {
  const xs = quad.map((p) => p.x);
  const bottom = Math.max(...quad.map((p) => p.y));
  return { x: Math.min(Math.max(x, Math.min(...xs) + 0.1 * (Math.max(...xs) - Math.min(...xs))), Math.max(...xs) - 0.1 * (Math.max(...xs) - Math.min(...xs))), y: bottom - 0.08 * heightOf(quad) };
}

function burstFor(random: () => number, scale: number, colors: string[] | null, forced: BurstKind | null = null): Burst {
  const pick = KINDS[Math.floor(random() * KINDS.length)]!;
  const kind = forced ?? pick;
  const hue = Math.floor(random() * 360);
  const palette = colors ?? (kind === 'willow' ? ['#ffcf6b'] : kind === 'twoTone' ? [`hsl(${hue}, 100%, 62%)`, `hsl(${(hue + 150) % 360}, 100%, 62%)`] : [`hsl(${hue}, 100%, 62%)`]);
  const radius = scale * (0.9 + random() * 0.9) * (kind === 'willow' ? 1.2 : 1);
  return {
    kind,
    colors: palette,
    radius,
    particles: kind === 'ring' ? 60 : kind === 'willow' ? 90 : 120,
    life: kind === 'willow' ? 3.6 : 2.3,
    gravity: radius * (kind === 'willow' ? 0.55 : 0.3),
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
      const spread = Math.min(scale, 0.8 * widthOf(quad));
      const to = { x: center.x + (random() - 0.5) * spread, y: center.y - (0.1 + random() * 0.25) * heightOf(quad) };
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

  /** Cohete que lanza un toque: sale del pie de la pantalla de quien tocó y explota en el medio de su pantalla. */
  const tapRocket = (tap: SceneTap, color: string): Rocket | null => {
    const screen = owners.indexOf(tap.device);
    if (screen < 0) return null;
    const random = seededRandom(mix(seed ^ 0x51ed27, Math.round(tap.at * 1000) * 64 + tap.device));
    const quad = screens[screen]!;
    const center = centers[screen]!;
    return {
      launch: tap.at,
      flight: TAP_FLIGHT,
      from: baseOf(quad, center.x),
      to: { x: center.x, y: center.y - 0.15 * heightOf(quad) },
      burst: burstFor(random, scale, [color, '#ffffff'], 'peony'),
      device: tap.device,
    };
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
  const wiggle = Math.sin(u * 9 + rocket.burst.seed) * 0.02 * rocket.burst.radius * (1 - u);
  return { x: rocket.from.x + (rocket.to.x - rocket.from.x) * eased + wiggle, y: rocket.from.y + (rocket.to.y - rocket.from.y) * eased };
}

export interface Spark {
  at: Vec2;
  /** Índice en `burst.colors`. */
  color: number;
  /** Brillo (0..1). */
  glow: number;
}

/** Chispas de la explosión `since` segundos después de explotar: salen del centro, frenan y caen apagándose. */
export function sparksAt(burst: Burst, center: Vec2, since: number): Spark[] {
  if (since < 0 || since >= burst.life) return [];
  const random = seededRandom(burst.seed);
  const spread = (1 - Math.exp(-DRAG * since)) * (burst.kind === 'willow' ? 0.9 : 1);
  const fall = 0.5 * burst.gravity * since * since;
  const fade = 1 - since / burst.life;
  return Array.from({ length: burst.particles }, (_, i) => {
    const angle = burst.kind === 'ring' ? (i / burst.particles) * Math.PI * 2 + random() * 0.05 : random() * Math.PI * 2;
    // Una esfera vista de frente: muchas chispas cerca del borde y algunas hacia el centro.
    const depth = random() * 2 - 1;
    const reach = burst.kind === 'ring' ? 1 : Math.sqrt(1 - depth * depth) * (0.85 + 0.15 * random());
    const twinkle = burst.kind === 'glitter' ? (Math.sin(since * 40 + i * 2.3) > 0 ? 1 : 0.15) : 1;
    return {
      at: { x: center.x + Math.cos(angle) * reach * burst.radius * spread, y: center.y + Math.sin(angle) * reach * burst.radius * spread + fall },
      color: burst.colors.length > 1 ? i % burst.colors.length : 0,
      glow: fade ** 1.5 * twinkle,
    };
  });
}
