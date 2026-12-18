import type { Vec2 } from './mat3';

/** Camino muestreado a distancias iguales: cada muestra con su posición y su normal (a la izquierda del avance). */
export interface SampledPath {
  points: Vec2[];
  normals: Vec2[];
  length: number;
  closed: boolean;
}

function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  // Variante centrípeta (alpha = 0.5): no hace bucles ni cúspides cuando los puntos están desparejos.
  const knot = (a: Vec2, b: Vec2) => Math.max(Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)), 1e-6);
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
  const b1 = lerp(a1, a2, 0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/** Spline que pasa por todos los puntos de control, como polilínea densa. */
export function splinePolyline(control: Vec2[], closed: boolean, perSegment = 24): Vec2[] {
  const n = control.length;
  if (n < 2) return [...control];
  const at = (i: number): Vec2 => {
    if (closed) return control[((i % n) + n) % n]!;
    if (i < 0) return { x: 2 * control[0]!.x - control[1]!.x, y: 2 * control[0]!.y - control[1]!.y };
    if (i >= n) return { x: 2 * control[n - 1]!.x - control[n - 2]!.x, y: 2 * control[n - 1]!.y - control[n - 2]!.y };
    return control[i]!;
  };
  const segments = closed ? n : n - 1;
  const result: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    for (let k = 0; k < perSegment; k++) result.push(catmullRom(at(i - 1), at(i), at(i + 1), at(i + 2), k / perSegment));
  }
  result.push(closed ? { ...control[0]! } : { ...control[n - 1]! });
  return result;
}

/** Remuestrea una polilínea en `count` puntos equiespaciados por longitud de arco. */
export function samplePath(control: Vec2[], closed: boolean, count: number): SampledPath {
  const dense = splinePolyline(control, closed);
  const cumulative = [0];
  for (let i = 1; i < dense.length; i++) {
    cumulative.push(cumulative[i - 1]! + Math.hypot(dense[i]!.x - dense[i - 1]!.x, dense[i]!.y - dense[i - 1]!.y));
  }
  const length = cumulative.at(-1)!;
  const steps = closed ? count : count - 1;

  const points: Vec2[] = [];
  let j = 1;
  for (let i = 0; i < count; i++) {
    const s = (i / steps) * length;
    while (j < dense.length - 1 && cumulative[j]! < s) j++;
    const span = cumulative[j]! - cumulative[j - 1]!;
    const k = span > 0 ? (s - cumulative[j - 1]!) / span : 0;
    const a = dense[j - 1]!;
    const b = dense[j]!;
    points.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  }

  const normals = points.map((_, i) => {
    const prev = points[closed ? (i - 1 + count) % count : Math.max(0, i - 1)]!;
    const next = points[closed ? (i + 1) % count : Math.min(count - 1, i + 1)]!;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const norm = Math.hypot(dx, dy) || 1;
    return { x: dy / norm, y: -dx / norm };
  });

  return { points, normals, length, closed };
}
