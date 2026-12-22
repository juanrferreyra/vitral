import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { seededRandom } from '../random';
import { buildCourse, FADE, routeFor, visibility, type Lap } from './course';
import { type Segment } from './script';

function screenAt(x: number, y: number, width = 0.2, height = 0.12): Vec2[] {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

const layouts = {
  lonely: [screenAt(0, 0.3)],
  pair: [screenAt(0, 0.3), screenAt(0.3, 0.32)],
  row: [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29), screenAt(0.9, 0.3)],
  twoRows: Array.from({ length: 12 }, (_, i) => screenAt((i % 6) * 0.3, Math.floor(i / 6) * 0.3)),
  crowd: Array.from({ length: 24 }, (_, i) => screenAt((i % 8) * 0.3, Math.floor(i / 8) * 0.3)),
};
const courseOf = (screens: Vec2[][], seed: number, closed = false) => buildCourse({ screens, closed, scale: 0.15, seed });
const firstLaps = (course: ReturnType<typeof courseOf>, count: number) => Array.from({ length: count }, (_, k) => course.lap(k));
const screensOf = (lap: Lap) => lap.script.visits.map((visit) => visit.screen);

/** Momentos en que el personaje usa cada cosa de la vuelta, con la visita a la que pertenece. */
function uses(lap: Lap): { what: string; visit: number; time: number }[] {
  const { script } = lap;
  const during = (visit: number) => (segment: Segment) => segment.start >= script.visits[visit]!.arrive && segment.start < script.visits[visit]!.leave;
  return [
    ...script.springs.map((spring, i) => ({
      what: 'resorte',
      visit: spring.visit,
      time: script.segments.find((s) => s.kind === 'crouch' && s.launch?.kind === 'spring' && s.launch.index === i)!.start,
    })),
    ...script.cannons.map((cannon) => ({ what: 'cañón', visit: cannon.visit, time: cannon.fire })),
    ...script.portals.flatMap((portal) => [
      { what: 'portal de entrada', visit: portal.visit, time: portal.enter },
      { what: 'portal de salida', visit: portal.visit, time: portal.exit },
    ]),
    ...script.critters.map((critter) => ({ what: 'bicho', visit: critter.visit, time: critter.time })),
    ...script.coins.map((coin) => ({ what: 'moneda', visit: coin.visit, time: coin.time })),
    ...script.spikes.map((spike) => {
      const hurdle = script.segments.filter(during(spike.visit)).find((s) => s.kind === 'jump' && s.style === 'hurdle')!;
      return { what: 'pinches', visit: spike.visit, time: hurdle.start + hurdle.duration };
    }),
    ...script.ziplines.map((zip) => ({ what: 'tirolesa', visit: zip.visit, time: script.segments.filter(during(zip.visit)).find((s) => s.kind === 'zip')!.start })),
  ].map((use) => ({ ...use, time: lap.start + use.time }));
}

describe('recorrido del Saltarín', () => {
  it('cada vuelta arranca donde terminó la anterior y festeja en otra pantalla', () => {
    for (const screens of [layouts.pair, layouts.row, layouts.twoRows]) {
      const laps = firstLaps(courseOf(screens, 5), 20);
      laps.slice(1).forEach((lap, k) => {
        const previous = laps[k]!;
        const previousEnd = previous.script.segments.at(-1)!;

        expect(lap.start).toBeCloseTo(previous.start + previous.script.period, 9);
        expect(screensOf(lap)[0]).toBe(screensOf(previous).at(-1));
        expect(previousEnd.kind).toBe('celebrate');
        expect(lap.script.segments[0]).toMatchObject({ kind: 'run', from: previous.script.goal.at });
        expect(screensOf(lap).at(-1)).not.toBe(screensOf(lap)[0]);
      });
    }
  });

  it('no repite las vueltas: cambian el orden de las pantallas y dónde queda la meta', () => {
    const laps = firstLaps(courseOf(layouts.row, 11), 20);
    const routes = new Set(laps.map((lap) => screensOf(lap).join()));
    const goalScreens = new Set(laps.map((lap) => screensOf(lap).at(-1)));
    const otherSeedRoutes = firstLaps(courseOf(layouts.row, 12), 20).map((lap) => screensOf(lap).join());

    expect(routes.size).toBeGreaterThan(15);
    expect(goalScreens.size).toBe(layouts.row.length);
    expect(otherSeedRoutes).not.toEqual(laps.map((lap) => screensOf(lap).join()));
  });

  it('casi siempre salta a una pantalla vecina y a veces a una lejana', () => {
    const random = seededRandom(3);
    const steps = Array.from({ length: 200 }, () => routeFor(random, 12, false, 5)).flatMap((route) => route.slice(1).map((to, i) => Math.abs(to - route[i]!)));
    const toNeighbors = steps.filter((jump) => jump === 1).length / steps.length;

    expect(toNeighbors).toBeGreaterThan(0.7);
    expect(toNeighbors).toBeLessThan(0.95);
    expect(steps).not.toContain(0);
  });

  it('con dos pantallas a veces vuelve sobre la misma, nunca dos veces seguidas, y con una sola siempre da la vuelta sobre ella', () => {
    const random = seededRandom(8);
    const pairRoutes = Array.from({ length: 200 }, () => routeFor(random, 2, false, 0));
    const staysOn = (route: number[], i: number) => i > 0 && route[i] === route[i - 1];

    expect(pairRoutes.some((route) => route.some((_, i) => staysOn(route, i)))).toBe(true);
    const pairCourse = firstLaps(courseOf(layouts.pair, 5), 300).flatMap((lap, k) => screensOf(lap).slice(k === 0 ? 0 : 1));

    expect(pairRoutes.some((route) => route.some((_, i) => staysOn(route, i) && staysOn(route, i - 1)))).toBe(false);
    expect(pairCourse.some((_, i) => staysOn(pairCourse, i) && staysOn(pairCourse, i - 1))).toBe(false);
    expect(routeFor(random, 1, false, 0)).toEqual([0, 0]);
  });

  it('cada obstáculo se ve entero mientras el personaje lo usa', () => {
    const halfSeen: string[] = [];
    for (const [name, screens] of Object.entries(layouts)) {
      for (const seed of [1, 2, 3]) {
        for (const lap of firstLaps(courseOf(screens, seed), 15)) {
          for (const use of uses(lap)) {
            if (visibility(lap.spans[use.visit]!, use.time) < 1) halfSeen.push(`${name} ${seed}: ${use.what} en la vuelta ${lap.index}`);
          }
          const goalReached = lap.start + lap.script.period - lap.script.segments.at(-1)!.duration;
          if (visibility(lap.flag, goalReached) < 1) halfSeen.push(`${name} ${seed}: meta en la vuelta ${lap.index}`);
        }
      }
    }

    expect(halfSeen).toEqual([]);
  });

  it('lo de una pantalla se va antes de que aparezca lo de la visita siguiente, salvo al volver sobre ella sin pasar por otra', () => {
    for (const screens of [layouts.lonely, layouts.pair, layouts.row, layouts.twoRows, layouts.crowd]) {
      for (const seed of [9, 10]) {
        const laps = firstLaps(courseOf(screens, seed), 60);
        const visits = laps.flatMap((lap) => lap.script.visits.map((visit, i) => ({ lap: lap.index, index: i, screen: visit.screen, span: lap.spans[i]! })));
        screens.forEach((_, screen) => {
          const onScreen = visits.filter((visit) => visit.screen === screen);
          onScreen.slice(1).forEach((next, k) => {
            const before = onScreen[k]!;
            const backToBack = before.lap === next.lap && next.index === before.index + 1;
            if (!backToBack) expect(before.span.vanish).toBeLessThanOrEqual(next.span.appear + 1e-9);
          });
        });
      }
    }
  });

  it('la bandera se muda a la meta siguiente al terminar el festejo, mientras aparece lo de la vuelta nueva', () => {
    const laps = firstLaps(courseOf(layouts.row, 4), 10);
    laps.slice(0, -1).forEach((lap, k) => {
      const next = laps[k + 1]!;
      const flagsAtTheChange = [lap.flag, next.flag].map((flag) => visibility(flag, next.start + FADE / 2));

      expect(visibility(lap.flag, next.start)).toBeCloseTo(1, 9);
      expect(visibility(lap.flag, next.start + FADE)).toBe(0);
      expect(visibility(next.spans[0]!, next.start)).toBeCloseTo(1, 9);
      expect(flagsAtTheChange[0]).toBeCloseTo(0.5);
      expect(flagsAtTheChange[1]).toBeCloseTo(0.5);
    });
  });

  it('una pantalla que se suma tarde ve lo mismo que una que estuvo desde el principio', () => {
    const fromTheStart = courseOf(layouts.twoRows, 21, true);
    const lateJoiner = courseOf(layouts.twoRows, 21, true);
    for (let time = 0; time < 400; time += 1 / 30) fromTheStart.lapsShownAt(time);
    const moments = [400, 401.3, 455.7];

    expect(moments.map((time) => lateJoiner.poseAt(time))).toEqual(moments.map((time) => fromTheStart.poseAt(time)));
    expect(lateJoiner.lapsShownAt(400)).toEqual(fromTheStart.lapsShownAt(400));
  });

  it('sumarse después de horas es rápido y no guarda las vueltas viejas', () => {
    const course = courseOf(layouts.crowd, 6);
    const startedAt = performance.now();
    const shown = course.lapsShownAt(8 * 3600);
    const elapsed = performance.now() - startedAt;

    expect(shown.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1500);
    expect(() => course.lap(0)).toThrow();
  });

  it('entre las vueltas a la vista está toda la que tiene algo a la vista', () => {
    const course = courseOf(layouts.twoRows, 2);
    for (let time = -1; time < 300; time += 0.7) {
      const shown = new Set(course.lapsShownAt(time).map((lap) => lap.index));
      const current = course.lapAt(Math.max(0, time)).index;
      const nearby = Array.from({ length: 30 }, (_, k) => current - 24 + k).filter((index) => index >= 0);
      const missing = nearby.map((index) => course.lap(index)).filter((lap) => {
        const visible = [...lap.spans, lap.flag].some((span) => visibility(span, time) > 0);
        return visible && !shown.has(lap.index);
      });

      expect(missing.map((lap) => lap.index)).toEqual([]);
    }
  });

  it('cuenta las monedas agarradas desde el principio, también después de descartar las vueltas viejas', () => {
    const course = courseOf(layouts.row, 4);
    const laps = firstLaps(course, 6);
    const takenBy = (time: number) =>
      laps.reduce((sum, lap) => sum + lap.script.coins.filter((coin) => lap.start + coin.time <= time).length, 0);
    const moments = [-1, 0, 3.3, laps[2]!.start + 1, laps[5]!.start + laps[5]!.script.period - 0.01];
    const fromTheStart = courseOf(layouts.row, 4);
    const lateMoment = 3600;
    for (let time = 0; time < lateMoment; time += 2) fromTheStart.lapsShownAt(time);
    const lateJoiner = courseOf(layouts.row, 4);
    lateJoiner.lapsShownAt(lateMoment);
    const countedLap = fromTheStart.lap(fromTheStart.lapAt(lateMoment).index);

    expect(moments.map((time) => course.coinsAt(time))).toEqual(moments.map((time) => takenBy(Math.max(0, time))));
    expect(laps.some((lap) => lap.script.coins.length > 0)).toBe(true);
    expect(() => fromTheStart.lap(0)).toThrow();
    expect(fromTheStart.coinsAt(lateMoment)).toBe(lateJoiner.coinsAt(lateMoment));
    expect(fromTheStart.coinsAt(lateMoment)).toBeGreaterThan(fromTheStart.coinsAt(countedLap.start));
    expect(fromTheStart.coinsAt(-5)).toBe(0);
  });

  it('los fundidos duran lo mismo al aparecer y al irse', () => {
    const shownFromTenToTwenty = { appear: 10, vanish: 20 };

    expect(visibility(shownFromTenToTwenty, 10 + FADE / 2)).toBeCloseTo(0.5);
    expect(visibility(shownFromTenToTwenty, 20 - FADE / 2)).toBeCloseTo(0.5);
    expect(visibility(shownFromTenToTwenty, 15)).toBe(1);
    expect(visibility(shownFromTenToTwenty, 9)).toBe(0);
  });
});
