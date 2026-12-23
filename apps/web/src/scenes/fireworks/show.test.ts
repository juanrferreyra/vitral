import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { buildShow, CYCLE, FINALE, MAX_SHOW_ROCKETS, MAX_TAP_ROCKETS, ROCKET_LIFETIME, rocketAt, sparksAt, TAP_SLOT, TAPS_PER_SLOT } from './show';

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
});
