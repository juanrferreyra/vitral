import { invert, multiply, project, projectW, scale, type Mat3, type Vec2 } from './mat3';

const SCREEN_CORNERS: Vec2[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

/**
 * Matriz 4×4 (row-major) que lleva coordenadas del lienzo (u, v, z, 1) a clip space del dispositivo.
 *
 * `screenToCanvas` es la homografía del dispositivo: pantalla normalizada [0,1]² (y hacia abajo) → lienzo.
 * Se usa como matriz de proyección: la GPU hace la división por w, así que todo lo que se dibuje
 * en el lienzo sale deformado con interpolación perspectivamente correcta y a resolución nativa.
 */
export function canvasToClipMatrix(screenToCanvas: Mat3): number[] | null {
  let m = invert(screenToCanvas);
  if (!m) return null;
  // El signo de una homografía es libre; la GPU descarta lo que tenga w < 0, así que se fija w > 0 sobre la pantalla.
  if (projectW(m, project(screenToCanvas, { x: 0.5, y: 0.5 })) < 0) m = scale(m, -1);
  // pantalla (s, t) → clip (2s - 1, 1 - 2t), aplicado sobre coordenadas homogéneas (x', y', w').
  return [
    2 * m[0] - m[6], 2 * m[1] - m[7], 0, 2 * m[2] - m[8],
    m[6] - 2 * m[3], m[7] - 2 * m[4], 0, m[8] - 2 * m[5],
    0, 0, 0, 0,
    m[6], m[7], 0, m[8],
  ];
}

/**
 * Homografía de una pantalla que, después de calibrada, giró `angle` radianes sobre su propio centro (positivo =
 * antihorario visto de frente). El giro se aplica en el plano de la pantalla, antes de la homografía: la perspectiva
 * de la foto queda bien sin saber nada más. `viewport` hace falta porque la pantalla normalizada no es cuadrada.
 */
export function rotateScreen(screenToCanvas: Mat3, angle: number, viewport: { width: number; height: number }): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const { width: w, height: h } = viewport;
  // Se rota en píxeles y no en la pantalla normalizada, que no es cuadrada: si no, el giro la deformaría.
  const rotation: Mat3 = [c, (s * h) / w, 0, (-s * w) / h, c, 0, 0, 0, 1];
  const center = (x: number, y: number): Mat3 => [1, 0, x, 0, 1, y, 0, 0, 1];
  return multiply(screenToCanvas, multiply(center(0.5, 0.5), multiply(rotation, center(-0.5, -0.5))));
}

/** Las 4 esquinas de la pantalla (TL, TR, BR, BL) proyectadas al lienzo. */
export function screenQuad(screenToCanvas: Mat3): Vec2[] {
  return SCREEN_CORNERS.map((corner) => project(screenToCanvas, corner));
}

export function isConvexQuad(quad: Vec2[]): boolean {
  if (quad.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i]!;
    const b = quad[(i + 1) % 4]!;
    const c = quad[(i + 2) % 4]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-12) return false;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

/** Si el punto cae dentro de un contorno convexo (en cualquier sentido de giro). */
export function insideQuad(quad: Vec2[], p: Vec2): boolean {
  const sides = quad.map((a, i) => {
    const b = quad[(i + 1) % quad.length]!;
    return Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  });
  return sides.every((side) => side >= 0) || sides.every((side) => side <= 0);
}

export function polygonArea(points: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function boundingRect(points: Vec2[]): Rect {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Rectángulo con la relación de aspecto `aspect` (ancho/alto) que cubre por completo `target`, centrado. */
export function coverRect(target: Rect, aspect: number): Rect {
  const targetAspect = target.width / target.height;
  const width = targetAspect > aspect ? target.width : target.height * aspect;
  const height = width / aspect;
  return {
    x: target.x + (target.width - width) / 2,
    y: target.y + (target.height - height) / 2,
    width,
    height,
  };
}

export interface RotatedRect extends Rect {
  /** Radianes, alrededor del centro del rectángulo. */
  rotation: number;
}

/** Esquinas TL, TR, BR, BL de un rectángulo rotado. */
export function rotatedCorners({ x, y, width, height, rotation }: RotatedRect): Vec2[] {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return [
    [-width / 2, -height / 2],
    [width / 2, -height / 2],
    [width / 2, height / 2],
    [-width / 2, height / 2],
  ].map(([dx, dy]) => ({ x: cx + dx! * cos - dy! * sin, y: cy + dx! * sin + dy! * cos }));
}
