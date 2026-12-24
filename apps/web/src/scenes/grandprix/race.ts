import type { Vec2 } from '@vitral/shared/geometry';
import { seededRandom } from '../random';
import { buildTrack, trackAt, type Track } from './track';

export const CARS = 5;
const DT = 1 / 60;
/** Medidas y dinámica en unidades de `scale` (y de `scale` por segundo). */
const CAR_LENGTH = 0.065;
const CAR_WIDTH = 0.03;
const GRID_COLUMN = 0.045;
const TOP_SPEED = 1.1;
const CORNER_RADIUS_AT_TOP = 1;
const ACCELERATION = 0.9;
const BRAKING = 2.5;
const LATERAL_SPEED = 0.4;
const LATERAL_ACCELERATION = 3;
/** Ventaja máxima del rebufo en recta, y lo que se pierde en curva por el aire sucio del de adelante. */
const SLIPSTREAM = 0.08;
const DIRTY_AIR = 0.02;
/** Cuánto de la velocidad ganada en el rebufo se pierde por segundo después de salir de él. */
const TOW_FADE = 0.03;
/** Cuánto levanta el pie quien va a la par, apenas detrás y sin ser más rápido: alguien tiene que ceder. */
const YIELD = 0.02;
/** Lo que se pierde en una curva por cada ancho de pista fuera de la trazada. */
const OFF_LINE = 0.16;
/** Duración buscada de la carrera: define cuántas vueltas se dan. */
const RACE_SECONDS = 32;
const MAX_LAPS = 8;
const LIGHT_STEP = 0.5;
const LIGHTS = 5;
const COOL_DOWN = 6;
const MAX_SECONDS = 240;
/** Probabilidad de equivocarse en cada curva para un piloto medio, sin nadie cerca. */
const ERROR_CHANCE = 0.035;
const WIDE_SECONDS = 1.5;
/** Lo más que dura un trompo: lo que tarde en frenarse deslizando, más lo que tarda en volver a arrancar. */
const SPIN_SECONDS = 5;
/** Cuánto frena un auto que va deslizando de costado: sobre el asfalto poco, en la grava y el pasto mucho más. */
const SLIDE_DRAG = 0.6;
const GRAVEL_DRAG = 1.25;
/** Quieto después del trompo, y lo que tarda después en retomar el ritmo. */
const SPIN_REST = 0.45;
const SPIN_RECOVERY = 0.9;
/** Hasta dónde puede irse deslizando afuera de los pianos: ahí están las defensas. */
export const RUNOFF = 0.06;
/** Empujón de costado que recibe el que pierde la cola en un toque, y lo que frena el otro. */
const CONTACT_KICK = 0.2;
/** Lo que sigue yéndose hacia afuera el que pisó la grava y perdió el auto. */
const GRASS_KICK = 0.1;
const CONTACT_LOSS = 0.12;
/** Probabilidad de que un auto que se fue largo pise la grava y haga un trompo, para un piloto medio. */
const GRASS_SPIN = 0.3;
/** Probabilidad de tocarse al entrar a una curva rueda con rueda en plena pelea, para dos pilotos medios. */
const CONTACT_CHANCE = 0.14;
/** Turbo que pide el dueño de una pantalla: más rápido un rato, pero llega pasado a las curvas y se equivoca más. */
const BOOST = 0.12;
export const BOOST_SECONDS = 2.5;
export const MAX_BOOSTS = 3;
const BOOST_RISK = 3;

/** Cómo maneja cada piloto: factores alrededor de 1 y la agresividad entre 0 y 1. */
export interface Driver {
  top: number;
  grip: number;
  braking: number;
  acceleration: number;
  aggression: number;
  /** Agarre en curva que pierde hasta el final de la carrera por el desgaste de las gomas. */
  wear: number;
}

/**
 * Un error: irse largo en una curva (por el piano y la grava) o hacer un trompo. Un trompo siempre tiene un motivo
 * que se ve: pisar la grava al irse largo, o un toque con el auto que tenía a la par (`other`). El auto que hace un
 * trompo no se clava: sigue de largo con la inercia que traía, girando, hasta que el roce lo frena (`settled`).
 */
export interface Incident {
  car: number;
  kind: 'wide' | 'spin';
  cause: 'mistake' | 'grass' | 'contact';
  start: number;
  end: number;
  other?: number;
  /** Hacia qué lado de la pista se fue (−1, 1; 0 si no hay un lado). */
  side: number;
  /** En un trompo, cuándo dejó de deslizar. */
  settled?: number;
}

export interface Race {
  track: Track;
  laps: number;
  period: number;
  /** Distancia de la línea de largada/llegada sobre el circuito. */
  startS: number;
  /** Segundo en que se encienden las luces rojas (una cada LIGHT_STEP) y en que se apagan todas (largada). */
  lightsOn: number[];
  lightsOut: number;
  /** Grilla de largada: distancia y desplazamiento lateral de cada puesto. */
  grid: { s: number; lateral: number }[];
  drivers: Driver[];
  /** Trazada ideal: desplazamiento lateral en cada muestra del circuito. */
  line: Float64Array;
  incidents: Incident[];
  /** Cada vez que alguien marcó la vuelta más rápida de la carrera hasta ese momento. */
  fastestLaps: { car: number; time: number; lapTime: number }[];
  finish: number[];
  /** Autos en orden de llegada. */
  podium: number[];
  carLength: number;
  carWidth: number;
  /** Velocidad máxima de un piloto medio y lo más que se puede acelerar de costado sin perder agarre. */
  topSpeed: number;
  grip: number;
  /** Turbos aceptados, en orden: como mucho MAX_BOOSTS por auto y nunca dos a la vez. */
  boosts: { car: number; start: number; end: number }[];
  /** Recorrido de cada auto (distancia acumulada y desplazamiento lateral) muestreado cada DT. */
  s: Float64Array[];
  lateral: Float64Array[];
}

export interface CarPose {
  position: Vec2;
  heading: number;
  /** Vueltas completas desde la largada (negativo en la grilla). */
  lap: number;
  braking: boolean;
  /** Distancia recorrida y velocidad (por segundo): con eso ruedan las gomas. */
  distance: number;
  speed: number;
  /** Cuánto doblan las ruedas delanteras (radianes, con el mismo signo que el giro del auto). */
  steer: number;
  /** Desplazamiento lateral respecto del eje de la pista. */
  lateral: number;
  /** Cuánto derrapa, de 0 (agarrado) a 1 (de costado): con eso humean y chillan las gomas. */
  slide: number;
}

/** Satura sin funciones trascendentes: 0 en 0, tiende a ±1. */
const saturate = (x: number) => x / (1 + Math.abs(x));
const clamp = (x: number, limit: number) => Math.max(-limit, Math.min(limit, x));

/**
 * Velocidad máxima en cada punto del circuito: lo que permite la curva, y antes de cada curva lo que permite frenar
 * a tiempo.
 */
function speedProfile(track: Track, top: number, lateralGrip: number, braking: number): Float64Array {
  const profile = Float64Array.from(track.curvature, (k) => (k > 0 ? Math.min(top, Math.sqrt(lateralGrip / k)) : top));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = track.count - 1; i >= 0; i--) {
      const next = profile[(i + 1) % track.count]!;
      profile[i] = Math.min(profile[i]!, Math.sqrt(next * next + 2 * braking * track.step));
    }
  }
  return profile;
}

/** Promedio móvil circular, para suavizar la trazada. */
function smooth(values: Float64Array, radius: number): Float64Array {
  const n = values.length;
  return Float64Array.from(values, (_, i) => {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += values[(((i + k) % n) + n) % n]!;
    return sum / (2 * radius + 1);
  });
}

/**
 * Trazada ideal: abierta antes de cada curva, pegada al vértice en el medio y abierta a la salida. `corner` es
 * cuánto dobla cada tramo, entre 0 (recta) y casi 1.
 */
function racingLine(track: Track, width: number): { line: Float64Array; corner: Float64Array } {
  const reach = 3 * track.halfWidth;
  const bend = Float64Array.from(track.turn, (k) => saturate(k * reach));
  const n = track.count;
  const setup = Math.max(1, Math.round((4 * track.halfWidth) / track.step));
  const raw = Float64Array.from(bend, (b, i) => b - (0.75 * (bend[(i - setup + n) % n]! + bend[(i + setup) % n]!)) / 2);
  const radius = Math.max(1, Math.round(setup / 2));
  const line = smooth(smooth(raw, radius), radius).map((v) => clamp(2.2 * v, 1) * width);
  return { line, corner: Float64Array.from(bend, Math.abs) };
}

function makeDriver(random: () => number): Driver {
  const top = 0.95 + random() * 0.08;
  const aggression = random();
  return {
    top,
    // Rápido en recta o rápido en curva: cada uno es fuerte en un tramo distinto.
    grip: 1.04 - (top - 0.95) * 0.9 - random() * 0.05,
    braking: 0.85 + random() * 0.3,
    acceleration: 0.92 + random() * 0.16,
    aggression,
    wear: 0.02 + aggression * 0.04,
  };
}

/**
 * Simula la carrera completa de antemano a paso fijo. Depende solo del camino, la escala y la semilla, y usa
 * operaciones exactas (ver track.ts): todas las pantallas obtienen la misma carrera, auto por auto.
 */
export interface RaceOptions {
  /** Pedidos de turbo (segundos de carrera): se aceptan en orden de tiempo y, si empatan, de auto. */
  taps?: { car: number; time: number }[];
  /** Duración fija de la carrera, en lugar de terminar un rato después de que llega el ganador. */
  until?: number;
  /** Segundos que se suman al final cuando la duración no es fija. */
  extend?: number;
}

/**
 * Los pedidos de turbo que la simulación va a atender, con el instante (un paso de la simulación) en que empiezan.
 * Las reglas que no dependen de cómo va la carrera (después de la largada, sin encimarse, como mucho MAX_BOOSTS) se
 * resuelven acá, sin simular: así quien pide la carrera sabe si un toque nuevo la cambia antes de simularla. La única
 * regla que falta, no darle turbo a quien ya llegó, la aplica la simulación.
 */
export function plausibleBoosts(taps: { car: number; time: number }[], lightsOut: number): { car: number; start: number }[] {
  const kept: { car: number; start: number }[] = [];
  const used = new Uint8Array(CARS);
  const until = new Float64Array(CARS);
  for (const { car, time } of taps.slice().sort((a, b) => a.time - b.time || a.car - b.car)) {
    // El primer paso de la simulación (desde 1) que llega a la hora pedida, con la misma cuenta que usa ella.
    let step = Math.max(1, Math.ceil(time / DT));
    while (step * DT < time) step++;
    while (step > 1 && (step - 1) * DT >= time) step--;
    const start = step * DT;
    if (car < 0 || car >= CARS || start < lightsOut || start < until[car]! || used[car]! >= MAX_BOOSTS) continue;
    used[car]!++;
    until[car] = start + BOOST_SECONDS;
    kept.push({ car, start });
  }
  return kept;
}

export function buildRace(path: { points: Vec2[]; closed: boolean }, scale: number, seed: number, options: RaceOptions = {}): Race | null {
  const track = buildTrack(path, scale);
  if (!track) return null;
  const random = seededRandom(seed);
  const L = track.length;
  const n = track.count;
  const carLength = CAR_LENGTH * scale;
  const carWidth = CAR_WIDTH * scale;
  const top = TOP_SPEED * scale;
  const lateralGrip = (top * top) / (CORNER_RADIUS_AT_TOP * scale);
  const laps = Math.max(1, Math.min(MAX_LAPS, Math.round((RACE_SECONDS * top * 0.8) / L)));
  const startS = Math.min(L * 0.25, carLength * 4.5);
  const roadLimit = track.halfWidth - carWidth * 0.6;
  const grassLimit = track.halfWidth + track.kerbWidth + carWidth * 0.3;
  const { line, corner } = racingLine(track, roadLimit);

  const lightsOn = Array.from({ length: LIGHTS }, (_, k) => 0.6 + k * LIGHT_STEP);
  const lightsOut = lightsOn.at(-1)! + 0.6 + random() * 0.6;

  // Clasificación al azar; grilla de a dos, escalonada como en la Fórmula 1.
  const qualifying = Array.from({ length: CARS }, (_, i) => i);
  for (let i = CARS - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [qualifying[i], qualifying[j]] = [qualifying[j]!, qualifying[i]!];
  }
  const grid = qualifying.map((_, slot) => ({
    s: startS - carLength * (0.8 + slot * 0.95),
    lateral: (slot % 2 ? -1 : 1) * GRID_COLUMN * scale,
  }));

  const drivers = Array.from({ length: CARS }, () => makeDriver(random));
  const reaction = Array.from({ length: CARS }, () => 0.05 + random() * 0.25);
  const profiles = drivers.map((d) => speedProfile(track, top * d.top, lateralGrip * d.grip * d.grip, BRAKING * scale * d.braking));
  const neutral = speedProfile(track, top, lateralGrip, BRAKING * scale);

  // Curvas donde alguien se puede equivocar: el punto de frenada antes de cada vértice lento.
  const corners: { trigger: number; outside: number }[] = [];
  const span = Math.max(2, Math.round((3 * track.halfWidth) / track.step));
  for (let i = 0; i < n; i++) {
    const v = neutral[i]!;
    if (v > 0.82 * top) continue;
    let lowest = true;
    for (let k = -span; k <= span && lowest; k++) {
      const other = neutral[(i + k + n) % n]!;
      lowest = k === 0 || other > v || (other === v && k > 0);
    }
    if (!lowest) continue;
    const brakingDistance = (top * top - v * v) / (2 * BRAKING * scale);
    corners.push({ trigger: i * track.step - brakingDistance - carLength, outside: track.turn[i]! > 0 ? -1 : 1 });
  }

  const S = new Float64Array(CARS);
  const Y = new Float64Array(CARS);
  const V = new Float64Array(CARS);
  const VY = new Float64Array(CARS);
  const want = new Float64Array(CARS);
  const carried = new Float64Array(CARS);
  const attack = new Int8Array(CARS).fill(-1);
  const attackSide = new Int8Array(CARS);
  const attackSince = new Float64Array(CARS);
  const calmUntil = new Float64Array(CARS);
  const defendY = new Float64Array(CARS);
  const defendUntil = new Float64Array(CARS);
  const nextDefence = new Float64Array(CARS);
  const incidents: Incident[] = [];
  const current: (Incident | null)[] = Array.from({ length: CARS }, () => null);
  /** Si el auto que hace un trompo sigue deslizando, y hasta cuándo se queda quieto después. */
  const sliding = new Uint8Array(CARS);
  const restUntil = new Float64Array(CARS);
  const runoffLimit = track.halfWidth + track.kerbWidth + RUNOFF * scale;
  /** Si el que se fue largo ya pisó la grava en esta salida: se sortea el trompo una sola vez. */
  const touchedGrass = new Uint8Array(CARS);
  const gravel = track.halfWidth + track.kerbWidth * 0.5;
  const spinOut = (car: number, t: number, cause: Incident['cause'], other?: number) => {
    const before = current[car];
    // La salida larga termina donde empieza el trompo: las dos cosas no se superponen.
    if (before) before.end = t;
    const spin: Incident = { car, kind: 'spin', cause, start: t, end: t + SPIN_SECONDS, side: before?.side ?? 0, ...(other === undefined ? {} : { other }) };
    incidents.push(spin);
    current[car] = spin;
    sliding[car] = 1;
    attack[car] = -1;
  };
  // En pasos enteros: restar tiempos en coma flotante haría que dos vueltas iguales se desempataran por redondeo.
  const lapStartStep = Array.from({ length: CARS }, () => -1);
  let bestLapSteps = Infinity;
  const fastestLaps: Race['fastestLaps'] = [];
  qualifying.forEach((car, slot) => {
    S[car] = grid[slot]!.s;
    Y[car] = grid[slot]!.lateral;
  });
  const finish = Array.from({ length: CARS }, () => Infinity);
  const podium: number[] = [];

  const wrap = (d: number) => d - L * Math.round(d / L);
  const overBridge = (s: number) => {
    if (!track.bridge) return false;
    const along = s - L * Math.floor(s / L);
    return along > track.bridge.from - carLength && along < track.bridge.to + carLength;
  };
  const sampled = (values: Float64Array, s: number) => {
    const f = (s - L * Math.floor(s / L)) / track.step;
    const i0 = Math.min(n - 1, Math.floor(f));
    const a = values[i0]!;
    return a + (values[(i0 + 1) % n]! - a) * (f - i0);
  };
  // Quien va adelante es quien está a menos de 1,05 anchos de costado, y quien va a la par queda a 1,12 o más: así
  // nunca se confunde uno con otro (ver el test de autos encimados).
  const sideGap = carWidth * 1.12;
  const nearestAhead = (car: number, s: number, y: number, positions: Float64Array, laterals: Float64Array, width = 1.05) => {
    let ahead = -1;
    let gap = Infinity;
    for (let j = 0; j < CARS; j++) {
      if (j === car || Math.abs(laterals[j]! - y) >= carWidth * width) continue;
      const d = wrap(positions[j]! - s);
      if (d > 0 && d < gap) [ahead, gap] = [j, d];
    }
    return { ahead, gap };
  };

  const samples: { s: number[]; lateral: number[] }[] = Array.from({ length: CARS }, () => ({ s: [], lateral: [] }));
  const record = () => samples.forEach((sample, car) => (sample.s.push(S[car]!), sample.lateral.push(Y[car]!)));
  record();

  /** Hacia dónde quiere ir de costado: la trazada, o atacar, defenderse o salirse tras un error. */
  const lateralTarget = (car: number, t: number): number => {
    const s = S[car]!;
    const y = Y[car]!;
    const oops = current[car];
    if (oops) return oops.kind === 'wide' ? oops.side * (track.halfWidth + track.kerbWidth * 0.6) : y;
    if (finish[car]! < Infinity) return sampled(line, s);

    // Un hueco para pasar: dentro de la pista y sin otro auto ahí, ni a la par ni un poco más adelante.
    const opening = (rival: number, side: number): number | null => {
      const wanted = Y[rival]! + side * carWidth * 1.3;
      if (Math.abs(wanted) > roadLimit) return null;
      for (let other = 0; other < CARS; other++) {
        if (other === car || other === rival) continue;
        const lead = wrap(S[other]! - s);
        if (lead > -carLength * 1.2 && lead < carLength * 3 && Math.abs(Y[other]! - wanted) < sideGap) return null;
      }
      return wanted;
    };

    const rival = attack[car]!;
    if (rival >= 0) {
      const gap = wrap(S[rival]! - s);
      if (gap < -carLength * 1.3) attack[car] = -1;
      else if (gap > carLength * 5 || t - attackSince[car]! > 5) {
        attack[car] = -1;
        calmUntil[car] = t + 2;
      } else if (gap <= carLength) {
        // Ya a la par: se sostiene la línea, aunque el lugar se achique.
        return clamp(Y[rival]! + attackSide[car]! * carWidth * 1.3, roadLimit);
      } else {
        const here = opening(rival, attackSide[car]!);
        if (here !== null) return here;
        const there = opening(rival, -attackSide[car]!);
        if (there !== null) {
          attackSide[car] = -attackSide[car]!;
          return there;
        }
        attack[car] = -1;
        calmUntil[car] = t + 0.5;
      }
    }

    const { ahead, gap } = nearestAhead(car, s, y, S, Y, 1.6);
    if (ahead >= 0 && gap < carLength * 2.5 && t >= calmUntil[car]! && V[car]! > top * 0.3 && want[car]! > V[ahead]! * 1.01) {
      // Por adentro de la curva que viene, o por donde haya más lugar si es recta.
      const coming = sampled(track.turn, s + carLength * 8) * 3 * track.halfWidth;
      const preferred = Math.abs(coming) > 0.3 ? (coming > 0 ? 1 : -1) : Y[ahead]! > 0 ? -1 : 1;
      for (const side of [preferred, -preferred]) {
        const wanted = opening(ahead, side);
        if (wanted === null) continue;
        attack[car] = ahead;
        attackSide[car] = side;
        attackSince[car] = t;
        return wanted;
      }
    }

    if (defendUntil[car]! > t) return defendY[car]!;
    for (let attacker = 0; attacker < CARS; attacker++) {
      if (attack[attacker] !== car || t < nextDefence[car]! || drivers[car]!.aggression < 0.45) continue;
      const behind = wrap(s - S[attacker]!);
      // Se cierra la puerta solo antes de que el otro se ponga a la par: después sería chocarlo.
      if (behind < carLength * 0.7 || behind > carLength * 2.5) continue;
      defendY[car] = clamp(y + attackSide[attacker]! * carWidth, roadLimit);
      defendUntil[car] = t + 1.2;
      nextDefence[car] = t + 5;
      return defendY[car]!;
    }
    return sampled(line, s);
  };

  const asked = plausibleBoosts(options.taps ?? [], lightsOut);
  let nextTap = 0;
  const boosts: Race['boosts'] = [];
  const boostUntil = new Float64Array(CARS);
  const boosting = (car: number, t: number) => t < boostUntil[car]!;

  let end = options.until ?? MAX_SECONDS;
  for (let step = 1; step * DT <= end; step++) {
    const t = step * DT;
    for (; nextTap < asked.length && asked[nextTap]!.start <= t; nextTap++) {
      const { car } = asked[nextTap]!;
      if (finish[car]! < Infinity) continue;
      boostUntil[car] = t + BOOST_SECONDS;
      boosts.push({ car, start: t, end: t + BOOST_SECONDS });
    }
    const prevS = S.slice();
    const prevY = Y.slice();
    const prevV = V.slice();

    for (let car = 0; car < CARS; car++) {
      const s = prevS[car]!;
      const y = prevY[car]!;
      const v = prevV[car]!;
      const driver = drivers[car]!;
      const oops = current[car];
      let desired = 0;
      if (t >= lightsOut + reaction[car]!) {
        const bend = sampled(corner, s);
        const progress = Math.max(0, Math.min(1, (s - startS) / (laps * L)));
        desired = sampled(profiles[car]!, s) * (1 - driver.wear * progress * bend);
        desired *= 1 - (OFF_LINE * Math.abs(y - sampled(line, s)) * bend) / (2 * track.halfWidth);
        const tow = nearestAhead(car, s, y, prevS, prevY, 0.9);
        const towing = tow.ahead >= 0 && tow.gap > carLength * 1.05 && tow.gap < carLength * 5;
        // La velocidad ganada detrás de otro se conserva un rato: es la que permite completar el adelantamiento.
        if (bend < 0.25) {
          const boost = towing ? SLIPSTREAM * (1 - tow.gap / (carLength * 5)) : 0;
          carried[car] = Math.max(boost, carried[car]! - TOW_FADE * DT);
          desired *= 1 + carried[car]!;
        } else {
          carried[car] = 0;
          if (towing && tow.gap < carLength * 2.5) desired *= 1 - DIRTY_AIR;
        }
        const pushing = attack[car]! >= 0 && t - attackSince[car]! < 3;
        for (let other = 0; other < CARS && !pushing; other++) {
          const lead = wrap(prevS[other]! - s);
          if (other !== car && lead > 0 && lead < carLength * 1.03 && desired < prevV[other]! * 1.01) {
            desired *= 1 - YIELD;
            break;
          }
        }
        if (boosting(car, t)) desired *= 1 + BOOST;
        if (oops?.kind === 'wide') desired = Math.min(desired, 0.7 * sampled(profiles[car]!, s));
        if (oops?.kind === 'spin') desired = sliding[car] || t < restUntil[car]! ? 0 : top * 0.3;
        if (finish[car]! < Infinity) desired = Math.min(desired, top * 0.45);
      }
      want[car] = desired;

      const { ahead, gap } = nearestAhead(car, s, y, prevS, prevY);
      if (ahead >= 0 && gap < carLength * 2.5) desired = Math.min(desired, Math.max(0, prevV[ahead]! + (gap - carLength * 1.15) * 2.5));

      const accelerate = ACCELERATION * scale * driver.acceleration * (1 - (0.5 * v) / top);
      // Deslizando no frena el piloto sino el roce de las gomas de costado, y bastante más afuera del asfalto.
      const brake = oops?.kind === 'spin' && sliding[car] ? (Math.abs(y) > gravel ? GRAVEL_DRAG : SLIDE_DRAG) * scale : BRAKING * scale * driver.braking;
      V[car] = desired > v ? Math.min(desired, v + accelerate * DT) : Math.max(desired, v - brake * DT);
      S[car] = s + V[car]! * DT;
    }

    // Nunca dos autos encimados: si uno alcanzó al de adelante en su línea, queda pegado detrás.
    for (let pass = 0; pass < 3; pass++) {
      for (let car = 0; car < CARS; car++) {
        const { ahead, gap } = nearestAhead(car, S[car]!, Y[car]!, S, Y);
        if (ahead >= 0 && gap < carLength * 1.02) {
          S[car] = Math.max(prevS[car]!, S[car]! - (carLength * 1.02 - gap));
          V[car] = Math.min(V[car]!, V[ahead]!);
        }
      }
    }

    for (let car = 0; car < CARS; car++) {
      const y = Y[car]!;
      const oops = current[car];
      const target = lateralTarget(car, t);
      if (oops?.kind === 'spin' && sliding[car]) {
        // Sin agarre sigue derecho mientras la pista dobla: visto desde la pista, se va hacia afuera de la curva.
        const outward = -sampled(track.turn, S[car]!) * V[car]! * V[car]!;
        const drag = Math.abs(y) > gravel ? 2.2 : 1;
        VY[car] = (VY[car]! + outward * DT) * (1 - drag * DT);
      }
      // De costado se mueve como mucho a un tercio de lo que avanza: un auto no se desliza de lado.
      const maxSpeed = Math.min(LATERAL_SPEED * scale, V[car]! * 0.35) * (oops ? 1.3 : 1);
      const desiredVY = clamp((target - y) * 4, maxSpeed);
      if (!(oops?.kind === 'spin' && sliding[car])) VY[car] = VY[car]! + clamp(desiredVY - VY[car]!, LATERAL_ACCELERATION * scale * DT);
      // Arriba del puente no hay escapatoria: la baranda lo contiene.
      const bound = Math.max(oops?.kind === 'spin' ? (overBridge(S[car]!) ? grassLimit : runoffLimit) : oops?.kind === 'wide' ? grassLimit : roadLimit, Math.abs(y));
      let next = clamp(y + VY[car]! * DT, bound);
      // De costado no se acerca a quien tiene a la par: como mucho queda a sideGap, o donde estaba si ya estaba cerca.
      for (let other = 0; other < CARS; other++) {
        if (other === car || Math.abs(wrap(S[other]! - S[car]!)) >= carLength * 1.03) continue;
        const theirs = Y[other]!;
        next = theirs >= y ? Math.min(next, Math.max(theirs - sideGap, y)) : Math.max(next, Math.min(theirs + sideGap, y));
      }
      VY[car] = (next - y) / DT;
      Y[car] = next;
    }

    for (let car = 0; car < CARS; car++) {
      const oops = current[car];
      if (oops?.kind === 'spin' && sliding[car] && V[car]! < 0.02 * top) {
        sliding[car] = 0;
        restUntil[car] = t + SPIN_REST;
        oops.settled = t;
        oops.end = Math.min(oops.end, t + SPIN_REST + SPIN_RECOVERY);
      }
      if (oops && t >= oops.end) {
        if (oops.kind === 'spin' && oops.settled === undefined) oops.settled = t;
        current[car] = null;
        sliding[car] = 0;
        touchedGrass[car] = 0;
      }
      const wide = current[car];
      if (wide?.kind === 'wide' && !touchedGrass[car] && finish[car] === Infinity && Math.abs(Y[car]!) > gravel) {
        touchedGrass[car] = 1;
        // Parado o casi, no hay con qué hacer un trompo: se sortea igual, para no cambiar el resto de la carrera.
        if (random() < GRASS_SPIN * (0.6 + drivers[car]!.aggression * 0.8) && V[car]! > 0.35 * top) {
          spinOut(car, t, 'grass');
          VY[car] = VY[car]! + wide.side * GRASS_KICK * scale;
        }
      }
    }

    const racing = (car: number) => !current[car] && finish[car]! === Infinity && t >= lightsOut + 2;
    for (let car = 0; car < CARS; car++) {
      if (!racing(car)) continue;
      for (const bend of corners) {
        if (Math.floor((prevS[car]! - bend.trigger) / L) === Math.floor((S[car]! - bend.trigger) / L)) continue;
        let pressure = 0;
        let alongside = -1;
        for (let other = 0; other < CARS; other++) {
          if (other === car) continue;
          const behind = wrap(S[car]! - S[other]!);
          if (behind > -carLength && behind < carLength * 1.5) pressure = 1;
          // Se sortea solo desde el que ataca: los dos cruzan la frenada casi juntos y no hay que sortear dos veces.
          if (attack[car] === other && Math.abs(behind) < carLength * 1.03 && Math.abs(Y[other]! - Y[car]!) < sideGap * 1.15 && racing(other)) {
            alongside = other;
          }
        }
        if (alongside >= 0) {
          const aggression = Math.max(drivers[car]!.aggression, drivers[alongside]!.aggression);
          if (random() < CONTACT_CHANCE * (0.4 + aggression)) {
            // Al tocarse en la curva, el que va por afuera es el que pierde la cola.
            const outer = Y[car]! * bend.outside > Y[alongside]! * bend.outside ? car : alongside;
            const inner = outer === car ? alongside : car;
            spinOut(outer, t, 'contact', inner);
            current[outer]!.side = bend.outside;
            // El golpe lo saca hacia afuera con lo que traía, y al otro le cuesta velocidad.
            VY[outer] = VY[outer]! + bend.outside * CONTACT_KICK * scale;
            V[inner] = V[inner]! * (1 - CONTACT_LOSS);
            break;
          }
        }
        const risk = boosting(car, t) ? BOOST_RISK : 1;
        if (random() >= ERROR_CHANCE * (0.4 + drivers[car]!.aggression) * (1 + pressure) * risk) continue;
        const mistake: Incident = { car, kind: 'wide', cause: 'mistake', start: t, end: t + WIDE_SECONDS, side: bend.outside };
        incidents.push(mistake);
        current[car] = mistake;
        attack[car] = -1;
        break;
      }
    }

    for (let car = 0; car < CARS; car++) {
      const lap = Math.floor((S[car]! - startS) / L);
      if (lap !== Math.floor((prevS[car]! - startS) / L) && lap >= 1) {
        // La primera vuelta arranca parado: no cuenta para la vuelta más rápida.
        const lapSteps = lapStartStep[car]! < 0 ? Infinity : step - lapStartStep[car]!;
        if (lapSteps < bestLapSteps) {
          bestLapSteps = lapSteps;
          fastestLaps.push({ car, time: t, lapTime: lapSteps * DT });
        }
        lapStartStep[car] = step;
      }
      if (finish[car] === Infinity && S[car]! - startS >= laps * L) {
        finish[car] = t;
        podium.push(car);
        if (podium.length === 1 && options.until === undefined) end = Math.min(MAX_SECONDS, t + COOL_DOWN + (options.extend ?? 0));
      }
    }
    record();
  }

  for (const incident of incidents) if (incident.kind === 'spin' && incident.settled === undefined) incident.settled = incident.end;

  return {
    track,
    laps,
    period: (samples[0]!.s.length - 1) * DT,
    startS,
    lightsOn,
    lightsOut,
    grid,
    drivers,
    line,
    incidents,
    fastestLaps,
    finish,
    podium,
    carLength,
    carWidth,
    topSpeed: top,
    grip: lateralGrip,
    boosts,
    s: samples.map((sample) => Float64Array.from(sample.s)),
    lateral: samples.map((sample) => Float64Array.from(sample.lateral)),
  };
}

/** Tiempo dentro de la carrera en curso: la carrera se repite. */
export function raceTime(race: Race, time: number): number {
  return ((time % race.period) + race.period) % race.period;
}

function sampleAt(race: Race, car: number, t: number): { s: number; lateral: number } {
  const f = Math.max(0, Math.min(race.period, t)) / DT;
  const last = race.s[car]!.length - 1;
  const i0 = Math.min(last, Math.floor(f));
  const i1 = Math.min(last, i0 + 1);
  const k = f - i0;
  const s = race.s[car]!;
  const lateral = race.lateral[car]!;
  return { s: s[i0]! + (s[i1]! - s[i0]!) * k, lateral: lateral[i0]! + (lateral[i1]! - lateral[i0]!) * k };
}

function placeOnTrack(race: Race, s: number, lateral: number): Vec2 {
  const p = trackAt(race.track, s);
  return { x: p.x + p.nx * lateral, y: p.y + p.ny * lateral };
}

/** Lo más que se cruza un auto al doblar al límite, y al irse largo (radianes). */
const CORNER_SLIP = 0.2;
const WIDE_SLIP = 0.5;

/** Pose de un auto en el tiempo `t` de la carrera (ver raceTime). */
export function carAt(race: Race, car: number, t: number): CarPose {
  const now = sampleAt(race, car, t);
  const soon = sampleAt(race, car, t + DT);
  const position = placeOnTrack(race, now.s, now.lateral);
  const speedNow = soon.s - now.s;
  const speedSoon = sampleAt(race, car, t + 6 * DT).s - sampleAt(race, car, t + 5 * DT).s;
  const speed = speedNow / DT;
  // La trompa sigue la pista, girada según cuánto se corre de costado, sin pasar de lo que dobla un auto de verdad.
  const along = trackAt(race.track, now.s);
  // La normal es el avance girado en sentido horario: correrse hacia ella resta ángulo.
  const drift = speedNow > 1e-9 ? Math.atan2(soon.lateral - now.lateral, speedNow) : 0;
  const straight = Math.atan2(along.nx, -along.ny) - Math.max(-0.3, Math.min(0.3, drift));
  // Las ruedas apuntan hacia donde va a estar la trompa un poco más adelante: es lo que gira la pista en ese tramo.
  const ahead = trackAt(race.track, now.s + race.carLength * 0.8);
  let bend = Math.atan2(ahead.nx, -ahead.ny) - Math.atan2(along.nx, -along.ny);
  bend -= 2 * Math.PI * Math.round(bend / (2 * Math.PI));
  // Al límite la cola se abre: la trompa apunta hacia adentro de la curva, más cuanto más fuerza de costado lleva.
  const f = (now.s - race.track.length * Math.floor(now.s / race.track.length)) / race.track.step;
  const i0 = Math.min(race.track.count - 1, Math.floor(f));
  const turn = race.track.turn[i0]! + (race.track.turn[(i0 + 1) % race.track.count]! - race.track.turn[i0]!) * (f - i0);
  const load = Math.max(-1.2, Math.min(1.2, (turn * speed * speed) / race.grip));
  let cross = -CORNER_SLIP * load * Math.abs(load);
  let slide = Math.min(1, Math.abs(load) * Math.abs(load) * 0.55);
  let spinning = false;
  for (const incident of race.incidents) {
    if (incident.car !== car || t < incident.start || t >= incident.end) continue;
    if (incident.kind === 'wide') {
      // Se pasa de largo, corrige de golpe y la cola se va: un latigazo hacia afuera que se acomoda solo.
      const progress = (t - incident.start) / (incident.end - incident.start);
      const whip = Math.sin(Math.PI * Math.min(1, progress * 1.25)) * (1 - 0.4 * progress);
      cross += incident.side * WIDE_SLIP * whip;
      slide = Math.max(slide, whip);
    } else {
      const settled = incident.settled ?? incident.end;
      const progress = Math.min(1, (t - incident.start) / Math.max(DT, settled - incident.start));
      // Una vuelta entera si se frenó enseguida, dos si venía rápido: siempre termina mirando hacia adelante.
      const turns = settled - incident.start > 0.9 ? 2 : 1;
      cross = (incident.side || 1) * 2 * Math.PI * turns * (1 - (1 - progress) * (1 - progress));
      slide = progress < 1 ? 1 : 0;
      spinning = progress < 1;
    }
  }
  return {
    position,
    heading: straight + cross,
    lap: Math.floor((now.s - race.startS) / race.track.length),
    braking: speedNow > 0 && speedSoon < speedNow * 0.995,
    distance: now.s,
    speed,
    // Contravolante: las ruedas siguen apuntando hacia donde va el auto, no hacia donde mira.
    steer: spinning ? 0 : Math.max(-0.6, Math.min(0.6, bend * 2.2 - cross)),
    lateral: now.lateral,
    slide,
  };
}

/** Vueltas completas del puntero en el tiempo `t`. */
export function leaderLaps(race: Race, t: number): number {
  let best = -Infinity;
  for (let car = 0; car < CARS; car++) best = Math.max(best, sampleAt(race, car, t).s);
  return Math.max(0, Math.floor((best - race.startS) / race.track.length));
}

/** Autos en orden de carrera en el tiempo `t`: primero los que ya llegaron, por orden de llegada. */
export function standings(race: Race, t: number): number[] {
  const distance = Array.from({ length: CARS }, (_, car) => sampleAt(race, car, t).s);
  const arrival = (car: number) => (race.finish[car]! <= t ? race.finish[car]! : Infinity);
  return Array.from({ length: CARS }, (_, car) => car).sort((a, b) => {
    const [arrivedA, arrivedB] = [arrival(a), arrival(b)];
    if (arrivedA !== arrivedB) return arrivedA < arrivedB ? -1 : 1;
    return distance[b]! - distance[a]!;
  });
}

/** Quién tiene la vuelta más rápida en el tiempo `t`, o null si todavía nadie completó una vuelta lanzada. */
export function fastestLapAt(race: Race, t: number): number | null {
  let holder: number | null = null;
  for (const record of race.fastestLaps) if (record.time <= t) holder = record.car;
  return holder;
}
