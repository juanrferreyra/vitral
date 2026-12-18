import { smallestEigenvector } from './eigen';
import { determinant, multiply, normalize, project, type Mat3, type Vec2 } from './mat3';

export interface PointPair {
  from: Vec2;
  to: Vec2;
}

/** Traslada el centroide al origen y escala a distancia media √2 (normalización de Hartley). */
function normalizationOf(points: Vec2[]): { forward: Mat3; inverse: Mat3 } {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  const meanDistance = points.reduce((sum, p) => sum + Math.hypot(p.x - cx, p.y - cy), 0) / points.length;
  const s = meanDistance > 0 ? Math.SQRT2 / meanDistance : 1;
  return {
    forward: [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1],
    inverse: [1 / s, 0, cx, 0, 1 / s, cy, 0, 0, 1],
  };
}

/** Homografía `from → to` por DLT normalizado (mínimos cuadrados). Necesita 4 pares o más. */
export function fitHomography(pairs: PointPair[]): Mat3 | null {
  if (pairs.length < 4) return null;
  const src = normalizationOf(pairs.map((p) => p.from));
  const dst = normalizationOf(pairs.map((p) => p.to));

  const ata = Array.from({ length: 9 }, () => new Array<number>(9).fill(0));
  for (const pair of pairs) {
    const { x, y } = project(src.forward, pair.from);
    const { x: u, y: v } = project(dst.forward, pair.to);
    const rows = [
      [-x, -y, -1, 0, 0, 0, u * x, u * y, u],
      [0, 0, 0, -x, -y, -1, v * x, v * y, v],
    ];
    for (const row of rows) {
      for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) ata[i]![j]! += row[i]! * row[j]!;
    }
  }

  const h = smallestEigenvector(ata) as unknown as Mat3;
  const result = normalize(multiply(multiply(dst.inverse, h), src.forward));
  if (!result.every(Number.isFinite) || Math.abs(determinant(result)) < 1e-12) return null;
  return result;
}

export function reprojectionErrors(h: Mat3, pairs: PointPair[]): number[] {
  return pairs.map((pair) => {
    const p = project(h, pair.from);
    return Math.hypot(p.x - pair.to.x, p.y - pair.to.y);
  });
}

export function rmsError(h: Mat3, pairs: PointPair[]): number {
  const errors = reprojectionErrors(h, pairs);
  return Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
}

export interface RansacOptions {
  /** Distancia máxima (en unidades de `to`) para considerar un par como inlier. */
  threshold: number;
  iterations?: number;
  random?: () => number;
}

export interface RansacResult {
  homography: Mat3;
  inliers: PointPair[];
  error: number;
}

/** Homografía robusta a pares erróneos (un marcador mal detectado, un reflejo). */
export function findHomographyRansac(pairs: PointPair[], options: RansacOptions): RansacResult | null {
  const { threshold, iterations = 200, random = Math.random } = options;
  if (pairs.length < 4) return null;

  let best: PointPair[] = [];
  if (pairs.length === 4) {
    best = pairs;
  } else {
    for (let i = 0; i < iterations; i++) {
      const sample = new Set<number>();
      while (sample.size < 4) sample.add(Math.floor(random() * pairs.length));
      const candidate = fitHomography([...sample].map((index) => pairs[index]!));
      if (!candidate) continue;
      const errors = reprojectionErrors(candidate, pairs);
      const inliers = pairs.filter((_, index) => errors[index]! <= threshold);
      if (inliers.length > best.length) {
        best = inliers;
        if (best.length === pairs.length) break;
      }
    }
  }

  if (best.length < 4) return null;
  const homography = fitHomography(best);
  if (!homography) return null;
  return { homography, inliers: best, error: rmsError(homography, best) };
}
