import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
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

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29)];
const ownerOfEachQuad = [4, 1, 7];

describe('capa de la serpiente', () => {
  it('invita a tocar solo a los dueños de las pantallas, y avisa cuando ya hay una fruta en camino', () => {
    const layer = sceneLayer(sceneContent('snake', row, 42, ownerOfEachQuad))!;
    layer.interaction!.setTaps([{ device: 1, at: 5 }]);
    const stranger = layer.interaction!.hint(9, 4.5);
    const sameTurn = layer.interaction!.hint(4, 4.7);
    const nextTurn = layer.interaction!.hint(4, 7);
    layer.dispose();

    expect(stranger).toBeNull();
    expect(sameTurn).toMatchObject({ enabled: false });
    expect(nextTurn).toMatchObject({ enabled: true });
  });

  it('cada mordisco suena en la pantalla de la fruta, y la capa corre antes y después del play', () => {
    const layer = sceneLayer(sceneContent('snake', row, 42, ownerOfEachQuad))!;
    layer.interaction!.setTaps([{ device: 7, at: 11 }]);
    const chomps = layer.audio!.events!(0, 60);
    const frame = (time: number) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });

    expect(chomps.length).toBeGreaterThan(20);
    chomps.forEach((chomp) => expect(row.some((quad) => insideQuad(quad, chomp.at))).toBe(true));
    expect(() => [-2, 0, 11.3, 66, 3600].forEach(frame)).not.toThrow();
    layer.dispose();
  });
});
