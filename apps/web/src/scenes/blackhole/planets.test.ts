import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_WINDOWS } from '@vitral/shared/protocol';
import { CAPTURE, fly, launchOf, lookOf, MAX_LAUNCH, PALETTE, PATTERNS, PLANET_LIFE, PLANET_SIZE, planetSize, slopeAt, startFlight, STEP, TRAIL_EVERY, TRAIL_MARKS, type Planet, type Sky } from './planets';
import { FADE_TIME } from './index';
import { cameraFor, depthAt, DRAG_MIN, GROW, HOLD_FULL, lifetimeOf, settledDepth, stretchAt, TAP_MASS, tapWell, toSheet, toWall, type Dent } from './well';

const SCALE = 0.13;
const star: Dent = { center: { x: 0.5, y: 0.4 }, depth: 0.08, core: 0.04, reach: 0.4 };
const wide = { left: -2, right: 3, near: -2, far: 3 };
const skyWith = (dents: Dent[], deepest = 1): Sky => ({ dentsAt: () => dents, deepest, bounds: wide, pull: 0.8 * SCALE });
const planetAt = (start: Vec2, velocity: Vec2): Planet => ({ device: 3, born: 10, start, velocity, size: 0.5 });
const distanceTo = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y);

function circularSpeed(sky: Sky, at: Vec2): number {
  const slope = slopeAt(sky.dentsAt(0), at, sky.deepest);
  return Math.sqrt(distanceTo(at, star.center) * sky.pull * Math.hypot(slope.x, slope.y));
}

describe('pendiente de la malla', () => {
  it('es la derivada de la hondura que se dibuja, también donde se frena', () => {
    const near = { ...star, center: { x: 0.53, y: 0.41 } };
    const dents = [star, near];
    const spots = [{ x: 0.6, y: 0.45 }, { x: 0.51, y: 0.4 }, { x: 0.3, y: 0.2 }];
    const shallowSoNothingSettles = 10;
    const deepSoItSettles = 0.05;
    [shallowSoNothingSettles, deepSoItSettles].forEach((deepest) => {
      spots.forEach((spot) => {
        const drawn = (p: Vec2) => settledDepth(depthAt(dents, p), deepest);
        const h = 1e-6;
        const slope = slopeAt(dents, spot, deepest);

        expect(slope.depth).toBeCloseTo(drawn(spot), 12);
        expect(slope.x).toBeCloseTo((drawn({ x: spot.x + h, y: spot.y }) - drawn({ x: spot.x - h, y: spot.y })) / (2 * h), 5);
        expect(slope.y).toBeCloseTo((drawn({ x: spot.x, y: spot.y + h }) - drawn({ x: spot.x, y: spot.y - h })) / (2 * h), 5);
      });
    });
  });

  it('empuja hacia el fondo del pozo', () => {
    const rightOfCenter = slopeAt([star], { x: 0.55, y: 0.4 }, 1);
    const aboveCenter = slopeAt([star], { x: 0.5, y: 0.45 }, 1);

    expect(rightOfCenter.x).toBeLessThan(0);
    expect(aboveCenter.y).toBeLessThan(0);
  });
});

describe('vuelo de los planetas', () => {
  it('dos pantallas con los mismos datos llegan exactamente al mismo planeta', () => {
    const sky = skyWith([star]);
    const planet = planetAt({ x: 0.6, y: 0.4 }, { x: 0, y: 0.05 });
    const here = fly(planet, sky, startFlight(planet, sky), 70);
    const otherPlanet = structuredClone(planet);
    const otherSky = { ...structuredClone({ ...sky, dentsAt: undefined }), dentsAt: () => structuredClone([star]) };
    const there = fly(otherPlanet, otherSky, startFlight(otherPlanet, otherSky), 70);

    expect(here.step).toBe(Math.floor(60 / STEP));
    expect(Object.is(here.at.x, there.at.x) && Object.is(here.at.y, there.at.y)).toBe(true);
    expect(there).toEqual(here);
  });

  it('una pantalla que entra tarde y calcula de una vez llega al mismo lugar que la que fue de a pedazos', () => {
    const sky = skyWith([star]);
    const planet = planetAt({ x: 0.62, y: 0.38 }, { x: -0.01, y: 0.06 });
    const lateComer = fly(planet, sky, startFlight(planet, sky), 50.3);
    const frameByFrame = startFlight(planet, sky);
    for (let t = 10; t <= 50.3; t += 0.0171) fly(planet, sky, frameByFrame, t);
    fly(planet, sky, frameByFrame, 50.3);

    expect(frameByFrame).toEqual(lateComer);
  });

  it('avanza de a lo sumo los pasos que se le permiten por vez', () => {
    const sky = skyWith([star]);
    const planet = planetAt({ x: 0.6, y: 0.4 }, { x: 0, y: 0.05 });
    const flight = fly(planet, sky, startFlight(planet, sky), 40, 100);

    expect(flight.step).toBe(100);
  });

  it('con la velocidad justa queda dando vueltas al pozo un minuto entero', () => {
    const sky = skyWith([star]);
    const start = { x: 0.6, y: 0.4 };
    const planet = planetAt(start, { x: 0, y: circularSpeed(sky, start) });
    const radii: number[] = [];
    const flight = startFlight(planet, sky);
    for (let t = 10; t <= 70; t += 0.5) radii.push(distanceTo(fly(planet, sky, flight, t).at, star.center));

    expect(flight.end).toBeNull();
    expect(Math.min(...radii)).toBeGreaterThan(0.08);
    expect(Math.max(...radii)).toBeLessThan(0.12);
  });

  it('deja una marca de por dónde pasó cada tantos pasos, y guarda solo las últimas', () => {
    const sky = skyWith([star]);
    const orbiting: Planet = { device: 1, born: 0, start: { x: 0.6, y: 0.5 }, velocity: { x: 0, y: circularSpeed(sky, { x: 0.6, y: 0.5 }) }, size: 0.5 };
    const shortFlight = fly(orbiting, sky, startFlight(orbiting, sky), 3 * TRAIL_EVERY * STEP + STEP / 2);
    const longFlight = fly(orbiting, sky, startFlight(orbiting, sky), 2 * TRAIL_MARKS * TRAIL_EVERY * STEP);

    expect(shortFlight.trail.map((mark) => mark.step)).toEqual([0, TRAIL_EVERY, 2 * TRAIL_EVERY, 3 * TRAIL_EVERY]);
    expect(shortFlight.trail[0]).toMatchObject(orbiting.start);
    expect(shortFlight.trail.map((mark) => mark.depth)).toEqual(shortFlight.trail.map((mark) => slopeAt([star], mark, sky.deepest).depth));
    expect(longFlight.trail).toHaveLength(TRAIL_MARKS);
    expect(longFlight.trail.at(-1)!.step).toBe(longFlight.step - (longFlight.step % TRAIL_EVERY));
  });

  it('un planeta que va derecho al fondo del pozo se lo traga', () => {
    const sky = skyWith([star]);
    const planet = planetAt({ x: 0.6, y: 0.4 }, { x: -0.02, y: 0 });
    const flight = fly(planet, sky, startFlight(planet, sky), 40);

    expect(flight.end?.kind).toBe('swallowed');
    expect(distanceTo(flight.end!.at, star.center)).toBeLessThan(CAPTURE * star.core);
  });

  it('un planeta muy rápido escapa al salir de la malla', () => {
    const sky = { ...skyWith([star]), bounds: { left: 0, right: 1, near: 0, far: 1 } };
    const planet = planetAt({ x: 0.7, y: 0.4 }, { x: 0.6, y: 0 });
    const flight = fly(planet, sky, startFlight(planet, sky), 20);

    expect(flight.end?.kind).toBe('escaped');
    expect(flight.end!.at.x).toBeGreaterThan(1);
  });

  it('un planeta lejos de todo pozo se apaga al cumplir su vida', () => {
    const sky = skyWith([star]);
    const planet = planetAt({ x: -1, y: -1 }, { x: 0, y: 0 });
    const flight = fly(planet, sky, startFlight(planet, sky), 10 + PLANET_LIFE + 30);

    expect(flight.end?.kind).toBe('faded');
    expect(flight.end!.step * STEP).toBeCloseTo(PLANET_LIFE, 9);
  });

  it('la sala guarda el toque de un planeta mientras vuela y el de toda masa que lo pudo atraer, desde que nació', () => {
    expect(TAP_WINDOWS.get('blackhole')).toBeGreaterThanOrEqual(PLANET_LIFE + FADE_TIME + lifetimeOf(TAP_MASS.most) + GROW);
  });
});

describe('lanzamiento', () => {
  const screens = [
    [{ x: 0, y: 0.3 }, { x: 0.2, y: 0.3 }, { x: 0.2, y: 0.42 }, { x: 0, y: 0.42 }],
    [{ x: 0.3, y: 0.32 }, { x: 0.5, y: 0.32 }, { x: 0.5, y: 0.44 }, { x: 0.3, y: 0.44 }],
  ];
  const camera = cameraFor(screens);
  const pressedAt = { x: 0.1, y: 0.38 };
  const draggedTo = { x: 0.1 + 2 * DRAG_MIN * SCALE, y: 0.38 };
  const barelyMoved = { x: 0.1 + 0.5 * DRAG_MIN * SCALE, y: 0.38 };
  const tap = (to: Vec2, hold: number) => ({ device: 5, at: 30, gesture: { from: pressedAt, to, hold } });

  it('deslizar y mantener lanza un planeta desde donde se apoyó el dedo, hacia donde se soltó', () => {
    const planet = launchOf(tap(draggedTo, 1), SCALE, camera)!;
    const flatFrom = toSheet(camera, pressedAt, 0)!;

    expect(planet).toMatchObject({ device: 5, born: 30 });
    expect(planet.start.x).toBeCloseTo(flatFrom.x, 12);
    expect(planet.velocity.x).toBeGreaterThan(0);
    expect(Math.abs(planet.velocity.y)).toBeLessThan(1e-9);
  });

  it('sin deslizar no lanza nada: queda una masa quieta', () => {
    expect(launchOf(tap(barelyMoved, 1), SCALE, camera)).toBeNull();
    expect(tapWell(tap(barelyMoved, 1), SCALE, camera, SCALE)).not.toBeNull();
    expect(tapWell(tap(draggedTo, 1), SCALE, camera, SCALE)).toBeNull();
  });

  it('el planeta crece mientras se mantiene apretado, hasta un tope', () => {
    expect(planetSize(0)).toBe(PLANET_SIZE.least);
    expect(planetSize(HOLD_FULL / 2)).toBeGreaterThan(PLANET_SIZE.least);
    expect(planetSize(HOLD_FULL * 3)).toBe(PLANET_SIZE.most);
    expect(launchOf(tap(draggedTo, HOLD_FULL), SCALE, camera)!.size).toBe(PLANET_SIZE.most);
  });

  it('tirarlo hacia el horizonte lo lanza igual, sin pasar de la velocidad más alta', () => {
    const towardTheSky = { x: 0.1, y: -5 };
    const planet = launchOf(tap(towardTheSky, 1), SCALE, camera)!;
    const fastest = MAX_LAUNCH * SCALE * stretchAt(camera, pressedAt);

    expect(planet).not.toBeNull();
    expect(Math.sqrt(planet.velocity.x ** 2 + planet.velocity.y ** 2)).toBeLessThanOrEqual(fastest * (1 + 1e-12));
  });

  it('sale del punto de la malla lisa que se tocó', () => {
    const planet = launchOf(tap(draggedTo, 1), SCALE, camera)!;

    expect(planet.start).toEqual(toSheet(camera, pressedAt, 0));
  });

  it('sobre malla ya hundida sale del punto que se ve bajo el dedo, con la misma velocidad', () => {
    const evenlySunk = { depthAt: () => 0.05, most: 0.08 };
    const onFlatMesh = launchOf(tap(draggedTo, 1), SCALE, camera)!;
    const onSunkMesh = launchOf(tap(draggedTo, 1), SCALE, camera, evenlySunk)!;
    const startSeen = toWall(camera, onSunkMesh.start, 0.05);

    expect(Math.hypot(startSeen.x - pressedAt.x, startSeen.y - pressedAt.y)).toBeLessThan(1e-9);
    expect(onSunkMesh.start).not.toEqual(onFlatMesh.start);
    expect(onSunkMesh.velocity).toEqual(onFlatMesh.velocity);
  });
});

describe('aspecto de un planeta', () => {
  const touchedPoints = Array.from({ length: 60 }, (_, index) => ({ x: 0.05 + index * 0.0137, y: 0.3 + (index % 7) * 0.0171 }));

  it('sale de dónde se apoyó el dedo: el mismo punto da siempre el mismo planeta', () => {
    expect(lookOf({ x: 0.1, y: 0.37 })).toEqual(lookOf({ x: 0.1, y: 0.37 }));
  });

  it('puntos distintos dan planetas de todos los colores y dibujos', () => {
    const looks = touchedPoints.map(lookOf);

    expect(new Set(looks.map((look) => look.base)).size).toBe(PALETTE.length);
    expect(new Set(looks.map((look) => look.pattern))).toEqual(new Set(Array.from({ length: PATTERNS }, (_, index) => index + 1)));
    expect(looks.every((look) => look.tilt >= 0 && look.tilt < 1)).toBe(true);
  });
});
