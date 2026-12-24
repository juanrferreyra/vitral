import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { MAX_TAPS_PER_DEVICE, TAP_INTERVAL_MS, type SceneTap } from '@vitral/shared/protocol';
import { seededRandom } from '../random';

/** Velocidad de la cabeza, en escalas por segundo: siempre la misma, vaya adonde vaya. */
export const SPEED = 0.45;
/** Segundos que dura, en promedio, una fruta del recorrido: marca el ritmo con que crece el cuerpo. */
export const SEG = 2.2;
/** Frutas seguidas en la misma pantalla antes de pasar a la siguiente del camino. */
const PER_SCREEN = 2;
/** Frutas por vuelta de crecimiento: después la serpiente vuelve a achicarse y empieza de nuevo. */
export const CYCLE = 30;
/** Largo del cuerpo (relativo a la escala) al empezar y lo que suma cada fruta. */
const BASE = 0.4;
const GROW = 0.045;
/** Cuánto se mece de costado mientras avanza por su recorrido (relativo a la escala) y cuántas veces por tramo. */
const SLITHER = 0.05;
const WAVES = 2;
/** Pedazos en que se mide cada tramo del recorrido para andarlo a velocidad pareja. */
const PIECES = 96;
/**
 * Cada cuánto la serpiente vuelve a empezar si la sacaron de su recorrido. Ir a buscar una fruta la atrasa, y ese
 * atraso depende de todos los toques anteriores; una pantalla que entra tarde solo conoce los recientes. Por eso, al
 * cerrar un turno en que la desviaron, se hunde y vuelve a salir sobre su recorrido: le alcanzan los toques de un turno.
 */
export const TURN = 60;
/** Segundos que tarda en hundirse al cerrar un turno en que la desviaron, y en volver a salir al empezar el siguiente. */
export const DIVE = 2.5;
export const EMERGE = 1.5;
/** Frutas tocadas que puede tener pendientes a la vez. */
export const PENDING = 3;
/** Lo más largo que llega a ser el cuerpo, en escalas. */
const LONGEST = BASE + GROW * (CYCLE - 1);
/** Cuánto hacia atrás se mira el recorrido de la cabeza para armar el cuerpo: lo que tarda en pasar el más largo. */
export const TRAIL_TIME = LONGEST / SPEED + 0.5;
/** Hasta cuánto atrás un toque puede cambiar lo que se ve: su turno entero y el cuerpo que todavía lo recuerda. */
export const RELEVANT = TURN + TRAIL_TIME;

export interface Fruit {
  at: Vec2;
  /** Lugar en el recorrido, o -1 si la puso alguien tocando. */
  index: number;
  /** Quién la puso tocando su pantalla, o null si es del recorrido. */
  device: number | null;
  /** Desde cuándo se ve y cuándo se la come. */
  since: number;
  eatenAt: number;
}

export interface RouteOptions {
  screens: Vec2[][];
  seed: number;
  owners: number[];
  scale: number;
}

const mix = (seed: number, k: number) => (Math.imul(seed ^ 0x2f6b1a93, 0x9e3779b1) + Math.imul(k + 1, 0x85ebca77)) >>> 0;
// Con raíz y no con hypot: de estas distancias salen tiempos, y tienen que dar igual en todos los navegadores.
const distance = (a: Vec2, b: Vec2) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** Punto al azar dentro de una pantalla, lejos de los bordes: en toda su anchura, o solo en su mitad izquierda o derecha. */
function pointIn(quad: Vec2[], random: () => number, half: 'left' | 'right' | null = null): Vec2 {
  const [from, span] = half === 'left' ? [0.1, 0.32] : half === 'right' ? [0.58, 0.32] : [0.15, 0.7];
  const [u, v] = [from + span * random(), 0.2 + 0.6 * random()];
  const top = { x: quad[0]!.x + (quad[1]!.x - quad[0]!.x) * u, y: quad[0]!.y + (quad[1]!.y - quad[0]!.y) * u };
  const bottom = { x: quad[3]!.x + (quad[2]!.x - quad[3]!.x) * u, y: quad[3]!.y + (quad[2]!.y - quad[3]!.y) * u };
  return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
}

/** Hacia dónde apunta la cabeza al pasar por `at`, viniendo de `from` y yendo a `to`: a mitad de camino entre los dos rumbos. */
function heading(from: Vec2, at: Vec2, to: Vec2): Vec2 {
  const [coming, going] = [distance(from, at) || 1, distance(at, to) || 1];
  const sum = { x: (at.x - from.x) / coming + (to.x - at.x) / going, y: (at.y - from.y) / coming + (to.y - at.y) / going };
  const size = distance(sum, { x: 0, y: 0 });
  // Si vuelve justo por donde vino, dobla de costado.
  return size > 1e-6 ? { x: sum.x / size, y: sum.y / size } : { x: -(to.y - at.y) / going, y: (to.x - at.x) / going };
}

/**
 * Curva de p1 a p2 que sale y llega apuntando a mitad de camino entre el tramo y sus vecinos, así la cabeza no dobla en
 * seco en cada fruta. Los rumbos no dependen de lo lejos que estén los vecinos: con una fruta lejana al lado, si no, el
 * tramo haría un rulo.
 */
function curve(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, u: number): Vec2 {
  const reach = distance(p1, p2);
  const [leaving, arriving] = [heading(p0, p1, p2), heading(p1, p2, p3)];
  const [u2, u3] = [u * u, u * u * u];
  const [start, end, out, into] = [2 * u3 - 3 * u2 + 1, 3 * u2 - 2 * u3, (u3 - 2 * u2 + u) * reach, (u3 - u2) * reach];
  return {
    x: start * p1.x + end * p2.x + out * leaving.x + into * arriving.x,
    y: start * p1.y + end * p2.y + out * leaving.y + into * arriving.y,
  };
}

/** Onda como un seno, de arcos de parábola: vale cero en cada entero y no usa nada que cambie entre navegadores. */
function wave(x: number): number {
  const arc = Math.floor(x);
  const y = x - arc;
  return (arc % 2 === 0 ? 4 : -4) * y * (1 - y);
}

/** Pantalla en la que caen las frutas del turno `m`: recorre el camino y, si es abierto, vuelve. */
function tour(m: number, count: number, closed: boolean): number {
  if (count === 1) return 0;
  const period = closed ? count : 2 * (count - 1);
  const k = ((m % period) + period) % period;
  return k < count ? k : period - k;
}

/** Un tramo del recorrido, de la fruta `index - 1` a la `index`, medido para andarlo a velocidad pareja. */
interface Stretch {
  at: (u: number) => Vec2;
  /** Largo acumulado al final de cada pedazo. */
  marks: number[];
  length: number;
}

interface Moment {
  time: number;
  at: Vec2;
}

/**
 * Un pedazo de lo que anda fuera de horario: derecho de un punto a otro, o por su recorrido desde la fruta `first`,
 * con `arc` de camino andado en `since`. Un toque corta el pedazo en `until` sin cambiarle nada más: lo ya andado queda
 * idéntico. `next` es la fruta del recorrido que le toca después.
 */
type Segment = { from: Moment; to: Moment; until: number; next: number } | { arc: number; since: number; until: number; first: number };

/** Un turno en que la desviaron: desde el primer toque que entró anda por estos pedazos, y al cerrar el turno se hunde. */
interface Outing {
  since: number;
  segments: Segment[];
  /** Las frutas que le pusieron y las que se comió desde que salió, del recorrido o no, en orden. */
  placed: Fruit[];
  eaten: Fruit[];
}

/**
 * Serpiente: recorre las pantallas de fruta en fruta, siempre a la misma velocidad, así que tarda en llegar a cada una
 * lo que haya de camino. Cuando alguien toca su pantalla le pone una fruta ahí: la serpiente deja lo que estaba haciendo y
 * va derecho a buscarla (y a las que le pongan mientras tanto, en orden); después sigue con las frutas de su recorrido,
 * atrasada lo que le llevó el paseo.
 *
 * Todo sale de la semilla y de la lista de toques, igual en todas las pantallas. Para eso los tiempos se calculan solo
 * con sumas, productos y raíces, y el atraso no se arrastra: sin toques la serpiente sigue un horario que sale solo de
 * la semilla, y al cerrar un turno en que la desviaron se hunde y vuelve a salir donde ese horario dice.
 */
export function buildRoute({ screens, seed, owners, scale }: RouteOptions, closed = true) {
  const speed = SPEED * scale;

  const spots = new Map<number, Vec2>();
  const spotOf = (index: number): Vec2 => {
    let spot = spots.get(index);
    if (!spot) {
      const random = seededRandom(mix(seed, index));
      // Las dos frutas de cada pantalla van en mitades distintas: si cayeran juntas, casi no habría camino entre ellas.
      const half = ((index % PER_SCREEN) + PER_SCREEN) % PER_SCREEN === 0 ? 'left' : 'right';
      spots.set(index, (spot = pointIn(screens[tour(Math.floor(index / PER_SCREEN), screens.length, closed)]!, random, half)));
    }
    return spot;
  };

  const stretches = new Map<number, Stretch>();
  const stretchOf = (index: number): Stretch => {
    let stretch = stretches.get(index);
    if (!stretch) {
      const [p0, p1, p2, p3] = [index - 2, index - 1, index, index + 1].map(spotOf) as [Vec2, Vec2, Vec2, Vec2];
      const at = (u: number): Vec2 => {
        const point = curve(p0, p1, p2, p3, u);
        // Se mece de costado, con la onda en cero en cada fruta para que la boca llegue justo.
        const ahead = curve(p0, p1, p2, p3, Math.min(1, u + 0.01));
        const behind = curve(p0, p1, p2, p3, Math.max(0, u - 0.01));
        const length = distance(ahead, behind) || 1;
        const side = wave(u * WAVES) * SLITHER * scale;
        return { x: point.x - ((ahead.y - behind.y) / length) * side, y: point.y + ((ahead.x - behind.x) / length) * side };
      };
      const marks: number[] = [];
      let [length, previous] = [0, at(0)];
      for (let piece = 1; piece <= PIECES; piece++) {
        const here = at(piece / PIECES);
        length += distance(here, previous);
        marks.push(length);
        previous = here;
      }
      stretches.set(index, (stretch = { at, marks, length }));
    }
    return stretch;
  };

  /** Camino andado al llegar a cada fruta del recorrido: `reached[k]` para la fruta k, `before[k]` para la −k. */
  const reached = [0];
  const before = [0];
  const reachedAt = (index: number): number => {
    if (index >= 0) {
      while (reached.length <= index) reached.push(reached.at(-1)! + stretchOf(reached.length).length);
      return reached[index]!;
    }
    while (before.length <= -index) before.push(before.at(-1)! - stretchOf(1 - before.length).length);
    return before[-index]!;
  };
  /** Cuándo se come la fruta `index` si la serpiente no sale de su recorrido. */
  const dueAt = (index: number) => reachedAt(index) / speed;

  /** Tramo en que cae un camino andado `walked`: el que termina en la primera fruta todavía no alcanzada. */
  const stretchAt = (walked: number): number => {
    if (walked < 0) {
      let index = 0;
      while (reachedAt(index - 1) > walked) index--;
      return index;
    }
    let high = 1;
    while (reachedAt(high) <= walked) high *= 2;
    let low = Math.floor(high / 2);
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (reachedAt(middle) <= walked) low = middle;
      else high = middle;
    }
    return high;
  };

  /** Punto del recorrido con `walked` de camino andado. */
  const pointAt = (walked: number): { at: Vec2; beat: number } => {
    const index = stretchAt(walked);
    const stretch = stretchOf(index);
    const into = walked - reachedAt(index - 1);
    let piece = 0;
    while (piece < PIECES - 1 && stretch.marks[piece]! <= into) piece++;
    const from = piece === 0 ? 0 : stretch.marks[piece - 1]!;
    const span = stretch.marks[piece]! - from;
    const u = (piece + (span > 0 ? Math.min(Math.max((into - from) / span, 0), 1) : 0)) / PIECES;
    return { at: stretch.at(u), beat: index - 1 + (stretch.length > 0 ? into / stretch.length : 0) };
  };
  /** Dónde está la cabeza en `t` si nadie la desvía, y cuántas frutas lleva (con decimales, dentro del tramo). */
  const onRoute = (t: number) => pointAt(t * speed);

  const between = (a: Moment, b: Moment, t: number): Vec2 => {
    const k = b.time > a.time ? Math.min(Math.max((t - a.time) / (b.time - a.time), 0), 1) : 1;
    return { x: a.at.x + (b.at.x - a.at.x) * k, y: a.at.y + (b.at.y - a.at.y) * k };
  };
  const straight = (from: Moment, to: Vec2): Moment => ({ time: from.time + distance(from.at, to) / speed, at: to });
  const walkedOn = (path: { arc: number; since: number }, t: number) => path.arc + speed * (t - path.since);

  /**
   * Lo que pasa en un turno desde el primer toque que entra, o null si nadie la desvió. Cada toque se suma a las frutas
   * pendientes o la saca de lo que estaba haciendo, y solo entra si llega a comérsela antes de hundirse: así un turno
   * no depende de los anteriores. Un toque nunca cambia lo que pasó antes de él.
   */
  const outingIn = (turn: number, taps: SceneTap[]): Outing | null => {
    const [opens, closes] = [turn * TURN, (turn + 1) * TURN];
    const sinks = closes - DIVE;
    const sorted = taps.filter((tap) => tap.at >= Math.max(opens, 0) && tap.at < sinks && owners.includes(tap.device)).sort((a, b) => a.at - b.at || a.device - b.device);
    const segments: Segment[] = [];
    const placed: Fruit[] = [];
    /** Dónde come la última fruta pendiente y qué fruta del recorrido le toca después. */
    let last: Moment | null = null;
    let next = 0;
    /** Lo que hace cuando no le quedan pendientes: derecho a la fruta `next` y de ahí por su recorrido, hasta `until`. */
    const resume = (from: Moment, until: number): Segment[] => {
      const back = straight(from, spotOf(next));
      if (until <= back.time) return [{ from, to: back, until, next }];
      return [{ from, to: back, until: back.time, next }, { arc: reachedAt(next), since: back.time, until, first: next }];
    };
    for (const tap of sorted) {
      const random = seededRandom(mix(seed ^ 0x51ed270b, Math.round(tap.at * 1000) * 64 + tap.device));
      const own = screens[owners.indexOf(tap.device)]!;
      // La fruta va donde se tocó; si el toque no dice dónde, o dice un lugar fuera de su pantalla, en cualquier punto de ella.
      const touched = tap.gesture?.from;
      const spot = touched && insideQuad(own, touched) ? { x: touched.x, y: touched.y } : pointIn(own, random);
      let from: Moment;
      let [wandered, after]: [Segment[], number] = [[], next];
      if (!last) {
        from = { time: tap.at, at: onRoute(tap.at).at };
        after = stretchAt(tap.at * speed);
      } else if (tap.at < last.time) {
        if (placed.filter((fruit) => fruit.eatenAt > tap.at).length >= PENDING) continue;
        from = last;
      } else {
        wandered = resume(last, tap.at);
        const current = wandered.at(-1)!;
        if ('arc' in current) {
          const walked = walkedOn(current, tap.at);
          from = { time: tap.at, at: pointAt(walked).at };
          after = stretchAt(walked);
        } else from = { time: tap.at, at: between(current.from, current.to, tap.at) };
      }
      const meal = straight(from, spot);
      if (meal.time > sinks) continue;
      segments.push(...wandered, { from, to: meal, until: meal.time, next: after });
      placed.push({ at: spot, index: -1, device: tap.device, since: tap.at, eatenAt: meal.time });
      [last, next] = [meal, after];
    }
    if (!last) return null;
    segments.push(...resume(last, closes));

    const eaten: Fruit[] = [];
    const seenSince = (index: number) => eaten.find((fruit) => fruit.index === index - 2)?.eatenAt ?? dueAt(index - 2);
    for (const segment of segments) {
      if ('arc' in segment) {
        const walked = walkedOn(segment, Math.min(segment.until, sinks));
        // Las que en horario tocan en el turno que sigue quedan para la que vuelve a salir: si no, se comerían dos veces.
        for (let index = segment.first; reachedAt(index) <= walked && dueAt(index) < closes; index++) {
          eaten.push({ at: spotOf(index), index, device: null, since: seenSince(index), eatenAt: segment.since + (reachedAt(index) - segment.arc) / speed });
        }
      } else {
        const fruit = placed.find((each) => each.at === segment.to.at && each.eatenAt === segment.until);
        if (fruit) eaten.push(fruit);
      }
    }
    return { since: placed[0]!.since, segments, placed, eaten };
  };

  /** Lo que pasó en cada turno para una lista de toques: se recalcula solo cuando la lista cambia. */
  const remembered = new WeakMap<SceneTap[], Map<string, Outing | null>>();
  const outingOf = (turn: number, taps: SceneTap[], until = Infinity): Outing | null => {
    if (turn < 0) return null;
    let known = remembered.get(taps);
    if (!known) remembered.set(taps, (known = new Map()));
    // Para lo que se ve en un momento solo cuentan los toques que ya hicieron efecto: la cantidad alcanza como clave.
    const counted = until === Infinity ? taps : taps.filter((tap) => tap.at <= until);
    const key = `${turn}:${counted.length}`;
    let outing = known.get(key);
    if (outing === undefined) known.set(key, (outing = outingIn(turn, counted)));
    return outing;
  };

  const turnOf = (t: number) => Math.floor(t / TURN);
  /** El turno desviado en que cae `t`, si para entonces ya había salido de su horario. */
  const outingAt = (t: number, taps: SceneTap[], until = Infinity): Outing | null => {
    const outing = outingOf(turnOf(t), taps, until);
    return outing && t >= outing.since ? outing : null;
  };
  const segmentAt = (outing: Outing, t: number) => outing.segments.find((each) => t < each.until) ?? outing.segments.at(-1)!;

  /** Cabeza en `t`; antes de 0 sigue el recorrido hacia atrás, así antes del play ya se ve el cuerpo entero. */
  const headAt = (t: number, taps: SceneTap[]): Vec2 => {
    const outing = outingAt(t, taps);
    if (!outing) return onRoute(t).at;
    const segment = segmentAt(outing, t);
    return 'arc' in segment ? pointAt(walkedOn(segment, t)).at : between(segment.from, segment.to, t);
  };

  /** Cuánto se la ve, de 0 a 1: se hunde al cerrar un turno en que la desviaron y vuelve a salir al empezar el siguiente. */
  const presenceAt = (t: number, taps: SceneTap[]): number => {
    const turn = turnOf(t);
    if (outingOf(turn, taps) && t >= (turn + 1) * TURN - DIVE) return Math.max(0, ((turn + 1) * TURN - t) / DIVE);
    if (outingOf(turn - 1, taps) && t < turn * TURN + EMERGE) return Math.max(0, (t - turn * TURN) / EMERGE);
    return 1;
  };

  /** Largo del cuerpo (en escalas) en `t`: crece con cada fruta que come, sea del recorrido o de las que le pusieron. */
  const bodyLength = (t: number, taps: SceneTap[]): number => {
    const time = Math.max(0, t);
    const outing = outingAt(time, taps);
    if (!outing) return lengthAt(onRoute(time).beat * SEG);
    const grown = outing.eaten.filter((fruit) => fruit.eatenAt <= time).length;
    return Math.min(LONGEST, lengthAt(onRoute(outing.since).beat * SEG) + GROW * grown);
  };

  const routeFruit = (index: number): Fruit => ({ at: spotOf(index), index, device: null, since: dueAt(index - 2), eatenAt: dueAt(index) });

  return {
    /** Frutas que se ven en `t`: las que le pusieron y todavía no comió, y las dos próximas del recorrido. */
    fruitsAt(t: number, taps: SceneTap[]): Fruit[] {
      const time = Math.max(0, t);
      const outing = outingAt(time, taps, time);
      if (!outing) return [0, 1].map((ahead) => routeFruit(stretchAt(time * speed) + ahead));
      const segment = segmentAt(outing, time);
      const next = 'arc' in segment ? stretchAt(walkedOn(segment, time)) : segment.next;
      const coming = [next, next + 1].map((index): Fruit => {
        const before = outing.eaten.find((fruit) => fruit.index === index - 2);
        const own = outing.eaten.find((fruit) => fruit.index === index);
        return { ...routeFruit(index), since: before?.eatenAt ?? Math.min(dueAt(index - 2), outing.since), eatenAt: own?.eatenAt ?? Infinity };
      });
      return [...outing.placed.filter((fruit) => fruit.since <= time && fruit.eatenAt > time), ...coming];
    },
    /** Cabeza en `t` y el recorrido hacia atrás que sigue el cuerpo, con el momento en que la cabeza pasó por ahí. */
    bodyAt(t: number, taps: SceneTap[], step: number): { at: Vec2; time: number }[] {
      const time = Math.max(0, t);
      const turn = turnOf(time);
      // La que vuelve a salir después de hundirse no tiene cuerpo de antes.
      const oldest = outingOf(turn - 1, taps) ? turn * TURN : -Infinity;
      const points: { at: Vec2; time: number }[] = [];
      let travelled = 0;
      const length = bodyLength(time, taps) * scale;
      let previous = headAt(time, taps);
      points.push({ at: previous, time });
      for (let back = step; back <= TRAIL_TIME && travelled < length && time - back >= oldest; back += step) {
        const at = headAt(time - back, taps);
        travelled += Math.hypot(at.x - previous.x, at.y - previous.y);
        points.push({ at, time: time - back });
        previous = at;
      }
      return points;
    },
    /** Frutas que se come en (from, to], en orden. */
    eatenBetween(from: number, to: number, taps: SceneTap[]): Fruit[] {
      const start = Math.max(from, 0);
      if (to <= start) return [];
      const eaten: Fruit[] = [];
      for (let turn = turnOf(start); turn <= turnOf(to); turn++) {
        const [opens, closes] = [turn * TURN, (turn + 1) * TURN];
        const outing = outingOf(turn, taps);
        // Las que comió en horario: todas las del turno, o las de antes de que la desviaran.
        const onTime = outing ? outing.since * speed : Infinity;
        for (let index = stretchAt(Math.max(opens, start) * speed) - 1; dueAt(index) < closes && dueAt(index) <= to; index++) {
          if (dueAt(index) >= opens && dueAt(index) > start && reachedAt(index) <= onTime) eaten.push(routeFruit(index));
        }
        if (outing) eaten.push(...outing.eaten.filter((fruit) => fruit.eatenAt > start && fruit.eatenAt <= to));
      }
      return eaten;
    },
    /** Si un toque de `device` en `at` pondría una fruta (y si la sala lo aceptaría). */
    canPlace(device: number, at: number, taps: SceneTap[]): boolean {
      const own = taps.filter((tap) => tap.device === device);
      if (own.length >= MAX_TAPS_PER_DEVICE || own.some((tap) => tap.at > at - TAP_INTERVAL_MS / 1000)) return false;
      const earlier = taps.filter((tap) => tap.at < at);
      const outing = outingIn(turnOf(at), [...earlier, { device, at }]);
      return outing !== null && outing.placed.some((fruit) => fruit.device === device && fruit.since === at);
    },
    head: headAt,
    lengthAt: bodyLength,
    presenceAt,
  };
}

export type Route = ReturnType<typeof buildRoute>;

/** Tramos que tarda en achicarse al cerrar una vuelta. */
const SHRINK = 3;

/** Largo del cuerpo (en escalas) cuando lleva `t / SEG` frutas: crece con cada una y, al cerrar una vuelta, se achica de a poco. */
export function lengthAt(t: number): number {
  const eaten = Math.max(0, Math.floor(t / SEG));
  const inCycle = eaten % CYCLE;
  const grown = BASE + GROW * inCycle;
  if (eaten < CYCLE || inCycle >= SHRINK) return grown;
  const u = (Math.max(0, t) / SEG - (eaten - inCycle)) / SHRINK;
  return Math.max(grown, BASE + GROW * (CYCLE - 1) * (1 - u));
}
