import * as THREE from 'three';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { ColoredShapes } from '../draw';
import { RUNOFF } from './race';
import type { Track } from './track';

/** Hacia dónde caen las sombras: el sol está siempre en el mismo lugar del lienzo. */
export const SUN = { x: 0.54, y: 0.84 };

export const GRASS = '#2c6331';
const GRASS_LIGHT = '#33703a';
const GRASS_TONES = ['#28592c', '#2f6a37', '#3a7438', '#487d3c', '#255429'];
const VERGE = '#5a7a3c';
const GRAVEL = '#cdb783';
const GRAVEL_DARK = '#ab9763';
const CROWD = ['#ff3b47', '#2f8cff', '#ffd23f', '#22d68a', '#ffffff', '#ff8fab', '#f4a261', '#b86bff', '#1b1d22', '#e6e8eb'];
const PARKED = ['#c9ced6', '#1b1d22', '#8a1f2a', '#27457a', '#e6e8eb', '#6b7280', '#b7872c', '#2d6a4f'];
const BANNERS = ['#e0303a', '#f2f4f7', '#2f8cff', '#ffd23f', '#1b1d22', '#22d68a'];
const STAND_ROWS = 7;
/** En cuántos tramos se parte el público: cada uno salta un poco después que el de al lado, y eso es la ola. */
const STAND_COLUMNS = 9;
/** Hasta dónde llegan las filas del público y dónde empieza el techo, como fracción del fondo de la tribuna. */
const LAST_ROW = 0.7;
const ROOF = 0.78;
/** Separación entre el borde de los pianos y el guardarraíl, y de ahí a lo construido (en unidades de `scale`). */
const FENCE = RUNOFF + 0.038;
const BEHIND_FENCE = FENCE + 0.012;

type Add = <T extends THREE.Object3D>(parent: THREE.Object3D, object: T) => T;

export interface EnvironmentOptions {
  track: Track;
  scale: number;
  screens: Vec2[][];
  /** Línea de largada: la tribuna y los boxes miran a esa recta. */
  start: { x: number; y: number; nx: number; ny: number };
  /** Contorno del semáforo, para no ponerle nada encima. */
  panel: Vec2[];
  teamColors: string[];
  random: () => number;
}

export interface Environment {
  /** Centro de la tribuna, si entró: ahí suena el público. */
  stand: Vec2 | null;
  /** `cheer` y `passing` entre 0 y 1: el público salta mientras festeja la llegada, y hace la ola cuando pasan los autos. */
  update(time: number, cheer: number, passing: number): void;
}

/** Rectángulo de `length` × `depth` centrado en `center`, alineado con `along` (unitario). */
function box(center: Vec2, along: Vec2, length: number, depth: number): Vec2[] {
  const across = { x: -along.y, y: along.x };
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => ({
    x: center.x + along.x * u! * (length / 2) + across.x * v! * (depth / 2),
    y: center.y + along.y * u! * (length / 2) + across.y * v! * (depth / 2),
  }));
}

/** Puntos repartidos sobre un rectángulo (bordes incluidos), para ver si toca algo. */
function probes(corners: Vec2[], steps: number): Vec2[] {
  const [a, b, , d] = corners as [Vec2, Vec2, Vec2, Vec2];
  const result: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= 2; j++) {
      const [u, v] = [i / steps, j / 2];
      result.push({ x: a.x + (b.x - a.x) * u + (d.x - a.x) * v, y: a.y + (b.y - a.y) * u + (d.y - a.y) * v });
    }
  }
  return result;
}

const shifted = (corners: Vec2[], by: Vec2) => corners.map((p) => ({ x: p.x + by.x, y: p.y + by.y }));
const lerp = (p: Vec2, q: Vec2, k: number): Vec2 => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
/** Punto de un rectángulo [frente0, frente1, fondo1, fondo0]: `u` a lo largo del frente, `v` del frente al fondo. */
const inBox = (corners: Vec2[], u: number, v: number): Vec2 => lerp(lerp(corners[0]!, corners[1]!, u), lerp(corners[3]!, corners[2]!, u), v);
const band = (corners: Vec2[], u0: number, u1: number, v0: number, v1: number): Vec2[] => [inBox(corners, u0, v0), inBox(corners, u1, v0), inBox(corners, u1, v1), inBox(corners, u0, v1)];

/** Mancha de borde irregular: un abanico desde el centro con un radio distinto en cada dirección. */
function blob(shapes: ColoredShapes, center: Vec2, radii: number[], size: number, color: string, squash = 1, turn = 0): void {
  const at = (k: number) => {
    const angle = (k / radii.length) * 2 * Math.PI + turn;
    return { x: center.x + Math.cos(angle) * radii[k % radii.length]! * size, y: center.y + Math.sin(angle) * radii[k % radii.length]! * size * squash };
  };
  for (let k = 0; k < radii.length; k++) shapes.triangle(center, at(k), at(k + 1), color);
}

/** Radios de una mancha: parejos en promedio, sin saltos entre vecinos. */
function wobbly(random: () => number, points: number, roughness: number): number[] {
  const raw = Array.from({ length: points }, () => 1 - roughness + 2 * roughness * random());
  return raw.map((radius, k) => (raw[(k + points - 1) % points]! + 2 * radius + raw[(k + 1) % points]!) / 4);
}

type TreeKind = 'leafy' | 'pine' | 'bush' | 'autumn';
const FOLIAGE: Record<TreeKind, [string, string, string]> = {
  leafy: ['#173f20', '#24642c', '#3f8f3c'],
  pine: ['#0f3322', '#1a4d30', '#2c6b42'],
  bush: ['#1d4a24', '#2e6f31', '#4d9440'],
  autumn: ['#7a3d1c', '#b9692a', '#e2a343'],
};

/**
 * Lo que rodea al circuito: pasto con manchas y franjas de corte, grava y defensas afuera de las curvas cerradas,
 * guardarraíl, una tribuna con público, los boxes con su calle, un lago, un estacionamiento, carpas y árboles en
 * grupos. Todo lo que tiene altura proyecta sombra hacia el mismo lado que los autos.
 */
export function buildEnvironment(add: Add, parent: THREE.Object3D, options: EnvironmentOptions): Environment {
  const { track, scale: S, screens, start, panel, teamColors, random } = options;
  const n = track.count;
  const edge = track.halfWidth + track.kerbWidth;
  const gravelWidth = (FENCE + 0.004) * S;
  const sunBy = (height: number) => ({ x: SUN.x * height, y: SUN.y * height });

  /** Distancia al eje de la pista, sin contar el tramo cercano a la muestra `skip` (si se da). */
  const clearance = (p: Vec2, skip = -1, window = 0) => {
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (skip >= 0) {
        const apart = Math.abs(i - skip);
        if (Math.min(apart, n - apart) <= window) continue;
      }
      const [dx, dy] = [track.x[i]! - p.x, track.y[i]! - p.y];
      best = Math.min(best, dx * dx + dy * dy);
    }
    return Math.sqrt(best);
  };
  const onAnyScreen = (corners: Vec2[]) => screens.some((quad) => corners.every((p) => insideQuad(quad, p)));
  const touchesScreen = (corners: Vec2[]) => corners.some((p) => screens.some((quad) => insideQuad(quad, p)));
  const overlaps = (a: Vec2[], b: Vec2[]) => probes(a, 6).some((p) => insideQuad(b, p)) || probes(b, 6).some((p) => insideQuad(a, p));
  const at = (i: number, lateral: number): Vec2 => ({ x: track.x[i]! + track.nx[i]! * lateral, y: track.y[i]! + track.ny[i]! * lateral });
  const pointIn = (quad: Vec2[]): Vec2 => {
    const [xs, ys] = [quad.map((p) => p.x), quad.map((p) => p.y)];
    return { x: Math.min(...xs) + random() * (Math.max(...xs) - Math.min(...xs)), y: Math.min(...ys) + random() * (Math.max(...ys) - Math.min(...ys)) };
  };

  // Pasto: franjas del corte paralelas a la recta principal y manchas de otro tono, sobre todo lo que se puede llegar a ver.
  const everything = [...screens.flat(), ...Array.from({ length: n }, (_, i) => ({ x: track.x[i]!, y: track.y[i]! }))];
  const [minX, maxX] = [Math.min(...everything.map((p) => p.x)), Math.max(...everything.map((p) => p.x))];
  const [minY, maxY] = [Math.min(...everything.map((p) => p.y)), Math.max(...everything.map((p) => p.y))];
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const reach = Math.sqrt((maxX - minX) * (maxX - minX) + (maxY - minY) * (maxY - minY)) / 2 + S;
  const along = { x: -start.ny, y: start.nx };
  const ground = new ColoredShapes();
  const stripe = 0.1 * S;
  for (let k = -Math.ceil(reach / stripe); k * stripe < reach; k += 2) {
    const offset = { x: start.nx * (k + 0.5) * stripe, y: start.ny * (k + 0.5) * stripe };
    ground.quad(box({ x: center.x + offset.x, y: center.y + offset.y }, along, 2 * reach, stripe), GRASS_LIGHT);
  }
  for (const quad of screens) {
    for (let k = 0; k < 16; k++) {
      blob(ground, pointIn(quad), wobbly(random, 11, 0.3), (0.05 + 0.11 * random()) * S, GRASS_TONES[Math.floor(random() * GRASS_TONES.length)]!, 0.5 + 0.5 * random(), random() * 6);
    }
  }
  // Borde de pasto gastado y seco junto a los pianos.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    for (const side of [-1, 1]) ground.quad([at(i, side * edge), at(j, side * edge), at(j, side * (edge + 0.016 * S)), at(i, side * (edge + 0.016 * S))], VERGE);
  }
  // El entorno se arma después del semáforo (tiene que esquivarlo), pero el piso va debajo de la pista.
  add(parent, ground.mesh()).renderOrder = -6;

  // Grava afuera de las curvas cerradas, donde termina el que se va largo; nunca encima de otro tramo de la pista.
  // Solo en las curvas que doblan bastante más que el resto: en un óvalo parejo no hay una curva que se destaque.
  const meanCurvature = track.curvature.reduce((sum, k) => sum + k, 0) / n;
  const tight = Math.max(1 / (0.55 * S), 1.4 * meanCurvature);
  const window = Math.ceil((2.5 * (edge + gravelWidth)) / track.step);
  const outside = (i: number) => (track.turn[i]! > 0 ? -1 : 1);
  const wanted = Array.from({ length: n }, (_, i) => {
    if (track.curvature[i]! < tight) return 0;
    const far = at(i, outside(i) * (edge + gravelWidth));
    return clearance(far, i, window) > edge + 0.02 * S ? 1 : 0;
  });
  // Promedio móvil: la grava se angosta en las puntas en vez de cortarse de golpe.
  const taper = 10;
  const width = wanted.map((_, i) => {
    let sum = 0;
    for (let k = -taper; k <= taper; k++) sum += wanted[(i + k + n) % n]!;
    return sum / (2 * taper + 1);
  });
  const gravel = new ColoredShapes();
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (width[i]! < 0.05 || width[j]! < 0.05 || outside(i) !== outside(j)) continue;
    const side = outside(i);
    gravel.quad([at(i, side * edge), at(j, side * edge), at(j, side * (edge + gravelWidth * width[j]!)), at(i, side * (edge + gravelWidth * width[i]!))], GRAVEL);
    // Surcos del rastrillo, a lo largo de la curva.
    for (const depth of [0.3, 0.6]) {
      if (width[i]! < 0.6 || width[j]! < 0.6) continue;
      const [l0, l1] = [side * (edge + gravelWidth * depth), side * (edge + gravelWidth * depth + 0.004 * S)];
      gravel.quad([at(i, l0), at(j, l0), at(j, l1), at(i, l1)], GRAVEL_DARK);
    }
    if (random() < 0.5) gravel.circle(at(i, side * (edge + gravelWidth * width[i]! * random())), 0.005 * S, GRAVEL_DARK, 1, 6);
  }
  add(parent, gravel.mesh()).renderOrder = -5;

  /** Si un punto queda lejos de la pista, sus pianos y su escapatoria, con `margin` de sobra. */
  const free = (p: Vec2, margin: number) => {
    for (let i = 0; i < n; i++) {
      const [dx, dy] = [track.x[i]! - p.x, track.y[i]! - p.y];
      const needed = edge + margin;
      if (dx * dx + dy * dy < needed * needed) return false;
    }
    return true;
  };

  const taken: Vec2[][] = [panel];
  const clear = (p: Vec2, radius: number) => {
    const near = (c: Vec2) => (c.x - p.x) * (c.x - p.x) + (c.y - p.y) * (c.y - p.y) < radius * radius;
    return !taken.some((corners) => insideQuad(corners, p) || probes(corners, 12).some(near));
  };
  // Tribuna y boxes junto a la recta principal: se prueban lados, corrimientos y tamaños hasta que entren.
  const place = (length: number, depth: number, preferSide: number, gap: number): Vec2[] | null => {
    const found: { corners: Vec2[]; visible: number }[] = [];
    for (const size of [1, 0.8, 0.6]) {
      for (const side of [preferSide, -preferSide]) {
        for (const shift of [0, -0.35, 0.35, -0.7, 0.7]) {
          const away = edge + gap + (depth * size) / 2;
          const middle = { x: start.x + start.nx * side * away + along.x * shift * S, y: start.y + start.ny * side * away + along.y * shift * S };
          const corners = box(middle, along, length * size, depth * size);
          if (taken.some((other) => overlaps(corners, other))) continue;
          if (!probes(corners, 8).every((p) => free(p, BEHIND_FENCE * S))) continue;
          found.push({ corners, visible: onAnyScreen(corners) ? 2 : touchesScreen(corners) ? 1 : 0 });
        }
      }
    }
    // Mejor entera en una pantalla, si no al menos asomando; entre iguales, la primera (la más grande y centrada).
    const best = found.reduce<(typeof found)[number] | null>((chosen, option) => (!chosen || option.visible > chosen.visible ? option : chosen), null);
    if (!best) return null;
    taken.push(best.corners);
    return best.corners;
  };
  /** Un rectángulo suelto en el pasto que se ve, lejos de la pista y de lo ya puesto. */
  const scatter = (length: number, depth: number, tries: number): Vec2[] | null => {
    for (let k = 0; k < tries && screens.length; k++) {
      const quad = screens[Math.floor(random() * screens.length)]!;
      const corners = box(pointIn(quad), random() < 0.5 ? along : { x: -along.y, y: along.x }, length, depth);
      if (!corners.every((p) => insideQuad(quad, p))) continue;
      if (!probes(corners, 6).every((p) => free(p, (BEHIND_FENCE + 0.02) * S))) continue;
      if (taken.some((other) => overlaps(corners, other))) continue;
      taken.push(corners);
      return corners;
    }
    return null;
  };

  /** Esquinas ordenadas con el frente (lo que mira a la pista) primero: [frente0, frente1, fondo1, fondo0]. */
  const facingTrack = (corners: Vec2[]): [Vec2, Vec2, Vec2, Vec2] => {
    const [a, b, c, d] = corners as [Vec2, Vec2, Vec2, Vec2];
    return clearance(lerp(a, b, 0.5)) < clearance(lerp(c, d, 0.5)) ? [a, b, c, d] : [d, c, b, a];
  };

  const flat = new ColoredShapes();
  const shadows = new ColoredShapes();
  const buildings = new ColoredShapes();

  // Guardarraíl a los dos lados, donde no hay otro tramo de pista pegado; en las curvas con grava, una defensa de gomas.
  const fenceOk = Array.from({ length: n }, (_, i) =>
    [-1, 1].map((side) => {
      const [near, far] = [at(i, side * (edge + FENCE * S)), at(i, side * (edge + (FENCE + 0.02) * S))];
      // Ni pegado a otro tramo de la pista ni por encima del semáforo.
      return clearance(near, i, window) > edge + (FENCE + 0.02) * S && !insideQuad(panel, near) && !insideQuad(panel, far);
    }),
  );
  const rail = 0.006 * S;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    [-1, 1].forEach((side, k) => {
      if (!fenceOk[i]![k] || !fenceOk[j]![k]) return;
      const [l0, l1] = [side * (edge + FENCE * S), side * (edge + FENCE * S + rail)];
      const tyres = wanted[i]! && outside(i) === side;
      shadows.quad(shifted([at(i, l0), at(j, l0), at(j, l1), at(i, l1)], sunBy(0.008 * S)), '#000000');
      buildings.quad([at(i, l0), at(j, l0), at(j, l1), at(i, l1)], tyres ? '#22242a' : '#c4c9d1');
      if (tyres && i % 2 === 0) buildings.quad([at(i, l0 - side * rail), at(j, l0 - side * rail), at(j, l0), at(i, l0)], i % 4 ? '#e0303a' : '#f2f4f7');
    });
    // Carteles de publicidad detrás del guardarraíl en las rectas, de a tramos.
    const banner = Math.floor((i * track.step) / (0.09 * S));
    if (banner % 3 === 0 && track.curvature[i]! < 0.4 * tight) {
      [-1, 1].forEach((side, k) => {
        if (!fenceOk[i]![k] || !fenceOk[j]![k]) return;
        const [l0, l1] = [side * (edge + FENCE * S + rail), side * (edge + FENCE * S + rail + 0.011 * S)];
        buildings.quad([at(i, l0), at(j, l0), at(j, l1), at(i, l1)], BANNERS[(banner / 3 + k * 2) % BANNERS.length]!);
      });
    }
  }

  const columns: THREE.Mesh[] = [];
  let standCenter: Vec2 | null = null;
  const stand = place(0.62 * S, 0.14 * S, -1, BEHIND_FENCE * S);
  if (stand) {
    // Las filas suben desde el frente, el lado que mira a la pista.
    const corners = facingTrack(stand);
    standCenter = inBox(corners, 0.5, 0.5);
    shadows.quad(shifted(stand, sunBy(0.045 * S)), '#000000');
    buildings.quad(stand, '#565c69');
    for (let r = 0; r < STAND_ROWS; r++) {
      const [v0, v1] = [0.06 + ((LAST_ROW - 0.06) * r) / STAND_ROWS, 0.06 + ((LAST_ROW - 0.06) * (r + 1)) / STAND_ROWS];
      buildings.quad(band(corners, 0, 1, v0, v1), r % 2 ? '#7d8492' : '#6c7381');
    }
    buildings.quad(band(corners, 0, 1, 0, 0.06), '#e0303a');
    for (const aisle of [0.2, 0.4, 0.6, 0.8]) buildings.quad(band(corners, aisle - 0.006, aisle + 0.006, 0.06, LAST_ROW), '#b9bec8');
    const depth = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
    const seat = (0.42 * depth * (LAST_ROW - 0.06)) / STAND_ROWS;
    const perRow = Math.max(8, Math.floor(Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y) / (seat * 2.3)));
    const crowds = Array.from({ length: STAND_COLUMNS }, () => new ColoredShapes());
    for (let r = 0; r < STAND_ROWS; r++) {
      const v = 0.06 + ((LAST_ROW - 0.06) * (r + 0.5)) / STAND_ROWS;
      for (let s = 0; s < perRow; s++) {
        const u = (s + 0.5) / perRow;
        if (random() < 0.1 || [0.2, 0.4, 0.6, 0.8].some((aisle) => Math.abs(u - aisle) < 0.012)) continue;
        crowds[Math.min(STAND_COLUMNS - 1, Math.floor(u * STAND_COLUMNS))]!.circle(inBox(corners, u, v), seat * 0.78, CROWD[Math.floor(random() * CROWD.length)]!, 1, 6);
      }
    }
    columns.push(...crowds.map((crowd) => crowd.mesh()));
  }

  const pits = place(0.62 * S, 0.075 * S, 1, (BEHIND_FENCE + 0.05) * S);
  if (pits) {
    const corners = facingTrack(pits);
    // Calle de boxes: una franja de asfalto entre el guardarraíl y los garajes, con su línea.
    flat.quad(band(corners, -0.04, 1.04, -0.62, 0), '#4b4f57');
    flat.quad(band(corners, -0.04, 1.04, -0.34, -0.3), '#e6e8eb');
    shadows.quad(shifted(pits, sunBy(0.035 * S)), '#000000');
    buildings.quad(pits, '#d3d7de');
    buildings.quad(band(corners, 0, 1, 0.62, 1), '#bfc4cd');
    teamColors.forEach((color, k) => {
      const [u0, u1] = [(k + 0.12) / teamColors.length, (k + 0.88) / teamColors.length];
      buildings.quad(band(corners, u0, u1, 0, 0.42), '#22252b');
      buildings.quad(band(corners, u0, u1, 0.42, 0.56), color);
      // Lugar de detención pintado en la calle, y los mecánicos esperando.
      flat.quad(band(corners, u0 + 0.03, u1 - 0.03, -0.27, -0.24), color);
      for (const crew of [0.25, 0.5, 0.75]) buildings.circle(inBox(corners, u0 + (u1 - u0) * crew, -0.1 - 0.06 * random()), 0.0045 * S, color, 1, 6);
      const unit = inBox(corners, (u0 + u1) / 2 + 0.04 * (random() - 0.5), 0.8);
      shadows.quad(shifted(box(unit, along, 0.02 * S, 0.012 * S), sunBy(0.006 * S)), '#000000');
      buildings.quad(box(unit, along, 0.02 * S, 0.012 * S), '#8f96a3');
    });
    // Torre de control en una punta: más alta, así que su sombra es más larga.
    const tower = box(inBox(corners, 1.07, 0.5), along, 0.05 * S, 0.05 * S);
    if (!taken.some((other) => other !== pits && overlaps(tower, other)) && probes(tower, 4).every((p) => free(p, BEHIND_FENCE * S))) {
      taken.push(tower);
      shadows.quad(shifted(tower, sunBy(0.085 * S)), '#000000');
      buildings.quad(tower, '#aab0bb');
      buildings.quad(box(inBox(corners, 1.07, 0.5), along, 0.036 * S, 0.036 * S), '#3d6f90');
      buildings.quad(box(inBox(corners, 1.07, 0.5), along, 0.022 * S, 0.022 * S), '#e6e8eb');
    }
  }

  // Lago: agua con la orilla de arena y unos brillos.
  const lakeSize = (0.1 + 0.05 * random()) * S;
  const lake = scatter(2.4 * lakeSize, 2 * lakeSize, 30);
  if (lake) {
    const middle = inBox(lake, 0.5, 0.5);
    const shore = wobbly(random, 18, 0.22);
    const turn = Math.atan2(lake[1]!.y - lake[0]!.y, lake[1]!.x - lake[0]!.x);
    blob(flat, middle, shore, lakeSize * 1.02, '#b8a674', 0.8, turn);
    blob(flat, middle, shore, lakeSize * 0.93, '#2c6a94', 0.8, turn);
    blob(flat, { x: middle.x - SUN.x * lakeSize * 0.12, y: middle.y - SUN.y * lakeSize * 0.12 }, shore, lakeSize * 0.68, '#3a82ad', 0.8, turn);
    for (let k = 0; k < 5; k++) {
      const glint = { x: middle.x + (random() - 0.5) * lakeSize * 0.9, y: middle.y + (random() - 0.5) * lakeSize * 0.6 };
      flat.quad(box(glint, { x: 1, y: 0 }, (0.03 + 0.05 * random()) * S, 0.003 * S), '#8fc4e0');
    }
  }

  // Estacionamiento: dos filas de autos con una calle en el medio.
  const parking = scatter(0.3 * S, 0.11 * S, 30);
  if (parking) {
    flat.quad(parking, '#555960');
    const slots = 11;
    for (let k = 0; k <= slots; k++) for (const [v0, v1] of [[0.04, 0.36], [0.64, 0.96]] as const) flat.quad(band(parking, k / slots - 0.004, k / slots + 0.004, v0, v1), '#d9dce1');
    for (let k = 0; k < slots; k++) {
      for (const [v0, v1] of [[0.07, 0.33], [0.67, 0.93]] as const) {
        if (random() < 0.3) continue;
        const [u0, u1] = [(k + 0.2) / slots, (k + 0.8) / slots];
        const body = band(parking, u0, u1, v0, v1);
        shadows.quad(shifted(body, sunBy(0.006 * S)), '#000000');
        buildings.quad(body, PARKED[Math.floor(random() * PARKED.length)]!);
        buildings.quad(band(parking, u0 + 0.008, u1 - 0.008, v0 + (v1 - v0) * 0.3, v0 + (v1 - v0) * 0.72), '#20242b');
      }
    }
  }

  // Carpas: pirámides de cuatro paños, cada uno con su luz.
  for (let k = 0; k < 2 + screens.length; k++) {
    const size = (0.035 + 0.02 * random()) * S;
    const tent = scatter(size, size, 12);
    if (!tent) continue;
    const top = inBox(tent, 0.5, 0.5);
    const cloth = random() < 0.5 ? ['#f4f5f7', '#d5d8de', '#b6bac3', '#e4e6ea'] : ['#f0d24a', '#d0b23a', '#ab902c', '#e2c342'];
    shadows.quad(shifted(tent, sunBy(0.02 * S)), '#000000');
    tent.forEach((corner, side) => buildings.triangle(corner, tent[(side + 1) % 4]!, top, cloth[side]!));
  }

  // Árboles en el pasto que se ve, lejos de la pista y de lo construido: en grupos, con algunos sueltos.
  const trees: { at: Vec2; radius: number; kind: TreeKind }[] = [];
  const plant = (quad: Vec2[], p: Vec2, radius: number, kind: TreeKind) => {
    if (!insideQuad(quad, p) || !free(p, radius + (BEHIND_FENCE + 0.01) * S)) return;
    if (trees.some((tree) => Math.hypot(tree.at.x - p.x, tree.at.y - p.y) < 0.75 * (tree.radius + radius))) return;
    // Con lugar para la copa y su sombra, que llegan más lejos que el radio.
    if (clear(p, 1.9 * radius)) trees.push({ at: p, radius, kind });
  };
  for (const quad of screens) {
    for (let grove = 0; grove < 5; grove++) {
      const heart = pointIn(quad);
      const kind: TreeKind = random() < 0.35 ? 'pine' : 'leafy';
      const size = 4 + Math.floor(random() * 6);
      for (let k = 0; k < size; k++) {
        const [angle, far] = [random() * 2 * Math.PI, Math.sqrt(random()) * 0.13 * S];
        const own: TreeKind = random() < 0.08 ? 'autumn' : random() < 0.15 ? 'bush' : kind;
        plant(quad, { x: heart.x + Math.cos(angle) * far, y: heart.y + Math.sin(angle) * far }, (own === 'bush' ? 0.014 : 0.026) * S * (0.8 + 0.6 * random()), own);
      }
    }
    for (let k = 0; k < 10; k++) plant(quad, pointIn(quad), (0.022 + 0.02 * random()) * S, random() < 0.3 ? 'pine' : random() < 0.2 ? 'bush' : 'leafy');
  }
  const canopies = new ColoredShapes();
  // De arriba hacia abajo del lienzo: la copa de adelante tapa a la de atrás.
  trees.sort((a, b) => a.at.y - b.at.y);
  for (const { at: p, radius, kind } of trees) {
    const [dark, body, lit] = FOLIAGE[kind];
    const toSun = (amount: number) => ({ x: p.x - SUN.x * radius * amount, y: p.y - SUN.y * radius * amount });
    const turn = random() * 6;
    if (kind === 'pine') {
      // Visto desde arriba, un pino es una estrella de ramas en capas, cada vez más chicas y más claras.
      const star = (points: number, inner: number) => Array.from({ length: 2 * points }, (_, k) => (k % 2 ? inner : 1));
      blob(shadows, { x: p.x + sunBy(radius * 1.1).x, y: p.y + sunBy(radius * 1.1).y }, star(8, 0.55), radius, '#000000', 1, turn);
      blob(canopies, p, star(8, 0.55), radius, dark, 1, turn);
      blob(canopies, toSun(0.08), star(7, 0.5), radius * 0.68, body, 1, turn + 0.4);
      blob(canopies, toSun(0.14), star(6, 0.5), radius * 0.36, lit, 1, turn + 0.9);
      continue;
    }
    // Una copa es un racimo de bochas: la silueta sale despareja, con la sombra abajo y la luz del lado del sol.
    const lobeCount = kind === 'bush' ? 4 : 6;
    const lobes = Array.from({ length: lobeCount }, (_, k) => {
      const angle = turn + (k / lobeCount) * 2 * Math.PI;
      const far = radius * (0.42 + 0.16 * random());
      return { x: p.x + Math.cos(angle) * far, y: p.y + Math.sin(angle) * far, size: radius * (0.5 + 0.16 * random()) };
    });
    const drop = sunBy(radius * (kind === 'bush' ? 0.45 : 0.85));
    // La sombra es una sola mancha: con una por bocha se oscurecería dos veces donde se pisan.
    blob(shadows, { x: p.x + drop.x, y: p.y + drop.y }, wobbly(random, 10, 0.12), radius * 1.02, '#000000', 1, turn);
    for (const lobe of [...lobes, { x: p.x, y: p.y, size: radius * 0.7 }]) canopies.circle(lobe, lobe.size, dark, 1, 9);
    for (const lobe of lobes) canopies.circle({ x: lobe.x - SUN.x * lobe.size * 0.28, y: lobe.y - SUN.y * lobe.size * 0.28 }, lobe.size * 0.74, body, 1, 9);
    canopies.circle(toSun(0.12), radius * 0.62, body, 1, 10);
    for (const lobe of lobes.filter((_, k) => k % 2 === 0)) canopies.circle({ x: lobe.x - SUN.x * lobe.size * 0.5, y: lobe.y - SUN.y * lobe.size * 0.5 }, lobe.size * 0.36, lit, 1, 7);
    canopies.circle(toSun(0.34), radius * 0.3, lit, 1, 8);
  }

  // Se agregan de abajo hacia arriba: el orden de dibujo es el de inserción.
  add(parent, flat.mesh()).renderOrder = -4;
  add(parent, shadows.mesh()).material.opacity = 0.27;
  add(parent, buildings.mesh());
  for (const column of columns) add(parent, column);
  if (stand) {
    // El techo va encima del público del fondo, con sus costillas y banderas.
    const corners = facingTrack(stand);
    const roof = new ColoredShapes();
    roof.quad(band(corners, -0.01, 1.01, ROOF - 0.03, ROOF), '#3f444e');
    roof.quad(band(corners, -0.01, 1.01, ROOF, 1.02), '#eceef1');
    for (let k = 0; k <= 10; k++) roof.quad(band(corners, k / 10 - 0.004, k / 10 + 0.004, ROOF, 1.02), '#c3c8d0');
    for (let k = 0; k < 5; k++) {
      const pole = inBox(corners, 0.1 + 0.2 * k, 0.95);
      roof.triangle(pole, { x: pole.x + 0.026 * S, y: pole.y - 0.006 * S }, { x: pole.x, y: pole.y - 0.014 * S }, BANNERS[k % BANNERS.length]!);
    }
    add(parent, roof.mesh());
  }
  add(parent, canopies.mesh());

  return {
    stand: standCenter,
    update(time, cheer, passing) {
      const height = 0.007 * S * Math.min(1, cheer + 0.5 * passing);
      columns.forEach((column, k) => {
        // Festejando saltan todos; cuando pasan los autos, la ola corre de una punta a la otra.
        const jump = height > 0 ? Math.abs(Math.sin(time * (cheer > 0 ? 9 : 5) - k * (cheer > 0 ? 1.3 : 0.7))) * height : 0;
        column.position.set(-SUN.x * jump, -SUN.y * jump, 0);
      });
    },
  };
}
