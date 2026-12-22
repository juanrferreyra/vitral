import * as THREE from 'three';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { ColoredShapes } from '../draw';
import type { Track } from './track';

/** Hacia dónde caen las sombras: el sol está siempre en el mismo lugar del lienzo. */
export const SUN = { x: 0.54, y: 0.84 };

const GRASS_LIGHT = '#164628';
const GRAVEL = '#c9b27c';
const GRAVEL_DARK = '#a8925f';
const CROWD = ['#ff3b47', '#2f8cff', '#ffd23f', '#22d68a', '#ffffff', '#ff8fab', '#f4a261', '#b86bff'];
const STAND_ROWS = 4;
/** Hasta dónde llegan las filas del público y dónde empieza el techo, como fracción del fondo de la tribuna. */
const LAST_ROW = 0.72;
const ROOF = 0.86;
const TREE_TRIES = 40;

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
  /** `cheer` entre 0 y 1: el público salta mientras festeja la llegada. */
  update(time: number, cheer: number): void;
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

/**
 * Lo que rodea al circuito: pasto cortado en franjas, grava afuera de las curvas cerradas, una tribuna con público,
 * los boxes y árboles. Todo lo que tiene altura proyecta sombra hacia el mismo lado que los autos.
 */
export function buildEnvironment(add: Add, parent: THREE.Object3D, options: EnvironmentOptions): Environment {
  const { track, scale: S, screens, start, panel, teamColors, random } = options;
  const n = track.count;
  const edge = track.halfWidth + track.kerbWidth;
  const gravelWidth = 0.09 * S;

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

  // Franjas del corte de pasto, paralelas a la recta principal, sobre todo lo que se puede llegar a ver.
  const everything = [...screens.flat(), ...Array.from({ length: n }, (_, i) => ({ x: track.x[i]!, y: track.y[i]! }))];
  const [minX, maxX] = [Math.min(...everything.map((p) => p.x)), Math.max(...everything.map((p) => p.x))];
  const [minY, maxY] = [Math.min(...everything.map((p) => p.y)), Math.max(...everything.map((p) => p.y))];
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const reach = Math.sqrt((maxX - minX) * (maxX - minX) + (maxY - minY) * (maxY - minY)) / 2 + S;
  const along = { x: -start.ny, y: start.nx };
  const grass = new ColoredShapes();
  const stripe = 0.1 * S;
  for (let k = -Math.ceil(reach / stripe); k * stripe < reach; k += 2) {
    const offset = { x: start.nx * (k + 0.5) * stripe, y: start.ny * (k + 0.5) * stripe };
    grass.quad(box({ x: center.x + offset.x, y: center.y + offset.y }, along, 2 * reach, stripe), GRASS_LIGHT);
  }
  // El entorno se arma después del semáforo (tiene que esquivarlo), pero el piso va debajo de la pista.
  add(parent, grass.mesh()).renderOrder = -2;

  // Grava afuera de las curvas cerradas, donde termina el que se va largo; nunca encima de otro tramo de la pista.
  // Solo en las curvas que doblan bastante más que el resto: en un óvalo parejo no hay una curva que se destaque.
  const meanCurvature = track.curvature.reduce((sum, k) => sum + k, 0) / n;
  const tight = Math.max(1 / (0.55 * S), 1.4 * meanCurvature);
  const window = Math.ceil((2.5 * (edge + gravelWidth)) / track.step);
  const outside = (i: number) => (track.turn[i]! > 0 ? -1 : 1);
  const at = (i: number, lateral: number): Vec2 => ({ x: track.x[i]! + track.nx[i]! * lateral, y: track.y[i]! + track.ny[i]! * lateral });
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
    if (random() < 0.5) gravel.circle(at(i, side * (edge + gravelWidth * width[i]! * random())), 0.006 * S, GRAVEL_DARK, 1, 6);
  }
  add(parent, gravel.mesh()).renderOrder = -1;

  /** Si un punto queda lejos de la pista, sus pianos y su grava, con `margin` de sobra. */
  const free = (p: Vec2, margin: number) => {
    for (let i = 0; i < n; i++) {
      const [dx, dy] = [track.x[i]! - p.x, track.y[i]! - p.y];
      const needed = edge + gravelWidth * width[i]! + margin;
      if (dx * dx + dy * dy < needed * needed) return false;
    }
    return true;
  };

  // Tribuna y boxes junto a la recta principal: se prueban lados, corrimientos y tamaños hasta que entren.
  const taken: Vec2[][] = [panel];
  const place = (length: number, depth: number, preferSide: number): Vec2[] | null => {
    const options: { corners: Vec2[]; visible: number }[] = [];
    for (const size of [1, 0.8, 0.6]) {
      for (const side of [preferSide, -preferSide]) {
        for (const shift of [0, -0.35, 0.35, -0.7, 0.7]) {
          const gap = edge + 0.035 * S + (depth * size) / 2;
          const middle = { x: start.x + start.nx * side * gap + along.x * shift * S, y: start.y + start.ny * side * gap + along.y * shift * S };
          const corners = box(middle, along, length * size, depth * size);
          if (taken.some((other) => overlaps(corners, other))) continue;
          if (!probes(corners, 8).every((p) => free(p, 0.02 * S))) continue;
          options.push({ corners, visible: onAnyScreen(corners) ? 2 : touchesScreen(corners) ? 1 : 0 });
        }
      }
    }
    // Mejor entera en una pantalla, si no al menos asomando; entre iguales, la primera (la más grande y centrada).
    const best = options.reduce<(typeof options)[number] | null>((chosen, option) => (!chosen || option.visible > chosen.visible ? option : chosen), null);
    if (!best) return null;
    taken.push(best.corners);
    return best.corners;
  };

  /** Esquinas ordenadas con el frente (lo que mira a la pista) primero: [frente0, frente1, fondo1, fondo0]. */
  const facingTrack = (corners: Vec2[]): [Vec2, Vec2, Vec2, Vec2] => {
    const [a, b, c, d] = corners as [Vec2, Vec2, Vec2, Vec2];
    return clearance(lerp(a, b, 0.5)) < clearance(lerp(c, d, 0.5)) ? [a, b, c, d] : [d, c, b, a];
  };

  const shadows = new ColoredShapes();
  const buildings = new ColoredShapes();
  const sunBy = (height: number) => ({ x: SUN.x * height, y: SUN.y * height });
  const rows: THREE.Mesh[] = [];

  const stand = place(0.55 * S, 0.11 * S, -1);
  if (stand) {
    // Las filas suben desde el frente, el lado que mira a la pista.
    const [front0, front1, back1, back0] = facingTrack(stand);
    shadows.quad(shifted(stand, sunBy(0.04 * S)), '#000000');
    buildings.quad(stand, '#5b6170');
    const lengthAlong = Math.hypot(front1.x - front0.x, front1.y - front0.y);
    // El asiento sale del fondo de la tribuna: si se achicó para entrar, el público se achica con ella.
    const seat = 0.1 * Math.hypot(back0.x - front0.x, back0.y - front0.y);
    const perRow = Math.max(4, Math.floor(lengthAlong / (seat * 2.2)));
    for (let r = 0; r < STAND_ROWS; r++) {
      const crowd = new ColoredShapes();
      const k = 0.12 + ((LAST_ROW - 0.12) * r) / (STAND_ROWS - 1);
      const [left, right] = [lerp(front0, back0, k), lerp(front1, back1, k)];
      for (let s = 0; s < perRow; s++) {
        if (random() < 0.12) continue;
        crowd.circle(lerp(left, right, (s + 0.5) / perRow), seat * 0.7, CROWD[Math.floor(random() * CROWD.length)]!, 1, 8);
      }
      rows.push(crowd.mesh());
    }
    buildings.quad([lerp(front0, back0, ROOF), lerp(front1, back1, ROOF), back1, back0], '#e6e8eb');
  }

  const pits = place(0.6 * S, 0.08 * S, 1);
  if (pits) {
    const [front0, front1, back1, back0] = facingTrack(pits);
    shadows.quad(shifted(pits, sunBy(0.03 * S)), '#000000');
    buildings.quad(pits, '#cfd3da');
    teamColors.forEach((color, k) => {
      const [u0, u1] = [(k + 0.15) / teamColors.length, (k + 0.85) / teamColors.length];
      const [p0, p1] = [lerp(front0, front1, u0), lerp(front0, front1, u1)];
      const [q0, q1] = [lerp(back0, back1, u0), lerp(back0, back1, u1)];
      buildings.quad([p0, p1, lerp(p1, q1, 0.45), lerp(p0, q0, 0.45)], '#2a2d33');
      buildings.quad([lerp(p0, q0, 0.45), lerp(p1, q1, 0.45), lerp(p1, q1, 0.6), lerp(p0, q0, 0.6)], color);
    });
  }

  // Árboles en el pasto que se ve, lejos de la pista, la grava y lo construido.
  const trees: { at: Vec2; radius: number }[] = [];
  for (const quad of screens) {
    const xs = quad.map((p) => p.x);
    const ys = quad.map((p) => p.y);
    for (let k = 0; k < TREE_TRIES; k++) {
      const p = { x: Math.min(...xs) + random() * (Math.max(...xs) - Math.min(...xs)), y: Math.min(...ys) + random() * (Math.max(...ys) - Math.min(...ys)) };
      const radius = (0.025 + random() * 0.02) * S;
      if (!insideQuad(quad, p)) continue;
      if (!free(p, radius + 0.02 * S)) continue;
      if (trees.some((tree) => Math.hypot(tree.at.x - p.x, tree.at.y - p.y) < tree.radius + radius)) continue;
      const near = (c: Vec2) => (c.x - p.x) * (c.x - p.x) + (c.y - p.y) * (c.y - p.y) < radius * radius;
      if (taken.some((corners) => insideQuad(corners, p) || probes(corners, 12).some(near))) continue;
      trees.push({ at: p, radius });
    }
  }
  const canopies = new ColoredShapes();
  for (const { at: p, radius } of trees) {
    const shade = sunBy(radius * 0.7);
    shadows.circle({ x: p.x + shade.x, y: p.y + shade.y }, radius, '#000000', 1, 14);
    canopies.circle(p, radius, '#0d3b1c', 1, 14);
    // La copa se ilumina del lado del sol, el opuesto a la sombra.
    canopies.circle({ x: p.x - SUN.x * radius * 0.3, y: p.y - SUN.y * radius * 0.3 }, radius * 0.6, '#1f6b35', 1, 12);
  }

  // Se agregan de abajo hacia arriba: el orden de dibujo es el de inserción.
  add(parent, shadows.mesh()).material.opacity = 0.25;
  add(parent, buildings.mesh());
  for (const row of rows) add(parent, row);
  add(parent, canopies.mesh());

  return {
    update(time, cheer) {
      rows.forEach((row, k) => {
        const jump = cheer > 0 ? Math.abs(Math.sin(time * 9 + k * 1.3)) * 0.006 * S * cheer : 0;
        row.position.set(-SUN.x * jump, -SUN.y * jump, 0);
      });
    },
  };
}
