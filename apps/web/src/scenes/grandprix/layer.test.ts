import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS } from '@vitral/shared/protocol';
import { sceneContent } from '../../director/framing';
import { sceneLayer } from '../index';
import { CYCLE_MARGIN } from './index';
import { buildRace, MAX_BOOSTS } from './race';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.16, y },
    { x: x + 0.16, y: y + 0.1 },
    { x, y: y + 0.1 },
  ];
}

const row = [screenAt(0.04, 0.3), screenAt(0.25, 0.33), screenAt(0.46, 0.3), screenAt(0.67, 0.32)];

function setUp() {
  const content = sceneContent('grandprix', row, 42);
  const layer = sceneLayer(content)!;
  const plain = buildRace(content.path, content.scale, content.seed, { extend: CYCLE_MARGIN })!;
  return { layer, interaction: layer.interaction!, lightsOut: plain.lightsOut, cycle: plain.period };
}

describe('toques en el Gran Premio', () => {
  it('a cada pantalla le asigna un auto y solo deja pedir turbo después de la largada', () => {
    const { layer, interaction, lightsOut } = setUp();
    const beforeStart = interaction.hint(1, 1);
    const sixthScreen = interaction.hint(6, 1);
    const racing = interaction.hint(1, lightsOut + 2);

    const duringPlayLead = interaction.hint(1, -1);
    layer.dispose();

    expect(beforeStart).toMatchObject({ enabled: false });
    expect(duringPlayLead).toEqual(beforeStart);
    expect(beforeStart?.text).toContain('azul');
    expect(sixthScreen?.color).toBe(beforeStart?.color);
    expect(racing).toMatchObject({ enabled: true });
    expect(racing?.text).toContain(`(${MAX_BOOSTS})`);
  });

  it('un toque da turbo en su vuelta y descuenta uno, sin tocar la vuelta siguiente', () => {
    const { layer, interaction, lightsOut, cycle } = setUp();
    const asked = lightsOut + 3;
    interaction.setTaps([{ device: 0, at: asked }]);
    const during = interaction.hint(0, asked + 0.5);
    const after = interaction.hint(0, asked + 4);
    const nextLap = interaction.hint(0, cycle + asked + 4);
    layer.dispose();

    expect(during).toMatchObject({ text: '¡Turbo al rojo!', enabled: false });
    expect(after?.text).toContain(`(${MAX_BOOSTS - 1})`);
    expect(nextLap?.text).toContain(`(${MAX_BOOSTS})`);
  });

  it('una pantalla que recibe los toques de a uno mientras corre muestra lo mismo que una que los recibe todos juntos', () => {
    const { layer: early, lightsOut, cycle } = setUp();
    const { layer: late } = setUp();
    const { layer: untouched } = setUp();
    const asked = [0, 1, 2, 3].map((device) => ({ device, at: lightsOut + 2 + device * 1.7 }));
    const visible = (layer: typeof early) => {
      const seen: string[] = [];
      layer.object.updateMatrixWorld(true);
      layer.object.traverseVisible((node) => {
        const paint = (node as { material?: { opacity: number } }).material;
        if (paint && paint.opacity > 0) seen.push(`${node.renderOrder}:${node.matrixWorld.elements.map((v) => v.toFixed(6)).join(',')}:${paint.opacity.toFixed(4)}`);
      });
      return seen.sort();
    };
    const frames: number[] = [];
    for (let time = 0; time < cycle; time += 0.25) frames.push(time);
    let delivered = 0;
    for (const time of frames) {
      while (delivered < asked.length && asked[delivered]!.at - TAP_LEAD_MS / 1000 <= time) delivered++;
      early.interaction!.setTaps(asked.slice(0, delivered));
      early.update!({ time, pixelWidth: 100, pixelHeight: 100 });
    }
    late.interaction!.setTaps(asked);
    const checkpoints = [lightsOut + 5, lightsOut + 9, cycle - 2];
    const differences = checkpoints.filter((time) => {
      early.update!({ time, pixelWidth: 100, pixelHeight: 100 });
      late.update!({ time, pixelWidth: 100, pixelHeight: 100 });
      return JSON.stringify(visible(early)) !== JSON.stringify(visible(late));
    });
    const afterTurbos = checkpoints.at(-1)!;
    early.update!({ time: afterTurbos, pixelWidth: 100, pixelHeight: 100 });
    untouched.update!({ time: afterTurbos, pixelWidth: 100, pixelHeight: 100 });
    const turbosShow = JSON.stringify(visible(early)) !== JSON.stringify(visible(untouched));
    early.dispose();
    late.dispose();
    untouched.dispose();

    expect(differences).toEqual([]);
    expect(turbosShow).toBe(true);
  });
});
