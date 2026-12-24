import { boundingRect, polygonArea, type RotatedRect, type Vec2 } from '@vitral/shared/geometry';
import type { SceneTap, TapGesture } from '@vitral/shared/protocol';
import { seededRandom } from '../random';

/**
 * Forma de un pozo por unidad de masa, relativa al tamaño de una pantalla típica vista sobre la malla: cuánto se hunde
 * en el centro, el ancho del fondo y hasta dónde llega. Todo crece con la masa, así un pozo grande alcanza a las
 * pantallas vecinas.
 */
export interface Profile {
  depth: number;
  core: number;
  reach: number;
}

export const STAR: Profile = { depth: 0.7, core: 0.35, reach: 1.3 };
/** El agujero negro es más hondo, de garganta angosta, y tira de lejos. */
export const HOLE: Profile = { depth: 1.1, core: 0.45, reach: 3 };

/** Radio del horizonte relativo a la escala, y hasta dónde llega el disco de acreción, en radios de horizonte. */
export const HORIZON = 0.1;
export const DISC_EDGE = 4.2;

/**
 * Una masa quieta sobre la malla (en coordenadas de la malla): aparece en `born` y se evapora en `life` segundos
 * (Infinity: nunca). `unit` es el tamaño en la malla de una pantalla típica donde está, así de lejos un pozo de la misma
 * masa se ve igual de grande en su pantalla que uno de cerca en la suya.
 */
export interface Well {
  center: Vec2;
  mass: number;
  unit: number;
  born: number;
  life: number;
  profile: Profile;
}

/** Cuánto tarda una masa en aparecer. */
export const GROW = 1.5;
/**
 * Como en la radiación de Hawking, la vida crece con el cubo de la masa: lo chico dura segundos y lo grande, minutos.
 * Los topes evitan masas que se apaguen antes de terminar de aparecer o que se queden para siempre.
 */
export const LIFE = 20;
export const MIN_LIFE = 4;
export const MAX_LIFE = 300;

export function lifetimeOf(mass: number): number {
  return Math.min(MAX_LIFE, Math.max(MIN_LIFE, LIFE * mass * mass * mass));
}

/**
 * Masa que le queda a un pozo en el segundo `time`. Solo usa sumas y productos: la física de los planetas, que tiene
 * que dar lo mismo bit a bit en todos los navegadores, la va a usar. Como la de un agujero que se evapora, la masa se
 * mantiene casi toda la vida y se va de golpe al final.
 */
export function massAt(well: Well, time: number): number {
  const age = time - well.born;
  if (!(age >= 0) || age >= well.life) return 0;
  const grown = age < GROW ? age / GROW : 1;
  const spent = age / well.life;
  return well.mass * grown * grown * (3 - 2 * grown) * (1 - spent * spent * spent);
}

/** Forma de un pozo en un instante, en unidades de la malla. */
export interface Dent {
  center: Vec2;
  depth: number;
  core: number;
  reach: number;
}

export function dentOf(well: Well, time: number): Dent | null {
  const mass = massAt(well, time);
  if (!(mass > 0)) return null;
  const size = mass * well.unit;
  return { center: well.center, depth: well.profile.depth * size, core: well.profile.core * size, reach: well.profile.reach * size };
}

/**
 * Cuánto se hunde la malla en `p` por un pozo: un potencial de Plummer (suave en el fondo, como 1/r afuera) que se
 * apaga del todo, con pendiente cero, al llegar a su alcance. El shader hace la misma cuenta.
 */
export function depthOf(dent: Dent, p: Vec2): number {
  const dx = p.x - dent.center.x;
  const dy = p.y - dent.center.y;
  const r2 = dx * dx + dy * dy;
  const reach2 = dent.reach * dent.reach;
  if (r2 >= reach2) return 0;
  const fade = 1 - r2 / reach2;
  return (dent.depth * dent.core * fade * fade) / Math.sqrt(r2 + dent.core * dent.core);
}

export function depthAt(dents: Dent[], p: Vec2): number {
  return dents.reduce((sum, dent) => sum + depthOf(dent, p), 0);
}

/**
 * Cámara que mira la malla como un piso que se aleja hasta un horizonte, arriba del armado. La malla es un plano
 * inclinado que corta el plano de las pantallas en la parte de abajo del armado y se va hacia atrás; lo hundido baja
 * por su normal. Todo se proyecta, desde el ojo que está frente a las pantallas, sobre el plano de las pantallas.
 * En la malla, x va hacia la derecha e y hacia el fondo.
 */
export interface Camera {
  eye: Vec2;
  /** Distancia del ojo al plano de las pantallas. */
  distance: number;
  /** Coseno y seno de la inclinación de la malla respecto de las pantallas (90°: un piso visto de frente). */
  cos: number;
  sin: number;
  /** Altura del lienzo donde la malla corta las pantallas, y la del horizonte. */
  base: number;
  horizon: number;
}

/**
 * Coseno y seno de la inclinación de la malla (62°), escritos a mano y redondeados al double más cercano: Math.cos y
 * Math.sin pueden dar distinto en el último decimal según el navegador, y de esta cámara salen los centros de los
 * pozos, que la física de los planetas necesita idénticos en todas las pantallas.
 */
const TILT_COS = 0.4694715627858908;
const TILT_SIN = 0.8829475928589269;
/** Distancia del ojo y cuánto queda el horizonte por encima del armado, en tamaños del armado. */
const DISTANCE = 1.1;
const HORIZON_GAP = 0.45;

export function cameraFor(screens: Vec2[][]): Camera {
  const all = screens.flat();
  const [x0, x1] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))];
  const [y0, y1] = [Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))];
  const span = Math.max(x1 - x0, y1 - y0);
  const [cos, sin] = [TILT_COS, TILT_SIN];
  const distance = DISTANCE * span;
  const horizon = y0 - HORIZON_GAP * span;
  // El horizonte es donde se ve el fondo infinito de la malla: a distance·cos/sin por encima del ojo.
  return { eye: { x: (x0 + x1) / 2, y: horizon + (distance * cos) / sin }, distance, cos, sin, base: y1, horizon };
}

/**
 * Cómo corre y agranda el encuadre del director la escena entera: un punto de la escena se ve en `scale · p + offset`.
 * No gira, así todo sale de sumas y productos, que dan lo mismo en todos los navegadores.
 */
export interface Zoom {
  scale: number;
  offset: Vec2;
}

export const NO_ZOOM: Zoom = { scale: 1, offset: { x: 0, y: 0 } };

/** Encuadre con el que una escena se ve tal cual: el rectángulo que encierra las pantallas. */
export function plainFraming(screens: Vec2[][]): RotatedRect {
  return { ...boundingRect(screens.flat()), rotation: 0 };
}

/**
 * Al arrancar: dónde quedan, de arriba abajo de lo que ocupan las pantallas, el horizonte y el centro; hasta dónde se
 * puede bajar el centro y lo más chico que se deja el agujero cuando el armado es tan ancho que no entra todo.
 */
export const START_VIEW = { horizon: 0.1, center: 0.55, lowest: 0.85, smallest: 0.25 };

/**
 * Encuadre con que arranca el agujero negro: achicado lo justo para que se vea el horizonte arriba, con el centro de
 * las pantallas un poco por debajo del medio. Sin achicar, el horizonte queda siempre fuera de las pantallas.
 * En un armado muy ancho y bajo el horizonte queda lejísimos: ahí se achica hasta `smallest` y se baja el centro; si
 * ni así entra (más de unas seis veces más ancho que alto), el horizonte queda afuera antes que perder el agujero.
 */
export function horizonFraming(screens: Vec2[][]): RotatedRect {
  const plain = plainFraming(screens);
  const above = (plain.y + plain.height / 2 - cameraFor(screens).horizon) / plain.height;
  const scale = Math.max((START_VIEW.center - START_VIEW.horizon) / above, START_VIEW.smallest);
  const center = Math.min(Math.max(START_VIEW.horizon + scale * above, START_VIEW.center), START_VIEW.lowest);
  const [width, height] = [plain.width * scale, plain.height * scale];
  return { x: plain.x + (plain.width - width) / 2, y: plain.y + center * plain.height - height / 2, width, height, rotation: 0 };
}

/** El encuadre del director lleva el rectángulo de `plainFraming` a `framing`, sin girarlo. */
export function zoomFor(screens: Vec2[][], framing: RotatedRect): Zoom {
  const plain = plainFraming(screens);
  const scale = framing.width / plain.width;
  if (!(scale > 0) || !Number.isFinite(scale)) return NO_ZOOM;
  const [from, to] = [
    { x: plain.x + plain.width / 2, y: plain.y + plain.height / 2 },
    { x: framing.x + framing.width / 2, y: framing.y + framing.height / 2 },
  ];
  return { scale, offset: { x: to.x - scale * from.x, y: to.y - scale * from.y } };
}

export function zoomed(zoom: Zoom, p: Vec2): Vec2 {
  return { x: zoom.scale * p.x + zoom.offset.x, y: zoom.scale * p.y + zoom.offset.y };
}

export function unzoomed(zoom: Zoom, seen: Vec2): Vec2 {
  return { x: (seen.x - zoom.offset.x) / zoom.scale, y: (seen.y - zoom.offset.y) / zoom.scale };
}

/** Dónde se ve en el lienzo el punto `p` de la malla hundido `depth`. El shader hace la misma cuenta. */
export function toWall(camera: Camera, p: Vec2, depth: number): Vec2 {
  const { eye, distance, cos, sin, base } = camera;
  const y = base - p.y * cos + depth * sin;
  const z = -p.y * sin - depth * cos;
  const k = distance / (distance - z);
  return { x: eye.x + (p.x - eye.x) * k, y: eye.y + (y - eye.y) * k };
}

/** Punto de la malla que, hundido `depth`, se ve en `seen` del lienzo, o null si ahí se ve el cielo. */
export function toSheet(camera: Camera, seen: Vec2, depth: number): Vec2 | null {
  const { eye, distance, cos, sin, base } = camera;
  // El rayo del ojo a `seen` corta el plano de la malla bajado `depth` por su normal (0, sin, -cos).
  const toward = (seen.y - eye.y) * sin + distance * cos;
  if (!(toward > 0)) return null;
  const along = (base * sin + depth - (eye.y * sin - distance * cos)) / toward;
  const [x, y, z] = [eye.x + along * (seen.x - eye.x), eye.y + along * (seen.y - eye.y), distance - along * distance];
  return { x, y: -(y - base) * cos - z * sin };
}

/**
 * Cuánto mide en la malla un largo de lienzo alrededor de `seen`: cerca de la base, poco más de uno, y cada vez más
 * hacia el horizonte, donde lo lejano se ve chiquito.
 */
export function stretchAt(camera: Camera, seen: Vec2): number {
  const step = 1e-4;
  const here = toSheet(camera, seen, 0)!;
  const right = toSheet(camera, { x: seen.x + step, y: seen.y }, 0)!;
  const down = toSheet(camera, { x: seen.x, y: seen.y + step }, 0)!;
  const area = Math.abs((right.x - here.x) * (down.y - here.y) - (right.y - here.y) * (down.x - here.x));
  return Math.sqrt(area) / step;
}

/** Cómo se ven en el lienzo, alrededor de `p` hundido `depth`, un paso de la malla en x y uno en y. */
export function axesAt(camera: Camera, p: Vec2, depth: number): [Vec2, Vec2] {
  const step = 1e-4;
  const here = toWall(camera, p, depth);
  const right = toWall(camera, { x: p.x + step, y: p.y }, depth);
  const far = toWall(camera, { x: p.x, y: p.y + step }, depth);
  return [
    { x: (right.x - here.x) / step, y: (right.y - here.y) / step },
    { x: (far.x - here.x) / step, y: (far.y - here.y) / step },
  ];
}

/** Cuánto más de costado que la malla se ve el disco: recostado hacia quien mira, deja ver que gira alrededor. */
export const DISC_LEAN = 0.7;

/**
 * Cómo se ve el disco del agujero, con la perspectiva de la malla lisa en `center` y hundido `depth`: dónde cae su
 * centro y los dos ejes, a lo ancho y hacia el fondo, escalados para que a lo ancho midan un radio de horizonte
 * (`horizon`) en el lienzo.
 */
export interface DiscFrame {
  seen: Vec2;
  across: Vec2;
  away: Vec2;
}

export function discFrame(camera: Camera, center: Vec2, depth: number, horizon: number): DiscFrame {
  // Los ejes son los de la malla lisa: con los del fondo del embudo, que se mira más desde arriba, el disco salía
  // cada vez más redondo cuanto más se hundía, y dejaba de parecer acostado sobre la malla.
  const [across, away] = axesAt(camera, center, 0);
  const fit = horizon / Math.hypot(across.x, across.y);
  return {
    seen: toWall(camera, center, depth),
    across: { x: across.x * fit, y: across.y * fit },
    away: { x: away.x * fit * DISC_LEAN, y: away.y * fit * DISC_LEAN },
  };
}

/**
 * Dónde se ve en el lienzo un pedazo de materia que cae, y si queda tapado: la mitad del fondo del disco pasa por
 * detrás de la esfera del horizonte, que se ve redonda, de radio `horizon`.
 */
export function infallSeen(frame: DiscFrame, piece: Infall, horizon: number): { at: Vec2; hidden: boolean } {
  const along = Math.cos(piece.angle) * piece.radius;
  const aside = Math.sin(piece.angle) * piece.radius;
  const offset = { x: frame.across.x * along + frame.away.x * aside, y: frame.across.y * along + frame.away.y * aside };
  return { at: { x: frame.seen.x + offset.x, y: frame.seen.y + offset.y }, hidden: aside > 0 && Math.hypot(offset.x, offset.y) < horizon };
}

/** Tamaño típico de una pantalla del armado, relativo a la escala. */
const sizeOf = (quad: Vec2[], scale: number) => Math.sqrt(Math.abs(polygonArea(quad))) / scale;

/**
 * Lo más hondo que puede llegar a hundirse la malla en algún lugar: el agujero más la masa más grande que pueda caerle
 * encima, con su onda.
 */
export function deepestOf(screens: Vec2[][], scale: number, camera: Camera, hole: Hole): number {
  const unit = scale * Math.max(...screens.flat().map((p) => stretchAt(camera, p)));
  const largest = Math.max(TAP_MASS.most, ...screens.map((quad) => sizeOf(quad, scale)));
  return 1.2 * (HOLE.depth * hole.well.unit + STAR.depth * largest * unit);
}

/**
 * Hondura que se dibuja para una suma de pozos: igual a la suma mientras es moderada, y después se frena sin llegar
 * nunca a `deepest`. Hace falta porque las masas que se tocan pueden apilarse sin límite en un mismo lugar, y la malla
 * solo alcanza para lo que se hunde hasta `deepest`. El shader hace la misma cuenta.
 */
export function settledDepth(depth: number, deepest: number): number {
  const knee = SETTLE_KNEE * deepest;
  if (depth <= knee) return depth;
  const room = SETTLE_CAP * deepest - knee;
  return knee + room * (1 - 1 / (1 + (depth - knee) / room));
}
export const SETTLE_KNEE = 0.6;
export const SETTLE_CAP = 0.95;

/**
 * Masa que deja un toque en la malla: crece mientras se mantiene apretado, de `least` a `most` (en tamaños de
 * pantalla), y llega al máximo a los HOLD_FULL segundos.
 */
export const TAP_MASS = { least: 0.25, most: 2 };
export const HOLD_FULL = 3;

export function tapMass(hold: number): number {
  return TAP_MASS.least + (TAP_MASS.most - TAP_MASS.least) * Math.min(Math.max(hold, 0) / HOLD_FULL, 1);
}

/** Cuánto hay que deslizar el dedo (relativo a la escala) para lanzar un planeta en vez de dejar una masa quieta. */
export const DRAG_MIN = 0.12;

/** Si el gesto lanza un planeta: se deslizó desde donde se apoyó el dedo. */
export function isLaunch(gesture: TapGesture, scale: number): boolean {
  const [dx, dy] = [gesture.to.x - gesture.from.x, gesture.to.y - gesture.from.y];
  return dx * dx + dy * dy >= DRAG_MIN * DRAG_MIN * scale * scale;
}

/** Cuánto está hundida la malla en cada punto, tal como se dibuja, y lo más que puede estarlo. */
export interface Ground {
  depthAt: (p: Vec2) => number;
  most: number;
}
export const FLAT: Ground = { depthAt: () => 0, most: 0 };

/** Pasos con que se baja buscando dónde el rayo del dedo toca la malla, y mitades con que después se afina. */
const TOUCH_MARCH = 64;
const TOUCH_HALVINGS = 30;

/**
 * Punto de la malla que se ve en `seen` cuando la malla ya está hundida según `ground`, o null si ahí se ve el cielo.
 * Cerca del agujero la malla está muy corrida hacia abajo: buscando el punto en la malla lisa, lo que se pone aparece
 * bastante más abajo del dedo. El rayo del dedo puede cruzar la malla más de una vez (el borde de adelante de un embudo
 * tapa su pared del fondo): se baja de a pasos hasta el primer cruce, el que se ve, y ahí se afina por mitades. Siempre
 * la misma cantidad de vueltas y solo con sumas, productos y raíces: da lo mismo en todas las pantallas.
 */
export function touchedOn(camera: Camera, seen: Vec2, ground: Ground): Vec2 | null {
  const flat = toSheet(camera, seen, 0);
  if (!flat || !(ground.most > 0)) return flat;
  // A la hondura `depth` el rayo pasa por encima de la malla mientras ahí la malla esté más hundida que eso.
  const above = (depth: number) => ground.depthAt(toSheet(camera, seen, depth)!) > depth;
  let [over, under] = [0, ground.most];
  for (let step = 1; step <= TOUCH_MARCH; step++) {
    const depth = (ground.most * step) / TOUCH_MARCH;
    if (!above(depth)) {
      under = depth;
      break;
    }
    over = depth;
  }
  for (let halving = 0; halving < TOUCH_HALVINGS; halving++) {
    const middle = (over + under) / 2;
    if (above(middle)) over = middle;
    else under = middle;
  }
  return toSheet(camera, seen, (over + under) / 2);
}

/**
 * Pozo que deja un toque mantenido: su centro es el punto de la malla que se tocó y empieza a hundirse cuando el toque hace
 * efecto. Null si el toque no trae gesto, lanza un planeta o cayó del otro lado del horizonte. `unit` es lo que mide
 * una pantalla típica sobre la malla: una masa mide lo mismo en toda la malla, así que lejos se ve chica. Si midiera
 * según dónde se tocó, cerca del horizonte, donde un dedo tapa una enormidad de malla, saldría gigante.
 * `ground` es cómo está hundida la malla en ese momento por lo que no depende de otros toques.
 */
export function tapWell(tap: SceneTap, scale: number, camera: Camera, unit: number, ground: Ground = FLAT): Well | null {
  // El centro es el punto de la malla que se tocó: desde ahí todo cae hacia abajo según la masa.
  const center = tap.gesture && touchedOn(camera, tap.gesture.from, ground);
  if (!tap.gesture || isLaunch(tap.gesture, scale) || !center) return null;
  const mass = tapMass(tap.gesture.hold);
  return { center, mass, unit, born: tap.at, life: lifetimeOf(mass), profile: STAR };
}

/** Rectángulo del lienzo: `near` es el lado de abajo (el de la base) y `far` el de arriba (el del horizonte). */
export interface Rect {
  left: number;
  right: number;
  near: number;
  far: number;
}

/** Círculo que encierra lo que ve una pantalla: no cambia cuando la pantalla gira sobre sí misma. */
export interface Circle {
  center: Vec2;
  radius: number;
}

export function enclosingCircle(view: Vec2[]): Circle {
  const center = centerOf(view);
  return { center, radius: Math.max(...view.map((p) => Math.hypot(p.x - center.x, p.y - center.y))) };
}

/**
 * Parte del lienzo donde armar la malla para lo que cae dentro de `circle`: todo lo que pueda llegar a verse ahí,
 * aunque esté hundido hasta `deepest`. Lo hundido baja, así que hace falta malla más arriba. Null si el círculo queda
 * entero del otro lado del horizonte, donde no hay malla.
 */
/** Hasta qué fracción del camino al ojo se arma malla, y cuántos radios de lo que se ve, como mucho, a los lados y abajo. */
const BOUNDS_CLOSEST = 0.9;
const BOUNDS_SPREAD = 4;

export function viewBounds(camera: Camera, circle: Circle, deepest: number): Rect | null {
  const { center, radius } = circle;
  // Una pantalla pegada al horizonte no necesita malla del otro lado: ahí no hay nada que ver.
  const top = Math.max(center.y - radius, camera.horizon + 0.02 * (camera.base - camera.horizon));
  if (!(center.y + radius > top)) return null;
  const around = [-1, 1].flatMap((sx) => [top, center.y + radius].map((y) => ({ x: center.x + sx * radius, y })));
  // Lo que se ve en cada esquina, en la malla, va de su punto sin hundir al hundido del todo: el rayo corta la malla
  // cada vez más lejos a medida que se hunde, así que alcanzan los dos extremos.
  // Con el encuadre achicado se ve hasta muy abajo, donde la malla ya pasa al lado del ojo: hundido del todo, ese punto
  // cae detrás del ojo y su lugar en el lienzo da cualquier cosa. Se frena antes de llegar ahí.
  const closest = -(BOUNDS_CLOSEST * camera.distance) / camera.sin;
  const seen = around
    .flatMap((corner) => [toSheet(camera, corner, 0)!, toSheet(camera, corner, deepest)!])
    .map((p) => toWall(camera, { x: p.x, y: Math.max(p.y, closest) }, 0));
  // Y aun de frente, tan cerca del ojo todo se agranda sin fin: más malla que esta alrededor de lo que se ve no hace
  // falta, y armarla le saca vértices a la parte que sí se ve.
  const spread = BOUNDS_SPREAD * radius;
  return {
    left: Math.max(Math.min(...seen.map((p) => p.x)), center.x - spread),
    right: Math.min(Math.max(...seen.map((p) => p.x)), center.x + spread),
    near: Math.min(Math.max(...seen.map((p) => p.y)), center.y + spread),
    far: Math.min(...seen.map((p) => p.y)),
  };
}

const centerOf = (quad: Vec2[]): Vec2 => ({ x: quad.reduce((s, p) => s + p.x, 0) / quad.length, y: quad.reduce((s, p) => s + p.y, 0) / quad.length });

export interface Hole {
  /** Índice de la pantalla donde está. */
  screen: number;
  /** Dónde se ve el disco: el medio de su pantalla. */
  throat: Vec2;
  /** Radio del horizonte en el lienzo. */
  horizon: number;
  well: Well;
}

/** Cuánto de medio lado de la pantalla ocupa el disco de acreción, como mucho. */
const DISC_ROOM = 0.5;

/**
 * El agujero negro no se va nunca, y la malla se hunde a su alrededor, también en las vecinas. Visto desde la cámara,
 * el embudo baja: el centro se pone más al fondo para que el disco, caído al fondo del embudo, quede justo en el medio de la
 * pantalla más grande. En una pantalla angosta el disco se achica para entrar entero.
 */
export function placeHole(screens: Vec2[][], scale: number, camera: Camera): Hole {
  const areas = screens.map((quad) => Math.abs(polygonArea(quad)));
  const chosen = areas.reduce((best, area, i) => (area > areas[best]! ? i : best), 0);
  const quad = screens[chosen]!;
  const halfSide = Math.min(Math.max(...quad.map((p) => p.x)) - Math.min(...quad.map((p) => p.x)), Math.max(...quad.map((p) => p.y)) - Math.min(...quad.map((p) => p.y))) / 2;
  const horizon = Math.min(HORIZON * scale, (DISC_ROOM * halfSide) / DISC_EDGE);
  const throat = centerOf(quad);
  const unit = scale * stretchAt(camera, throat);
  const center = toSheet(camera, throat, HOLE.depth * unit)!;
  return { screen: chosen, throat, horizon, well: { center, mass: 1, unit, born: -GROW, life: Infinity, profile: HOLE } };
}

/** Pausa entre que una masa de una pantalla se evapora y aparece la siguiente. */
export const GAP = 4;

/**
 * Masas que aparecen solas: cada pantalla (salvo la del agujero) tiene una a la vez, de masa acorde a su tamaño, con el
 * fondo de su pozo en un lugar al azar de la pantalla. Cuando se evapora, al rato aparece otra. Todo sale de la semilla
 * y del tiempo.
 */
export function wellsAt(screens: Vec2[][], scale: number, seed: number, hole: number, camera: Camera, time: number): Well[] {
  return autoWells(screens, scale, seed, hole, camera)(time);
}

/** Cuántos pozos de cada pantalla se guardan ya calculados: la física de los planetas los pide a cada paso. */
const AUTO_CACHE = 8;

/** Lo mismo que `wellsAt`, pero recuerda los pozos ya calculados: cada uno se arma una vez por aparición. */
export function autoWells(screens: Vec2[][], scale: number, seed: number, hole: number, camera: Camera): (time: number) => Well[] {
  const plans = screens.flatMap((quad, screen) => {
    if (screen === hole) return [];
    const mass = sizeOf(quad, scale);
    const period = lifetimeOf(mass) + GAP;
    const phase = seededRandom(seed ^ Math.imul(screen + 1, 0x9e3779b1))() * period;
    return [{ quad, screen, mass, period, phase, cache: new Map<number, Well>() }];
  });
  const wellOf = ({ quad, screen, mass, period, phase }: (typeof plans)[number], slot: number): Well => {
    const random = seededRandom(seed ^ Math.imul(screen + 1, 0x9e3779b1) ^ Math.imul(slot, 0x85ebca6b));
    const [u, v] = [0.25 + 0.5 * random(), 0.25 + 0.5 * random()];
    const [a, b, c, d] = quad as [Vec2, Vec2, Vec2, Vec2];
    const top = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
    const bottom = { x: d.x + (c.x - d.x) * u, y: d.y + (c.y - d.y) * u };
    const slotMass = mass * (0.75 + 0.25 * random());
    const throat = { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
    const unit = scale * stretchAt(camera, throat);
    return {
      center: toSheet(camera, throat, STAR.depth * slotMass * unit)!,
      mass: slotMass,
      unit,
      born: slot * period - phase,
      life: lifetimeOf(slotMass),
      profile: STAR,
    };
  };
  return (time) =>
    plans.map((plan) => {
      const slot = Math.floor((time + plan.phase) / plan.period);
      let well = plan.cache.get(slot);
      if (!well) {
        plan.cache.set(slot, (well = wellOf(plan, slot)));
        if (plan.cache.size > AUTO_CACHE) plan.cache.delete(plan.cache.keys().next().value!);
      }
      return well;
    });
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
