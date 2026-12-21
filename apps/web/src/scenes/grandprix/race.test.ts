import { describe, expect, it } from 'vitest';
import { analyzeLayout, type Vec2 } from '@vitral/shared/geometry';
import { buildRace, carAt, CARS, leaderLaps, raceTime, type Race } from './race';
import { trackAt } from './track';

const SCALE = 0.15;
/** Resultado de una carrera fija: si cambia, cambió la simulación o el circuito (a propósito o no). */
const GOLDEN = { podium: [1, 4, 3, 2, 0], period: 34.31666666666666, checksum: 88882.25829584026 };

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.12, y },
    { x: x + 0.12, y: y + 0.19 },
    { x, y: y + 0.19 },
  ];
}

const layouts = {
  single: [screenAt(0.4, 0.3)],
  pair: [screenAt(0.2, 0.3), screenAt(0.45, 0.3)],
  row: [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.28), screenAt(0.9, 0.3)],
  ring: [screenAt(0.2, 0.1), screenAt(0.6, 0.1), screenAt(0.8, 0.35), screenAt(0.6, 0.6), screenAt(0.2, 0.6), screenAt(0, 0.35)],
  zigzag: [screenAt(0, 0.3), screenAt(0.2, 0.55), screenAt(0.4, 0.3), screenAt(0.6, 0.55), screenAt(0.8, 0.3)],
};

function raceFor(screens: Vec2[][], seed: number): Race {
  const race = buildRace(analyzeLayout(screens).path, SCALE, seed);
  if (!race) throw new Error('sin circuito');
  return race;
}

function alongTrack(race: Race, a: number, b: number): number {
  const raw = a - b;
  return Math.abs(raw - race.track.length * Math.round(raw / race.track.length));
}

function rankingsAfter(race: Race, from: number): string[] {
  const result: string[] = [];
  for (let i = Math.ceil(from * 60); i < race.s[0]!.length; i += 6) {
    result.push(Array.from({ length: CARS }, (_, car) => car).sort((a, b) => race.s[b]![i]! - race.s[a]![i]!).join());
  }
  return result;
}

function checksum(race: Race): number {
  return race.s.reduce((total, distances) => total + distances.reduce((sum, s, i) => sum + s * ((i % 7) + 1), 0), 0);
}

describe('Gran Premio', () => {
  it('reproduces a known race exactly', () => {
    const race = raceFor(layouts.row, 42);
    expect(race.podium).toEqual(GOLDEN.podium);
    expect(race.period).toBe(GOLDEN.period);
    expect(checksum(race)).toBe(GOLDEN.checksum);
  });

  it('never puts two cars on top of each other', () => {
    for (const [name, screens] of Object.entries(layouts)) {
      const race = raceFor(screens, name.length);
      for (let i = 0; i < race.s[0]!.length; i++) {
        for (let a = 0; a < CARS; a++) {
          for (let b = a + 1; b < CARS; b++) {
            const sideBySide = Math.abs(race.lateral[a]![i]! - race.lateral[b]![i]!) < race.carWidth;
            if (sideBySide) expect(alongTrack(race, race.s[a]![i]!, race.s[b]![i]!)).toBeGreaterThan(race.carLength * 0.99);
          }
        }
      }
    }
  });

  it('keeps every car inside the road and moving forward', () => {
    for (const screens of Object.values(layouts)) {
      for (const seed of [3, 8]) {
        const race = raceFor(screens, seed);
        for (let car = 0; car < CARS; car++) {
          for (let i = 1; i < race.s[car]!.length; i++) {
            expect(race.s[car]![i]!).toBeGreaterThanOrEqual(race.s[car]![i - 1]!);
            expect(Math.abs(race.lateral[car]![i]!) + race.carWidth / 2).toBeLessThan(race.track.halfWidth);
          }
        }
      }
    }
  });

  it('crowns the first car to complete the laps and then starts over', () => {
    const race = raceFor(layouts.ring, 11);
    const winner = race.podium[0]!;
    const winnerTime = race.finish[winner]!;
    expect(winnerTime).toBeLessThan(race.period);
    expect(carAt(race, winner, winnerTime).lap).toBe(race.laps);
    expect(leaderLaps(race, winnerTime - 0.1)).toBe(race.laps - 1);
    expect(leaderLaps(race, winnerTime)).toBe(race.laps);
    expect(raceTime(race, race.period + 1.5)).toBeCloseTo(1.5);
  });

  it('changes positions after the start', () => {
    for (const [name, screens] of Object.entries(layouts)) {
      const race = raceFor(screens, 5);
      const order = rankingsAfter(race, race.lightsOut + 6);
      const changes = order.slice(1).filter((now, i) => now !== order[i]).length;
      expect(changes, name).toBeGreaterThan(0);
    }
  });

  it('runs a row out and back through every screen with the start on the first one', () => {
    const layout = analyzeLayout(layouts.row);
    const race = raceFor(layouts.row, 5);
    const centers = layout.path.points.slice(1, -1);
    for (const center of centers) {
      let nearest = Infinity;
      for (let i = 0; i < race.track.count; i++) nearest = Math.min(nearest, Math.hypot(race.track.x[i]! - center.x, race.track.y[i]! - center.y));
      expect(nearest).toBeLessThan(SCALE * 0.25);
    }
    const startLine = trackAt(race.track, race.startS);
    expect(Math.hypot(startLine.x - centers[0]!.x, startLine.y - centers[0]!.y)).toBeLessThan(SCALE * 0.6);
  });

  it('keeps the road from folding or touching itself on tight turns', () => {
    const race = raceFor(layouts.zigzag, 1);
    const { track } = race;
    expect(Math.max(...track.curvature)).toBeLessThan(1 / track.halfWidth);
    const roadWithKerbs = track.halfWidth + track.kerbWidth;
    for (let i = 0; i < track.count; i += 4) {
      for (let j = 0; j < track.count; j += 2) {
        const apart = Math.abs(i - j);
        if (Math.min(apart, track.count - apart) < track.count / 8) continue;
        expect(Math.hypot(track.x[i]! - track.x[j]!, track.y[i]! - track.y[j]!)).toBeGreaterThan(2 * roadWithKerbs);
      }
    }
  });

  it('points the cars along the track while they wait on the grid', () => {
    const race = raceFor(layouts.row, 2);
    for (let car = 0; car < CARS; car++) {
      const pose = carAt(race, car, 0.2);
      const s = race.s[car]![0]!;
      const here = trackAt(race.track, s);
      const ahead = trackAt(race.track, s + race.carLength);
      const trackHeading = Math.atan2(ahead.y - here.y, ahead.x - here.x);
      const turn = pose.heading - trackHeading;
      expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))).toBeLessThan(0.2);
    }
  });

  it('gives up on screens stacked on the same spot', () => {
    const sameSpot = [screenAt(0.3, 0.3), screenAt(0.3, 0.3)];
    expect(buildRace(analyzeLayout(sameSpot).path, SCALE, 1)).toBeNull();
  });
});
