import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS } from '@vitral/shared/protocol';
import { sceneContent } from '../../director/framing';
import { sceneLayer } from '../index';
import { CYCLE_MARGIN, raceSeed, revsAt } from './index';
import { buildRace, carAt, CARS, MAX_BOOSTS } from './race';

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

describe('carreras del Gran Premio', () => {
  it('cada carrera sale de otra semilla: cambian la grilla, los pilotos y el resultado, y todas terminan antes de que largue la siguiente', () => {
    const content = sceneContent('grandprix', row, 42);
    const first = buildRace(content.path, content.scale, content.seed, { extend: CYCLE_MARGIN })!;
    const races = Array.from({ length: 12 }, (_, cycleIndex) => buildRace(content.path, content.scale, raceSeed(content.seed, cycleIndex), { until: first.period })!);
    const gridOf = (race: typeof first) => Array.from({ length: CARS }, (_, car) => race.s[car]![0]!.toFixed(6)).join();
    const lastArrivals = races.map((race) => Math.max(...race.finish));

    expect(raceSeed(content.seed, 0)).toBe(content.seed);
    expect(new Set(races.map((_, cycleIndex) => raceSeed(content.seed, cycleIndex))).size).toBe(races.length);
    expect(races[0]!.podium).toEqual(first.podium);
    expect(new Set(races.map((race) => race.podium.join())).size).toBeGreaterThan(6);
    expect(new Set(races.map(gridOf)).size).toBeGreaterThan(6);
    races.forEach((race) => expect(race.period).toBe(first.period));
    lastArrivals.forEach((arrival) => expect(arrival).toBeLessThan(first.period - 1));
  });

  it('la pantalla muestra en cada vuelta una carrera distinta, la misma que calcula cualquier otra', () => {
    const { layer, cycle } = setUp();
    const { layer: other } = setUp();
    const enginesAt = (shown: typeof layer, time: number) => shown.audio!.loops!(time).filter((loop) => loop.kind === 'engine').map((loop) => `${loop.at!.x.toFixed(6)},${loop.at!.y.toFixed(6)}`);
    const midRace = 20;
    const laps = [0, 1, 2, 3].map((cycleIndex) => enginesAt(layer, cycleIndex * cycle + midRace).join());
    const sameOnAnotherScreen = enginesAt(other, 3 * cycle + midRace).join();
    layer.dispose();
    other.dispose();

    expect(new Set(laps).size).toBe(4);
    expect(sameOnAnotherScreen).toBe(laps[3]);
  });

  it('el motor sube de vueltas con la velocidad y cae en cada cambio de marcha', () => {
    const top = 2;
    const revs = Array.from({ length: 200 }, (_, k) => revsAt((k / 200) * top, top));
    const shifts = revs.filter((rate, k) => k > 0 && rate < revs[k - 1]! - 0.2).length;

    expect(revsAt(0, top)).toBeCloseTo(0.2, 9);
    expect(shifts).toBe(7);
    revs.forEach((rate) => expect(rate >= 0.2 && rate <= 1).toBe(true));
    expect(revsAt(3 * top, top)).toBe(1);
  });

  it('suenan los cinco motores y la tribuna: en la grilla aceleran en vacío, en carrera a fondo, y las gomas chillan en un trompo', () => {
    const content = sceneContent('grandprix', row, 42);
    const layer = sceneLayer(content)!;
    const race = buildRace(content.path, content.scale, content.seed, { extend: CYCLE_MARGIN })!;
    const loopsAt = (time: number) => layer.audio!.loops!(time);
    const onTheGrid = loopsAt(race.lightsOut - 0.5).filter((loop) => loop.kind === 'engine');
    const racing = Array.from({ length: 60 }, (_, k) => loopsAt(race.lightsOut + 4 + k * 0.2).filter((loop) => loop.kind === 'engine')).flat();
    const spin = race.incidents.find((incident) => incident.kind === 'spin')!;
    const spinning = loopsAt(spin.start + 0.2).find((loop) => loop.id === `car${spin.car}`)!;
    const crowdBefore = loopsAt(1).find((loop) => loop.kind === 'crowd');
    const crowdAtFinish = loopsAt(race.finish[race.podium[0]!]! + 0.3).find((loop) => loop.kind === 'crowd');
    layer.dispose();

    expect(onTheGrid).toHaveLength(CARS);
    onTheGrid.forEach((engine) => expect(engine.squeal).toBe(0));
    expect(new Set(onTheGrid.map((engine) => engine.pitch)).size).toBe(CARS);
    expect(Math.max(...racing.map((engine) => engine.rate!))).toBeGreaterThan(0.9);
    expect(racing.some((engine) => engine.load === 1)).toBe(true);
    expect(racing.some((engine) => engine.load! < 0.5)).toBe(true);
    racing.forEach((engine) => expect(engine.rate! >= 0 && engine.rate! <= 1 && engine.level > 0).toBe(true));
    expect(spinning.squeal).toBe(1);
    expect(spinning.at).toEqual(carAt(race, spin.car, spin.start + 0.2).position);
    expect(crowdBefore!.level).toBeLessThan(0.3);
    expect(crowdAtFinish!.level).toBeGreaterThan(0.9);
  });
});
