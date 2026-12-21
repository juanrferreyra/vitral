import { describe, expect, it } from 'vitest';
import type { Mat3, Vec2 } from '@vitral/shared/geometry';
import { periodicEvents, SoundDirector, type SceneAudio, type SoundEvent } from './cues';

/** Pantalla que ve el cuadrado [0, 0.5] × [0, 0.5] del lienzo. */
const leftScreen: Mat3 = [0.5, 0, 0, 0, 0.5, 0, 0, 0, 1];
const insideLeft: Vec2 = { x: 0.1, y: 0.25 };
const outsideLeft: Vec2 = { x: 0.8, y: 0.25 };

function directorFor(audio: SceneAudio, screen: Mat3 | null = leftScreen) {
  const director = new SoundDirector(audio);
  director.setScreen(screen);
  return director;
}

describe('periodicEvents', () => {
  const script: SoundEvent[] = [
    { kind: 'hop', time: 1, at: insideLeft },
    { kind: 'land', time: 2.5, at: insideLeft },
  ];

  it('repite el guion en cada vuelta', () => {
    const secondLap = periodicEvents(script, 4, 4.5, 6.5);

    expect(secondLap.map((e) => [e.kind, e.time])).toEqual([
      ['hop', 5],
      ['land', 6.5],
    ]);
  });

  it('deja afuera un evento justo en el comienzo del intervalo', () => {
    const startingAtHop = periodicEvents(script, 4, 5, 6.5);

    expect(startingAtHop.map((e) => e.kind)).toEqual(['land']);
  });

  it('encuentra los eventos de un intervalo que cruza el final de una vuelta', () => {
    const acrossLaps = periodicEvents(script, 4, 3, 5.5);

    expect(acrossLaps.map((e) => e.time)).toEqual([5]);
  });

  it('no devuelve nada con un período inválido o un intervalo vacío', () => {
    expect(periodicEvents(script, 0, 0, 10)).toEqual([]);
    expect(periodicEvents(script, 4, 3, 3)).toEqual([]);
  });
});

describe('SoundDirector', () => {
  it('toca solo los eventos que caen dentro de su pantalla, con el adelanto y el paneo', () => {
    const director = directorFor({
      events: (from, to) =>
        [
          { kind: 'hop' as const, time: 1.01, at: insideLeft },
          { kind: 'land' as const, time: 1.01, at: outsideLeft },
        ].filter((e) => e.time > from && e.time <= to),
    });
    director.tick(1);
    const cues = director.tick(1.02);

    expect(cues).toHaveLength(1);
    expect(cues[0]!.kind).toBe('hop');
    expect(cues[0]!.delay).toBeCloseTo(-0.01);
    expect(cues[0]!.pan).toBeCloseTo((0.2 - 0.5) * 1.6);
  });

  it('no toca lo que se salteó en un salto de tiempo', () => {
    const everyFrame: SceneAudio = { events: (from, to) => (to > from ? [{ kind: 'hop', time: to, at: insideLeft }] : []) };
    const director = directorFor(everyFrame);
    director.tick(1);
    const afterSeek = director.tick(30);
    const nextFrame = director.tick(30.016);

    expect(afterSeek).toEqual([]);
    expect(nextFrame).toHaveLength(1);
  });

  it('no toca nada sin pantalla calibrada', () => {
    const director = directorFor({ events: () => [{ kind: 'hop', time: 1, at: insideLeft }] }, null);
    director.tick(0.99);

    expect(director.tick(1)).toEqual([]);
  });

  it('suena cuando algo en movimiento entra a la pantalla, una sola vez', () => {
    const path = (time: number): Vec2 => ({ x: 0.9 - time * 0.5, y: 0.25 });
    const director = directorFor({ movers: (time) => [{ id: 'comet', kind: 'comet', at: path(time) }] });
    const entries = [0, 0.5, 1, 1.5, 2].map((second) => [0, 1, 2, 3, 4, 5].flatMap((frame) => director.tick(second + frame * 0.1))).flat();

    expect(entries.map((cue) => cue.kind)).toEqual(['comet']);
  });

  it('no suena por algo que aparece directamente adentro', () => {
    const director = directorFor({ movers: (time) => [{ id: 'car', kind: 'car', at: time < 1 ? null : insideLeft }] });
    const cues = [0.9, 1, 1.1].flatMap((time) => director.tick(time));

    expect(cues).toEqual([]);
  });

  it('junta en un solo sonido varios autos que entran a la vez', () => {
    const director = directorFor({
      movers: (time) => ['a', 'b', 'c'].map((id) => ({ id, kind: 'car' as const, at: time < 1 ? outsideLeft : insideLeft })),
    });
    director.tick(0.9);
    const together = director.tick(1);

    expect(together).toHaveLength(1);
  });

  it('no repite un evento si el reloj retrocede unos milisegundos al corregirse', () => {
    const director = directorFor({ events: (from, to) => periodicEvents([{ kind: 'hop', time: 9.998, at: insideLeft }], 100, from, to) });
    const cues = [9.984, 10, 9.996, 10.012].flatMap((time) => director.tick(time));

    expect(cues.map((cue) => cue.kind)).toEqual(['hop']);
  });

  it('vuelve a dejar sonar los autos después de un salto hacia atrás', () => {
    const enteringAt = (entry: number) => (time: number) => (time < entry ? outsideLeft : insideLeft);
    const firstEntry = enteringAt(10);
    const secondEntry = enteringAt(8.6);
    const director = directorFor({ movers: (time) => [{ id: 'car', kind: 'car', at: time > 9 ? firstEntry(time) : secondEntry(time) }] });
    const beforeRewind = [9.98, 10].flatMap((time) => director.tick(time));
    const afterRewind = [8.5, 8.58, 8.6].flatMap((time) => director.tick(time));

    expect(beforeRewind).toHaveLength(1);
    expect(afterRewind).toHaveLength(1);
  });

  it('no suena ni falla con una homografía que no se puede invertir', () => {
    const collapsedScreen: Mat3 = [0, 0, 0.2, 0, 0, 0.2, 0, 0, 1];
    const director = directorFor({ events: () => [{ kind: 'hop', time: 1, at: insideLeft }] }, collapsedScreen);
    director.tick(0.99);

    expect(director.tick(1)).toEqual([]);
  });
});
