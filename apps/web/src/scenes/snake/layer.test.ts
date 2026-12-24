import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { sceneContent } from '../../director/framing';
import { sceneLayer } from '../index';
import { DIVE, SPEED, TURN } from './route';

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
  it('invita a tocar solo a los dueños de las pantallas, y avisa cuando la serpiente no puede con otra fruta', () => {
    const layer = sceneLayer(sceneContent('snake', row, 42, ownerOfEachQuad))!;
    layer.interaction!.setTaps([{ device: 1, at: 5 }]);
    const usesWhereItWasTouched = layer.interaction!.aims;
    const stranger = layer.interaction!.hint(9, 4.5);
    const whileFree = layer.interaction!.hint(4, 4.7);
    const rightAfterOwnTap = layer.interaction!.hint(1, 4.7);
    const endOfTurn = layer.interaction!.hint(4, TURN - 0.8);
    layer.dispose();

    expect(usesWhereItWasTouched).toBe(true);
    expect(stranger).toBeNull();
    expect(whileFree).toMatchObject({ enabled: true });
    expect(rightAfterOwnTap).toMatchObject({ enabled: false });
    expect(endOfTurn).toMatchObject({ enabled: false });
  });

  it('cada mordisco suena en la pantalla de la fruta y cuando la cabeza llega a ella, y la capa corre antes y después del play', () => {
    const content = sceneContent('snake', row, 42, ownerOfEachQuad);
    const layer = sceneLayer(content)!;
    layer.interaction!.setTaps([{ device: 7, at: 11 }]);
    const chomps = layer.audio!.events!(0, 60);
    const beforeSinking = chomps.filter((chomp) => chomp.time < TURN - DIVE);
    const speed = SPEED * content.scale;
    const frame = (time: number) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });

    expect(chomps.length).toBeGreaterThan(12);
    beforeSinking.slice(1).forEach((chomp, k) => expect(chomp.time - beforeSinking[k]!.time).toBeGreaterThanOrEqual(Math.hypot(chomp.at.x - beforeSinking[k]!.at.x, chomp.at.y - beforeSinking[k]!.at.y) / speed - 1e-9));
    chomps.forEach((chomp) => expect(row.some((quad) => insideQuad(quad, chomp.at))).toBe(true));
    expect(() => [-2, 0, 11.3, TURN - DIVE / 2, TURN + 0.2, 66, 3600].forEach(frame)).not.toThrow();
    layer.dispose();
  });
});
