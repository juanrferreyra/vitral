import type { Vec2 } from './mat3';
import { polygonArea } from './projection';

export type LayoutShape = 'single' | 'line' | 'circle' | 'scattered';

export interface ScreenLayout {
  shape: LayoutShape;
  /** Índices de las pantallas en el orden en que las recorre el camino. */
  order: number[];
  /** Puntos de control del camino (por los centros de las pantallas, más extensiones fuera de cuadro). */
  path: { points: Vec2[]; closed: boolean };
}

function centroid(quad: Vec2[]): Vec2 {
  return { x: quad.reduce((s, p) => s + p.x, 0) / quad.length, y: quad.reduce((s, p) => s + p.y, 0) / quad.length };
}

const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Ejes principales de una nube de puntos (PCA 2×2). */
function principalAxes(points: Vec2[]) {
  const c = centroid(points);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += (p.x - c.x) ** 2;
    syy += (p.y - c.y) ** 2;
    sxy += (p.x - c.x) * (p.y - c.y);
  }
  const trace = sxx + syy;
  const gap = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
  const major = trace / 2 + gap;
  const minor = Math.max(0, trace / 2 - gap);
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { center: c, axis: { x: Math.cos(angle), y: Math.sin(angle) }, major, minor };
}

/** Ajuste algebraico de círculo (Kåsa) por mínimos cuadrados. */
function fitCircle(points: Vec2[]): { center: Vec2; radius: number; residual: number } | null {
  const c = centroid(points);
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of points) {
    const u = p.x - c.x;
    const v = p.y - c.y;
    suu += u * u;
    svv += v * v;
    suv += u * v;
    suuu += u * u * u;
    svvv += v * v * v;
    suvv += u * v * v;
    svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-12) return null;
  const b1 = (suuu + suvv) / 2;
  const b2 = (svvv + svuu) / 2;
  const uc = (b1 * svv - b2 * suv) / det;
  const vc = (suu * b2 - suv * b1) / det;
  const center = { x: c.x + uc, y: c.y + vc };
  const radius = Math.sqrt(uc * uc + vc * vc + (suu + svv) / points.length);
  const residual = Math.sqrt(points.reduce((s, p) => s + (distance(p, center) - radius) ** 2, 0) / points.length);
  return { center, radius, residual };
}

function pathLength(points: Vec2[], order: number[]): number {
  let total = 0;
  for (let i = 1; i < order.length; i++) total += distance(points[order[i - 1]!]!, points[order[i]!]!);
  return total;
}

/** Camino abierto corto que pasa por todos: vecino más cercano desde un extremo + mejoras 2-opt. */
function shortOpenPath(points: Vec2[], start: number): number[] {
  const order = [start];
  const left = new Set(points.map((_, i) => i).filter((i) => i !== start));
  while (left.size > 0) {
    const last = points[order.at(-1)!]!;
    let best = -1;
    for (const i of left) if (best < 0 || distance(last, points[i]!) < distance(last, points[best]!)) best = i;
    order.push(best);
    left.delete(best);
  }
  for (let improved = true, guard = 0; improved && guard < 100; guard++) {
    improved = false;
    for (let i = 1; i < order.length - 1; i++) {
      for (let k = i + 1; k < order.length; k++) {
        const candidate = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
        if (pathLength(points, candidate) < pathLength(points, order) - 1e-9) {
          order.splice(0, order.length, ...candidate);
          improved = true;
        }
      }
    }
  }
  return order;
}

/** Agrega un punto antes del primero y otro después del último, para que el camino entre y salga fuera de las pantallas. */
function extendEnds(points: Vec2[], margin: number): Vec2[] {
  const [a, b] = [points[0]!, points[1]!];
  const [y, z] = [points.at(-2)!, points.at(-1)!];
  const away = (from: Vec2, to: Vec2): Vec2 => {
    const d = distance(from, to) || 1;
    return { x: to.x + ((to.x - from.x) / d) * margin, y: to.y + ((to.y - from.y) / d) * margin };
  };
  return [away(b, a), ...points, away(y, z)];
}

/**
 * Entiende cómo están ubicadas las pantallas (fila, círculo, dispersas) y arma el camino que van a recorrer
 * las escenas. Lo calcula solo el director y lo manda: así todas las pantallas usan exactamente el mismo.
 */
export function analyzeLayout(quads: Vec2[][]): ScreenLayout {
  const centers = quads.map(centroid);
  const size = Math.sqrt(quads.reduce((s, q) => s + polygonArea(q), 0) / quads.length);

  if (centers.length === 1) {
    const c = centers[0]!;
    const radius = size * 0.32;
    const points = Array.from({ length: 8 }, (_, i) => {
      const angle = (i / 8) * Math.PI * 2;
      return { x: c.x + Math.cos(angle) * radius, y: c.y + Math.sin(angle) * radius * 0.85 };
    });
    return { shape: 'single', order: [0], path: { points, closed: true } };
  }

  const { center, axis, major, minor } = principalAxes(centers);
  const along = (p: Vec2) => (p.x - center.x) * axis.x + (p.y - center.y) * axis.y;

  if (centers.length >= 4) {
    const circle = fitCircle(centers);
    if (circle && circle.residual < circle.radius * 0.18 && circle.radius > size * 0.6) {
      const angles = centers.map((p) => Math.atan2(p.y - circle.center.y, p.x - circle.center.x));
      const order = centers.map((_, i) => i).sort((i, j) => angles[i]! - angles[j]!);
      const sorted = [...angles].sort((a, b) => a - b);
      const largestGap = Math.max(...sorted.map((a, i) => (i === 0 ? sorted[0]! + 2 * Math.PI - sorted.at(-1)! : a - sorted[i - 1]!)));
      // Un arco con un hueco grande (herradura) se recorre abierto.
      if (largestGap < Math.PI * 0.75) {
        return { shape: 'circle', order, path: { points: order.map((i) => centers[i]!), closed: true } };
      }
    }
  }

  if (centers.length === 2 || minor <= major * 0.06) {
    const order = centers.map((_, i) => i).sort((i, j) => along(centers[i]!) - along(centers[j]!));
    return { shape: 'line', order, path: { points: extendEnds(order.map((i) => centers[i]!), size), closed: false } };
  }

  const start = centers.map((_, i) => i).reduce((best, i) => (along(centers[i]!) < along(centers[best]!) ? i : best), 0);
  const order = shortOpenPath(centers, start);
  return { shape: 'scattered', order, path: { points: extendEnds(order.map((i) => centers[i]!), size), closed: false } };
}
