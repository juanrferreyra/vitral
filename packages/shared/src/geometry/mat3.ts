export interface Vec2 {
  x: number;
  y: number;
}

/** Matriz 3×3 en orden row-major: [a, b, c, d, e, f, g, h, i]. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function multiply(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

export function determinant(m: Mat3): number {
  return (
    m[0] * (m[4] * m[8] - m[5] * m[7]) -
    m[1] * (m[3] * m[8] - m[5] * m[6]) +
    m[2] * (m[3] * m[7] - m[4] * m[6])
  );
}

export function invert(m: Mat3): Mat3 | null {
  const det = determinant(m);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-15) return null;
  const k = 1 / det;
  return [
    (m[4] * m[8] - m[5] * m[7]) * k,
    (m[2] * m[7] - m[1] * m[8]) * k,
    (m[1] * m[5] - m[2] * m[4]) * k,
    (m[5] * m[6] - m[3] * m[8]) * k,
    (m[0] * m[8] - m[2] * m[6]) * k,
    (m[2] * m[3] - m[0] * m[5]) * k,
    (m[3] * m[7] - m[4] * m[6]) * k,
    (m[1] * m[6] - m[0] * m[7]) * k,
    (m[0] * m[4] - m[1] * m[3]) * k,
  ];
}

/** Escala la matriz para que su norma de Frobenius sea 1 (las homografías valen lo mismo a menos de escala). */
export function normalize(m: Mat3): Mat3 {
  const norm = Math.hypot(...m);
  return m.map((v) => v / norm) as unknown as Mat3;
}

export function scale(m: Mat3, k: number): Mat3 {
  return m.map((v) => v * k) as unknown as Mat3;
}

export function projectW(m: Mat3, p: Vec2): number {
  return m[6] * p.x + m[7] * p.y + m[8];
}

export function project(m: Mat3, p: Vec2): Vec2 {
  const w = projectW(m, p);
  return {
    x: (m[0] * p.x + m[1] * p.y + m[2]) / w,
    y: (m[3] * p.x + m[4] * p.y + m[5]) / w,
  };
}

/** Convierte una homografía recibida por la red (number[] validado con largo 9) en Mat3. */
export function toMat3(values: readonly number[]): Mat3 {
  if (values.length !== 9) throw new Error(`Se esperaban 9 valores y llegaron ${values.length}`);
  return values as unknown as Mat3;
}
