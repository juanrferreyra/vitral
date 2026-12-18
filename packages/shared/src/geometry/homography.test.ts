import { describe, expect, it } from 'vitest';
import { findHomographyRansac, fitHomography, type PointPair } from './homography';
import { invert, multiply, normalize, project, type Mat3, type Vec2 } from './mat3';
import { canvasToClipMatrix, coverRect, isConvexQuad, screenQuad } from './projection';

const perspectiveScreen: Mat3 = [0.21, 0.05, 0.3, -0.04, 0.33, 0.12, 0.15, -0.2, 1];

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function grid(columns: number, rows: number): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i <= columns; i++) for (let j = 0; j <= rows; j++) points.push({ x: i / columns, y: j / rows });
  return points;
}

function expectSameHomography(actual: Mat3 | null | undefined, expected: Mat3, digits = 6) {
  expect(actual).not.toBeNull();
  const a = normalize(actual!);
  const e = normalize(expected);
  const sign = Math.sign(a[8]) === Math.sign(e[8]) ? 1 : -1;
  a.forEach((value, index) => expect(sign * value).toBeCloseTo(e[index]!, digits));
}

describe('fitHomography', () => {
  it('recupera exactamente una homografía con 4 pares', () => {
    const corners = grid(1, 1);
    const pairs = corners.map((from) => ({ from, to: project(perspectiveScreen, from) }));

    expectSameHomography(fitHomography(pairs), perspectiveScreen);
  });

  it('promedia el ruido cuando hay muchos pares', () => {
    const random = seeded(7);
    const noisyPairs = grid(4, 8).map((from) => {
      const to = project(perspectiveScreen, from);
      return { from, to: { x: to.x + (random() - 0.5) * 1e-4, y: to.y + (random() - 0.5) * 1e-4 } };
    });

    expectSameHomography(fitHomography(noisyPairs), perspectiveScreen, 3);
  });

  it('rechaza menos de 4 pares y puntos colineales', () => {
    const collinear = [0, 0.25, 0.5, 1].map((t) => ({ from: { x: t, y: t }, to: { x: t, y: 2 * t } }));

    expect(fitHomography(collinear.slice(0, 3))).toBeNull();
    expect(fitHomography(collinear)).toBeNull();
  });
});

describe('findHomographyRansac', () => {
  it('ignora un marcador detectado en el lugar equivocado', () => {
    const goodPairs: PointPair[] = grid(3, 3).map((from) => ({ from, to: project(perspectiveScreen, from) }));
    const misplacedMarker: PointPair[] = grid(1, 1).map((from) => ({ from, to: { x: 5 + from.x, y: -3 } }));

    const result = findHomographyRansac([...goodPairs, ...misplacedMarker], { threshold: 1e-3, random: seeded(1) });

    expect(result?.inliers).toHaveLength(goodPairs.length);
    expect(result?.error).toBeLessThan(1e-9);
    expectSameHomography(result?.homography, perspectiveScreen);
  });
});

describe('canvasToClipMatrix', () => {
  function toClip(matrix: number[], p: Vec2): Vec2 & { w: number } {
    const row = (r: number) => matrix[r * 4]! * p.x + matrix[r * 4 + 1]! * p.y + matrix[r * 4 + 3]!;
    const w = row(3);
    return { x: row(0) / w, y: row(1) / w, w };
  }

  it.each([
    ['con w positivo', perspectiveScreen],
    ['con la homografía de signo invertido', perspectiveScreen.map((v) => -v) as unknown as Mat3],
  ])('lleva las esquinas de la pantalla a las esquinas de clip space %s', (_, screenToCanvas) => {
    const matrix = canvasToClipMatrix(screenToCanvas)!;
    const [topLeft, topRight, bottomRight, bottomLeft] = screenQuad(screenToCanvas).map((p) => toClip(matrix, p));

    expect(topLeft).toMatchObject({ x: expect.closeTo(-1), y: expect.closeTo(1) });
    expect(topRight).toMatchObject({ x: expect.closeTo(1), y: expect.closeTo(1) });
    expect(bottomRight).toMatchObject({ x: expect.closeTo(1), y: expect.closeTo(-1) });
    expect(bottomLeft).toMatchObject({ x: expect.closeTo(-1), y: expect.closeTo(-1) });
    for (const corner of [topLeft, topRight, bottomRight, bottomLeft]) expect(corner!.w).toBeGreaterThan(0);
  });

  it('es consistente con invertir la homografía', () => {
    const roundTrip = multiply(perspectiveScreen, invert(perspectiveScreen)!);

    expectSameHomography(roundTrip, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});

describe('utilidades de lienzo', () => {
  it('detecta cuadriláteros no convexos', () => {
    const square = grid(1, 1);
    const [topLeft, bottomLeft, topRight, bottomRight] = square;

    expect(isConvexQuad([topLeft!, topRight!, bottomRight!, bottomLeft!])).toBe(true);
    expect(isConvexQuad([topLeft!, bottomRight!, topRight!, bottomLeft!])).toBe(false);
  });

  it('cubre el rectángulo destino manteniendo la relación de aspecto', () => {
    const wideTarget = { x: 0, y: 0, width: 4, height: 1 };

    expect(coverRect(wideTarget, 2)).toEqual({ x: 0, y: -0.5, width: 4, height: 2 });
  });
});
