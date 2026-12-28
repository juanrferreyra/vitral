import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { MAX_TAPS_PER_DEVICE, TAP_INTERVAL_MS, type SceneTap } from '@vitral/shared/protocol';
import { seededRandom } from '../random';

/** Velocidad de la cabeza, en escalas por segundo: siempre la misma, vaya adonde vaya. */
export const SPEED = 0.45;
/** Frutas seguidas en la misma pantalla antes de pasar a la siguiente del camino. */
const PER_SCREEN = 2;
/** Tipos de fruta común; después vienen la dorada, que vale por varias, y el hongo, que la achica. */
export const KINDS = 6;
export const GOLD = KINDS;
export const MUSHROOM = KINDS + 1;
/** Cada cuántas frutas del recorrido, en promedio, sale una dorada, y cuánto vale. */
const GOLD_EVERY = 9;
const GOLD_WORTH = 3;
/** Cuánto la achica un hongo, en frutas, y cuánto hay que mantener apretado para poner uno en vez de una fruta (s). */
const MUSHROOM_CUT = 5;
export const HOLD_FOR_MUSHROOM = 0.4;
/** Frutas que aguanta antes de mudar la piel: queda chica otra vez, con otro color, y la piel vieja se queda atrás. */
export const CAP = 60;
/** Largo del cuerpo (relativo a la escala) al empezar y lo que suma cada fruta. */
export const BASE = 0.4;
const GROW = 0.04;
/** Cuánto tarda el cuerpo en estirarse al comer y en achicarse por un hongo o una muda (s). */
const STRETCH = 0.5;
const SHRINK = 1.5;
/** Cuánto queda a la vista la piel que dejó al mudar (s). */
export const SHED = 4;
/**
 * Lo más cerrado que dobla al salir de su recorrido: el radio de giro (relativo a la escala) y cuánto gira en cada
 * paso. El coseno y el seno de ese ángulo van escritos: calculados, podrían no dar igual en todos los navegadores.
 */
const TURN_RADIUS = 0.16;
const TURN_STEP = 0.08;
const [TURN_COS, TURN_SIN] = [0.9968017063026194, 0.0799146939691727];
/** Al volver a su recorrido apunta un poco antes de la fruta, tanto como le falte: así llega ya con el rumbo del recorrido. */
const LINE_UP = 0.6;
/** Qué tan de frente tiene que quedar (coseno del ángulo) antes de encarar el tramo que la devuelve a su recorrido. */
const FACING = 0.75;
/** Frutas de su recorrido que puede pasar sin retomarlo del todo, antes de retomarlo como sea. */
const MOST_HOPS = 3;
/** Pasos que da como mucho una curva antes de rendirse e ir derecho: no debería pasar nunca. */
const MOST_STEPS = 4000;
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
export const LONGEST = BASE + GROW * CAP;
/** Cuánto hacia atrás se mira el recorrido de la cabeza para armar el cuerpo: lo que tarda en pasar el más largo. */
export const TRAIL_TIME = LONGEST / SPEED + 0.5;
/** Hasta cuánto atrás un toque puede cambiar lo que se ve: su turno entero, el cuerpo que todavía lo recuerda y la piel que dejó. */
export const RELEVANT = TURN + TRAIL_TIME + SHED;

export interface Fruit {
  at: Vec2;
  /** Lugar en el recorrido, o -1 si la puso alguien tocando. */
  index: number;
  /** Quién la puso tocando su pantalla, o null si es del recorrido. */
  device: number | null;
  /** Qué es: una fruta común (0 a KINDS - 1), la dorada o un hongo. */
  kind: number;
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

/** Dónde está la cabeza en un momento y hacia dónde apunta. */
interface Moment {
  time: number;
  at: Vec2;
  dir: Vec2;
}

/** Un camino desde donde estaba hasta `to`, adonde llega en `arrives` apuntando hacia `lands`. */
interface Detour {
  path: Stretch;
  since: number;
  to: Vec2;
  arrives: number;
  lands: Vec2;
  until: number;
  next: number;
  /** La fruta del recorrido que se come al empezar este camino, si sale de una. */
  eats?: number;
}

/**
 * Un pedazo de lo que anda fuera de horario: una curva de un punto a otro, o su recorrido desde la fruta `first`, con
 * `arc` de camino andado en `since`. Un toque corta el pedazo en `until` sin cambiarle nada más: lo ya andado queda
 * idéntico. `next` es la fruta del recorrido que le toca después.
 */
type Segment = Detour | { arc: number; since: number; until: number; first: number };

/** Algo que le cambió el largo: cuántas frutas sumó o perdió, y si fue una muda. */
interface Change {
  time: number;
  delta: number;
  molt: boolean;
}

/** Un turno en que la desviaron: desde el primer toque que entró anda por estos pedazos, y al cerrar el turno se hunde. */
interface Outing {
  since: number;
  segments: Segment[];
  /** Las frutas que le pusieron y las que se comió desde que salió, del recorrido o no, en orden. */
  placed: Fruit[];
  eaten: Fruit[];
  /** La última fruta que comió en horario antes de salir, y cómo le fue cambiando el largo desde entonces. */
  lastOnTime: number;
  changes: Change[];
}

/** Lo que vale cada cosa que come, en frutas. */
const worth = (kind: number) => (kind === GOLD ? GOLD_WORTH : kind === MUSHROOM ? -MUSHROOM_CUT : 1);
const smooth = (x: number) => x * x * (3 - 2 * x);

/** Mide una curva en pedazos para poder andarla a velocidad pareja. */
function measured(at: (u: number) => Vec2): Stretch {
  const marks: number[] = [];
  let [length, previous] = [0, at(0)];
  for (let piece = 1; piece <= PIECES; piece++) {
    const here = at(piece / PIECES);
    length += distance(here, previous);
    marks.push(length);
    previous = here;
  }
  return { at, marks, length };
}

/** Lo mismo para un camino hecho de puntos unidos por rectas. */
function threaded(points: Vec2[]): Stretch {
  const marks: number[] = [];
  let length = 0;
  for (let piece = 1; piece < points.length; piece++) marks.push((length += distance(points[piece]!, points[piece - 1]!)));
  const pieces = points.length - 1;
  const at = (u: number): Vec2 => {
    const along = Math.min(Math.max(u, 0), 1) * pieces;
    const piece = Math.min(pieces - 1, Math.floor(along));
    const [a, b] = [points[piece]!, points[piece + 1]!];
    return { x: a.x + (b.x - a.x) * (along - piece), y: a.y + (b.y - a.y) * (along - piece) };
  };
  return { at, marks, length };
}

/** En qué punto de la curva (de 0 a 1) se lleva `into` de camino andado. */
function along(stretch: Stretch, into: number): number {
  const pieces = stretch.marks.length;
  let [low, high] = [0, pieces - 1];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (stretch.marks[middle]! <= into) low = middle + 1;
    else high = middle;
  }
  const from = low === 0 ? 0 : stretch.marks[low - 1]!;
  const span = stretch.marks[low]! - from;
  return (low + (span > 0 ? Math.min(Math.max((into - from) / span, 0), 1) : 0)) / pieces;
}

/** Hacia dónde va de `a` a `b`, o `fallback` si son el mismo punto. */
function toward(a: Vec2, b: Vec2, fallback: Vec2): Vec2 {
  const size = distance(a, b);
  return size > 1e-12 ? { x: (b.x - a.x) / size, y: (b.y - a.y) / size } : fallback;
}

/**
 * Serpiente: recorre las pantallas de fruta en fruta, siempre a la misma velocidad, así que tarda en llegar a cada una
 * lo que haya de camino. Cuando alguien toca su pantalla le pone una fruta ahí (o un hongo, si mantiene apretado): la
 * serpiente deja lo que estaba haciendo y dobla hacia ella con una curva, sin girar en seco (y hacia las que le pongan
 * mientras tanto, en orden); después sigue con las frutas de su recorrido, atrasada lo que le llevó el paseo.
 *
 * Crece con cada fruta, más con las doradas, y un hongo la achica. Cuando ya no da más de larga, muda la piel.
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
      stretches.set(index, (stretch = measured(at)));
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
  const pointAt = (walked: number): Vec2 => {
    const index = stretchAt(walked);
    const stretch = stretchOf(index);
    const into = walked - reachedAt(index - 1);
    return stretch.at(along(stretch, into));
  };
  /** Dónde está la cabeza en `t` si nadie la desvía. */
  const onRoute = (t: number) => pointAt(t * speed);
  /** Hacia dónde apunta la cabeza con `walked` de camino andado por su recorrido. */
  const routeDir = (walked: number): Vec2 => toward(pointAt(walked - 0.005 * scale), pointAt(walked + 0.005 * scale), { x: 1, y: 0 });
  /** Con qué rumbo pasa por la fruta `index` de su recorrido. */
  const routeLands = (index: number) => heading(spotOf(index - 1), spotOf(index), spotOf(index + 1));

  /**
   * Camino desde donde está la cabeza, con el rumbo que trae, hasta `to`: va girando de a poco hacia allá, nunca más
   * cerrado que su radio de giro, y cuando ya apunta sigue derecho. Si la fruta le quedó tan cerca y al costado que no
   * llega a doblar, sigue de largo y da la vuelta. Con `lands`, además llega apuntando hacia ahí.
   */
  const lead = (from: Moment, to: Vec2, lands: Vec2 | null, next: number): Detour => {
    const radius = TURN_RADIUS * scale;
    const pace = radius * TURN_STEP;
    const points = [from.at];
    let [at, dir] = [from.at, from.dir];
    let passing = false;
    for (let step = 0; step < MOST_STEPS; step++) {
      const gap = distance(at, to);
      const straight = toward(at, to, dir);
      const aligned = dir.x * straight.x + dir.y * straight.y > 0 && Math.abs(dir.x * straight.y - dir.y * straight.x) <= TURN_SIN;
      // Ya apunta a la fruta: va derecho. Con rumbo de llegada, recién cuando está cerca; antes se sigue acomodando.
      const closing = !lands || gap <= 3 * radius;
      if (aligned && closing) break;
      // Cuanto más lejos está, más atrás de la fruta apunta: al acercarse se va alineando con el rumbo de llegada.
      const want = closing ? straight : toward(at, { x: to.x - lands!.x * gap * LINE_UP, y: to.y - lands!.y * gap * LINE_UP }, straight);
      const [ahead, aside] = [dir.x * want.x + dir.y * want.y, dir.x * want.y - dir.y * want.x];
      // Sigue de largo hasta alejarse lo suficiente como para que la fruta ya no pueda quedar adentro de ningún giro.
      if (passing && gap >= 2.2 * radius) passing = false;
      if (passing) {
        // Derecho, sin doblar.
      } else if (ahead > 0 && Math.abs(aside) <= TURN_SIN) dir = want;
      else {
        const side = aside >= 0 ? 1 : -1;
        // Si la fruta cae adentro del círculo que haría al doblar, girando no llega nunca: daría vueltas alrededor.
        const centre = { x: at.x - dir.y * side * radius, y: at.y + dir.x * side * radius };
        if (distance(centre, to) < radius) passing = true;
        else {
          const turned = { x: dir.x * TURN_COS - dir.y * side * TURN_SIN, y: dir.x * side * TURN_SIN + dir.y * TURN_COS };
          const size = Math.sqrt(turned.x * turned.x + turned.y * turned.y);
          dir = { x: turned.x / size, y: turned.y / size };
        }
      }
      at = { x: at.x + dir.x * pace, y: at.y + dir.y * pace };
      points.push(at);
    }
    points.push(to);
    const path = threaded(points);
    const arrives = from.time + path.length / speed;
    return { path, since: from.time, to, arrives, lands: toward(at, to, dir), until: arrives, next };
  };
  /**
   * De la fruta `index` de su recorrido a la siguiente, saliendo con el rumbo que trae y llegando con el del recorrido.
   * Si sale mirando para otro lado, primero gira con su radio de giro hasta quedar más o menos de frente: una sola
   * curva que tuviera que darse vuelta entera haría una horquilla.
   */
  const bridge = (from: Moment, index: number, force: boolean): { detour: Detour; joined: boolean } => {
    const [to, lands] = [spotOf(index + 1), routeLands(index + 1)];
    const pace = TURN_RADIUS * scale * TURN_STEP;
    const points = [from.at];
    const radius = TURN_RADIUS * scale;
    let [at, dir] = [from.at, from.dir];
    let passing = false;
    for (let step = 0; step < MOST_STEPS; step++) {
      const straight = toward(at, to, dir);
      const gap = distance(at, to);
      // De cerca no alcanza con mirarla de reojo: una curva corta que arranca torcida igual haría una horquilla.
      if (dir.x * straight.x + dir.y * straight.y >= (gap > 4 * radius ? FACING : TURN_COS)) break;
      if (passing && gap >= 2.2 * radius) passing = false;
      const side = dir.x * straight.y - dir.y * straight.x >= 0 ? 1 : -1;
      // Como al ir a buscar una fruta: si quedó adentro del giro, sigue de largo y vuelve.
      if (!passing && distance({ x: at.x - dir.y * side * radius, y: at.y + dir.x * side * radius }, to) < radius) passing = true;
      if (!passing) {
        const turned = { x: dir.x * TURN_COS - dir.y * side * TURN_SIN, y: dir.x * side * TURN_SIN + dir.y * TURN_COS };
        const size = Math.sqrt(turned.x * turned.x + turned.y * turned.y);
        dir = { x: turned.x / size, y: turned.y / size };
      }
      at = { x: at.x + dir.x * pace, y: at.y + dir.y * pace };
      points.push(at);
    }
    const reach = distance(at, to);
    // Llega con el rumbo del recorrido solo si eso no la obliga a darse vuelta sobre la marcha: si no, con el que trae,
    // y recién retoma su recorrido en la fruta siguiente.
    const chord = toward(at, to, dir);
    const joined = force || chord.x * lands.x + chord.y * lands.y >= 0;
    const settle = joined ? lands : chord;
    const plain = (u: number): Vec2 => {
      const [u2, u3] = [u * u, u * u * u];
      const [start, end, out, into] = [2 * u3 - 3 * u2 + 1, 3 * u2 - 2 * u3, (u3 - 2 * u2 + u) * reach, (u3 - u2) * reach];
      return { x: start * at.x + end * to.x + out * dir.x + into * settle.x, y: start * at.y + end * to.y + out * dir.y + into * settle.y };
    };
    for (let piece = 1; piece <= PIECES; piece++) {
      const u = piece / PIECES;
      const point = plain(u);
      // Se va meciendo cada vez más, hasta llegar meciéndose como en su recorrido: si no, al retomarlo daría un coletazo.
      const [ahead, behind] = [plain(Math.min(1, u + 0.01)), plain(Math.max(0, u - 0.01))];
      const length = distance(ahead, behind) || 1;
      const side = wave(u * WAVES) * SLITHER * scale * u;
      points.push({ x: point.x - ((ahead.y - behind.y) / length) * side, y: point.y + ((ahead.x - behind.x) / length) * side });
    }
    const path = threaded(points);
    const arrives = from.time + path.length / speed;
    return { detour: { path, since: from.time, to, arrives, lands: settle, until: arrives, next: index + 1, eats: index }, joined };
  };
  /** La cabeza en `t` yendo por una curva: dónde está y hacia dónde apunta. */
  const onDetour = (detour: Detour, t: number): Moment => {
    if (t >= detour.arrives) return { time: t, at: detour.to, dir: detour.lands };
    const u = along(detour.path, speed * (t - detour.since));
    const piece = 0.5 / detour.path.marks.length;
    return { time: t, at: detour.path.at(u), dir: toward(detour.path.at(Math.max(0, u - piece)), detour.path.at(Math.min(1, u + piece)), detour.lands) };
  };
  const walkedOn = (path: { arc: number; since: number }, t: number) => path.arc + speed * (t - path.since);

  /** Qué es la fruta `index` del recorrido: de vez en cuando, una dorada. */
  const kindOf = (index: number): number => {
    const dice = mix(seed ^ 0x7a3d91c5, index);
    return index > 0 && dice % GOLD_EVERY === 0 ? GOLD : (dice >>> 8) % KINDS;
  };
  /** Qué fruta pone cada pantalla: entre todas reparten los tipos, así con pocas pantallas igual se ven todos. */
  const kindFor = (tap: SceneTap): number => {
    if ((tap.gesture?.hold ?? 0) >= HOLD_FOR_MUSHROOM) return MUSHROOM;
    const share = Math.min(screens.length, KINDS);
    const own = Array.from({ length: KINDS }, (_, kind) => kind).filter((kind) => kind % share === owners.indexOf(tap.device) % share);
    return own[Math.floor(seededRandom(mix(seed ^ 0x3c6ef372, Math.round(tap.at * 1000)))() * own.length)]!;
  };

  /** Cuántas frutas lleva encima y cuántas veces mudó la piel, después de comer algo. */
  const after = (state: { units: number; molts: number }, kind: number) => {
    const units = Math.max(0, state.units + worth(kind));
    return units >= CAP ? { units: 0, molts: state.molts + 1 } : { units, molts: state.molts };
  };
  /** Cómo queda después de comer en horario la fruta `index` del recorrido. */
  const settled = [{ units: 0, molts: 0 }];
  const onTimeAfter = (index: number) => {
    if (index <= 0) return settled[0]!;
    while (settled.length <= index) settled.push(after(settled.at(-1)!, kindOf(settled.length)));
    return settled[index]!;
  };
  /** Los cambios de largo recientes de las frutas comidas en horario, hasta la `last`: los que todavía se están notando en `t`. */
  const onTimeChanges = (last: number, t: number, window = SHRINK): Change[] => {
    const changes: Change[] = [];
    for (let index = last; index > 0 && t - dueAt(index) < window; index--) {
      const [now, earlier] = [onTimeAfter(index), onTimeAfter(index - 1)];
      changes.push({ time: dueAt(index), delta: now.units - earlier.units, molt: now.molts > earlier.molts });
    }
    return changes;
  };
  /** El largo en frutas en `t`: lo que lleva encima, menos lo que todavía no terminó de estirarse o achicarse. */
  const eased = (units: number, changes: Change[], t: number) =>
    changes.reduce((sum, change) => {
      const done = (t - change.time) / (change.delta > 0 ? STRETCH : SHRINK);
      return done >= 0 && done < 1 ? sum - change.delta * (1 - smooth(done)) : sum;
    }, units);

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
    /** Lo que hace cuando no le quedan pendientes: una curva a la fruta `next` y de ahí por su recorrido, hasta `until`. */
    const resume = (from: Moment, until: number): Segment[] => {
      const back = lead(from, spotOf(next), routeLands(next), next);
      if (until <= back.arrives) return [{ ...back, until }];
      // Llega con el rumbo que pudo: cada tramo siguiente sale con el rumbo del anterior, hasta que uno termina con el del recorrido.
      const made: Segment[] = [back];
      let [moment, index]: [Moment, number] = [{ time: back.arrives, at: back.to, dir: back.lands }, next];
      for (let hop = 0; ; hop++) {
        const { detour, joined } = bridge(moment, index, hop >= MOST_HOPS);
        if (until <= detour.arrives) return [...made, { ...detour, until }];
        made.push(detour);
        index++;
        if (joined) return [...made, { arc: reachedAt(index), since: detour.arrives, until, first: index }];
        moment = { time: detour.arrives, at: detour.to, dir: detour.lands };
      }
    };
    for (const tap of sorted) {
      const random = seededRandom(mix(seed ^ 0x51ed270b, Math.round(tap.at * 1000) * 64 + tap.device));
      const own = screens[owners.indexOf(tap.device)]!;
      // La fruta va donde se tocó; si el toque no dice dónde, o dice un lugar fuera de su pantalla, en cualquier punto de ella.
      const touched = tap.gesture?.from;
      const spot = touched && insideQuad(own, touched) ? { x: touched.x, y: touched.y } : pointIn(own, random);
      let from: Moment;
      let [wandered, then]: [Segment[], number] = [[], next];
      if (!last) {
        from = { time: tap.at, at: onRoute(tap.at), dir: routeDir(tap.at * speed) };
        then = stretchAt(tap.at * speed);
      } else if (tap.at < last.time) {
        if (placed.filter((fruit) => fruit.eatenAt > tap.at).length >= PENDING) continue;
        from = last;
      } else {
        wandered = resume(last, tap.at);
        const current = wandered.at(-1)!;
        if ('arc' in current) {
          const walked = walkedOn(current, tap.at);
          from = { time: tap.at, at: pointAt(walked), dir: routeDir(walked) };
          then = stretchAt(walked);
        } else {
          // Si ya salió de una fruta de su recorrido rumbo a la siguiente, esa ya se la comió: le toca la otra.
          from = onDetour(current, tap.at);
          then = current.next;
        }
      }
      const meal = lead(from, spot, null, then);
      if (meal.arrives > sinks) continue;
      segments.push(...wandered, meal);
      placed.push({ at: spot, index: -1, device: tap.device, kind: kindFor(tap), since: tap.at, eatenAt: meal.arrives });
      [last, next] = [{ time: meal.arrives, at: spot, dir: meal.lands }, then];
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
          eaten.push({ at: spotOf(index), index, device: null, kind: kindOf(index), since: seenSince(index), eatenAt: segment.since + (reachedAt(index) - segment.arc) / speed });
        }
      } else {
        const index = segment.eats;
        if (index !== undefined && segment.since < sinks && dueAt(index) < closes) eaten.push({ at: spotOf(index), index, device: null, kind: kindOf(index), since: seenSince(index), eatenAt: segment.since });
        const fruit = placed.find((each) => each.at === segment.to && each.eatenAt === segment.until);
        if (fruit) eaten.push(fruit);
      }
    }
    const since = placed[0]!.since;
    const lastOnTime = stretchAt(since * speed) - 1;
    const changes: Change[] = [];
    let state = onTimeAfter(lastOnTime);
    for (const fruit of eaten) {
      const grown = after(state, fruit.kind);
      changes.push({ time: fruit.eatenAt, delta: grown.units - state.units, molt: grown.molts > state.molts });
      state = grown;
    }
    return { since, segments, placed, eaten, lastOnTime, changes };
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
    if (!outing) return onRoute(t);
    const segment = segmentAt(outing, t);
    return 'arc' in segment ? pointAt(walkedOn(segment, t)) : onDetour(segment, t).at;
  };

  /** Cuánto se la ve, de 0 a 1: se hunde al cerrar un turno en que la desviaron y vuelve a salir al empezar el siguiente. */
  const presenceAt = (t: number, taps: SceneTap[]): number => {
    const turn = turnOf(t);
    if (outingOf(turn, taps) && t >= (turn + 1) * TURN - DIVE) return Math.max(0, ((turn + 1) * TURN - t) / DIVE);
    if (outingOf(turn - 1, taps) && t < turn * TURN + EMERGE) return Math.max(0, (t - turn * TURN) / EMERGE);
    return 1;
  };

  /** Todo lo que le cambió el largo hasta `t`, lo que lleva encima y cuántas veces mudó: en horario o desviada. */
  const growthAt = (t: number, taps: SceneTap[]) => {
    const time = Math.max(0, t);
    const outing = outingAt(time, taps);
    const last = outing ? outing.lastOnTime : stretchAt(time * speed) - 1;
    const done = outing ? outing.changes.filter((change) => change.time <= time) : [];
    const start = onTimeAfter(last);
    // La que vuelve a salir después de hundirse no arrastra lo que en horario habría pasado mientras andaba desviada.
    const fresh = !outing && outingOf(turnOf(time) - 1, taps) ? turnOf(time) * TURN : -Infinity;
    const recent = (window?: number) => onTimeChanges(last, time, window).filter((change) => change.time >= fresh);
    return {
      time,
      units: done.reduce((sum, change) => sum + change.delta, start.units),
      molts: start.molts + done.filter((change) => change.molt).length,
      changes: [...recent(), ...done],
      molted: [...recent(SHED), ...done].filter((change) => change.molt && time - change.time < SHED).map((change) => change.time),
    };
  };

  /** Largo del cuerpo (en escalas) en `t`: se estira con cada fruta, más con las doradas; un hongo o una muda lo achican de a poco. */
  const bodyLength = (t: number, taps: SceneTap[]): number => {
    const { time, units, changes } = growthAt(t, taps);
    return BASE + GROW * eased(units, changes, time);
  };

  const routeFruit = (index: number): Fruit => ({ at: spotOf(index), index, device: null, kind: kindOf(index), since: dueAt(index - 2), eatenAt: dueAt(index) });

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
    /** Cuántas veces mudó la piel hasta `t`: cada muda le cambia el color. */
    moltsAt: (t: number, taps: SceneTap[]) => growthAt(t, taps).molts,
    /** Cuándo fue la última muda, si la piel que dejó todavía está a la vista. */
    lastMolt(t: number, taps: SceneTap[]): number | null {
      const { molted } = growthAt(t, taps);
      return molted.length ? Math.max(...molted) : null;
    },
    head: headAt,
    lengthAt: bodyLength,
    presenceAt,
  };
}

export type Route = ReturnType<typeof buildRoute>;
