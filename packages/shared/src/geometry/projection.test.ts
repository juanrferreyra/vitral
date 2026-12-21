import { describe, expect, it } from 'vitest';
import { project, type Mat3, type Vec2 } from './mat3';
import { rotateScreen, screenQuad } from './projection';

const portrait = { width: 100, height: 200 };
const screenInPixels: Mat3 = [100, 0, 30, 0, 200, 40, 0, 0, 1];
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

describe('rotateScreen', () => {
  it('deja la pantalla igual sin giro', () => {
    const unrotated = rotateScreen(screenInPixels, 0, portrait);
    screenQuad(unrotated).forEach((corner, i) => {
      expect(corner.x).toBeCloseTo(screenQuad(screenInPixels)[i]!.x);
      expect(corner.y).toBeCloseTo(screenQuad(screenInPixels)[i]!.y);
    });
  });

  it('gira la pantalla sobre su centro manteniendo sus proporciones reales', () => {
    const quarterTurn = rotateScreen(screenInPixels, Math.PI / 2, portrait);
    const [topLeft, topRight, bottomRight] = screenQuad(quarterTurn);
    const center = project(quarterTurn, { x: 0.5, y: 0.5 });

    expect(center.x).toBeCloseTo(80);
    expect(center.y).toBeCloseTo(140);
    expect(distance(topLeft!, topRight!)).toBeCloseTo(100);
    expect(distance(topRight!, bottomRight!)).toBeCloseTo(200);
  });

  it('lleva el borde de arriba a la izquierda al girar en sentido antihorario', () => {
    const quarterTurn = rotateScreen(screenInPixels, Math.PI / 2, portrait);
    const topMiddle = project(quarterTurn, { x: 0.5, y: 0 });

    expect(topMiddle.x).toBeCloseTo(80 - 100);
    expect(topMiddle.y).toBeCloseTo(140);
  });
});
