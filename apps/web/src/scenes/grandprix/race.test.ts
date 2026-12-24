import { describe, expect, it } from 'vitest';
import { analyzeLayout, type Vec2 } from '@vitral/shared/geometry';
import { BOOST_SECONDS, RUNOFF, buildRace, carAt, CARS, fastestLapAt, leaderLaps, MAX_BOOSTS, plausibleBoosts, raceTime, standings, type Race } from './race';
import { trackAt } from './track';

const SCALE = 0.15;
/** Resultado de una carrera fija: si cambia, cambió la simulación o el circuito (a propósito o no). */
const GOLDEN = { podium: [0, 3, 4, 2, 1], period: 42.516666666666666, checksum: 113011.25567601525 };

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

/** Si dos muestras del circuito son las dos manos que se cruzan en el puente del 8, donde sí pueden tocarse. */
function crossingOnBridge(track: Race['track'], i: number, j: number): boolean {
  if (!track.bridge) return false;
  const zone = 6 * track.halfWidth;
  const near = (sample: number, at: number) => {
    const raw = sample * track.step - at;
    return Math.abs(raw - track.length * Math.round(raw / track.length)) <= zone;
  };
  const { under, over } = track.bridge;
  return (near(i, under) && near(j, over)) || (near(i, over) && near(j, under));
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

  it('ningún auto retrocede, y solo sale del asfalto el que se fue largo o hizo un trompo, nunca más allá de las defensas', () => {
    const broken: string[] = [];
    for (const [name, screens] of Object.entries(layouts)) {
      for (const seed of [3, 8]) {
        const race = raceFor(screens, seed);
        const barrier = race.track.halfWidth + race.track.kerbWidth + RUNOFF * SCALE;
        for (let car = 0; car < CARS; car++) {
          const mistakes = race.incidents.filter((incident) => incident.car === car);
          const spins = mistakes.filter((incident) => incident.kind === 'spin');
          const during = (incidents: typeof mistakes, time: number) => incidents.some((incident) => time >= incident.start && time < incident.end + 3);
          for (let i = 1; i < race.s[car]!.length; i++) {
            const time = i / 60;
            const reach = Math.abs(race.lateral[car]![i]!) + race.carWidth / 2;
            const where = `${name} ${seed}, auto ${car}, ${time.toFixed(2)} s`;
            if (race.s[car]![i]! < race.s[car]![i - 1]!) broken.push(`retrocede: ${where}`);
            if (Math.abs(race.lateral[car]![i]!) > barrier + 1e-12) broken.push(`pasa las defensas: ${where}`);
            if (reach >= race.track.halfWidth + race.track.kerbWidth + race.carWidth && !during(spins, time)) broken.push(`afuera sin trompo: ${where}`);
            if (reach > race.track.halfWidth && !during(mistakes, time)) broken.push(`fuera del asfalto sin error: ${where}`);
          }
        }
      }
    }

    expect(broken.slice(0, 5)).toEqual([]);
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

  it('changes positions after the start in almost every race', () => {
    for (const [name, screens] of Object.entries(layouts)) {
      const racesWithChanges = [1, 2, 3, 4, 5].filter((seed) => {
        const race = raceFor(screens, seed);
        const order = rankingsAfter(race, race.lightsOut + 6);
        return order.slice(1).some((now, i) => now !== order[i]);
      }).length;
      expect(racesWithChanges, name).toBeGreaterThanOrEqual(4);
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
        if (Math.min(apart, track.count - apart) < track.count / 8 || crossingOnBridge(track, i, j)) continue;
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

  it('pone chicanas en las rectas largas y la pista nunca se acerca a otro tramo', () => {
    const withChicanes = Object.values(layouts).map((screens) => raceFor(screens, 1).track).filter((track) => track.chicanes.length > 0);

    expect(raceFor(layouts.row, 1).track.chicanes.length).toBeGreaterThan(0);
    for (const track of withChicanes) {
      const nearby = Math.ceil((4 * track.halfWidth) / track.step);
      for (let i = 0; i < track.count; i += 4) {
        for (let j = 0; j < track.count; j += 2) {
          const apart = Math.abs(i - j);
          if (Math.min(apart, track.count - apart) <= nearby || crossingOnBridge(track, i, j)) continue;
          const gap = Math.hypot(track.x[i]! - track.x[j]!, track.y[i]! - track.y[j]!);
          expect(gap).toBeGreaterThan(2 * (track.halfWidth + track.kerbWidth));
        }
      }
    }
  });

  it('cruza las pantallas en fila con un 8 que se pasa a fondo y en la segunda mitad las curvas giran para el otro lado', () => {
    const { track } = raceFor(layouts.row, 1);
    const headingAt = (i: number) => Math.atan2(track.y[(i + 1) % track.count]! - track.y[i]!, track.x[(i + 1) % track.count]! - track.x[i]!);
    let totalTurn = 0;
    for (let i = 0; i < track.count; i++) {
      const turn = headingAt((i + 1) % track.count) - headingAt(i);
      totalTurn += Math.atan2(Math.sin(turn), Math.cos(turn));
    }

    const nearCrossing = Array.from(track.curvature).filter((_, i) => {
      const raw = i * track.step - track.bridge!.over;
      return Math.abs(raw - track.length * Math.round(raw / track.length)) < SCALE;
    });

    expect(track.bridge).not.toBeNull();
    expect(Math.abs(totalTurn)).toBeLessThan(0.5);
    expect(Math.max(...nearCrossing)).toBeLessThan(1.05 / SCALE);
    expect(raceFor(layouts.ring, 1).track.bridge).toBeNull();
  });

  describe('turbos', () => {
    const path = analyzeLayout(layouts.row).path;
    const plain = buildRace(path, SCALE, 1, { until: 60 })!;
    const tapTime = plain.lightsOut + 6;
    const boostedCar = plain.podium.at(-1)!;
    const boosted = buildRace(path, SCALE, 1, { until: 60, taps: [{ car: boostedCar, time: tapTime }] })!;
    const dt = 1 / 60;
    const boostSteps = Math.round(BOOST_SECONDS / dt);
    const step = Math.ceil(tapTime / dt);

    it('no cambia nada antes de que haga efecto, así ninguna pantalla salta', () => {
      for (let car = 0; car < CARS; car++) {
        expect(boosted.s[car]!.slice(0, step)).toEqual(plain.s[car]!.slice(0, step));
      }
    });

    it('en promedio adelanta al auto que lo pidió mientras dura, aunque a veces lo haga equivocarse', () => {
      const gains = [1, 2, 3, 4].flatMap((seed) => {
        const base = buildRace(path, SCALE, seed, { until: 60 })!;
        return Array.from({ length: CARS }, (_, car) => {
          const asked = base.lightsOut + 4 + car * 3;
          const withBoost = buildRace(path, SCALE, seed, { until: 60, taps: [{ car, time: asked }] })!;
          const from = Math.ceil(asked / dt);
          const to = from + boostSteps;
          const travelled = (race: Race) => race.s[car]![to]! - race.s[car]![from]!;
          return travelled(withBoost) / travelled(base) - 1;
        });
      });
      const meanGain = gains.reduce((sum, gain) => sum + gain, 0) / gains.length;

      expect(meanGain).toBeGreaterThan(0.04);
    });

    it('empieza en el primer paso de la simulación que llega a la hora pedida', () => {
      expect(boosted.boosts).toEqual([{ car: boostedCar, start: step * dt, end: step * dt + BOOST_SECONDS }]);
    });

    it('sabe sin simular qué pedidos se atienden, también justo antes de la largada o al terminar otro turbo', () => {
      const lightsOut = plain.lightsOut;
      const firstStep = Math.ceil(lightsOut / dt);
      const atStep = (k: number) => (firstStep + k) * dt;
      const edgeCases = [
        { times: [atStep(-0.5), atStep(200.5)], accepted: 2 },
        { times: [atStep(-1.5), atStep(200.5)], accepted: 1 },
        { times: [atStep(10.5), atStep(11 + boostSteps - 1.5), atStep(400.5)], accepted: 2 },
        { times: [atStep(10.5), atStep(11 + boostSteps + 0.5), atStep(400.5), atStep(600.5)], accepted: MAX_BOOSTS },
      ];
      for (const { times, accepted } of edgeCases) {
        const asked = times.map((time) => ({ car: 3, time }));
        const simulated = buildRace(path, SCALE, 1, { until: 60, taps: asked })!.boosts;

        expect(simulated).toHaveLength(accepted);
        expect(plausibleBoosts(asked, lightsOut).map(({ start }) => start)).toEqual(simulated.map(({ start }) => start));
      }
    });

    it('no le da turbo a un auto que ya llegó', () => {
      const finished = plain.podium[0]!;
      const late = buildRace(path, SCALE, 1, { until: 60, taps: [{ car: finished, time: plain.finish[finished]! + 0.5 }] })!;

      expect(late.boosts).toEqual([]);
    });

    it('con duración fija igual a la de una carrera estirada, da la misma carrera', () => {
      const stretched = buildRace(path, SCALE, 1, { extend: 4 })!;
      const fixed = buildRace(path, SCALE, 1, { until: stretched.period })!;

      expect(fixed.period).toBe(stretched.period);
      expect(fixed.s).toEqual(stretched.s);
    });

    it('ignora los pedidos antes de la largada, encimados o de más, y dura lo pedido', () => {
      const asked = [plain.lightsOut - 1, ...Array.from({ length: MAX_BOOSTS + 2 }, (_, k) => plain.lightsOut + 1 + k * 3), plain.lightsOut + 1.5];
      const race = buildRace(path, SCALE, 1, { until: 60, taps: asked.map((time) => ({ car: 2, time })) })!;
      const overlapping = race.boosts.slice(1).filter((boost, k) => boost.start < race.boosts[k]!.end);

      expect(race.boosts).toHaveLength(MAX_BOOSTS);
      expect(race.boosts.every((boost) => boost.start >= race.lightsOut)).toBe(true);
      expect(overlapping).toEqual([]);
      expect(race.period).toBeCloseTo(60, 10);
    });
  });

  it('frena en la chicana también en un circuito largo', () => {
    const longRow = Array.from({ length: 8 }, (_, k) => screenAt(k * 0.3, 0.3 + (k % 2) * 0.02));
    const race = buildRace(analyzeLayout(longRow).path, SCALE * 0.6, 2)!;
    const leader = race.podium[0]!;
    const speeds = race.s[leader]!.slice(1).map((s, i) => (s - race.s[leader]![i]!) * 60);
    const topSpeed = Math.max(...speeds);
    const sampleOf = (s: number) => Math.round((s - race.track.length * Math.floor(s / race.track.length)) / race.track.step) % race.track.count;
    const throughChicane = speeds.filter((_, i) => {
      const apart = race.track.chicanes.map((middle) => Math.abs(sampleOf(race.s[leader]![i]!) - middle));
      return apart.some((gap) => Math.min(gap, race.track.count - gap) < 3);
    });

    expect(race.track.chicanes.length).toBeGreaterThan(0);
    expect(Math.min(...throughChicane)).toBeLessThan(topSpeed * 0.7);
  });

  it('en un círculo la trazada va siempre más cerca del centro que el eje de la pista', () => {
    const circleCenter = { x: 0.5, y: 0.5 };
    const roundPath = { points: Array.from({ length: 12 }, (_, k) => ({ x: 0.5 + 0.3 * Math.cos((k / 12) * 2 * Math.PI), y: 0.5 + 0.3 * Math.sin((k / 12) * 2 * Math.PI) })), closed: true };
    const race = buildRace(roundPath, SCALE, 1)!;
    const { track } = race;
    for (let i = 0; i < track.count; i += 64) {
      const onLine = { x: track.x[i]! + track.nx[i]! * race.line[i]!, y: track.y[i]! + track.ny[i]! * race.line[i]! };
      const fromCenter = (p: Vec2) => Math.hypot(p.x - circleCenter.x, p.y - circleCenter.y);
      expect(fromCenter(onLine)).toBeLessThan(fromCenter({ x: track.x[i]!, y: track.y[i]! }));
    }
  });

  it('frena para las curvas y acelera en las rectas', () => {
    const race = raceFor(layouts.row, 4);
    const speeds = race.s[0]!.slice(1).map((s, i) => (s - race.s[0]![i]!) * 60);
    const racing = speeds.slice(Math.ceil((race.lightsOut + 3) * 60), Math.floor(race.finish[0]! * 60));
    const fastest = Math.max(...racing);
    const slowest = Math.min(...racing);

    expect(slowest).toBeLessThan(fastest * 0.7);
  });

  it('tiene pilotos distintos: unos más rápidos en recta y otros en curva', () => {
    const race = raceFor(layouts.row, 4);
    const tops = race.drivers.map((driver) => driver.top);
    const grips = race.drivers.map((driver) => driver.grip);
    const fastestOnStraights = tops.indexOf(Math.max(...tops));

    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(0.02);
    expect(grips[fastestOnStraights]).toBeLessThan(Math.max(...grips));
  });

  it('adelanta en plena carrera, no solo en la largada', () => {
    let overtakes = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const race = raceFor(layouts.row, seed);
      let settled = standings(race, race.lightsOut + 6).join();
      for (let time = race.lightsOut + 6; time < race.finish[race.podium[0]!]!; time += 1) {
        const now = standings(race, time).join();
        const stillAfterASecond = standings(race, time + 1).join();
        if (now !== settled && now === stillAfterASecond) {
          overtakes++;
          settled = now;
        }
      }
    }

    expect(overtakes).toBeGreaterThan(8);
  });

  it('a veces alguien se va largo o hace un trompo y pierde tiempo', () => {
    const incidents = [1, 2, 3, 4, 5].flatMap((seed) => raceFor(layouts.zigzag, seed).incidents);

    expect(incidents.some((incident) => incident.kind === 'wide')).toBe(true);
    expect(incidents.some((incident) => incident.kind === 'spin')).toBe(true);
  });

  it('el que hace un trompo no se clava: sigue con la inercia, se va hacia afuera de la curva y recién después se frena', () => {
    const spins = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((seed) => {
      const race = raceFor(layouts.zigzag, seed);
      return race.incidents.filter((incident) => incident.kind === 'spin').map((spin) => ({ race, spin }));
    });
    const speedAt = (race: Race, car: number, time: number) => (race.s[car]![Math.round(time * 60) + 1]! - race.s[car]![Math.round(time * 60)]!) * 60;
    const afterContact = spins.filter(({ spin }) => spin.cause === 'contact');

    expect(afterContact.length).toBeGreaterThan(3);
    for (const { race, spin } of spins) {
      const [from, settled] = [Math.round(spin.start * 60), Math.round(spin.settled! * 60)];
      const entrySpeed = speedAt(race, spin.car, spin.start);
      const slid = race.s[spin.car]![settled]! - race.s[spin.car]![from]!;
      expect(spin.settled!).toBeGreaterThan(spin.start);
      expect(spin.settled!).toBeLessThan(spin.end);
      expect(speedAt(race, spin.car, spin.start + 0.1)).toBeGreaterThan(0.55 * entrySpeed);
      expect(slid).toBeGreaterThan(0.25 * entrySpeed * (spin.settled! - spin.start));
      expect(speedAt(race, spin.car, spin.settled! + 0.1)).toBeLessThan(race.carLength);
      expect(carAt(race, spin.car, spin.end + 0.01).slide).toBeLessThan(0.5);
      expect(carAt(race, spin.car, spin.settled! + 0.05).slide).toBe(0);
    }
    for (const { race, spin } of afterContact) {
      const [from, settled] = [Math.round(spin.start * 60), Math.round(spin.settled! * 60)];
      const outward = (race.lateral[spin.car]![settled]! - race.lateral[spin.car]![from]!) * spin.side;
      const turned = carAt(race, spin.car, spin.settled! - 0.05).heading - carAt(race, spin.car, spin.start).heading;
      const shoved = (race.lateral[spin.car]![from + 3]! - race.lateral[spin.car]![from]!) * spin.side;
      const rivalBefore = speedAt(race, spin.other!, spin.start - 3 / 60);
      const rivalAfter = speedAt(race, spin.other!, spin.start + 1 / 60);
      expect(spin.side).not.toBe(0);
      expect(shoved).toBeGreaterThan(0.006 * SCALE);
      expect(rivalAfter).toBeLessThan(0.95 * rivalBefore);
      expect(outward).toBeGreaterThan(race.carWidth);
      expect(Math.abs(turned)).toBeGreaterThan(Math.PI);
    }
  });

  it('en las curvas rápidas el auto se cruza hacia adentro y en las rectas va derecho', () => {
    const race = raceFor(layouts.ring, 2);
    const calm = (time: number) => !race.incidents.some((incident) => incident.car === 0 && time >= incident.start - 0.1 && time < incident.end + 0.1);
    const poses = Array.from({ length: 600 }, (_, k) => race.lightsOut + 3 + k * 0.03).filter(calm).map((time) => carAt(race, 0, time));
    const slides = poses.map((pose) => pose.slide);

    expect(Math.max(...slides)).toBeGreaterThan(0.25);
    expect(Math.min(...slides)).toBeLessThan(0.1);
    slides.forEach((slide) => expect(slide).toBeLessThanOrEqual(1));
  });

  it('nunca hace un trompo de la nada: pisó la grava al irse largo o lo tocó el auto que tenía a la par', () => {
    const races = Object.values(layouts).flatMap((screens) => [1, 2, 3, 4, 5, 6].map((seed) => raceFor(screens, seed)));
    const spins = races.flatMap((race) => race.incidents.filter((incident) => incident.kind === 'spin').map((spin) => ({ race, spin })));

    expect(spins.some(({ spin }) => spin.cause === 'grass')).toBe(true);
    expect(spins.some(({ spin }) => spin.cause === 'contact')).toBe(true);
    for (const { race, spin } of spins) {
      const step = Math.round(spin.start * 60);
      if (spin.cause === 'grass') {
        const wideBefore = race.incidents.find((incident) => incident.car === spin.car && incident.kind === 'wide' && incident.end === spin.start);
        expect(wideBefore).toBeDefined();
        expect(Math.abs(race.lateral[spin.car]![step]!)).toBeGreaterThan(race.track.halfWidth + race.track.kerbWidth * 0.5);
      } else {
        expect(spin.cause).toBe('contact');
        const rival = spin.other!;
        const apart = Math.abs(alongTrack(race, race.s[spin.car]![step]!, race.s[rival]![step]!));
        const sideways = Math.abs(race.lateral[spin.car]![step]! - race.lateral[rival]![step]!);
        expect(apart).toBeLessThan(race.carLength * 1.1);
        expect(sideways).toBeLessThan(race.carWidth * 1.4);
      }
    }
  });

  it('ordena la tabla por llegada y la vuelta más rápida es de quien la marcó', () => {
    const race = raceFor(layouts.pair, 3);
    const lastArrival = Math.max(...race.finish.filter(Number.isFinite));
    const record = race.fastestLaps.at(-1)!;

    expect(standings(race, lastArrival)).toEqual(race.podium);
    expect(fastestLapAt(race, race.lightsOut)).toBeNull();
    expect(fastestLapAt(race, record.time)).toBe(record.car);
    expect(race.fastestLaps.map((lap) => lap.lapTime)).toEqual([...race.fastestLaps.map((lap) => lap.lapTime)].sort((a, b) => b - a));
  });

  it('la vuelta más rápida coincide con las vueltas recorridas y un empate no le quita el récord a quien la marcó primero', () => {
    for (const [screens, seed] of [[layouts.pair, 1], [layouts.single, 7], [layouts.row, 3]] as const) {
      const race = raceFor(screens, seed);
      const lapOf = (distance: number) => Math.floor((distance - race.startS) / race.track.length);
      const completedLaps = race.s.flatMap((distances, car) => {
        const crossings: number[] = [];
        for (let step = 1; step < distances.length; step++) {
          if (lapOf(distances[step]!) >= 1 && lapOf(distances[step]!) !== lapOf(distances[step - 1]!)) crossings.push(step);
        }
        return crossings.slice(1).map((step, k) => ({ car, step, lapSteps: step - crossings[k]! }));
      });
      const bestLapSteps = Math.min(...completedLaps.map((lap) => lap.lapSteps));
      const firstToSetIt = completedLaps.filter((lap) => lap.lapSteps === bestLapSteps).sort((earlier, later) => earlier.step - later.step)[0]!;
      const record = race.fastestLaps.at(-1)!;

      expect(record.car).toBe(firstToSetIt.car);
      expect(record.lapTime).toBeCloseTo(bestLapSteps / 60, 9);
    }
  });
});
