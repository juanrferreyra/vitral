import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { buildScript, lastLanding, platformEdge, poseAt, scriptSounds, type HopperScript, type Segment } from './script';

function screenAt(x: number, y: number, width = 0.2, height = 0.12): Vec2[] {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

function rotated(quad: Vec2[], angle: number): Vec2[] {
  const c = { x: quad.reduce((s, p) => s + p.x, 0) / 4, y: quad.reduce((s, p) => s + p.y, 0) / 4 };
  return quad.map((p) => ({
    x: c.x + (p.x - c.x) * Math.cos(angle) - (p.y - c.y) * Math.sin(angle),
    y: c.y + (p.x - c.x) * Math.sin(angle) + (p.y - c.y) * Math.cos(angle),
  }));
}

function largestStep(script: HopperScript, dt: number): number {
  let largest = 0;
  for (let t = 0; t <= script.period * 2; t += dt) {
    const a = poseAt(script, t).position;
    const b = poseAt(script, t + dt).position;
    largest = Math.max(largest, Math.hypot(b.x - a.x, b.y - a.y));
  }
  return largest;
}

function largestTurn(script: HopperScript, dt: number): number {
  let largest = 0;
  for (let t = 0; t <= script.period * 2; t += dt) {
    const turn = poseAt(script, t + dt).tilt - poseAt(script, t).tilt;
    largest = Math.max(largest, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))));
  }
  return largest;
}

const jumps = (script: HopperScript) => script.segments.filter((s): s is Extract<Segment, { kind: 'jump' }> => s.kind === 'jump');

describe('guion del Saltarín', () => {
  const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29)];

  it('recorre las pantallas de una fila de izquierda a derecha y aterriza en el piso siguiente', () => {
    const script = buildScript({ screens: row, closed: false, scale: 0.15 });

    script.platforms.forEach((platform) => expect(platform.exit.x).toBeGreaterThan(platform.entry.x));
    jumps(script)
      .slice(0, 2)
      .forEach((jump, i) => expect(jump.to).toEqual(script.platforms[i + 1]!.entry));
  });

  it('se mueve sin teletransportarse, también al reiniciar la vuelta', () => {
    const openRow = buildScript({ screens: row, closed: false, scale: 0.15 });
    const ring = buildScript({ screens: [...row, screenAt(0.3, 0.6)], closed: true, scale: 0.15 });

    expect(largestStep(openRow, 1 / 120)).toBeLessThan(0.03);
    expect(largestStep(ring, 1 / 120)).toBeLessThan(0.03);
  });

  it('usa un resorte para los huecos grandes y para volver al principio, con la meta sobre el último piso', () => {
    const farApart = buildScript({ screens: [screenAt(0, 0.3), screenAt(0.9, 0.3)], closed: false, scale: 0.15 });

    expect(jumps(farApart).map((j) => j.style)).toEqual(['spring', 'spring']);
    expect(farApart.springs).toHaveLength(2);
    const { entry, exit } = farApart.platforms[1]!;
    const goal = farApart.goal!;
    const along = Math.hypot(goal.x - entry.x, goal.y - entry.y) + Math.hypot(exit.x - goal.x, exit.y - goal.y);
    expect(along).toBeCloseTo(Math.hypot(exit.x - entry.x, exit.y - entry.y));
    expect(Math.hypot(exit.x - goal.x, exit.y - goal.y)).toBeLessThan(Math.hypot(goal.x - entry.x, goal.y - entry.y));
  });

  it('en un recorrido cerrado no hay meta y el último salto vuelve al primer piso', () => {
    const ring = buildScript({ screens: [...row, screenAt(0.3, 0.6)], closed: true, scale: 0.15 });

    expect(ring.goal).toBeNull();
    expect(jumps(ring).at(-1)!.to).toEqual(ring.platforms[0]!.entry);
  });

  it('el piso de una pantalla rotada queda en rampa y siempre del lado de abajo', () => {
    const tilted = rotated(screenAt(0, 0), 0.3);
    const upsideDown = rotated(screenAt(0, 0), Math.PI);
    const center = { x: 0.1, y: 0.06 };

    const [one, other] = platformEdge(tilted);
    const lineAngle = Math.atan((other.y - one.y) / (other.x - one.x));

    expect(lineAngle).toBeCloseTo(0.3);
    [...platformEdge(tilted), ...platformEdge(upsideDown)].forEach((p) => expect(p.y).toBeGreaterThan(center.y));
  });

  it('en las rampas el cuerpo se inclina y se endereza de a poco', () => {
    const rampInTheMiddle = buildScript({ screens: [screenAt(0, 0.3), rotated(screenAt(0.3, 0.3), 0.4), screenAt(0.6, 0.3)], closed: false, scale: 0.15 });
    const rampAtTheGoal = buildScript({ screens: [screenAt(0, 0.3), rotated(screenAt(0.3, 0.3), 0.4)], closed: false, scale: 0.15 });
    const lonelyRamp = buildScript({ screens: [rotated(screenAt(0, 0.3), -0.4)], closed: false, scale: 0.15 });

    expect(largestTurn(rampInTheMiddle, 1 / 120)).toBeLessThan(0.08);
    expect(largestTurn(rampAtTheGoal, 1 / 120)).toBeLessThan(0.08);
    expect(largestTurn(lonelyRamp, 1 / 120)).toBeLessThan(0.08);
  });

  it('la polvareda del último aterrizaje sigue cuando la vuelta vuelve a empezar', () => {
    const ring = buildScript({ screens: [...row, screenAt(0.3, 0.6)], closed: true, scale: 0.15 });

    const beforeWrap = lastLanding(ring, ring.period - 0.01)!;
    const afterWrap = lastLanding(ring, ring.period + 0.01)!;

    expect(afterWrap.at).toEqual(beforeWrap.at);
    expect(afterWrap.since).toBeCloseTo(beforeWrap.since + 0.02);
  });
});

describe('sonidos del Saltarín', () => {
  const row = [screenAt(0.05, 0.4), screenAt(0.35, 0.42), screenAt(0.65, 0.4)];

  it('suena cada salto según su tipo, cada aterrizaje y el festejo en la meta', () => {
    const script = buildScript({ screens: row, closed: false, scale: 0.15 });
    const sounds = scriptSounds(script);
    const jumps = script.segments.filter((segment) => segment.kind === 'jump');
    const expectedJumpSounds = jumps.map((jump) => ({ hop: 'hop', long: 'longJump', spring: 'spring' })[jump.style]);

    expect(sounds.filter((sound) => sound.kind !== 'land' && sound.kind !== 'goal').map((sound) => sound.kind)).toEqual(expectedJumpSounds);
    expect(sounds.filter((sound) => sound.kind === 'land')).toHaveLength(jumps.length);
    expect(sounds.filter((sound) => sound.kind === 'goal')).toHaveLength(1);
    expect(expectedJumpSounds).toContain('spring');
  });

  it('ubica cada sonido donde está el personaje en ese momento', () => {
    const script = buildScript({ screens: row, closed: false, scale: 0.15 });
    for (const sound of scriptSounds(script)) {
      const feet = poseAt(script, sound.time + 1e-6).position;
      expect(Math.hypot(feet.x - sound.at.x, feet.y - sound.at.y)).toBeLessThan(script.size * 0.35);
    }
  });

  it('no tiene meta ni festejo en un camino cerrado', () => {
    const ring = [screenAt(0.1, 0.1), screenAt(0.5, 0.1), screenAt(0.5, 0.5), screenAt(0.1, 0.5)];
    const script = buildScript({ screens: ring, closed: true, scale: 0.15 });

    expect(scriptSounds(script).some((sound) => sound.kind === 'goal')).toBe(false);
  });
});
