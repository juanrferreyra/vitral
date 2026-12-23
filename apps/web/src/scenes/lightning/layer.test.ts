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
const spread = [screenAt(0, 0.3), screenAt(0.5, 0.32), screenAt(1.0, 0.29)];
const ownerOfEachQuad = [4, 1, 7];

describe('capa del rayo', () => {
  it('invita a tocar solo a los dueños de las pantallas, y avisa mientras el rayo se carga', () => {
    const layer = sceneLayer(sceneContent('lightning', row, 42, ownerOfEachQuad))!;
    layer.interaction!.setTaps([{ device: 1, at: 3.45 }]);
    const stranger = layer.interaction!.hint(9, 3);
    const rightAfter = layer.interaction!.hint(1, 3.2);
    const otherScreen = layer.interaction!.hint(4, 3.2);
    const muchLater = layer.interaction!.hint(1, 6);
    layer.dispose();

    expect(stranger).toBeNull();
    expect(rightAfter).toMatchObject({ enabled: false });
    expect(otherScreen).toMatchObject({ enabled: true });
    expect(muchLater).toMatchObject({ enabled: true });
  });

  it('cada chasquido suena en la pantalla de donde sale el rayo y cada trueno en la que cae', () => {
    const layer = sceneLayer(sceneContent('lightning', spread, 42, ownerOfEachQuad))!;
    layer.interaction!.setTaps([{ device: 7, at: 11 }, { device: 4, at: 40 }]);
    const events = layer.audio!.events!(0, 120);
    layer.dispose();

    expect(events.length).toBeGreaterThan(50);
    events.forEach((event) => expect(spread.some((quad) => insideQuad(quad, event.at))).toBe(true));
  });

  it('un toque suma un chasquido y, un poco después, un trueno', () => {
    const layer = sceneLayer(sceneContent('lightning', row, 42, ownerOfEachQuad))!;
    const count = (kind: string) => layer.audio!.events!(10, 13).filter((event) => event.kind === kind).length;
    const [zaps, thunders] = [count('zap'), count('thunder')];
    layer.interaction!.setTaps([{ device: 7, at: 11 }]);
    const [zapsAfter, thundersAfter] = [count('zap'), count('thunder')];
    const frame = (time: number) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });
    expect(() => [-2, 0, 11.1, 3600].forEach(frame)).not.toThrow();
    layer.dispose();

    expect(zapsAfter).toBe(zaps + 1);
    expect(thundersAfter).toBe(thunders + 1);
  });
});
