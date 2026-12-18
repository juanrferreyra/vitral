import { describe, expect, it } from 'vitest';
import { analyzeLayout } from './layout';
import type { Vec2 } from './mat3';
import { rotatedCorners } from './projection';
import { samplePath, splinePolyline } from './spline';

function screenAt(x: number, y: number, size = 0.1): Vec2[] {
  return rotatedCorners({ x: x - size / 2, y: y - size * 0.9, width: size, height: size * 1.8, rotation: 0.2 });
}

describe('analyzeLayout', () => {
  it('reconoce una fila desordenada y la recorre de punta a punta', () => {
    const row = [0.7, 0.1, 0.4, 1.0].map((x) => screenAt(x, 0.5 + x * 0.05));

    const layout = analyzeLayout(row);

    expect(layout.shape).toBe('line');
    expect(layout.order).toEqual([1, 2, 0, 3]);
    expect(layout.path.closed).toBe(false);
    expect(layout.path.points).toHaveLength(row.length + 2);
  });

  it('reconoce un círculo y lo cierra', () => {
    const ring = [0, 1, 2, 3, 4, 5].map((i) => screenAt(0.5 + 0.4 * Math.cos(i * 1.047), 0.5 + 0.4 * Math.sin(i * 1.047)));

    const layout = analyzeLayout(ring);

    expect(layout.shape).toBe('circle');
    expect(layout.path.closed).toBe(true);
    expect(new Set(layout.order)).toEqual(new Set([0, 1, 2, 3, 4, 5]));
  });

  it('con pantallas dispersas arma un camino corto que pasa por todas', () => {
    const scattered = [screenAt(0.1, 0.1), screenAt(0.9, 0.15), screenAt(0.15, 0.8), screenAt(0.5, 0.5), screenAt(0.85, 0.85)];

    const layout = analyzeLayout(scattered);

    expect(layout.shape).toBe('scattered');
    expect([...layout.order].sort()).toEqual([0, 1, 2, 3, 4]);
    const [first, ...rest] = layout.order;
    expect(rest).not.toContain(first);
  });

  it('con una sola pantalla da una vuelta adentro de ella', () => {
    const layout = analyzeLayout([screenAt(0.5, 0.5)]);

    expect(layout).toMatchObject({ shape: 'single', path: { closed: true } });
  });
});

describe('spline', () => {
  it('pasa por todos los puntos de control', () => {
    const control = [{ x: 0, y: 0 }, { x: 1, y: 0.5 }, { x: 2, y: 0 }, { x: 3, y: 1 }];
    const polyline = splinePolyline(control, false, 10);

    control.forEach((p, i) => expect(polyline[i * 10]).toEqual(p));
  });

  it('remuestrea a distancias iguales con normales unitarias', () => {
    const square = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    const { points, normals, length } = samplePath(square, true, 200);
    const gaps = points.map((p, i) => Math.hypot(points[(i + 1) % 200]!.x - p.x, points[(i + 1) % 200]!.y - p.y));

    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan((length / 200) * 0.05);
    normals.forEach((n) => expect(Math.hypot(n.x, n.y)).toBeCloseTo(1));
  });
});
