import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { buildRoute, CYCLE, lengthAt, RELEVANT, SEG, slotFor } from './route';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29), screenAt(0.9, 0.3)];
const ownerOfEachScreen = [10, 11, 12, 13];
const options = { screens: row, seed: 4, owners: ownerOfEachScreen, scale: 0.15 };
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

describe('serpiente', () => {
  it('la cabeza llega a cada fruta justo cuando se la come, también a las que se pusieron tocando', () => {
    const route = buildRoute(options);
    const taps: SceneTap[] = [{ device: 12, at: 5.3 }, { device: 10, at: 17.9 }];
    const eaten = route.eatenBetween(0, 40, taps);

    expect(eaten.filter((fruit) => fruit.device !== null).map((fruit) => fruit.device)).toEqual([12, 10]);
    eaten.forEach((fruit) => expect(distance(route.head(fruit.index * SEG, taps), fruit.at)).toBeLessThan(1e-9));
  });

  it('las frutas caen adentro de las pantallas y recorren el camino de a una pantalla por vez', () => {
    const closed = buildRoute(options, true).eatenBetween(0, 70, []);
    const open = buildRoute(options, false).eatenBetween(0, 70, []);
    const screenOf = (fruit: { at: Vec2 }) => row.findIndex((quad) => insideQuad(quad, fruit.at));
    const visits = (fruits: { at: Vec2 }[]) => fruits.map(screenOf).filter((screen, i, all) => i === 0 || screen !== all[i - 1]);

    expect([...closed, ...open].every((fruit) => screenOf(fruit) >= 0)).toBe(true);
    expect(visits(closed).slice(0, 6)).toEqual([0, 1, 2, 3, 0, 1]);
    expect(visits(open).slice(0, 7)).toEqual([0, 1, 2, 3, 2, 1, 0]);
  });

  it('un toque no cambia nada de lo que ya pasó y pone una fruta en la pantalla de quien tocó', () => {
    const route = buildRoute(options);
    const tap = { device: 13, at: 9.1 };
    const unchanged = Array.from({ length: 50 }, (_, k) => (k * tap.at) / 49);
    const tapped = route.fruitsAt(tap.at, [tap]).find((fruit) => fruit.device === 13)!;

    unchanged.forEach((t) => expect(route.head(t, [tap])).toEqual(route.head(t, [])));
    expect(insideQuad(row[3]!, tapped.at)).toBe(true);
    expect(tapped.index).toBe(slotFor(tap.at));
    expect(route.fruitsAt(tap.at - 0.01, [tap]).some((fruit) => fruit.device !== null)).toBe(false);
  });

  it('en cada turno entra una sola fruta tocada, la sala espera un segundo entre toques, y los de quien no tiene pantalla no hacen nada', () => {
    const route = buildRoute(options);
    const sameTurn = [{ device: 10, at: 4.5 }, { device: 11, at: 4.6 }];
    const stranger = [{ device: 99, at: 4.5 }];
    const placed = (taps: SceneTap[]) => route.eatenBetween(0, 20, taps).filter((fruit) => fruit.device !== null).map((fruit) => fruit.device);

    expect(placed(sameTurn)).toEqual([10]);
    expect(placed(stranger)).toEqual([]);
    expect(route.canPlace(11, 4.6, sameTurn.slice(0, 1))).toBe(false);
    expect(route.canPlace(11, 4.6 + SEG, sameTurn.slice(0, 1))).toBe(true);
    expect(route.canPlace(10, 6.65, sameTurn.slice(0, 1))).toBe(true);
    expect(route.canPlace(10, 6.7, [{ device: 10, at: 6.5 }])).toBe(false);
  });

  it('lo que se ve en cada momento sale de los toques que había, aunque muchos compitan por el mismo turno', () => {
    const route = buildRoute(options);
    const taps: SceneTap[] = Array.from({ length: 90 }, (_, k) => ({ device: ownerOfEachScreen[k % 4]!, at: 3560 + k * 0.53 }));
    const knownAt = (t: number) => taps.filter((tap) => tap.at <= t + TAP_LEAD_MS / 1000);
    for (let t = 3570; t < 3610; t += 0.7) {
      const body = route.bodyAt(t, knownAt(t), 0.05);

      body.forEach((point) => expect(point.at).toEqual(route.head(point.time, knownAt(point.time))));
      expect(route.fruitsAt(t, knownAt(t))).toEqual(route.fruitsAt(t, taps));
    }
  });

  it('la sala guarda cada toque mientras pueda cambiar lo que se ve', () => {
    expect(RELEVANT + TAP_LEAD_MS / 1000).toBeLessThan(TAP_WINDOWS.get('snake')!);
  });

  it('cada fruta se come una sola vez al recorrer el tiempo de a pedazos', () => {
    const route = buildRoute(options);
    const taps: SceneTap[] = [{ device: 11, at: 6.2 }, { device: 13, at: 12.05 }];
    const inPieces = Array.from({ length: 120 }, (_, k) => route.eatenBetween(k * 0.25, (k + 1) * 0.25, taps)).flat();

    expect(inPieces).toEqual(route.eatenBetween(0, 30, taps));
    expect(route.eatenBetween(-5, 0, taps)).toEqual([]);
  });

  it('antes del play ya se ve el cuerpo entero, quieto', () => {
    const route = buildRoute(options);
    const body = route.bodyAt(0, [], 0.02);
    const measured = body.slice(1).reduce((sum, point, k) => sum + distance(point.at, body[k]!.at), 0);

    expect(measured).toBeGreaterThanOrEqual(lengthAt(0) * 0.15 - 0.01);
  });

  it('la cabeza nunca queda casi quieta durante un tramo entero', () => {
    const seeds = Array.from({ length: 50 }, (_, k) => k + 1);
    const slowest = Math.min(
      ...seeds.flatMap((seed) => {
        const route = buildRoute({ ...options, seed }, false);
        return Array.from({ length: 40 }, (_, k) => distance(route.head(k * SEG, []), route.head((k + 1) * SEG, [])));
      }),
    );

    expect(slowest).toBeGreaterThan(0.03);
  });

  it('el cuerpo crece con cada fruta y al cerrar la vuelta se achica de a poco', () => {
    const lengths = Array.from({ length: 2000 }, (_, k) => lengthAt((k * 2.5 * CYCLE * SEG) / 2000));
    const largestJump = Math.max(...lengths.slice(1).map((length, k) => Math.abs(length - lengths[k]!)));

    expect(lengthAt(5 * SEG + 0.1)).toBeGreaterThan(lengthAt(0.1));
    expect(lengthAt((CYCLE - 0.5) * SEG)).toBeGreaterThan(lengthAt((CYCLE + 1.5) * SEG));
    expect(largestJump).toBeLessThanOrEqual(lengthAt(SEG) - lengthAt(0) + 1e-9);
  });

  it('el cuerpo sigue el camino que hizo la cabeza, también el que cambió un toque de hace rato, y mide lo que le toca', () => {
    const route = buildRoute(options);
    const olderTap = [{ device: 12, at: 20.5 }];
    const body = route.bodyAt(30, olderTap, 0.02);
    const measured = body.slice(1).reduce((sum, point, k) => sum + distance(point.at, body[k]!.at), 0);

    expect(body[0]!.at).toEqual(route.head(30, olderTap));
    expect(body).not.toEqual(route.bodyAt(30, [], 0.02));
    body.forEach((point) => expect(point.at).toEqual(route.head(point.time, olderTap)));
    expect(measured).toBeGreaterThanOrEqual(lengthAt(30) * 0.15 - 0.01);
  });
});
