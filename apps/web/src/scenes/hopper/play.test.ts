import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { seededRandom } from '../random';
import { buildCourse, type Lap } from './course';
import { HOP_DURATION, HOP_RISE, hopHeight, hopStartAt, playOf, REACH, starsOf, targetOf, withHop } from './play';
import { poseAt } from './script';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29), screenAt(0.9, 0.3)];
/** Dueños desordenados a propósito: el número del dispositivo no es la posición de su pantalla en el recorrido. */
const owners = [5, 2, 7, 0];
const courseOf = (seed = 3) => buildCourse({ screens: row, closed: false, scale: 0.15, seed });

function setUp(seed = 3) {
  const course = courseOf(seed);
  const target = (screen: number, at: number) => targetOf(screen, at, course.lapAt, course.lap);
  const play = (index: number, taps: SceneTap[]) => playOf(index, taps, owners, course.lapAt, course.lap);
  const starTime = (lap: Lap, star: number) => lap.start + lap.stars[star]!.time;
  return { course, target, play, starTime };
}

describe('estrellas del Saltarín', () => {
  it('pone a lo sumo una estrella por visita, donde el salto entra entero en el piso, por encima de la cabeza', () => {
    const { course } = setUp();
    const laps = Array.from({ length: 30 }, (_, k) => course.lap(k));
    const stars = laps.flatMap((lap) => lap.stars.map((star) => ({ lap, star })));

    expect(stars.length).toBeGreaterThan(60);
    for (const { lap, star } of stars) {
      const visit = lap.script.visits[star.visit]!;
      expect(lap.stars.filter((other) => other.visit === star.visit)).toHaveLength(1);
      expect(star.time - HOP_DURATION / 2).toBeGreaterThan(visit.arrive);
      expect(star.time + HOP_DURATION / 2).toBeLessThan(visit.takeoff);
      expect(star.at.y).toBeLessThan(poseAt(lap.script, star.time).position.y - lap.script.size);
    }
    expect(starsOf(laps[0]!.script)).toEqual(laps[0]!.stars.map(({ visit, time, at }) => ({ visit, time, at })));
  });

  it('tocar deja lista la próxima estrella de tu pantalla aunque el personaje esté lejos, y salta justo para agarrarla', () => {
    const { course, target, play, starTime } = setUp();
    const tappedWhileFar = 1;
    const characterAt = course.lap(0).script.visits.find((visit) => visit.arrive <= tappedWhileFar && tappedWhileFar < visit.leave)!.screen;
    const screen = [3, 2, 1, 0].find((candidate) => candidate !== characterAt)!;
    const ref = target(screen, tappedWhileFar)!;
    const lap = course.lap(ref.lap);
    const result = play(ref.lap, [{ device: owners[screen]!, at: tappedWhileFar }]);
    const star = lap.stars[ref.star]!;

    expect(lap.script.visits[star.visit]!.screen).toBe(screen);
    expect(result[ref.star]).toEqual({ device: owners[screen], tapped: tappedWhileFar });
    expect(result.filter(Boolean)).toHaveLength(1);
    expect(hopStartAt(lap, result, star.time)).toBeCloseTo(star.time - HOP_DURATION / 2);
    expect(hopHeight(HOP_DURATION / 2)).toBeCloseTo(HOP_RISE);
    expect(starTime(lap, ref.star)).toBeGreaterThan(tappedWhileFar);
  });

  it('los toques de otras pantallas no dejan lista tu estrella, y un dispositivo sin pantalla no hace nada', () => {
    const { target, play } = setUp();
    const ref = target(2, 1)!;
    const otherScreens = owners.filter((device) => device !== owners[2]).map((device) => ({ device, at: 1 }));
    const withoutScreen = { device: 9, at: 1 };

    expect(play(ref.lap, otherScreens)[ref.star]).toBeNull();
    expect(play(ref.lap, [withoutScreen]).every((ready) => ready === null)).toBe(true);
  });

  it('tocar de nuevo antes de que pase no deja lista otra; tocar cuando ya saltó deja lista la siguiente', () => {
    const { course, target, play, starTime } = setUp();
    const device = owners[1]!;
    const first = target(1, 1)!;
    const hopStart = starTime(course.lap(first.lap), first.star) - HOP_DURATION / 2;
    const again = [{ device, at: 1 }, { device, at: hopStart - 0.01 }];
    const second = target(1, hopStart + 0.01)!;
    const afterHop = [{ device, at: 1 }, { device, at: hopStart + 0.01 }];
    const readyCount = (taps: SceneTap[], laps: number[]) => laps.flatMap((index) => play(index, taps)).filter(Boolean).length;

    expect(target(1, hopStart - 0.01)).toEqual(first);
    expect(second).not.toEqual(first);
    expect(readyCount(again, [first.lap])).toBe(1);
    expect(play(second.lap, afterHop)[second.star]).toEqual({ device, tapped: hopStart + 0.01 });
  });

  it('nunca deja lista una estrella de otra pantalla, que ya empezó a saltar o que pasa después de REACH', () => {
    const { course, play, starTime } = setUp(7);
    const random = seededRandom(11);
    const taps: SceneTap[] = Array.from({ length: 120 }, () => ({ device: owners[Math.floor(random() * owners.length)]!, at: random() * 200 }));
    let readyStars = 0;
    for (let index = 0; course.lap(index).start < 200; index++) {
      const lap = course.lap(index);
      play(index, taps).forEach((ready, i) => {
        if (!ready) return;
        readyStars++;
        expect(owners[lap.script.visits[lap.stars[i]!.visit]!.screen]).toBe(ready.device);
        expect(ready.tapped).toBeLessThanOrEqual(starTime(lap, i) - HOP_DURATION / 2);
        expect(starTime(lap, i) - ready.tapped).toBeLessThanOrEqual(REACH);
      });
    }
    expect(readyStars).toBeGreaterThan(20);
  });

  it('la sala guarda cada toque mientras su estrella puede seguir a la vista, aun con muchas pantallas chicas y lejanas', () => {
    const tinyAndFarApart = Array.from({ length: 40 }, (_, i) => [
      { x: (i % 8) * 1, y: Math.floor(i / 8) * 0.8 },
      { x: (i % 8) * 1 + 0.04, y: Math.floor(i / 8) * 0.8 },
      { x: (i % 8) * 1 + 0.04, y: Math.floor(i / 8) * 0.8 + 0.07 },
      { x: (i % 8) * 1, y: Math.floor(i / 8) * 0.8 + 0.07 },
    ]);
    const crowded = buildCourse({ screens: tinyAndFarApart, closed: false, scale: 0.05, seed: 2 });
    const longestLap = Math.max(...Array.from({ length: 40 }, (_, k) => crowded.lap(k).script.period));

    expect(REACH + longestLap).toBeLessThan(TAP_WINDOWS.get('hopper')!);
  });

  it('el resultado no depende del orden en que llegan los toques', () => {
    const { play } = setUp();
    const random = seededRandom(5);
    const taps: SceneTap[] = Array.from({ length: 30 }, () => ({ device: owners[Math.floor(random() * owners.length)]!, at: random() * 40 }));
    const reversed = [...taps].reverse();

    for (let index = 0; index < 4; index++) expect(play(index, reversed)).toEqual(play(index, taps));
  });

  it('en el salto sube derecho sobre la pose del guion y vuelve a ella al terminar', () => {
    const { course, target, play } = setUp();
    const ref = target(2, 1)!;
    const lap = course.lap(ref.lap);
    const result = play(ref.lap, [{ device: owners[2]!, at: 1 }]);
    const star = lap.stars[ref.star]!;
    const plain = poseAt(lap.script, star.time);
    const hopping = withHop(plain, hopHeight(HOP_DURATION / 2), lap.script.size);

    expect(hopStartAt(lap, result, star.time + HOP_DURATION / 2 + 0.01)).toBeNull();
    expect(hopping.position.x).toBe(plain.position.x);
    expect(plain.position.y - hopping.position.y).toBeCloseTo(HOP_RISE * lap.script.size);
    expect(withHop(plain, 0, lap.script.size)).toBe(plain);
  });
});
