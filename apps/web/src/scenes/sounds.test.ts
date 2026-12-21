import { describe, expect, it } from 'vitest';
import type { Mat3, Vec2 } from '@vitral/shared/geometry';
import { SoundDirector, type Cue, type SoundKind } from '../audio/cues';
import { sceneContent } from '../director/framing';
import { sceneLayer } from './index';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.16, y },
    { x: x + 0.16, y: y + 0.1 },
    { x, y: y + 0.1 },
  ];
}

const row = [screenAt(0.04, 0.3), screenAt(0.25, 0.33), screenAt(0.46, 0.3), screenAt(0.67, 0.32)];
const ring = [screenAt(0.15, 0.08), screenAt(0.6, 0.08), screenAt(0.62, 0.38), screenAt(0.17, 0.38)];

/** Homografía de una pantalla rectangular: pantalla normalizada → su rectángulo en el lienzo. */
function screenToCanvas(quad: Vec2[]): Mat3 {
  const [topLeft, , bottomRight] = quad as [Vec2, Vec2, Vec2, Vec2];
  return [bottomRight.x - topLeft.x, 0, topLeft.x, 0, bottomRight.y - topLeft.y, topLeft.y, 0, 0, 1];
}

/** Reproduce la escena cuadro a cuadro en cada pantalla y junta lo que suena en cada una, con su momento. */
function listen(sceneId: string, screens: Vec2[][], seconds: number, fps = 60, phase = 0) {
  const layer = sceneLayer(sceneContent(sceneId, screens, 42));
  if (!layer?.audio) throw new Error('la escena no suena');
  const heard = screens.map((quad) => {
    const director = new SoundDirector(layer.audio!);
    director.setScreen(screenToCanvas(quad));
    const cues: (Cue & { time: number })[] = [];
    for (let frame = 0; frame <= seconds * fps; frame++) {
      const time = phase + frame / fps;
      cues.push(...director.tick(time).map((cue) => ({ ...cue, time })));
    }
    return cues;
  });
  layer.dispose();
  return heard;
}

const kindsOf = (cues: Cue[]) => new Set<SoundKind>(cues.map((cue) => cue.kind));

describe('sonidos de las escenas en cada pantalla', () => {
  it('el cometa suena en cada pantalla que cruza, en el orden del río', () => {
    const heard = listen('river', row, 30);
    const firstComet = heard.map((cues) => cues.find((cue) => cue.kind === 'comet')?.time ?? Infinity);

    expect(firstComet.every(Number.isFinite)).toBe(true);
    expect(firstComet).toEqual([...firstComet].sort((a, b) => a - b));
  });

  it('el Saltarín hace sonar saltos y aterrizajes en todas las pantallas, la meta en una sola y la vuelta al principio', () => {
    const heard = listen('hopper', row, 40);
    const wayBack: SoundKind[] = ['spring', 'cannon', 'portal'];

    for (const cues of heard) expect(kindsOf(cues).has('land')).toBe(true);
    expect(heard.filter((cues) => kindsOf(cues).has('goal'))).toHaveLength(1);
    expect(heard.some((cues) => wayBack.some((kind) => kindsOf(cues).has(kind)))).toBe(true);
  });

  it('el semáforo suena en una sola pantalla y los autos pasan por todas', () => {
    const heard = listen('grandprix', ring, 60);
    const withLights = heard.filter((cues) => kindsOf(cues).has('light'));

    expect(withLights).toHaveLength(1);
    expect(withLights[0]!.filter((cue) => cue.kind === 'light').length % 5).toBe(0);
    for (const cues of heard) expect(kindsOf(cues).has('car')).toBe(true);
    expect(heard.some((cues) => kindsOf(cues).has('finish'))).toBe(true);
  });

  it('suena lo mismo y en el mismo instante aunque un dispositivo dibuje menos cuadros', () => {
    const [smooth] = listen('hopper', [row[1]!], 20);
    const [choppy] = listen('hopper', [row[1]!], 20, 20, 0.013);
    const whenAndWhat = (cues: (Cue & { time: number })[]) => cues.map((cue) => [cue.kind, (cue.time + cue.delay).toFixed(6)]);

    expect(smooth!.length).toBeGreaterThan(0);
    expect(whenAndWhat(choppy!)).toEqual(whenAndWhat(smooth!));
  });
});
