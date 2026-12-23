import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { DISC_EDGE, FALL_TIME, gridPointAt, HORIZON, infallAt, placeHole, STREAMS, stretchOf } from './well';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29), screenAt(0.9, 0.3), screenAt(1.2, 0.31)];
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

describe('agujero negro', () => {
  it('queda en el medio de la pantalla más cercana al centro del armado', () => {
    const hole = placeHole(row, 0.15);
    const shuffled = placeHole([row[4]!, row[0]!, row[2]!, row[1]!, row[3]!], 0.15);

    expect(insideQuad(row[2]!, hole.center)).toBe(true);
    expect(shuffled.center).toEqual(hole.center);
  });

  it('lejos del agujero la malla casi no se deforma y cerca se estira cada vez más', () => {
    const hole = placeHole(row, 0.15);
    const step = 0.001;
    const stretchAt = (offset: number) => {
      const here = { x: hole.center.x + offset, y: hole.center.y };
      const next = { x: here.x + step, y: here.y };
      return distance(gridPointAt(hole, here), gridPointAt(hole, next)) / step;
    };

    expect(stretchAt(1.2)).toBeCloseTo(1, 1);
    expect(stretchAt(hole.horizon * 1.5)).toBeGreaterThan(4);
    expect(stretchAt(hole.horizon * 1.5)).toBeGreaterThan(stretchAt(hole.horizon * 4));
  });

  it('la malla nunca se pliega: al alejarse del horizonte siempre se avanza sobre ella', () => {
    const hole = placeHole(row, 0.15);
    const radii = Array.from({ length: 400 }, (_, k) => hole.horizon * (1.01 + k * 0.05));
    const stretches = radii.map((radius) => stretchOf(hole, radius));

    stretches.slice(1).forEach((stretch, k) => expect(stretch).toBeGreaterThan(stretches[k]!));
  });

  it('en una pantalla angosta el agujero se achica para que el disco entre entero', () => {
    const portrait = [{ x: 0.5, y: 0.2 }, { x: 0.56, y: 0.2 }, { x: 0.56, y: 0.32 }, { x: 0.5, y: 0.32 }];
    const hole = placeHole([portrait], 0.15);
    const roomy = [0, 0.3, 0.6].map((x) => [{ x, y: 0 }, { x: x + 0.25, y: 0 }, { x: x + 0.25, y: 0.25 }, { x, y: 0.25 }]);

    expect(hole.horizon * DISC_EDGE).toBeLessThan(0.03);
    expect(placeHole(roomy, 0.15).horizon).toBeCloseTo(HORIZON * 0.15, 6);
  });

  it('la materia cae en espiral cada vez más cerca y se apaga al llegar al horizonte', () => {
    for (let stream = 0; stream < STREAMS; stream++) {
      const start = Array.from({ length: 200 }, (_, k) => k * 0.05).find((t) => infallAt(stream, t + 0.05).radius > infallAt(stream, t).radius)! + 0.05;
      const path = Array.from({ length: 40 }, (_, k) => infallAt(stream, start + (k * FALL_TIME * 0.99) / 40));

      path.slice(1).forEach((piece, k) => expect(piece.radius).toBeLessThan(path[k]!.radius));
      expect(path.at(-1)!.radius).toBeLessThan(1.1);
      expect(path.at(-1)!.glow).toBeLessThan(0.3);
      expect(Math.max(...path.map((piece) => piece.glow))).toBe(1);
    }
  });

  it('cada pedazo cae desde otro lado y en otro momento', () => {
    const now = Array.from({ length: STREAMS }, (_, stream) => infallAt(stream, 3));
    const sides = new Set(now.map((piece) => Math.floor(((piece.angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / (Math.PI / 2))));
    const radii = now.map((piece) => piece.radius);

    expect(sides.size).toBe(4);
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(4);
  });
});
