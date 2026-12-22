import type { Vec2 } from '@vitral/shared/geometry';
import { seededRandom } from '../random';
import { starsOf, type Star } from './play';
import { buildScript, CELEBRATION, platformEdge, poseAt, type HopperScript, type Pose } from './script';

/** Los obstáculos de una visita aparecen este tiempo antes de que llegue el personaje, salvo que la pantalla siga ocupada. */
export const AHEAD = 4;
/** Lo usado queda este tiempo después de que el personaje se fue (humo del cañón, rebote del resorte). */
export const LINGER = 1.5;
/** Duración de cada fundido al aparecer o desaparecer. */
export const FADE = 0.3;
/** Si una pantalla no se vuelve a visitar en estas vueltas, lo suyo se va igual: no hace falta armar más vueltas por adelantado. */
const REVISIT_LAPS = 12;
/** Vueltas que pueden tener algo a la vista a la vez: lo viejo dura hasta REVISIT_LAPS vueltas y lo nuevo aparece antes de empezar. */
export const SHOWN_LAPS = REVISIT_LAPS + 4;
/** Guiones que se guardan: los que se ven y los que hacen falta alrededor para calcular cuándo aparece y se va cada cosa. */
const KEPT_LAPS = 3 * REVISIT_LAPS + 8;
/** Con pocas pantallas una vuelta las recorre casi todas; con muchas, hasta este número de cruces. */
const MAX_CROSSINGS = 9;
/** Chance de saltar a una pantalla que no es vecina en el recorrido (con portal, cañón o resorte si queda lejos). */
const FAR_CHANCE = 0.2;

/** Cuándo se ve algo: aparece en `appear` (con fundido) y termina de irse en `vanish`, en tiempo de reproducción. */
export interface Span {
  appear: number;
  vanish: number;
}

export interface Lap {
  index: number;
  /** Momento de reproducción en que empieza. */
  start: number;
  script: HopperScript;
  /** Cuándo se ven los obstáculos de cada visita (mismo índice que `script.visits`). */
  spans: Span[];
  flag: Span;
  /** Estrellas en el aire: se van al rato de que el personaje deja la pantalla, aunque nadie las haya agarrado. */
  stars: (Star & { span: Span })[];
}

export interface CourseOptions {
  /** Contornos de las pantallas en el orden del camino que armó el director: las vecinas en esta lista están cerca. */
  screens: Vec2[][];
  closed: boolean;
  scale: number;
  seed: number;
}

/** Cuánto se ve algo en `t`: 0 fuera, 1 entero, con fundidos en las puntas. */
export function visibility(span: Span, t: number): number {
  return Math.max(0, Math.min(1, (t - span.appear) / FADE, (span.vanish - t) / FADE));
}

function lapSeed(seed: number, index: number): number {
  return (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(index + 1, 0xc2b2ae35)) >>> 0;
}

/**
 * Pantallas que recorre una vuelta: casi siempre a una vecina, a veces a una lejana; nunca termina donde empezó.
 * `cameAround`: la vuelta anterior terminó dando la vuelta sobre `start`, así que no se repite enseguida.
 */
export function routeFor(random: () => number, count: number, closed: boolean, start: number, cameAround = false): number[] {
  if (count === 1) return [0, 0];
  const neighbors = (i: number) => {
    const around = closed && count > 2 ? [(i + count - 1) % count, (i + 1) % count] : [i - 1, i + 1].filter((j) => j >= 0 && j < count);
    return [...new Set(around)];
  };
  const pick = <T>(options: T[]) => options[Math.floor(random() * options.length)]!;
  const crossings = 2 + Math.floor(random() * (Math.min(count + 1, MAX_CROSSINGS) - 1));
  const route = [start];
  let previous = cameAround ? start : -1;
  const step = () => {
    const current = route.at(-1)!;
    const near = neighbors(current);
    const others = Array.from({ length: count }, (_, j) => j).filter((j) => j !== current && !near.includes(j));
    // Con dos pantallas no hay lejanas: a veces da la vuelta sobre la misma (no dos veces seguidas), así no es siempre
    // ida y vuelta.
    const far = others.length > 0 || count > 2 || previous === current ? others : [current];
    let options = far.length > 0 && random() < FAR_CHANCE ? far : near;
    // Volver justo a la pantalla de la que vino se ve como un rebote: solo si no queda otra.
    if (options.length > 1) options = options.filter((j) => j !== previous);
    previous = current;
    route.push(pick(options));
  };
  for (let k = 0; k < crossings; k++) step();
  while (route.at(-1) === start) step();
  return route;
}

/**
 * Recorrido del Saltarín: vueltas que nunca se repiten, cada una armada con su propia semilla a partir de donde terminó
 * la anterior. Todo sale de la semilla del contenido, así que cada pantalla arma las mismas vueltas sin coordinarse,
 * aunque se sume tarde. Lo de cada pantalla queda hasta que el personaje vuelve a pasar por ella: ahí se cambia por lo nuevo.
 */
export function buildCourse({ screens, closed, scale, seed }: CourseOptions) {
  const floors = screens.map(platformEdge);
  /** Comienzo de cada vuelta; de las viejas se descarta el guion, que ya no hace falta. */
  const starts: number[] = [];
  /** Monedas de todas las vueltas anteriores a cada una: la cuenta sigue aunque el guion de las viejas se descarte. */
  const coinsBefore: number[] = [];
  const scripts: (HopperScript | undefined)[] = [];
  const done = new Map<number, Lap>();

  const grow = () => {
    const index = starts.length;
    const previous = scripts[index - 1];
    const random = seededRandom(lapSeed(seed, index));
    const [beforeGoal, goal] = previous ? previous.visits.slice(-2).map((visit) => visit.screen) : [-1, 0];
    const route = routeFor(random, screens.length, closed, goal!, beforeGoal === goal);
    starts.push(previous ? starts[index - 1]! + previous.period : 0);
    coinsBefore.push(previous ? coinsBefore[index - 1]! + previous.coins.length : 0);
    scripts.push(buildScript({ screens, scale, seed: Math.floor(random() * 2 ** 31), route, from: previous?.goal.at ?? null }));
    if (index >= KEPT_LAPS) {
      scripts[index - KEPT_LAPS] = undefined;
      done.delete(index - KEPT_LAPS);
    }
  };
  const ensure = (index: number) => {
    while (starts.length <= index) grow();
  };
  const scriptOf = (index: number) => {
    ensure(index);
    const script = scripts[index];
    // La reproducción solo avanza (salvo el adelanto de un play): nunca hace falta una vuelta tan vieja.
    if (!script) throw new Error(`La vuelta ${index} ya se descartó`);
    return script;
  };
  const startOf = (index: number) => {
    ensure(index);
    return starts[index]!;
  };

  type Ref = { lap: number; visit: number };
  const visitOf = (ref: Ref) => scriptOf(ref.lap).visits[ref.visit]!;
  const arriveOf = (ref: Ref) => startOf(ref.lap) + visitOf(ref).arrive;
  /** En la meta, lo del piso ya se usó al llegar a festejar (la bandera va aparte). */
  const leaveOf = (ref: Ref) => {
    const last = ref.visit === scriptOf(ref.lap).visits.length - 1;
    return startOf(ref.lap) + visitOf(ref).leave - (last ? CELEBRATION : 0);
  };
  /** Vuelve sobre la misma pantalla sin pasar por otra: lo nuevo no llegaría a aparecer después de que se vaya lo viejo. */
  const immediate = (a: Ref, b: Ref) => a.lap === b.lap && b.visit === a.visit + 1;

  /** Visita anterior a la misma pantalla (sin contar la que la precede sin pasar por otra), dentro del horizonte. */
  const previousOnScreen = (b: Ref): Ref | null => {
    const screen = visitOf(b).screen;
    for (let lap = b.lap; lap >= Math.max(0, b.lap - REVISIT_LAPS); lap--) {
      const visits = scriptOf(lap).visits;
      for (let visit = (lap === b.lap ? b.visit : visits.length) - 1; visit >= 0; visit--) {
        const candidate = { lap, visit };
        if (visits[visit]!.screen === screen && !immediate(candidate, b)) return candidate;
      }
    }
    return null;
  };
  const nextOnScreen = (a: Ref): Ref | null => {
    const screen = visitOf(a).screen;
    for (let lap = a.lap; lap <= a.lap + REVISIT_LAPS; lap++) {
      const visits = scriptOf(lap).visits;
      for (let visit = lap === a.lap ? a.visit + 1 : 0; visit < visits.length; visit++) {
        if (visits[visit]!.screen === screen) return { lap, visit };
      }
    }
    return null;
  };

  /** Momento del cambio entre lo de una visita y lo de la siguiente a la misma pantalla. */
  const handoff = (a: Ref, b: Ref) => {
    const leave = leaveOf(a);
    const arrive = arriveOf(b);
    // Lo viejo termina de irse después de usado y lo nuevo termina de aparecer antes de que llegue; si no da el
    // tiempo, primero se termina de usar lo viejo.
    const earliest = leave + FADE;
    const latest = arrive - FADE;
    if (latest < earliest) return earliest;
    return Math.min(latest, Math.max(Math.min(leave + LINGER, latest), arrive - AHEAD));
  };

  // Si la otra visita queda fuera del horizonte, lo viejo se va al empezar la última vuelta del horizonte y lo nuevo
  // aparece recién desde la vuelta anterior a la suya: así nunca se superponen.
  const appearOf = (b: Ref) => {
    const previous = previousOnScreen(b);
    if (previous) return handoff(previous, b);
    return b.lap === 0 ? arriveOf(b) - AHEAD : Math.max(arriveOf(b) - AHEAD, startOf(b.lap - 1));
  };
  const vanishOf = (a: Ref) => {
    const next = nextOnScreen(a);
    if (!next) return startOf(a.lap + REVISIT_LAPS);
    return immediate(a, next) ? leaveOf(a) + LINGER : handoff(a, next);
  };

  const lap = (index: number): Lap => {
    let found = done.get(index);
    if (!found) {
      const script = scriptOf(index);
      const spans = script.visits.map((_, visit) => ({ appear: appearOf({ lap: index, visit }), vanish: vanishOf({ lap: index, visit }) }));
      found = {
        index,
        start: startOf(index),
        script,
        spans,
        // La bandera aparece al empezar la vuelta, así se ve adónde va, y se muda a la meta siguiente al terminar el festejo.
        flag: { appear: startOf(index), vanish: startOf(index + 1) + FADE },
        stars: starsOf(script).map((star) => {
          const { appear, vanish } = spans[star.visit]!;
          return { ...star, span: { appear, vanish: Math.min(vanish, startOf(index) + script.visits[star.visit]!.takeoff + LINGER) } };
        }),
      };
      done.set(index, found);
    }
    return found;
  };

  const lapIndexAt = (t: number) => {
    ensure(0);
    while (starts.at(-1)! + scripts.at(-1)!.period <= t) grow();
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid]! <= t) low = mid;
      else high = mid - 1;
    }
    return low;
  };

  return {
    floors,
    size: scale * 0.22,
    lap,
    lapAt: (t: number) => lap(lapIndexAt(t)),
    /** Pose del personaje en un momento de la reproducción (antes de empezar, quieto en la largada). */
    poseAt(t: number): Pose {
      const index = lapIndexAt(t);
      return poseAt(scriptOf(index), t - startOf(index));
    },
    /** Monedas que agarró el personaje desde que empezó la reproducción hasta `t`. */
    coinsAt(t: number): number {
      // Antes de arrancar no se agarró ninguna, aunque la vuelta 0 ya se haya descartado.
      if (t <= 0) return 0;
      const index = lapIndexAt(t);
      const local = t - startOf(index);
      return coinsBefore[index]! + scriptOf(index).coins.filter((coin) => coin.time <= local).length;
    },
    /** Vueltas con algo a la vista en `t`, de la más vieja a la más nueva. */
    lapsShownAt(t: number): Lap[] {
      const current = lapIndexAt(Math.max(0, t));
      const shown: Lap[] = [];
      for (let index = Math.max(0, current + 3 - SHOWN_LAPS); index <= current + 2; index++) {
        const candidate = lap(index);
        if ([...candidate.spans, candidate.flag].some((span) => span.appear < t && t < span.vanish)) shown.push(candidate);
      }
      return shown;
    },
  };
}

export type Course = ReturnType<typeof buildCourse>;
