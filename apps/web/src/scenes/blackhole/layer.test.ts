import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { sceneContent } from '../../director/framing';
import { sceneLayer } from '../index';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

describe('capa del agujero negro', () => {
  it('se arma, corre antes y después del play y se libera', () => {
    const layer = sceneLayer(sceneContent('blackhole', [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29)], 7))!;
    const frame = (time: number) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });

    expect(() => [-1.5, 0, 12.3, 3600].forEach(frame)).not.toThrow();
    expect(layer.animated).toBe(true);
    expect(() => layer.dispose()).not.toThrow();
  });
});
