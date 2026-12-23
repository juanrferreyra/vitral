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

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29)];
const ownerOfEachQuad = [4, 1, 6];

describe('toques en los fuegos artificiales', () => {
  it('invita a lanzar un cohete solo a quien tiene pantalla', () => {
    const layer = sceneLayer(sceneContent('fireworks', row, 42, ownerOfEachQuad))!;
    const owner = layer.interaction!.hint(1, 5);
    const withoutScreen = layer.interaction!.hint(9, 5);
    layer.dispose();

    expect(owner).toMatchObject({ enabled: true });
    expect(withoutScreen).toBeNull();
  });

  it('después de lanzar, la pastilla avisa que el cohete está cargando hasta el tramo siguiente', () => {
    const layer = sceneLayer(sceneContent('fireworks', row, 42, ownerOfEachQuad))!;
    layer.interaction!.setTaps([{ device: 1, at: 3.45 }]);
    const rightAfter = layer.interaction!.hint(1, 3.2);
    const otherScreen = layer.interaction!.hint(4, 3.2);
    const nextSlot = layer.interaction!.hint(1, 4.6);
    layer.dispose();

    expect(rightAfter).toMatchObject({ enabled: false });
    expect(otherScreen).toMatchObject({ enabled: true });
    expect(nextSlot).toMatchObject({ enabled: true });
  });

  it('un toque suma un silbido al salir y un estruendo al explotar, una sola vez cada uno', () => {
    const layer = sceneLayer(sceneContent('fireworks', row, 42, ownerOfEachQuad))!;
    const tapAt = 7.05;
    const soundsAround = () => {
      const kinds: { kind: string; time: number }[] = [];
      for (let t = 6; t < 12; t += 0.25) kinds.push(...(layer.audio?.events?.(t, t + 0.25) ?? []).map(({ kind, time }) => ({ kind, time })));
      return kinds;
    };
    const withoutTap = soundsAround();
    layer.interaction!.setTaps([{ device: 6, at: tapAt }]);
    const withTap = soundsAround();
    layer.dispose();

    const extra = withTap.filter((sound) => !withoutTap.some((other) => other.kind === sound.kind && other.time === sound.time));
    expect(extra.map((sound) => sound.kind).sort()).toEqual(['boom', 'launch']);
    expect(extra.find((sound) => sound.kind === 'launch')?.time).toBe(tapAt);
    expect(new Set(withTap.map((sound) => `${sound.kind}:${sound.time}`)).size).toBe(withTap.length);
  });
});
