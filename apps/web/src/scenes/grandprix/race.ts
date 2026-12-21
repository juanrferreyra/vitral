import type { Vec2 } from '@vitral/shared/geometry';
import { seededRandom } from '../random';
import { buildTrack, trackAt, type Track } from './track';

export const CARS = 5;
const DT = 1 / 60;
/** Medidas y dinámica en unidades de `scale` (y de `scale` por segundo). */
const CAR_LENGTH = 0.1;
const CAR_WIDTH = 0.045;
const LANE_GAP = 0.06;
const TOP_SPEED = 1.2;
const CORNER_RADIUS_AT_TOP = 0.45;
const ACCELERATION = 0.8;
const BRAKING = 2.5;
const LANE_SPEED = 0.2;
/** Duración buscada de la carrera: define cuántas vueltas se dan. */
const RACE_SECONDS = 22;
const MAX_LAPS = 6;
const SECTORS = 4;
const LIGHT_STEP = 0.5;
const LIGHTS = 5;
const COOL_DOWN = 6;
const MAX_SECONDS = 240;

export interface Race {
  track: Track;
  laps: number;
  period: number;
  /** Distancia de la línea de largada/llegada sobre el circuito. */
  startS: number;
  /** Segundo en que se encienden las luces rojas (una cada LIGHT_STEP) y en que se apagan todas (largada). */
  lightsOn: number[];
  lightsOut: number;
  /** Grilla de largada: distancia y carril de cada puesto. */
  grid: { s: number; lane: number; lateral: number }[];
  finish: number[];
  /** Autos en orden de llegada. */
  podium: number[];
  carLength: number;
  carWidth: number;
  laneGap: number;
  /** Recorrido de cada auto (distancia acumulada y desplazamiento lateral) muestreado cada DT. */
  s: Float64Array[];
  lateral: Float64Array[];
}

export interface CarPose {
  position: Vec2;
  heading: number;
  /** Vueltas completas desde la largada (negativo en la grilla). */
  lap: number;
}

/**
 * Velocidad máxima en cada punto del circuito: lo que permite la curva, y antes de cada curva lo que permite frenar
 * a tiempo. Es la "línea de velocidad" que siguen los autos más rápidos.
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

/**
 * Simula la carrera completa de antemano a paso fijo. Depende solo del camino, la escala y la semilla, y usa
 * operaciones exactas (ver track.ts): todas las pantallas obtienen la misma carrera, auto por auto.
 */
export function buildRace(path: { points: Vec2[]; closed: boolean }, scale: number, seed: number): Race | null {
  const track = buildTrack(path, scale);
  if (!track) return null;
  const random = seededRandom(seed);
  const L = track.length;
  const carLength = CAR_LENGTH * scale;
  const carWidth = CAR_WIDTH * scale;
  const laneGap = LANE_GAP * scale;
  const top = TOP_SPEED * scale;
  const profile = speedProfile(track, top, (top * top) / (CORNER_RADIUS_AT_TOP * scale), BRAKING * scale);
  const laps = Math.max(1, Math.min(MAX_LAPS, Math.round((RACE_SECONDS * top * 0.85) / L)));
  const startS = Math.min(L * 0.25, carLength * 2.8);

  const lightsOn = Array.from({ length: LIGHTS }, (_, k) => 0.6 + k * LIGHT_STEP);
  const lightsOut = lightsOn.at(-1)! + 0.6 + random() * 0.6;

  // Clasificación: orden de la grilla al azar, filas de a tres un poco escalonadas para que entre en la recta.
  const qualifying = Array.from({ length: CARS }, (_, i) => i);
  for (let i = CARS - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [qualifying[i], qualifying[j]] = [qualifying[j]!, qualifying[i]!];
  }
  const grid = qualifying.map((_, slot) => {
    const [row, column] = [Math.floor(slot / 3), slot % 3];
    return { s: startS - carLength * (0.8 + row * 1.5 + column * 0.25), lane: column - 1, lateral: (column - 1) * laneGap };
  });

  const pace = Array.from({ length: CARS }, () => 1 - random() * 0.05);
  const form = Array.from({ length: CARS }, () => Array.from({ length: (laps + 1) * SECTORS }, () => 1 - random() * 0.035));
  const reaction = Array.from({ length: CARS }, () => 0.05 + random() * 0.25);

  const S = new Float64Array(CARS);
  const Y = new Float64Array(CARS);
  const V = new Float64Array(CARS);
  const lane = new Int8Array(CARS);
  qualifying.forEach((car, slot) => {
    S[car] = grid[slot]!.s;
    Y[car] = grid[slot]!.lateral;
    lane[car] = grid[slot]!.lane;
  });
  const finish = Array.from({ length: CARS }, () => Infinity);
  const podium: number[] = [];

  const wrap = (d: number) => d - L * Math.round(d / L);
  const profileAt = (s: number) => {
    const f = (s - L * Math.floor(s / L)) / track.step;
    const i0 = Math.min(track.count - 1, Math.floor(f));
    const a = profile[i0]!;
    return a + (profile[(i0 + 1) % track.count]! - a) * (f - i0);
  };
  const formAt = (car: number, s: number) => {
    const sector = Math.floor(((s - startS) / L) * SECTORS);
    return form[car]![Math.max(0, Math.min(form[car]!.length - 1, sector))]!;
  };
  const overlapping = (a: number, b: number) => Math.abs(a - b) < carWidth * 1.15;
  const nearestAhead = (car: number, s: number, y: number, positions: Float64Array, laterals: Float64Array) => {
    let ahead = -1;
    let gap = Infinity;
    for (let j = 0; j < CARS; j++) {
      if (j === car || !overlapping(laterals[j]!, y)) continue;
      const d = wrap(positions[j]! - s);
      if (d > 0 && d < gap) [ahead, gap] = [j, d];
    }
    return { ahead, gap };
  };
  const laneFree = (car: number, target: number) => {
    for (let k = 0; k < CARS; k++) {
      if (k === car) continue;
      const d = wrap(S[k]! - S[car]!);
      if (d > -carLength * 1.5 && d < carLength * 2.5 && (overlapping(Y[k]!, target * laneGap) || lane[k] === target)) return false;
    }
    return true;
  };

  const samples: { s: number[]; lateral: number[] }[] = Array.from({ length: CARS }, () => ({ s: [], lateral: [] }));
  const record = () => samples.forEach((sample, car) => (sample.s.push(S[car]!), sample.lateral.push(Y[car]!)));
  record();

  let end = MAX_SECONDS;
  for (let step = 1; step * DT <= end; step++) {
    const t = step * DT;
    const prevS = S.slice();
    const prevY = Y.slice();
    const prevV = V.slice();
    for (let car = 0; car < CARS; car++) {
      const s = prevS[car]!;
      const y = prevY[car]!;
      const finished = finish[car]! < Infinity;
      let desired = t < lightsOut + reaction[car]! ? 0 : profileAt(s) * pace[car]! * formAt(car, s);
      if (finished) desired = Math.min(desired, top * 0.45);

      const { ahead, gap } = nearestAhead(car, s, y, prevS, prevY);
      if (ahead >= 0 && !finished && gap < carLength * 4) desired *= 1.04;
      if (ahead >= 0 && gap < carLength * 1.8 && prevV[ahead]! < desired) {
        const settled = Math.abs(y - lane[car]! * laneGap) < 1e-9;
        if (settled && !finished) {
          const first = car % 2 ? 1 : -1;
          for (const target of [lane[car]! + first, lane[car]! - first]) {
            if (target >= -1 && target <= 1 && laneFree(car, target)) {
              lane[car] = target;
              break;
            }
          }
        }
        desired = Math.min(desired, Math.max(0, prevV[ahead]! + (gap - carLength * 1.15) * 2));
      }

      const v = prevV[car]!;
      V[car] = desired > v ? Math.min(desired, v + ACCELERATION * scale * DT) : Math.max(desired, v - BRAKING * scale * DT);
      S[car] = s + V[car]! * DT;
      const target = lane[car]! * laneGap;
      const move = LANE_SPEED * scale * DT;
      Y[car] = Math.abs(target - y) <= move ? target : y + (target > y ? move : -move);
    }

    // Nunca dos autos encimados: si uno alcanzó al de adelante en su carril, queda pegado detrás.
    for (let pass = 0; pass < 2; pass++) {
      for (let car = 0; car < CARS; car++) {
        const { ahead, gap } = nearestAhead(car, S[car]!, Y[car]!, S, Y);
        if (ahead >= 0 && gap < carLength * 1.02) {
          S[car] = S[car]! - (carLength * 1.02 - gap);
          V[car] = Math.min(V[car]!, V[ahead]!);
        }
      }
    }

    for (let car = 0; car < CARS; car++) {
      if (finish[car] === Infinity && S[car]! - startS >= laps * L) {
        finish[car] = t;
        podium.push(car);
        if (podium.length === 1) end = Math.min(MAX_SECONDS, t + COOL_DOWN);
      }
    }
    record();
  }

  return {
    track,
    laps,
    period: (samples[0]!.s.length - 1) * DT,
    startS,
    lightsOn,
    lightsOut,
    grid,
    finish,
    podium,
    carLength,
    carWidth,
    laneGap,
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

/** Pose de un auto en el tiempo `t` de la carrera (ver raceTime). */
export function carAt(race: Race, car: number, t: number): CarPose {
  const now = sampleAt(race, car, t);
  const soon = sampleAt(race, car, t + DT);
  const position = placeOnTrack(race, now.s, now.lateral);
  const ahead = soon.s - now.s > 1e-9 ? placeOnTrack(race, soon.s, soon.lateral) : placeOnTrack(race, now.s + race.carLength * 0.1, now.lateral);
  return {
    position,
    heading: Math.atan2(ahead.y - position.y, ahead.x - position.x),
    lap: Math.floor((now.s - race.startS) / race.track.length),
  };
}

/** Vueltas completas del puntero en el tiempo `t`. */
export function leaderLaps(race: Race, t: number): number {
  let best = -Infinity;
  for (let car = 0; car < CARS; car++) best = Math.max(best, sampleAt(race, car, t).s);
  return Math.max(0, Math.floor((best - race.startS) / race.track.length));
}
