import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS } from '@vitral/shared/protocol';
import { sceneContent } from '../../director/framing';
import { seededRandom } from '../random';
import { sceneLayer } from '../index';
import { buildCourse } from './course';
import { HOP_DURATION, targetOf } from './play';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29), screenAt(0.9, 0.3)];
const ownerOfEachQuad = [4, 1, 6, 3];

function setUp() {
  const content = sceneContent('hopper', row, 42, ownerOfEachQuad);
  const layer = sceneLayer(content)!;
  const course = buildCourse({ screens: content.screens, closed: content.path.closed, scale: content.scale, seed: content.seed });
  const device = content.owners[1]!;
  const lead = TAP_LEAD_MS / 1000;
  const starAfter = (at: number) => {
    const ref = targetOf(1, at, course.lapAt, course.lap)!;
    const lap = course.lap(ref.lap);
    return lap.start + lap.stars[ref.star]!.time;
  };
  // Un momento en que la próxima estrella de la pantalla pasa con tiempo de sobra para tocar y mirar la pastilla.
  let tapped = 2;
  while (starAfter(tapped + lead) - HOP_DURATION / 2 < tapped + 3 * lead) tapped += 0.25;
  return { layer, interaction: layer.interaction!, device, tapped, effect: tapped + lead, starTime: starAfter(tapped + lead) };
}

describe('toques en el Saltarín', () => {
  it('solo le muestra la pastilla a quien tiene pantalla, invitando a tocar mientras su estrella no está lista', () => {
    const { layer, interaction, device, tapped } = setUp();
    const owner = interaction.hint(device, tapped);
    const withoutScreen = interaction.hint(9, tapped);
    layer.dispose();

    expect(withoutScreen).toBeNull();
    expect(owner).toMatchObject({ enabled: true });
    expect(owner?.text).toContain('⭐ 0');
  });

  it('un toque deja lista la estrella, suma una al agarrarla y la cuenta sigue en las vueltas siguientes', () => {
    const { layer, interaction, device, tapped, effect, starTime } = setUp();
    interaction.setTaps([{ device, at: effect }]);
    const waiting = interaction.hint(device, tapped + 0.1);
    const beforeCatch = interaction.hint(device, starTime - 0.05);
    const afterCatch = interaction.hint(device, starTime + 0.05);
    const muchLater = interaction.hint(device, starTime + 30);
    const otherScreen = interaction.hint(ownerOfEachQuad[0]!, starTime + 0.05);
    const sounds = (layer.audio?.events?.(starTime - HOP_DURATION, starTime + 0.01) ?? []).map((event) => event.kind);
    layer.dispose();

    expect(waiting).toMatchObject({ enabled: false });
    expect(waiting?.text).toContain('Lista');
    expect(beforeCatch?.text).toContain('⭐ 0');
    expect(afterCatch?.text).toContain('⭐ 1');
    expect(muchLater?.text).toContain('⭐ 1');
    expect(otherScreen?.text).toContain('⭐ 0');
    expect(sounds).toEqual(expect.arrayContaining(['hop', 'coin']));
  });

  it('la cuenta no baja cuando la sala descarta el toque de una estrella ya agarrada', () => {
    const { layer, interaction, device, effect, starTime } = setUp();
    interaction.setTaps([{ device, at: effect }]);
    const afterCatch = interaction.hint(device, starTime + 0.05);
    interaction.setTaps([]);
    const afterPruning = interaction.hint(device, starTime + 0.1);
    layer.dispose();

    expect(afterCatch?.text).toContain('⭐ 1');
    expect(afterPruning?.text).toContain('⭐ 1');
  });

  it('la pastilla sigue andando al volver de mucho tiempo en segundo plano, con muchas pantallas', () => {
    const random = seededRandom(4);
    for (let attempt = 0; attempt < 10; attempt++) {
      const count = 27 + Math.floor(random() * 11);
      const many = Array.from({ length: count }, (_, i) => screenAt((i % 8) * 0.3, Math.floor(i / 8) * 0.3));
      const layer = sceneLayer(sceneContent('hopper', many, Math.floor(random() * 1000), many.map((_, i) => i)))!;
      let time = 5;
      layer.interaction!.hint(1, time);
      for (let gap = 0; gap < 3; gap++) {
        time += 200 + random() * 2800;
        const recentTaps = Array.from({ length: 70 }, (_, k) => ({ device: k % count, at: time - 140 + k * 2 }));
        layer.interaction!.setTaps(recentTaps);
        expect(() => layer.interaction!.hint(1, time)).not.toThrow();
        layer.update?.({ time, pixelWidth: 800, pixelHeight: 600 });
      }
      layer.dispose();
    }
  }, 20_000);

  it('al reanudar una pausa en el arranque de una vuelta no cuenta de nuevo las estrellas', () => {
    const { layer, interaction, device, effect, starTime } = setUp();
    interaction.setTaps([{ device, at: effect }]);
    const caught = interaction.hint(device, starTime + 0.05);
    const content = sceneContent('hopper', row, 42, ownerOfEachQuad);
    const course = buildCourse({ screens: content.screens, closed: content.path.closed, scale: content.scale, seed: content.seed });
    const nextLapStart = course.lap(course.lapAt(starTime).index + 1).start;
    interaction.hint(device, nextLapStart + 0.5);
    interaction.hint(device, nextLapStart - 1);
    const resumed = interaction.hint(device, nextLapStart + 0.5);
    layer.dispose();

    expect(caught?.text).toContain('⭐ 1');
    expect(resumed?.text).toContain('⭐ 1');
  });

  it('el contenido guarda el dueño de cada pantalla en el orden del recorrido', () => {
    const content = sceneContent('hopper', row, 42, ownerOfEachQuad);
    const quadOf = (screen: Vec2[]) => row.findIndex((quad) => quad === screen);
    const mismatched = sceneContent('hopper', row, 42, [1, 2]);

    expect(content.owners).toEqual(content.screens.map((screen) => ownerOfEachQuad[quadOf(screen)]));
    expect(mismatched.owners).toEqual([]);
  });
});
