import type { Vec2 } from '@vitral/shared/geometry';

/*
 * Todo este archivo y la simulación usan solo + − × ÷ y √, que la norma IEEE obliga a redondear igual en todos los
 * motores. Math.hypot, Math.sin, Math.cos y `**` no: cada navegador puede diferir en el último bit, y la carrera tiene
 * decisiones (adelantar o no) que amplificarían esa diferencia hasta mostrar carreras distintas en cada pantalla.
 * Por eso acá no se usa samplePath de shared.
 */

const TRACK_SAMPLES = 1024;
/** Medidas del circuito en unidades de `scale` (el lado de una pantalla promedio). */
const ROAD_HALF_WIDTH = 0.11;
const KERB_WIDTH = 0.018;
const RETURN_OFFSET = 0.2;
const MAX_SMOOTHING_PASSES = 6;
/** Chicanas: largo, cuánto se corre la pista de costado, y lo que tiene que medir una recta para tener una. */
const CHICANE_LENGTH = 1;
const CHICANE_SHIFT = 1.6;
const CHICANE_RUN_UP = 0.35;
const MAX_CHICANES = 2;
/** Una recta, para las chicanas: radio de curva mayor que esto (en `scale`). */
const STRAIGHT_RADIUS = 3.5;
/** Tramo alrededor de la largada sin chicanas: ahí están la grilla y la recta principal. */
const START_CLEAR = 0.7;

/** Circuito cerrado muestreado a distancias iguales. */
export interface Track {
  x: Float64Array;
  y: Float64Array;
  /** Normal unitaria de cada muestra: el avance girado en sentido horario (a la izquierda con el eje y hacia abajo). */
  nx: Float64Array;
  ny: Float64Array;
  /** Curvatura sin signo, suavizada (1 / radio). */
  curvature: Float64Array;
  /** Curvatura con signo, suavizada: positiva si el centro de la curva queda del lado de la normal. */
  turn: Float64Array;
  count: number;
  length: number;
  step: number;
  halfWidth: number;
  kerbWidth: number;
  /** Muestra del medio de cada chicana agregada en las rectas largas. */
  chicanes: number[];
  /**
   * Cruce de un circuito en forma de 8, o null: el tablero del puente (de `from` a `to`) y las distancias sobre el
   * circuito donde se cruzan el tramo de abajo y el de arriba.
   */
  bridge: { from: number; to: number; under: number; over: number } | null;
}

const distance = (a: Vec2, b: Vec2) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.sqrt(dx * dx + dy * dy);
};

/** Catmull-Rom centrípeta (alpha = 0.5): no hace bucles ni cúspides cuando los puntos están desparejos. */
function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const knot = (a: Vec2, b: Vec2) => Math.max(Math.sqrt(distance(a, b)), 1e-6);
  const t1 = knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const lerp = (a: Vec2, b: Vec2, ta: number, tb: number): Vec2 => {
    const k = (u - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  };
  const a1 = lerp(p0, p1, 0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  return lerp(lerp(a1, a2, 0, t2), lerp(a2, a3, t1, t3), t1, t2);
}

function spline(control: Vec2[], closed: boolean, perSegment: number): Vec2[] {
  const n = control.length;
  const at = (i: number): Vec2 => {
    if (closed) return control[((i % n) + n) % n]!;
    if (i < 0) return { x: 2 * control[0]!.x - control[1]!.x, y: 2 * control[0]!.y - control[1]!.y };
    if (i >= n) return { x: 2 * control[n - 1]!.x - control[n - 2]!.x, y: 2 * control[n - 1]!.y - control[n - 2]!.y };
    return control[i]!;
  };
  const result: Vec2[] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    for (let k = 0; k < perSegment; k++) result.push(catmullRom(at(i - 1), at(i), at(i + 1), at(i + 2), k / perSegment));
  }
  if (!closed) result.push(control[n - 1]!);
  return result;
}

/** Remuestrea una polilínea en `count` puntos equiespaciados por longitud de arco. */
function resample(dense: Vec2[], closed: boolean, count: number): Vec2[] {
  const points = closed ? [...dense, dense[0]!] : dense;
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) cumulative.push(cumulative[i - 1]! + distance(points[i - 1]!, points[i]!));
  const total = cumulative.at(-1)!;
  const steps = closed ? count : count - 1;
  const result: Vec2[] = [];
  let j = 1;
  for (let i = 0; i < count; i++) {
    const s = (i / steps) * total;
    while (j < points.length - 1 && cumulative[j]! < s) j++;
    const span = cumulative[j]! - cumulative[j - 1]!;
    const k = span > 0 ? (s - cumulative[j - 1]!) / span : 0;
    const [a, b] = [points[j - 1]!, points[j]!];
    result.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  }
  return result;
}

/** Normal unitaria (el avance girado en sentido horario) por diferencia central. */
function normalsOf(points: Vec2[], closed: boolean): Vec2[] {
  const n = points.length;
  return points.map((_, i) => {
    const prev = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]!;
    const next = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!;
    const norm = distance(prev, next) || 1;
    return { x: (next.y - prev.y) / norm, y: -(next.x - prev.x) / norm };
  });
}

/** Radio de curvatura mínimo de una polilínea equiespaciada, ignorando las puntas. */
function tightestRadius(points: Vec2[]): number {
  let tightest = Infinity;
  for (let i = 4; i < points.length - 4; i++) {
    const [a, b, c] = [points[i - 4]!, points[i]!, points[i + 4]!];
    const cross = Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));
    if (cross > 1e-12) tightest = Math.min(tightest, (distance(a, b) * distance(b, c) * distance(a, c)) / (2 * cross));
  }
  return tightest;
}

/** Corta las esquinas de una polilínea abierta (Chaikin) sin mover las puntas. */
function cutCorners(points: Vec2[]): Vec2[] {
  const result = [points[0]!];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    result.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
  }
  result.push(points.at(-1)!);
  return result;
}

/** Cuarto de circunferencia de `from` a `to` (unitarios y perpendiculares) con la parametrización racional. */
function quarterArc(center: Vec2, from: Vec2, to: Vec2, radius: number): Vec2[] {
  return Array.from({ length: 8 }, (_, k) => {
    const u = (k + 1) / 8;
    const along = (1 - u * u) / (1 + u * u);
    const across = (2 * u) / (1 + u * u);
    return { x: center.x + (from.x * along + to.x * across) * radius, y: center.y + (from.y * along + to.y * across) * radius };
  });
}

/**
 * Pantallas en fila o dispersas: ida por un costado del camino, horquilla en la última pantalla y vuelta por el otro
 * costado. Así cada pantalla ve pasar autos en los dos sentidos y la carrera puede dar vueltas. Con `cross`, las dos
 * manos se cruzan a mitad de camino (un 8 con puente): en la segunda mitad las curvas giran para el otro lado.
 */
function outAndBack(centers: Vec2[], scale: number, cross: boolean): Vec2[] | null {
  const halfWidth = ROAD_HALF_WIDTH * scale;
  // Las dos manos necesitan lugar: el borde de adentro de cada curva tiene radio (radio del camino − separación).
  // Si el camino dobla muy cerrado, se suaviza hasta que entren sin plegarse ni tocarse.
  const minimumRadius = 2.6 * halfWidth;
  let control = centers;
  let points = resample(spline(control, false, 24), false, 200);
  for (let pass = 0; pass < MAX_SMOOTHING_PASSES && tightestRadius(points) < minimumRadius; pass++) {
    control = cutCorners(control);
    points = resample(spline(control, false, 8), false, 200);
  }
  const radius = tightestRadius(points);
  const offset = Math.max(1.35 * halfWidth, Math.min(RETURN_OFFSET * scale, radius - 1.2 * halfWidth));
  const normals = normalsOf(points, false);
  const shifted = (i: number, side: number): Vec2 => ({ x: points[i]!.x + normals[i]!.x * offset * side, y: points[i]!.y + normals[i]!.y * offset * side });
  const last = points.length - 1;
  // El cruce pasa de un costado al otro con un escalón suave (polinomio: operaciones exactas), de curvatura máxima
  // 12·offset/D² en un largo D. Con D ≥ √(12·offset·scale) el radio no baja de `scale`: se pasa a fondo, sin sumar
  // curvas lentas donde equivocarse justo sobre el puente.
  let half = 0;
  const middle = Math.round(last / 2);
  if (cross) {
    let length = 0;
    for (let i = 0; i < last; i++) length += distance(points[i]!, points[i + 1]!);
    half = Math.max(1, Math.round(Math.max(2.5 * offset, Math.sqrt(12 * offset * scale) / 2) / (length / last)));
    if (middle - half < 4 || middle + half > last - 4) return null;
  }
  const side = (i: number) => {
    if (!cross) return 1;
    const u = Math.max(0, Math.min(1, (i - (middle - half)) / (2 * half)));
    return 1 - 2 * u * u * (3 - 2 * u);
  };
  const cap = (i: number, forward: number, from: number): Vec2[] => {
    const n = normals[i]!;
    const start = { x: n.x * from, y: n.y * from };
    // La normal es la tangente girada 90°: deshacer el giro da la dirección de avance.
    const ahead = { x: -n.y * forward, y: n.x * forward };
    return [...quarterArc(points[i]!, start, ahead, offset), ...quarterArc(points[i]!, ahead, { x: -start.x, y: -start.y }, offset)];
  };
  const outward = points.map((_, i) => shifted(i, side(i)));
  const back = points.map((_, i) => shifted(i, -side(i))).reverse();
  return [...outward, ...cap(last, 1, side(last)).slice(0, -1), ...back, ...cap(0, -1, -1).slice(0, -1)];
}

/** Curvatura sin signo y con signo, suavizadas, de un circuito cerrado equiespaciado. */
function bending(points: Vec2[]): { curvature: Float64Array; turn: Float64Array } {
  const count = points.length;
  const at = (i: number) => ((i % count) + count) % count;
  // La normal es el avance girado en sentido horario: un giro antihorario (producto cruz positivo) tiene el centro del
  // lado opuesto a la normal.
  const raw = points.map((b, i) => {
    const [a, c] = [points[at(i - 4)]!, points[at(i + 4)]!];
    const sides = distance(a, b) * distance(b, c) * distance(a, c);
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    return sides > 0 ? (-2 * cross) / sides : 0;
  });
  const curvature = new Float64Array(count);
  const turn = new Float64Array(count);
  const smoothing = 8;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    let signed = 0;
    for (let k = -smoothing; k <= smoothing; k++) {
      sum += Math.abs(raw[at(i + k)]!);
      signed += raw[at(i + k)]!;
    }
    curvature[i] = sum / (2 * smoothing + 1);
    turn[i] = signed / (2 * smoothing + 1);
  }
  return { curvature, turn };
}

/**
 * Chicanas en las rectas más largas: la pista se corre de costado y vuelve (izquierda-derecha-izquierda o al revés),
 * hacia el lado donde no se acerca a otro tramo. Obligan a frenar en medio de la recta, donde se arman los ataques.
 */
function addChicanes(points: Vec2[], scale: number): { points: Vec2[]; middles: Vec2[] } {
  const count = points.length;
  const at = (i: number) => ((i % count) + count) % count;
  let length = 0;
  for (let i = 0; i < count; i++) length += distance(points[i]!, points[at(i + 1)]!);
  const step = length / count;
  const span = Math.round((CHICANE_LENGTH * scale) / step);
  const runUp = Math.round((CHICANE_RUN_UP * scale) / step);
  const startClear = Math.round((START_CLEAR * scale) / step);
  const { curvature } = bending(points);
  const straight = Array.from(curvature, (k) => k * STRAIGHT_RADIUS * scale < 1);

  // Tramos rectos (sin dar la vuelta por la largada, que queda libre de todos modos), de más largo a más corto.
  const runs: { from: number; to: number }[] = [];
  for (let i = startClear; i < count - startClear; i++) {
    if (!straight[i]) continue;
    let j = i;
    while (j + 1 < count - startClear && straight[j + 1]) j++;
    if (j - i + 1 >= span + 2 * runUp) runs.push({ from: i, to: j });
    i = j;
  }
  runs.sort((a, b) => b.to - b.from - (a.to - a.from) || a.from - b.from);

  const normals = normalsOf(points, true);
  const halfWidth = ROAD_HALF_WIDTH * scale;
  const shift = CHICANE_SHIFT * halfWidth;
  // Lejos de todo otro tramo: dos anchos de pista, pianos y la grava que se pone afuera de las curvas.
  const room = 2 * halfWidth + 2 * KERB_WIDTH * scale + 0.1 * scale;
  const window = Math.round((shift + room) / step) + span;
  const bump = (k: number) => {
    const u = k / span;
    return 16 * u * u * (1 - u) * (1 - u);
  };
  const shifted = points.slice();
  const middles: Vec2[] = [];
  for (const run of runs) {
    if (middles.length >= MAX_CHICANES) break;
    const first = run.from + Math.round((run.to - run.from - span) / 2);
    for (const side of [1, -1]) {
      const moved = Array.from({ length: span + 1 }, (_, k) => {
        const p = points[first + k]!;
        const n = normals[first + k]!;
        return { x: p.x + n.x * side * shift * bump(k), y: p.y + n.y * side * shift * bump(k) };
      });
      const fits = moved.every((p, k) => {
        for (let i = 0; i < count; i++) {
          const apart = Math.abs(i - (first + k));
          if (Math.min(apart, count - apart) <= window) continue;
          if (distance(p, shifted[i]!) < room) return false;
        }
        return true;
      });
      if (!fits) continue;
      moved.forEach((p, k) => (shifted[first + k] = p));
      middles.push(moved[Math.round(span / 2)]!);
      break;
    }
  }
  return { points: middles.length ? resample(shifted, true, count) : points, middles };
}

/**
 * Dónde se cruza un circuito consigo mismo: el par de muestras lejanas sobre el circuito más cercano en el plano, si
 * ese es el único lugar donde dos tramos se acercan. Devuelve null si no se cruza o si se toca en otro lado.
 */
function soleCrossing(points: Vec2[], scale: number): { under: number; over: number } | null {
  const count = points.length;
  const halfWidth = ROAD_HALF_WIDTH * scale;
  const room = 2 * (halfWidth + KERB_WIDTH * scale);
  let length = 0;
  for (let i = 0; i < count; i++) length += distance(points[i]!, points[(i + 1) % count]!);
  const step = length / count;
  const nearby = Math.ceil((4 * halfWidth) / step);
  let best = { under: -1, over: -1, gap: Infinity };
  for (let i = 0; i < count; i++) {
    for (let j = i + nearby + 1; j < count; j++) {
      if (count - (j - i) <= nearby) continue;
      const gap = distance(points[i]!, points[j]!);
      if (gap < best.gap) best = { under: i, over: j, gap };
    }
  }
  if (best.gap > halfWidth) return null;
  // Fuera de la zona del cruce, ningún otro par puede quedar más cerca que dos medios anchos y sus pianos.
  const zone = Math.ceil((6 * halfWidth) / step);
  const inZone = (i: number, center: number) => {
    const apart = Math.abs(i - center);
    return Math.min(apart, count - apart) <= zone;
  };
  for (let i = 0; i < count; i++) {
    for (let j = i + nearby + 1; j < count; j++) {
      if (count - (j - i) <= nearby) continue;
      const crossingPair = (inZone(i, best.under) && inZone(j, best.over)) || (inZone(i, best.over) && inZone(j, best.under));
      if (!crossingPair && distance(points[i]!, points[j]!) < room) return null;
    }
  }
  return { under: best.under, over: best.over };
}

/** Tablero del puente sobre el tramo de arriba: tan largo como para cubrir el ancho del otro tramo con su ángulo. */
function bridgeOver(points: Vec2[], crossing: { under: number; over: number }, scale: number): NonNullable<Track['bridge']> {
  const count = points.length;
  let length = 0;
  for (let i = 0; i < count; i++) length += distance(points[i]!, points[(i + 1) % count]!);
  const step = length / count;
  const direction = (i: number) => {
    const [a, b] = [points[(i - 1 + count) % count]!, points[(i + 1) % count]!];
    const d = distance(a, b) || 1;
    return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
  };
  const [under, over] = [direction(crossing.under), direction(crossing.over)];
  const sine = Math.abs(under.x * over.y - under.y * over.x);
  const edge = (ROAD_HALF_WIDTH + KERB_WIDTH) * scale;
  const reach = edge / Math.max(sine, 0.3) + ROAD_HALF_WIDTH * scale;
  return { from: crossing.over * step - reach, to: crossing.over * step + reach, under: crossing.under * step, over: crossing.over * step };
}

/** Circuito para el camino de la escena, o null si es demasiado chico para correr (pantallas superpuestas). */
export function buildTrack(path: { points: Vec2[]; closed: boolean }, scale: number): Track | null {
  const count = TRACK_SAMPLES;
  const sampled = (control: Vec2[]) => resample(spline(control, true, 2), true, count);
  const plain = () => {
    const base = path.closed ? resample(spline(path.points, true, 24), true, count) : sampled(outAndBack(path.points.slice(1, -1), scale, false)!);
    return { ...addChicanes(base, scale), crossing: null };
  };
  // Un 8 si entra limpio, también después de las chicanas (remuestrean el circuito: el cruce se vuelve a buscar sobre
  // las muestras finales); si no, la ida y vuelta de siempre, que nunca se cruza a nivel sin puente.
  const eight = () => {
    if (path.closed) return null;
    const control = outAndBack(path.points.slice(1, -1), scale, true);
    const base = control && sampled(control);
    if (!base || !soleCrossing(base, scale)) return null;
    const withChicanes = addChicanes(base, scale);
    const crossing = soleCrossing(withChicanes.points, scale);
    return crossing && { ...withChicanes, crossing };
  };
  const { points, middles, crossing } = eight() ?? plain();
  let length = 0;
  for (let i = 0; i < count; i++) length += distance(points[i]!, points[(i + 1) % count]!);
  if (!(length > scale)) return null;

  const normals = normalsOf(points, true);
  const { curvature, turn } = bending(points);
  const bridge = crossing && bridgeOver(points, crossing, scale);
  // El suavizado es por muestras, y en un circuito largo cada muestra abarca más: se comería una curva tan corta como
  // la chicana y los autos la pasarían casi a fondo. Se le pone como piso la curvatura del medio de su forma.
  const step = length / count;
  const chicaneBend = (16 * CHICANE_SHIFT * ROAD_HALF_WIDTH) / (CHICANE_LENGTH * CHICANE_LENGTH * scale);
  const reach = Math.round((CHICANE_LENGTH * scale) / (2 * step));
  const chicanes = middles.map((middle) => {
    let nearest = 0;
    let best = Infinity;
    for (let i = 0; i < count; i++) {
      const [dx, dy] = [points[i]!.x - middle.x, points[i]!.y - middle.y];
      if (dx * dx + dy * dy < best) [nearest, best] = [i, dx * dx + dy * dy];
    }
    for (let k = -reach; k <= reach; k++) {
      const i = (((nearest + k) % count) + count) % count;
      curvature[i] = Math.max(curvature[i]!, chicaneBend);
    }
    return nearest;
  });

  return {
    x: Float64Array.from(points, (p) => p.x),
    y: Float64Array.from(points, (p) => p.y),
    nx: Float64Array.from(normals, (n) => n.x),
    ny: Float64Array.from(normals, (n) => n.y),
    curvature,
    turn,
    count,
    length,
    step: length / count,
    halfWidth: ROAD_HALF_WIDTH * scale,
    kerbWidth: KERB_WIDTH * scale,
    chicanes,
    bridge,
  };
}

/** Posición y normal en la distancia `s` (cualquier número: da vueltas). */
export function trackAt(track: Track, s: number): { x: number; y: number; nx: number; ny: number } {
  const wrapped = s - track.length * Math.floor(s / track.length);
  const f = wrapped / track.step;
  const i0 = Math.min(track.count - 1, Math.floor(f));
  const i1 = (i0 + 1) % track.count;
  const k = f - i0;
  const lerp = (a: Float64Array) => a[i0]! + (a[i1]! - a[i0]!) * k;
  return { x: lerp(track.x), y: lerp(track.y), nx: lerp(track.nx), ny: lerp(track.ny) };
}
