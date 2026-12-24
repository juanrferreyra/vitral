import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { buildShow, burstMotion, CYCLE, FINALE, MAX_SHOW_ROCKETS, MAX_TAP_ROCKETS, MOST_BURST_LIGHTS, ROCKET_LIFETIME, rocketAt, sparksAt, starLight, starsOf, TAP_SLOT, TAPS_PER_SLOT, trailOf, type Burst, type BurstKind } from './show';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29), screenAt(0.9, 0.3)];
const owners = [5, 2, 7, 0];
const showOf = (seed = 3) => buildShow({ screens: row, scale: 0.15, seed, owners });
const ownColor = (device: number) => `#00000${device}`;
const scale = 0.15;
const programOf = (seed = 3) => {
  const show = showOf(seed);
  const seen = new Map<number, Burst>();
  for (let t = 0; t < 400; t += 0.4) for (const rocket of show.rocketsAt(t, [], ownColor)) seen.set(rocket.launch, rocket.burst);
  return [...seen.values()];
};
const oneOf = (kind: BurstKind) => programOf().find((burst) => burst.kind === kind)!;
const lengthOf = (reach: Vec2) => Math.hypot(reach.x, reach.y);
const launchesBetween = (from: number, to: number, taps: SceneTap[] = [], seed = 3) => {
  const show = showOf(seed);
  const seen = new Map<string, number>();
  for (let t = from; t < to; t += 0.1) for (const rocket of show.rocketsAt(t, taps, ownColor)) seen.set(`${rocket.launch}:${rocket.device}`, rocket.launch);
  return [...seen.values()].sort((a, b) => a - b);
};

describe('fuegos artificiales', () => {
  it('cada pantalla arma el mismo programa, aunque se sume tarde', () => {
    const fromTheStart = showOf();
    for (let t = 0; t < 120; t += 0.5) fromTheStart.rocketsAt(t, [], ownColor);

    expect(showOf().rocketsAt(120, [], ownColor)).toEqual(fromTheStart.rocketsAt(120, [], ownColor));
    expect(showOf(4).rocketsAt(120, [], ownColor)).not.toEqual(fromTheStart.rocketsAt(120, [], ownColor));
  });

  it('los cohetes salen del pie de una pantalla y explotan sobre una pantalla, más arriba', () => {
    const rockets = Array.from({ length: 200 }, (_, k) => showOf().rocketsAt(k * 0.7, [], ownColor)).flat();

    expect(rockets.length).toBeGreaterThan(50);
    for (const rocket of rockets) {
      expect(row.some((quad) => insideQuad(quad, rocket.from))).toBe(true);
      expect(row.some((quad) => insideQuad(quad, rocket.to))).toBe(true);
      expect(rocket.to.y).toBeLessThan(rocket.from.y);
    }
  });

  it('explota sobre una pantalla aunque sea mucho más chica que las demás', () => {
    const mixed = [[{ x: 0, y: 0.3 }, { x: 0.4, y: 0.3 }, { x: 0.4, y: 0.6 }, { x: 0, y: 0.6 }], screenAt(0.5, 0.35), [{ x: 0.5, y: 0.3 }, { x: 0.56, y: 0.3 }, { x: 0.56, y: 0.42 }, { x: 0.5, y: 0.42 }].map((p) => ({ x: p.x + 0.3, y: p.y }))];
    const show = buildShow({ screens: mixed, scale: 0.25, seed: 8, owners: [] });
    const rockets = Array.from({ length: 300 }, (_, k) => show.rocketsAt(k * 0.7, [], ownColor)).flat();

    expect(rockets.every((rocket) => mixed.some((quad) => insideQuad(quad, rocket.to)))).toBe(true);
  });

  it('con todas las pantallas tocando sin parar en el gran final no se pasa de los cohetes previstos', () => {
    const many = Array.from({ length: 40 }, (_, i) => screenAt((i % 8) * 0.3, Math.floor(i / 8) * 0.3));
    const everyone = many.map((_, i) => i);
    const show = buildShow({ screens: many, scale: 0.15, seed: 2, owners: everyone });
    const taps: SceneTap[] = everyone.flatMap((device) => Array.from({ length: 12 }, (_, k) => ({ device, at: CYCLE - FINALE - 3 + k + device * 0.01 })));
    let largest = { show: 0, tapped: 0 };
    for (let t = CYCLE - FINALE; t < CYCLE + 2; t += 0.1) {
      const rockets = show.rocketsAt(t, taps, ownColor);
      const tapped = rockets.filter((rocket) => rocket.device !== null).length;
      largest = { show: Math.max(largest.show, rockets.length - tapped), tapped: Math.max(largest.tapped, tapped) };
    }

    expect(largest.show).toBeLessThanOrEqual(MAX_SHOW_ROCKETS);
    expect(largest.tapped).toBeLessThanOrEqual(MAX_TAP_ROCKETS);
    expect(largest.tapped).toBeGreaterThan(TAPS_PER_SLOT);
  });

  it('en cada tramo cada pantalla lanza un cohete como mucho, entre todas no más que el tope, y la sala espera un segundo entre toques', () => {
    const many = Array.from({ length: 12 }, (_, i) => screenAt((i % 6) * 0.3, Math.floor(i / 6) * 0.3));
    const show = buildShow({ screens: many, scale: 0.15, seed: 2, owners: many.map((_, i) => i) });
    const slotStart = 10 * TAP_SLOT;
    const twiceBySameScreen = [{ device: 3, at: slotStart + 0.1 }, { device: 3, at: slotStart + 0.9 }];
    const allScreens = many.map((_, device) => ({ device, at: slotStart + 0.05 * device }));
    const endOfSlot = { device: 3, at: slotStart + TAP_SLOT - 0.2 };
    const tappedAt = (taps: SceneTap[]) => show.rocketsAt(slotStart + TAP_SLOT, taps, ownColor).filter((rocket) => rocket.device !== null);

    expect(tappedAt(twiceBySameScreen)).toHaveLength(1);
    expect(tappedAt(allScreens).map((rocket) => rocket.device)).toEqual(allScreens.slice(0, TAPS_PER_SLOT).map((tap) => tap.device));
    expect(show.canLaunch(3, slotStart + 0.5, twiceBySameScreen.slice(0, 1))).toBe(false);
    expect(show.canLaunch(3, slotStart + TAP_SLOT + 0.01, twiceBySameScreen.slice(0, 1))).toBe(true);
    expect(show.canLaunch(3, slotStart + TAP_SLOT + 0.25, [endOfSlot])).toBe(false);
    expect(show.canLaunch(3, slotStart + TAP_SLOT + 1.25, [endOfSlot])).toBe(true);
  });

  it('en el gran final salen más cohetes que el resto del tiempo', () => {
    const cycles = [0, 1, 2, 3, 4];
    const regular = cycles.reduce((sum, k) => sum + launchesBetween(k * CYCLE, (k + 1) * CYCLE - FINALE).length, 0) / (cycles.length * (CYCLE - FINALE));
    const finale = cycles.reduce((sum, k) => sum + launchesBetween((k + 1) * CYCLE - FINALE, (k + 1) * CYCLE).length, 0) / (cycles.length * FINALE);

    expect(finale).toBeGreaterThan(1.5 * regular);
  });

  it('un toque lanza un cohete del color de quien tocó desde su pantalla, y uno sin pantalla no lanza nada', () => {
    const tapAt = 10.25;
    const rockets = showOf().rocketsAt(tapAt + 0.5, [{ device: 7, at: tapAt }, { device: 9, at: tapAt }], ownColor);
    const tapped = rockets.filter((rocket) => rocket.device !== null);

    expect(tapped).toHaveLength(1);
    expect(tapped[0]).toMatchObject({ device: 7, launch: tapAt });
    expect(tapped[0]!.burst.colors[0]).toBe(ownColor(7));
    expect(insideQuad(row[2]!, tapped[0]!.from)).toBe(true);
    expect(insideQuad(row[2]!, tapped[0]!.to)).toBe(true);
    expect(showOf().rocketsAt(tapAt - 0.01, [{ device: 7, at: tapAt }], ownColor).some((rocket) => rocket.device !== null)).toBe(false);
  });

  it('la sala guarda cada toque mientras su cohete sigue a la vista o decide si sale otro del mismo tramo', () => {
    const longestBurst = Math.max(...Array.from({ length: 300 }, (_, k) => showOf().rocketsAt(k * 0.7, [], ownColor)).flat().map((rocket) => rocket.flight + rocket.burst.life));

    expect(longestBurst).toBeLessThanOrEqual(ROCKET_LIFETIME);
    expect(ROCKET_LIFETIME + TAP_SLOT + TAP_LEAD_MS / 1000).toBeLessThan(TAP_WINDOWS.get('fireworks')!);
  });

  it('el cohete sube frenando y desaparece al explotar; las chispas se abren, caen y se apagan', () => {
    const [rocket] = showOf().rocketsAt(10.75, [{ device: 2, at: 10.5 }], ownColor).filter((candidate) => candidate.device !== null);
    const early = rocketAt(rocket!, rocket!.launch + 0.1 * rocket!.flight)!;
    const late = rocketAt(rocket!, rocket!.launch + 0.9 * rocket!.flight)!;
    const middle = rocketAt(rocket!, rocket!.launch + 0.5 * rocket!.flight)!;
    const spreadAt = (since: number) => Math.max(...sparksAt(rocket!.burst, rocket!.to, since).map((spark) => Math.hypot(spark.at.x - rocket!.to.x, spark.at.y - rocket!.to.y)));
    const glowAt = (since: number) => Math.max(...sparksAt(rocket!.burst, rocket!.to, since).map((spark) => spark.glow));

    expect(rocket!.from.y - early.y).toBeGreaterThan(late.y - rocket!.to.y);
    expect(middle.y).toBeLessThan(rocket!.from.y);
    expect(rocketAt(rocket!, rocket!.launch + rocket!.flight + 0.001)).toBeNull();
    expect(spreadAt(0.5)).toBeGreaterThan(spreadAt(0.1));
    expect(spreadAt(0.1)).toBeLessThanOrEqual(rocket!.burst.radius * 1.5);
    expect(glowAt(rocket!.burst.life * 0.9)).toBeLessThan(glowAt(0.1));
    expect(sparksAt(rocket!.burst, rocket!.to, rocket!.burst.life)).toEqual([]);
  });

  it('el programa mezcla todos los tipos de explosión y muchos colores, todas mucho más chicas que una pantalla', () => {
    const bursts = programOf();
    const kinds = new Set(bursts.map((burst) => burst.kind));
    const colors = new Set(bursts.flatMap((burst) => burst.colors));

    expect([...kinds].sort()).toEqual(['changing', 'chrysanthemum', 'crackle', 'palm', 'peony', 'pistil', 'ring', 'saturn', 'strobe', 'willow']);
    expect(colors.size).toBeGreaterThanOrEqual(10);
    bursts.forEach((burst) => expect(burst.radius).toBeLessThan(0.4 * scale));
    bursts.forEach((burst) => expect(burst.radius).toBeGreaterThan(0.17 * scale));
    bursts.forEach((burst) => expect(starsOf(burst).length * trailOf(burst).points).toBeLessThanOrEqual(MOST_BURST_LIGHTS));
    expect(starsOf(bursts[0]!)).toEqual(starsOf(bursts[0]!));
  });

  it('el cohete de un toque explota donde se tocó si fue en el cielo de su pantalla, y si no, arriba del medio', () => {
    const tapAt = 10.25;
    const explodesAt = (touched: Vec2 | null) => {
      const tap = touched ? { device: 7, at: tapAt, gesture: { from: touched, to: touched, hold: 0 } } : { device: 7, at: tapAt };
      return showOf().rocketsAt(tapAt + 0.5, [tap], ownColor).find((rocket) => rocket.device === 7)!;
    };
    const inTheSky = { x: 0.75, y: 0.33 };
    const onTheCity = { x: 0.75, y: 0.4 };
    const onAnotherScreen = { x: 0.1, y: 0.33 };
    const unaimed = explodesAt(null);

    expect(explodesAt(inTheSky).to).toEqual(inTheSky);
    expect(explodesAt(inTheSky).from.x).toBeCloseTo(inTheSky.x, 9);
    expect(explodesAt(onTheCity).to).toEqual(unaimed.to);
    expect(explodesAt(onAnotherScreen).to).toEqual(unaimed.to);
    expect(insideQuad(row[2]!, unaimed.to)).toBe(true);
    expect(explodesAt(inTheSky).burst).toEqual(unaimed.burst);
  });

  it('el anillo es una elipse, saturno una bola con anillo de otro color y el pistilo una bola chica de otro color adentro', () => {
    const [ring, saturn, pistil] = [oneOf('ring'), oneOf('saturn'), oneOf('pistil')];
    const reaches = (burst: Burst, color: number) => starsOf(burst).filter((star) => star.color === color).map((star) => lengthOf(star.reach));
    const ringReaches = reaches(ring, 0);

    expect(Math.max(...ringReaches)).toBeCloseTo(1, 1);
    expect(Math.min(...ringReaches)).toBeGreaterThan(0.25);
    expect(Math.max(...reaches(saturn, 0))).toBeLessThan(0.56);
    expect(Math.max(...reaches(saturn, 1))).toBeCloseTo(1, 1);
    expect(Math.max(...reaches(pistil, 1))).toBeLessThan(0.43);
    expect(Math.max(...reaches(pistil, 0))).toBeGreaterThan(0.9);
    expect(reaches(pistil, 1).length).toBeGreaterThan(20);
  });

  it('una cambia de color a mitad de camino, otra titila y otra termina con un chispazo blanco en cada chispa', () => {
    const [changing, strobe, crackle] = [oneOf('changing'), oneOf('strobe'), oneOf('crackle')];
    const firstOf = (burst: Burst) => starsOf(burst)[0]!;
    const strobeGlows = Array.from({ length: 60 }, (_, k) => starLight(strobe, firstOf(strobe), 0.2 + k * 0.01).glow);
    const crackling = firstOf(crackle);
    const itsEnd = crackle.life * crackling.ends;

    expect(starLight(changing, firstOf(changing), 0.1).color).toBe(0);
    expect(starLight(changing, firstOf(changing), changing.life * firstOf(changing).ends * 0.7).color).toBe(1);
    expect(Math.max(...strobeGlows)).toBeGreaterThan(5 * Math.min(...strobeGlows));
    expect(Math.min(...strobeGlows)).toBeGreaterThan(0);
    expect(starLight(crackle, crackling, itsEnd - 0.03)).toEqual({ glow: 1, color: 1 });
    expect(starLight(crackle, crackling, itsEnd - 0.3).color).toBe(0);
    expect(starLight(crackle, crackling, itsEnd - 0.3).glow).toBeLessThan(0.6);
    expect(starLight(crackle, crackling, itsEnd).glow).toBe(0);
    expect(new Set(starsOf(crackle).map((star) => star.ends.toFixed(2))).size).toBeGreaterThan(20);
  });

  it('las chispas se abren hasta su radio y caen parejo; las del sauce caen mucho más y dejan una estela más larga', () => {
    const [peony, willow] = [oneOf('peony'), oneOf('willow')];
    const fallIn = (burst: Burst, since: number) => burstMotion(burst, since).fall / burst.radius;

    expect(burstMotion(peony, 0)).toEqual({ open: 0, fall: 0 });
    expect(burstMotion(peony, 0.3).open).toBeGreaterThan(0.5);
    expect(burstMotion(peony, peony.life).open).toBeLessThanOrEqual(1);
    expect(fallIn(peony, 1.5) - fallIn(peony, 1)).toBeCloseTo(fallIn(peony, 1.6) - fallIn(peony, 1.1), 2);
    expect(fallIn(willow, 2)).toBeGreaterThan(3 * fallIn(peony, 2));
    expect(trailOf(willow).points * trailOf(willow).step).toBeGreaterThan(5 * trailOf(peony).points * trailOf(peony).step);
    expect(willow.life).toBeGreaterThan(1.5 * peony.life);
    expect(willow.colors).toHaveLength(1);
  });
});
