import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import {
  bodyCenter,
  buildScript,
  critterAt,
  CRITTER_HEIGHT,
  lastLanding,
  platformEdge,
  poseAt,
  scriptSounds,
  ZIP_HEIGHT,
  type HopperScript,
  type ScriptOptions,
  type Segment,
} from './script';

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

function lapOf(screens: Vec2[][], route: number[], seed = 0, from: ScriptOptions['from'] = null): HopperScript {
  return buildScript({ screens, scale: 0.15, seed, route, from });
}

function largestVisibleStep(script: HopperScript, dt: number): number {
  let largest = 0;
  for (let t = 0; t <= script.period; t += dt) {
    const [now, next] = [poseAt(script, t), poseAt(script, t + dt)];
    if (now.scale === 0 || next.scale === 0) continue;
    largest = Math.max(largest, Math.hypot(next.position.x - now.position.x, next.position.y - now.position.y));
  }
  return largest;
}

function largestTurn(script: HopperScript, dt: number): number {
  let largest = 0;
  for (let t = 0; t <= script.period; t += dt) {
    const [now, next] = [poseAt(script, t), poseAt(script, t + dt)];
    if (now.scale === 0 || next.scale === 0) continue;
    const turn = next.tilt - now.tilt;
    largest = Math.max(largest, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))));
  }
  return largest;
}

function found<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('el recorrido no tiene lo que el test necesita');
  return value;
}

const jumps = (script: HopperScript) => script.segments.filter((s): s is Extract<Segment, { kind: 'jump' }> => s.kind === 'jump');
type Crossing = Extract<Segment, { kind: 'jump' | 'warp' | 'zip' }>;
const crossings = (script: HopperScript) =>
  script.segments.filter((s): s is Crossing => (s.kind === 'jump' || s.kind === 'warp' || s.kind === 'zip') && script.visits.some((visit) => visit.entry === s.to));
const crossingKind = (crossing: Crossing) => (crossing.kind === 'jump' ? crossing.style : crossing.kind === 'warp' ? 'portal' : 'zip');

describe('guion del Saltarín', () => {
  const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29)];

  it('recorre las pantallas en el orden de la vuelta y aterriza en la punta más cercana de cada piso', () => {
    const forward = lapOf(row, [0, 1, 2]);
    const backward = lapOf(row, [2, 1, 0]);

    forward.visits.slice(1).forEach((visit) => expect(visit.exit.x).toBeGreaterThan(visit.entry.x));
    backward.visits.slice(1).forEach((visit) => expect(visit.exit.x).toBeLessThan(visit.entry.x));
    expect(forward.visits.map((visit) => visit.screen)).toEqual([0, 1, 2]);
    expect(crossings(forward).map((crossing) => crossing.to)).toEqual([forward.visits[1]!.entry, forward.visits[2]!.entry]);
  });

  it('arranca donde se le indica, festeja al final y se mueve sin teletransportarse mientras se lo ve', () => {
    const previousGoal = { x: 0.42, y: 0.4 };
    for (const seed of [1, 2, 3]) {
      const fromStart = lapOf(row, [0, 1, 2, 1], seed);
      const fromGoal = lapOf(row, [1, 0, 1, 2], seed, previousGoal);

      expect(poseAt(fromGoal, 0).position).toEqual(previousGoal);
      expect(poseAt(fromGoal, fromGoal.period).action).toBe('cheer');
      expect(largestVisibleStep(fromStart, 1 / 120)).toBeLessThan(0.03);
      expect(largestVisibleStep(fromGoal, 1 / 120)).toBeLessThan(0.03);
    }
  });

  it('cruza los huecos grandes con resorte, cañón o portal y deja la meta en la segunda mitad del último piso', () => {
    const farApart = lapOf([screenAt(0, 0.3), screenAt(0.9, 0.3)], [0, 1]);
    const kinds = crossings(farApart).map(crossingKind);

    kinds.forEach((kind) => expect(['spring', 'cannon', 'portal']).toContain(kind));
    expect(farApart.springs).toHaveLength(kinds.filter((kind) => kind === 'spring').length);
    expect(farApart.cannons).toHaveLength(kinds.filter((kind) => kind === 'cannon').length);
    expect(farApart.portals).toHaveLength(kinds.filter((kind) => kind === 'portal').length);
    const { entry, exit } = farApart.visits[1]!;
    const goal = farApart.goal.at;
    const along = Math.hypot(goal.x - entry.x, goal.y - entry.y) + Math.hypot(exit.x - goal.x, exit.y - goal.y);
    expect(along).toBeCloseTo(Math.hypot(exit.x - entry.x, exit.y - entry.y));
    expect(Math.hypot(exit.x - goal.x, exit.y - goal.y)).toBeLessThan(Math.hypot(goal.x - entry.x, goal.y - entry.y));
  });

  it('con una sola pantalla vuelve a la otra punta del mismo piso con resorte, cañón o portal', () => {
    const lonely = lapOf([screenAt(0, 0.3)], [0, 0]);
    const [start, goalVisit] = lonely.visits;

    expect(crossings(lonely).map(crossingKind).every((kind) => ['spring', 'cannon', 'portal'].includes(kind))).toBe(true);
    expect(goalVisit!.entry).toEqual(start!.entry);
    expect(goalVisit!.exit).toEqual(start!.exit);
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
    const rampInTheMiddle = lapOf([screenAt(0, 0.3), rotated(screenAt(0.3, 0.3), 0.4), screenAt(0.6, 0.3)], [0, 1, 2]);
    const rampAtTheGoal = lapOf([screenAt(0, 0.3), rotated(screenAt(0.3, 0.3), 0.4)], [0, 1]);
    const lonelyRamp = lapOf([rotated(screenAt(0, 0.3), -0.4)], [0, 0]);

    expect(largestTurn(rampInTheMiddle, 1 / 120)).toBeLessThan(0.08);
    expect(largestTurn(rampAtTheGoal, 1 / 120)).toBeLessThan(0.08);
    expect(largestTurn(lonelyRamp, 1 / 120)).toBeLessThan(0.08);
  });

  it('entre rampas lejanas no se endereza de golpe al pasar por portales y tirolesas', () => {
    const rampsFarApart = [rotated(screenAt(0, 0.3), 0.35), rotated(screenAt(0.9, 0.3), -0.35), rotated(screenAt(1.2, 0.5), 0.3)];
    const scripts = [0, 1, 2, 3, 4, 5].map((seed) => lapOf(rampsFarApart, [0, 1, 2, 0], seed));
    const ridden = new Set(scripts.flatMap((script) => script.segments.map((segment) => segment.kind)));

    expect(ridden).toContain('warp');
    expect(ridden).toContain('zip');
    for (const script of scripts) expect(largestTurn(script, 1 / 240)).toBeLessThan(0.05);
  });

  it('la polvareda sale del último aterrizaje y no de antes del último salto', () => {
    const script = lapOf(row, [0, 1, 2]);
    const landing = found(script.segments.find((segment) => segment.kind === 'land'));
    const nextJump = found(script.segments.find((segment) => segment.kind === 'jump' && segment.start > landing.start));

    expect(lastLanding(script, landing.start + 0.1)).toEqual({ at: landing.at, since: expect.closeTo(0.1) });
    expect(lastLanding(script, nextJump.start + 0.01)).toBeNull();
  });

  const varied = [screenAt(0, 0.3), screenAt(0.55, 0.15), screenAt(0.8, 0.45), screenAt(1.3, 0.3)];
  const scriptsOf = (screens: Vec2[][], route = screens.map((_, i) => i)) => [1, 2, 3, 4, 5, 6].map((seed) => lapOf(screens, route, seed));

  it('con la misma semilla arma el mismo recorrido y con otras cambia la forma de cruzar', () => {
    const sameSeed = [lapOf(varied, [0, 1, 2, 3], 7), lapOf(varied, [0, 1, 2, 3], 7)];
    const crossingsBySeed = scriptsOf(varied).map((script) => crossings(script).map(crossingKind).join());

    expect(sameSeed[0]).toEqual(sameSeed[1]);
    expect(new Set(crossingsBySeed).size).toBeGreaterThan(1);
    expect(new Set(crossingsBySeed.flatMap((sequence) => sequence.split(',')))).toEqual(new Set(['spring', 'cannon', 'portal', 'zip']));
  });

  it('el cañón apunta hacia donde sale el tiro, y el tiro sale de la boca', () => {
    const withCannons = scriptsOf(varied).filter((script) => script.cannons.length > 0);

    expect(withCannons.length).toBeGreaterThan(0);
    for (const script of withCannons) {
      script.cannons.forEach((cannon) => {
        const shot = found(jumps(script).find((jump) => jump.style === 'cannon' && jump.start === cannon.fire));
        const launch = poseAt(script, shot.start + 0.01).position;

        expect(shot.from).toEqual(cannon.mouth);
        expect(Math.atan2(launch.y - cannon.mouth.y, launch.x - cannon.mouth.x)).toBeCloseTo(cannon.angle, 1);
      });
    }
  });

  it('en un portal se achica, no se ve y aparece del otro lado sin cruzar el hueco', () => {
    const script = found(scriptsOf(varied).find((candidate) => candidate.portals.length > 0));
    const portal = script.portals[0]!;
    const warp = found(script.segments.find((segment) => segment.kind === 'warp'));

    expect(poseAt(script, portal.enter + 0.1).position).toEqual(portal.from);
    expect(poseAt(script, portal.enter + 0.1).scale).toBeLessThan(1);
    expect(poseAt(script, warp.start + warp.duration * 0.48).scale).toBe(0);
    expect(poseAt(script, portal.exit + 0.1).position).toEqual(portal.to);
    expect(poseAt(script, warp.start + warp.duration).scale).toBeCloseTo(1);
  });

  it('baja por la tirolesa colgado del cable', () => {
    const script = found(scriptsOf(varied).find((candidate) => candidate.ziplines.length > 0));
    const ride = found(script.segments.find((segment) => segment.kind === 'zip'));
    const { from: highEnd, to: lowEnd } = script.ziplines[0]!;

    expect(lowEnd.y).toBeGreaterThan(highEnd.y);
    for (const fraction of [0.1, 0.5, 0.9]) {
      const pose = poseAt(script, ride.start + ride.duration * fraction);
      const hands = { x: pose.position.x, y: pose.position.y - ZIP_HEIGHT * script.size };
      const offCable = ((lowEnd.x - highEnd.x) * (hands.y - highEnd.y) - (lowEnd.y - highEnd.y) * (hands.x - highEnd.x)) / Math.hypot(lowEnd.x - highEnd.x, lowEnd.y - highEnd.y);

      expect(pose.action).toBe('hang');
      expect(Math.abs(offCable)).toBeLessThan(1e-9);
    }
  });

  it('salta los pinches por encima y le cae justo encima al bicho, que no se da vuelta al aplastarse', () => {
    for (const script of [...scriptsOf(row), ...scriptsOf(row, [2, 1, 0])]) {
      script.spikes.forEach((spike) => {
        const { arrive, leave } = script.visits[spike.visit]!;
        const hurdle = found(jumps(script).find((jump) => jump.style === 'hurdle' && jump.start >= arrive && jump.start < leave));
        const overSpikes = poseAt(script, hurdle.start + hurdle.duration / 2).position;

        expect(spike.at.y - overSpikes.y).toBeGreaterThan(0.4 * script.size);
      });
      script.critters.forEach((critter, i) => {
        const critterWhenStomped = critterAt(script, critter.time, i);
        const feet = poseAt(script, critter.time).position;

        expect(critterWhenStomped.position).toEqual(critter.stomp);
        expect(critterAt(script, critter.time + 1e-4, i).facing).toBe(critterAt(script, critter.time - 1e-4, i).facing);
        expect(feet.x).toBeCloseTo(critter.stomp.x);
        expect(critter.stomp.y - feet.y).toBeCloseTo(CRITTER_HEIGHT * script.size);
        expect(critterAt(script, critter.time + 1, i).opacity).toBe(0);
      });
    }
  });

  it('pasa por cada moneda justo cuando la agarra, y las monedas quedan dentro de alguna pantalla', () => {
    for (const script of scriptsOf(varied)) {
      expect(script.coins.length).toBeGreaterThan(0);
      script.coins.forEach((coin) => {
        const body = bodyCenter(poseAt(script, coin.time), script.size);
        const onSomeScreen = varied.some((quad) => coin.at.x >= quad[0]!.x && coin.at.x <= quad[1]!.x && coin.at.y >= quad[0]!.y && coin.at.y <= quad[2]!.y);

        expect(Math.hypot(body.x - coin.at.x, body.y - coin.at.y)).toBeLessThan(0.1 * script.size);
        expect(onSomeScreen).toBe(true);
      });
    }
  });
});

describe('sonidos del Saltarín', () => {
  const row = [screenAt(0.05, 0.4), screenAt(0.35, 0.42), screenAt(0.65, 0.4)];
  const scripts = [1, 2, 3, 4].map((seed) => lapOf(row, [0, 1, 2, 0, 1], seed));

  it('suena cada salto según su tipo, cada aterrizaje, portal, tirolesa, moneda y el festejo en la meta', () => {
    const jumpSounds = { hop: 'hop', hurdle: 'hop', bounce: 'hop', long: 'longJump', spring: 'spring', cannon: 'cannon' } as const;
    for (const script of scripts) {
      const heard = scriptSounds(script).map((sound) => sound.kind);
      const count = (kind: string) => heard.filter((heardKind) => heardKind === kind).length;
      const lands = script.segments.filter((segment) => segment.kind === 'land');
      const expectedJumpSounds = jumps(script).map((jump) => jumpSounds[jump.style]);

      expect(heard.filter((kind) => Object.values(jumpSounds).includes(kind as never)).sort()).toEqual([...expectedJumpSounds].sort());
      expect(count('land') + count('stomp')).toBe(lands.length);
      expect(count('stomp')).toBe(script.critters.length);
      expect(count('portal')).toBe(script.portals.length * 2);
      expect(count('zip')).toBe(script.ziplines.length);
      expect(count('coin')).toBe(script.coins.length);
      expect(count('goal')).toBe(1);
    }
  });

  it('ubica cada sonido donde está el personaje en ese momento', () => {
    for (const script of scripts) {
      for (const sound of scriptSounds(script)) {
        const pose = poseAt(script, sound.time + 1e-6);
        const heardFrom = sound.kind === 'coin' ? bodyCenter(pose, script.size) : pose.position;
        expect(Math.hypot(heardFrom.x - sound.at.x, heardFrom.y - sound.at.y)).toBeLessThan(script.size * 0.35);
      }
    }
  });
});
