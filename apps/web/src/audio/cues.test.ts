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

describe('sonidos continuos', () => {
  const engineAt = (place: (time: number) => Vec2 | null): SceneAudio => ({
    loops: (time) => [{ id: 'engine', kind: 'engine', at: place(time), level: 1, rate: 0.7, load: 1, squeal: 0.4, pitch: 1.1 }],
  });
  const crossing = (time: number): Vec2 => ({ x: -0.2 + 0.2 * time, y: 0.25 });
  const playing = (director: SoundDirector, from: number, to: number, fps = 50) => {
    const heard = [];
    for (let frame = Math.round(from * fps); frame <= Math.round(to * fps); frame++) {
      director.tick(frame / fps);
      heard.push({ time: frame / fps, loops: director.loops(frame / fps) });
    }
    return heard;
  };

  it('se oye solo mientras está en la pantalla o llegando a ella, cada vez más fuerte hasta entrar del todo', () => {
    const heard = playing(directorFor(engineAt(crossing)), 0, 4.5);
    const levelAt = (time: number) => heard.find((frame) => Math.abs(frame.time - time) < 1e-9)!.loops[0]?.level ?? 0;
    const farBefore = 0.3;
    const justOutside = 0.9;
    const onTheEdge = 1;
    const wellInside = 2.3;
    const farAfter = 4.2;

    expect(levelAt(farBefore)).toBe(0);
    expect(levelAt(justOutside)).toBeGreaterThan(0);
    expect(levelAt(onTheEdge)).toBeGreaterThan(levelAt(justOutside));
    expect(levelAt(wellInside)).toBe(1);
    expect(levelAt(farAfter)).toBe(0);
    expect(heard.find((frame) => frame.loops.length)!.loops[0]).toMatchObject({ id: 'engine', kind: 'engine', rate: 0.7, load: 1, squeal: 0.4 });
  });

  it('suena más agudo mientras se acerca al centro de la pantalla y más grave al alejarse, y pasa de un lado al otro', () => {
    const heard = playing(directorFor(engineAt(crossing)), 0, 4.5).filter((frame) => frame.loops.length);
    const approaching = heard.find((frame) => Math.abs(frame.time - 1.5) < 1e-9)!.loops[0]!;
    const leaving = heard.find((frame) => Math.abs(frame.time - 3) < 1e-9)!.loops[0]!;

    expect(approaching.pitch).toBeGreaterThan(1.1 * 1.01);
    expect(leaving.pitch).toBeLessThan(1.1 * 0.99);
    expect(approaching.pan).toBeLessThan(0);
    expect(leaving.pan).toBeGreaterThan(0);
    heard.forEach((frame) => expect(Math.abs(frame.loops[0]!.pitch / 1.1 - 1)).toBeLessThanOrEqual(0.09 + 1e-9));
  });

  it('se calla con la reproducción en pausa, después de un salto y sin pantalla', () => {
    const director = directorFor(engineAt(() => insideLeft));
    const whilePlaying = playing(director, 0, 1).at(-1)!.loops;
    director.tick(1);
    const paused = director.loops(1);
    director.tick(30);
    const afterJump = director.loops(30);
    director.tick(30.02);
    const playingAgain = director.loops(30.02);
    const withoutScreen = directorFor(engineAt(() => insideLeft), null);
    withoutScreen.tick(0);
    withoutScreen.tick(0.02);

    expect(whilePlaying).toHaveLength(1);
    expect(paused).toEqual([]);
    expect(afterJump).toEqual([]);
    expect(playingAgain).toHaveLength(1);
    expect(playingAgain[0]!.pitch).toBeCloseTo(1.1, 9);
    expect(withoutScreen.loops(0.02)).toEqual([]);
  });

  it('no devuelve lo que no está sonando', () => {
    const heard = playing(directorFor(engineAt((time) => (time < 0.5 ? null : insideLeft))), 0, 1);

    expect(heard.find((frame) => Math.abs(frame.time - 0.3) < 1e-9)!.loops).toEqual([]);
    expect(heard.at(-1)!.loops).toHaveLength(1);
  });
});
