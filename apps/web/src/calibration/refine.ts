import type { Vec2 } from '@vitral/shared/geometry';
import type { DetectedMarker } from './detect';

/** Luminancia de una imagen en escala de grises, leída en coordenadas de la foto. */
export interface GraySampler {
  at(x: number, y: number): number;
}

/** Celdas por lado del marcador, con el borde negro. */
const CELLS = 8;
/** Lo que se busca el borde a cada lado de la recta detectada, en celdas: el borde negro y la zona blanca miden más. */
const REACH_CELLS = 0.9;
const MAX_REACH = 10;
/** Puntos del borde que se buscan por lado, y qué parte del lado se usa (lejos de las esquinas, donde los bordes se mezclan). */
const SAMPLES_PER_SIDE = 32;
const SIDE_MARGIN = 0.12;
const MIN_POINTS = 6;
/** Rondas de mínimos cuadrados después de RANSAC, hasta que no cambien los puntos que quedan cerca. */
const FIT_ROUNDS = 3;
/** Qué tan cerca de la recta tiene que estar un punto para ser del borde, en píxeles de la foto. */
const INLIER_DISTANCE = 0.6;
/** Fracción de los puntos de un lado que tienen que caer sobre la recta. */
const MIN_INLIERS = 0.55;
/** Fracción de los puntos de un lado que, si forman otra recta, dejan el lado en duda. */
const RIVAL_SHARE = 0.2;
/** Paso con el que se lee la luminancia sobre la normal, en píxeles. */
const STEP = 0.5;
/** Fracción del máximo de la derivada donde termina el pico de un borde. */
const PEAK_FLOOR = 0.15;
const CENTER_ROUNDS = 3;
const MAX_CORNER_MOVE = 1.5;
/** Media ventana del centro de masa, como mucho: un borde muy desenfocado no la estira hasta otro borde. */
const MAX_HALF = 3;

/** Muestras de una imagen RGBA, pasadas a gris; `left`/`top` dicen dónde cae el recorte dentro de la foto. */
export function graySampler(data: Uint8ClampedArray, width: number, height: number, left = 0, top = 0): GraySampler {
  // El gris se calcula solo en los píxeles que se leen: de un recorte grande se usan apenas unas franjas sobre los lados.
  const pixel = (x: number, y: number) => {
    const i = (Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4;
    return 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
  };
  return {
    at(x, y) {
      // Cada píxel vale en su centro: el (0, 0) de la foto es el borde del primero, como las esquinas que da el detector.
      const [fx, fy] = [x - left - 0.5, y - top - 0.5];
      const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
      const [u, v] = [fx - x0, fy - y0];
      const above = pixel(x0, y0) * (1 - u) + pixel(x0 + 1, y0) * u;
      const below = pixel(x0, y0 + 1) * (1 - u) + pixel(x0 + 1, y0 + 1) * u;
      return above * (1 - v) + below * v;
    },
  };
}

/** Tamaño de una celda del marcador en la foto (el lado más corto, por la perspectiva). */
export function cellSize(marker: DetectedMarker): number {
  const sides = marker.corners.map((corner, i) => {
    const next = marker.corners[(i + 1) % marker.corners.length]!;
    return Math.hypot(next.x - corner.x, next.y - corner.y);
  });
  return Math.min(...sides) / CELLS;
}

/** Hasta dónde lee la foto el refinamiento alrededor del contorno detectado: para recortarla. */
export function refineReach(marker: DetectedMarker): number {
  // El centro puede correrse hasta `reach + 1` y en el camino leer media ventana más allá, ronda a ronda.
  return Math.min(MAX_REACH, cellSize(marker) * REACH_CELLS) + 2 * MAX_HALF + 2;
}

interface Line {
  point: Vec2;
  direction: Vec2;
}

/**
 * Posición del borde exterior sobre la normal que pasa por `around`, que apunta hacia afuera del marcador: ahí la
 * luminancia sube (borde negro → zona blanca), y los bordes que bajan (el de adentro del borde negro, el marco de color,
 * otro marcador) no cuentan. El pico de la derivada da dónde está el borde más o menos; después se toma el centro de masa
 * de la derivada en una ventana simétrica alrededor de ese punto. Recortar el pico lo sesgaría (la derivada de la imagen
 * interpolada es escalonada), y centrar la ventana en la detección dejaría que el ruido tire el borde hacia ella.
 * `null` sin contraste.
 */
function edgeOffset(image: GraySampler, around: Vec2, normal: Vec2, reach: number): number | null {
  const slopeAt = (s: number) =>
    image.at(around.x + normal.x * (s + 0.5), around.y + normal.y * (s + 0.5)) -
    image.at(around.x + normal.x * (s - 0.5), around.y + normal.y * (s - 0.5));
  const slopes: number[] = [];
  for (let s = -reach; s <= reach + 1e-9; s += STEP) slopes.push(slopeAt(s));
  const peak = slopes.indexOf(Math.max(...slopes));
  if (!(slopes[peak]! > 0)) return null;
  const floor = slopes[peak]! * PEAK_FLOOR;
  let [low, high] = [peak, peak];
  while (low > 0 && slopes[low - 1]! > floor) low--;
  while (high < slopes.length - 1 && slopes[high + 1]! > floor) high++;
  let center = -reach + peak * STEP;
  const half = Math.min(MAX_HALF, Math.max(peak - low, high - peak) * STEP + 1);
  for (let round = 0; round < CENTER_ROUNDS; round++) {
    let [sum, weighted] = [0, 0];
    for (let s = center - half; s <= center + half + 1e-9; s += STEP / 2) {
      const slope = slopeAt(s);
      sum += slope;
      weighted += slope * s;
    }
    if (!(sum > 0)) return null;
    center = weighted / sum;
  }
  // El pico estaba en la ventana, pero el centro del borde puede quedar un poco más allá.
  return Math.abs(center) <= reach + 1 ? center : null;
}

/** Recta que mejor pasa por los puntos (mínimos cuadrados perpendiculares). */
function fitLine(points: Vec2[]): Line {
  const mean = {
    x: points.reduce((total, p) => total + p.x, 0) / points.length,
    y: points.reduce((total, p) => total + p.y, 0) / points.length,
  };
  let [xx, xy, yy] = [0, 0, 0];
  for (const p of points) {
    const [dx, dy] = [p.x - mean.x, p.y - mean.y];
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  return { point: mean, direction: { x: Math.cos(angle), y: Math.sin(angle) } };
}

function distanceTo(line: Line, p: Vec2): number {
  return Math.abs((p.x - line.point.x) * line.direction.y - (p.y - line.point.y) * line.direction.x);
}

/** Los puntos que caen sobre la mejor recta que pasa por dos de ellos (RANSAC con todos los pares). */
function bestAligned(points: Vec2[]): Vec2[] {
  let best: Vec2[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const [a, b] = [points[i]!, points[j]!];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < 1e-6) continue;
      const line = { point: a, direction: { x: (b.x - a.x) / length, y: (b.y - a.y) / length } };
      const near = points.filter((p) => distanceTo(line, p) <= INLIER_DISTANCE);
      if (near.length > best.length) best = near;
    }
  }
  return best;
}

/**
 * Recta del borde aunque parte de los puntos no sean del borde (un reflejo nítido, otro borde cerca): RANSAC, y después
 * mínimos cuadrados con los que quedan cerca. Un ajuste común se inclinaría hacia los puntos malos, y la esquina de ese
 * extremo se correría varios píxeles. No hay recta en la que confiar si no caen sobre ella la mayoría de los puntos del
 * lado, ni si los que sobran forman otra recta: un reflejo de borde recto que tapa parte del lado arma una recta tan
 * prolija como la del borde, y no hay forma de saber cuál es cuál.
 */
function robustLine(points: Vec2[]): Line | null {
  const needed = Math.max(MIN_POINTS, Math.ceil(MIN_INLIERS * SAMPLES_PER_SIDE));
  if (points.length < needed) return null;
  let best = bestAligned(points);
  let line: Line | null = null;
  for (let round = 0; round < FIT_ROUNDS && best.length >= needed; round++) {
    line = fitLine(best);
    const near = points.filter((p) => distanceTo(line!, p) <= INLIER_DISTANCE);
    if (near.length === best.length) break;
    best = near;
  }
  if (!line || best.length < needed) return null;
  const rest = points.filter((p) => !best.includes(p));
  const rival = bestAligned(rest);
  return rival.length >= Math.max(MIN_POINTS, RIVAL_SHARE * SAMPLES_PER_SIDE) ? null : line;
}

function intersect(a: Line, b: Line): Vec2 | null {
  const det = a.direction.x * b.direction.y - a.direction.y * b.direction.x;
  if (Math.abs(det) < 1e-6) return null;
  const t = ((b.point.x - a.point.x) * b.direction.y - (b.point.y - a.point.y) * b.direction.x) / det;
  return { x: a.point.x + a.direction.x * t, y: a.point.y + a.direction.y * t };
}

/**
 * Recta del borde exterior del lado `from → to` (en el orden horario de las esquinas la normal `(dy, −dx)` apunta hacia
 * afuera), buscada en puntos a lo largo de todo el lado y alrededor de la recta `from → to`.
 */
function sideLine(image: GraySampler, from: Vec2, to: Vec2, reach: number): Line | null {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const normal = { x: (to.y - from.y) / length, y: -(to.x - from.x) / length };
  const points: Vec2[] = [];
  for (let k = 0; k < SAMPLES_PER_SIDE; k++) {
    const t = SIDE_MARGIN + ((1 - 2 * SIDE_MARGIN) * (k + 0.5)) / SAMPLES_PER_SIDE;
    const around = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    const edge = edgeOffset(image, around, normal, reach);
    if (edge !== null) points.push({ x: around.x + normal.x * edge, y: around.y + normal.y * edge });
  }
  return robustLine(points);
}

/**
 * Lleva las esquinas de un marcador a su lugar subpíxel, como el refinamiento por contorno del módulo ArUco de OpenCV:
 * cada lado es una recta que se ubica con muchos puntos de su borde, y cada esquina es donde se cruzan dos lados. Con una
 * esquina en L (cuadrado negro sobre blanco) no tiene el sesgo hacia adentro de `cornerSubPix`.
 * Si algún lado no se encuentra o una esquina se mueve demasiado, el marcador queda como vino.
 */
export function refineMarker(marker: DetectedMarker, image: GraySampler): DetectedMarker {
  const cell = cellSize(marker);
  if (!(cell > 0)) return marker;
  const reach = Math.min(MAX_REACH, cell * REACH_CELLS);
  const corners = marker.corners;
  const lines = corners.map((corner, i) => sideLine(image, corner, corners[(i + 1) % corners.length]!, reach));
  const refined: Vec2[] = [];
  for (let i = 0; i < corners.length; i++) {
    const [before, after] = [lines[(i + corners.length - 1) % corners.length], lines[i]];
    const corner = before && after ? intersect(before, after) : null;
    // Cada lado se mueve como mucho `reach`, así que una esquina, con sus dos lados, un poco más.
    if (!corner || Math.hypot(corner.x - corners[i]!.x, corner.y - corners[i]!.y) > reach * MAX_CORNER_MOVE) return marker;
    refined.push(corner);
  }
  return { id: marker.id, corners: refined };
}

/** Lee de la foto el rectángulo pedido, en RGBA (como `getImageData`). */
export type RegionReader = (left: number, top: number, width: number, height: number) => Uint8ClampedArray;

/**
 * Refina cada marcador leyendo de la foto a resolución completa solo el recorte alrededor de él: se detecta en una copia
 * achicada, que es rápida, y las esquinas ya están en coordenadas de la foto completa.
 */
export function refineInPhoto(markers: DetectedMarker[], read: RegionReader, photoWidth: number, photoHeight: number): DetectedMarker[] {
  return markers.map((marker) => {
    const margin = refineReach(marker);
    const xs = marker.corners.map((corner) => corner.x);
    const ys = marker.corners.map((corner) => corner.y);
    const left = Math.max(0, Math.floor(Math.min(...xs) - margin));
    const top = Math.max(0, Math.floor(Math.min(...ys) - margin));
    const width = Math.min(photoWidth, Math.ceil(Math.max(...xs) + margin)) - left;
    const height = Math.min(photoHeight, Math.ceil(Math.max(...ys) + margin)) - top;
    if (!(width >= 2 && height >= 2)) return marker;
    return refineMarker(marker, graySampler(read(left, top, width, height), width, height, left, top));
  });
}
