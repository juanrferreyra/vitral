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

describe('capa de la ola de nombres', () => {
  it('muestra solo los nombres de las pantallas de la escena', () => {
    const screens = [screenAt(0, 0.3), screenAt(0.3, 0.32)];
    const glowsWith = (names: { number: number; name: string }[]) => {
      const layer = sceneLayer(sceneContent('names', screens, 3, [5, 6]))!;
      layer.setNames!(names);
      layer.update?.({ time: 4, pixelWidth: 640, pixelHeight: 360 });
      const points = layer.object.children.find((child) => (child as { isPoints?: boolean }).isPoints) as unknown as { geometry: { attributes: { aGlow: { array: Float32Array } } } };
      const glows = [...points.geometry.attributes.aGlow.array];
      layer.dispose();
      return glows;
    };
    const owners = [{ number: 5, name: 'Juan' }, { number: 6, name: 'Sofía' }];
    const withDirector = [...owners, { number: 1, name: 'Director' }];

    expect(glowsWith(withDirector)).toEqual(glowsWith(owners));
  });

  it('cambia lo que se prende cuando cambian los nombres de la sala', () => {
    const layer = sceneLayer(sceneContent('names', [screenAt(0, 0.3), screenAt(0.3, 0.32)], 3))!;
    const glows = () => {
      layer.update?.({ time: 4, pixelWidth: 640, pixelHeight: 360 });
      const points = layer.object.children.find((child) => (child as { isPoints?: boolean }).isPoints) as unknown as { geometry: { attributes: { aGlow: { array: Float32Array } } } };
      return [...points.geometry.attributes.aGlow.array];
    };
    const beforeNames = glows();
    layer.setNames!([{ number: 1, name: 'Juan' }, { number: 2, name: 'Sofía' }]);
    const withNames = glows();
    const beforePlay = () => layer.update?.({ time: -1, pixelWidth: 640, pixelHeight: 360 });

    expect(withNames).not.toEqual(beforeNames);
    expect(withNames.some((glow) => glow > 0)).toBe(true);
    expect(beforePlay).not.toThrow();
    layer.dispose();
  });
});
