import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { MAX_TAPS_PER_DEVICE, TAP_LEAD_MS, TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { buildRoute, CYCLE, DIVE, EMERGE, lengthAt, PENDING, RELEVANT, SEG, SPEED, TURN } from './route';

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
const speed = SPEED * options.scale;
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const placedBy = (fruits: { device: number | null }[]) => fruits.filter((fruit) => fruit.device !== null).map((fruit) => fruit.device);

describe('serpiente', () => {
  it('la cabeza llega a cada fruta justo cuando se la come, también a las que se pusieron tocando', () => {
    const route = buildRoute(options);
    const taps: SceneTap[] = [{ device: 12, at: 5.3 }, { device: 10, at: 17.9 }];
    const eaten = route.eatenBetween(0, 50, taps);

    expect(placedBy(eaten)).toEqual([12, 10]);
    expect(eaten.length).toBeGreaterThan(6);
    eaten.forEach((fruit) => expect(distance(route.head(fruit.eatenAt, taps), fruit.at)).toBeLessThan(1e-9));
  });

  it('va siempre a la misma velocidad: por su recorrido, yendo a buscar una fruta lejana y después', () => {
    const route = buildRoute(options);
    const farFruit: SceneTap[] = [{ device: 13, at: 3.2 }, { device: 10, at: 9.4 }];
    const stride = 0.01;
    const strides = Array.from({ length: 3000 }, (_, k) => distance(route.head((k + 1) * stride, farFruit), route.head(k * stride, farFruit)) / stride);
    const outing = route.eatenBetween(0, 30, farFruit).filter((fruit) => fruit.device !== null);

    expect(outing).toHaveLength(2);
    expect(Math.max(...strides)).toBeLessThan(speed * 1.05);
    expect(strides.filter((pace) => pace < speed * 0.9).length).toBeLessThan(strides.length * 0.02);
  });

  it('tarda en llegar a cada fruta lo que haya de camino: no come a intervalos parejos', () => {
    const eaten = buildRoute(options).eatenBetween(0, 120, []);
    const waits = eaten.slice(1).map((fruit, k) => fruit.eatenAt - eaten[k]!.eatenAt);

    expect(Math.max(...waits)).toBeGreaterThan(1.5 * Math.min(...waits));
    eaten.slice(1).forEach((fruit, k) => expect(fruit.eatenAt - eaten[k]!.eatenAt).toBeGreaterThanOrEqual(distance(fruit.at, eaten[k]!.at) / speed - 1e-9));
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

  it('un toque no cambia nada de lo que ya pasó, pone una fruta en la pantalla de quien tocó y la serpiente sale a buscarla en el momento', () => {
    const route = buildRoute(options);
    const tap = { device: 13, at: 9.1 };
    const unchanged = Array.from({ length: 50 }, (_, k) => (k * tap.at) / 49);
    const tapped = route.fruitsAt(tap.at, [tap]).find((fruit) => fruit.device === 13)!;
    const justAfter = tap.at + 0.5;

    unchanged.forEach((t) => expect(route.head(t, [tap])).toEqual(route.head(t, [])));
    expect(insideQuad(row[3]!, tapped.at)).toBe(true);
    expect(route.fruitsAt(tap.at - 0.01, [tap]).some((fruit) => fruit.device !== null)).toBe(false);
    expect(distance(route.head(justAfter, [tap]), tapped.at)).toBeCloseTo(distance(route.head(tap.at, [tap]), tapped.at) - speed * 0.5, 9);
    expect(route.fruitsAt(tapped.eatenAt + 0.01, [tap]).some((fruit) => fruit.device !== null)).toBe(false);
  });

  it('después de comer la fruta tocada sigue con las de su recorrido, en orden y sin saltearse ninguna, atrasada lo que le llevó', () => {
    const route = buildRoute(options);
    const tap = { device: 13, at: 3.2 };
    const undisturbed = route.eatenBetween(0, 40, []);
    const withOuting = route.eatenBetween(0, 40, [tap]);
    const tapped = withOuting.find((fruit) => fruit.device === 13)!;
    const fromRoute = withOuting.filter((fruit) => fruit.device === null);
    const afterOuting = fromRoute.filter((fruit) => fruit.eatenAt > tapped.eatenAt);

    expect(withOuting.map((fruit) => fruit.eatenAt)).toEqual([...withOuting.map((fruit) => fruit.eatenAt)].sort((a, b) => a - b));
    expect(fromRoute.map((fruit) => fruit.index)).toEqual(undisturbed.slice(0, fromRoute.length).map((fruit) => fruit.index));
    expect(afterOuting.length).toBeGreaterThan(3);
    afterOuting.forEach((fruit) => expect(fruit.eatenAt).toBeGreaterThan(undisturbed.find((onTime) => onTime.index === fruit.index)!.eatenAt + 1));
    afterOuting.forEach((fruit) => expect(route.fruitsAt(fruit.eatenAt - 0.01, [tap]).some((seen) => seen.index === fruit.index)).toBe(true));
  });

  it('si la vuelven a desviar cuando ya retomó su recorrido, sigue desde la fruta que le tocaba, sin repetir ni saltear', () => {
    const route = buildRoute(options);
    const firstOuting = { device: 13, at: 3.2 };
    const backOnRoute = route.eatenBetween(0, TURN, [firstOuting]).filter((fruit) => fruit.device === null && fruit.eatenAt > firstOuting.at)[1]!;
    const secondOuting = { device: 10, at: backOnRoute.eatenAt + 0.3 };
    const eaten = route.eatenBetween(0, TURN, [firstOuting, secondOuting]);
    const fromRoute = eaten.filter((fruit) => fruit.device === null).map((fruit) => fruit.index);

    expect(placedBy(eaten)).toEqual([13, 10]);
    expect(fromRoute.length).toBeGreaterThan(6);
    expect(fromRoute).toEqual(fromRoute.map((_, k) => fromRoute[0]! + k));
    eaten.forEach((fruit) => expect(distance(route.head(fruit.eatenAt, [firstOuting, secondOuting]), fruit.at)).toBeLessThan(1e-9));
  });

  it('al cerrar un turno en que la desviaron se hunde y vuelve a salir sobre su recorrido, sin cuerpo de antes; si nadie la toca no se hunde nunca', () => {
    const route = buildRoute(options);
    const taps = [{ device: 12, at: 20 }];
    const justOut = route.bodyAt(TURN + 0.4, taps, 0.02);
    const wholeTurns = Array.from({ length: 300 }, (_, k) => k * 0.61);
    const seeds = Array.from({ length: 30 }, (_, k) => k + 1);

    expect(route.presenceAt(TURN - DIVE - 0.01, taps)).toBe(1);
    expect(route.presenceAt(TURN - DIVE / 2, taps)).toBeCloseTo(0.5, 9);
    expect(route.presenceAt(TURN, taps)).toBe(0);
    expect(route.presenceAt(TURN + EMERGE / 2, taps)).toBeCloseTo(0.5, 9);
    expect(route.presenceAt(TURN + EMERGE, taps)).toBe(1);
    expect(route.presenceAt(2 * TURN - 0.1, taps)).toBe(1);
    expect(route.presenceAt(19, taps)).toBe(1);
    wholeTurns.forEach((t) => expect(route.presenceAt(t, [])).toBe(1));
    expect(justOut[0]!.at).toEqual(route.head(TURN + 0.4, []));
    expect(Math.min(...justOut.map((point) => point.time))).toBeGreaterThanOrEqual(TURN);
    expect(route.bodyAt(TURN + 0.4, [], 0.02).length).toBeGreaterThan(justOut.length);
    seeds.forEach((seed) => expect(buildRoute({ ...options, seed }, false).eatenBetween(TURN - DIVE, TURN, taps)).toEqual([]));
    expect(seeds.some((seed) => buildRoute({ ...options, seed }, false).eatenBetween(TURN - DIVE, TURN, []).length > 0)).toBe(true);
    expect(route.eatenBetween(TURN, 2 * TURN, taps)).toEqual(route.eatenBetween(TURN, 2 * TURN, []));
  });

  it('la fruta aparece donde se tocó; si el toque no dice dónde o cae fuera de la pantalla de quien tocó, en algún punto de ella', () => {
    const route = buildRoute(options);
    const touched = { x: 0.97, y: 0.33 };
    const onOwnScreen = { device: 13, at: 5, gesture: { from: touched, to: touched, hold: 0 } };
    const onSomeoneElses = { device: 10, at: 5, gesture: { from: touched, to: touched, hold: 0 } };
    const placedAt = (tap: SceneTap) => route.fruitsAt(tap.at, [tap]).find((fruit) => fruit.device === tap.device)!.at;

    expect(placedAt(onOwnScreen)).toEqual(touched);
    expect(insideQuad(row[0]!, placedAt(onSomeoneElses))).toBe(true);
    expect(insideQuad(row[3]!, placedAt({ device: 13, at: 5 }))).toBe(true);
    expect(placedAt({ device: 13, at: 5 })).not.toEqual(touched);
  });

  it('las frutas que le ponen mientras va a buscar otra las come en orden, hasta un tope de pendientes', () => {
    const route = buildRoute(options);
    const burst: SceneTap[] = [10, 11, 12, 13, 10].map((device, k) => ({ device, at: 4 + k * 0.1 + (k === 4 ? 1 : 0) }));
    const eaten = route.eatenBetween(0, TURN, burst).filter((fruit) => fruit.device !== null);

    expect(placedBy(eaten)).toEqual([10, 11, 12]);
    expect(eaten).toHaveLength(PENDING);
    expect(route.canPlace(13, 4.3, burst.slice(0, 3))).toBe(false);
    expect(route.canPlace(13, eaten[0]!.eatenAt + 0.01, burst.slice(0, 3))).toBe(true);
  });

  it('los toques de quien no tiene pantalla no hacen nada, la sala espera un segundo entre toques del mismo y le guarda hasta un tope', () => {
    const route = buildRoute(options);
    const roomIsFull: SceneTap[] = Array.from({ length: MAX_TAPS_PER_DEVICE }, (_, k) => ({ device: 10, at: -60 + k }));

    expect(placedBy(route.eatenBetween(0, 20, [{ device: 99, at: 4.5 }]))).toEqual([]);
    expect(route.canPlace(99, 4.5, [])).toBe(false);
    expect(route.canPlace(10, 6.7, [{ device: 10, at: 6.5 }])).toBe(false);
    expect(route.canPlace(10, 7.6, [{ device: 10, at: 6.5 }])).toBe(true);
    expect(route.canPlace(10, 7.6, roomIsFull)).toBe(false);
    expect(route.canPlace(11, 7.6, roomIsFull)).toBe(true);
  });

  it('cada turno arranca con la serpiente en su recorrido, y un toque que no llegaría a comer antes de hundirse no pone nada', () => {
    const route = buildRoute(options);
    const tooLate = { device: 13, at: TURN - 0.4 };
    const inTime = { device: 13, at: TURN / 2 };
    const olderTurn: SceneTap[] = Array.from({ length: 40 }, (_, k) => ({ device: ownerOfEachScreen[k % 4]!, at: 1 + k * 1.3 }));
    const nextTurn = Array.from({ length: 80 }, (_, k) => TURN + k * 0.5);

    const barelyInTime = Array.from({ length: 40 }, (_, k) => TURN - DIVE - k * 0.25).find((at) => route.canPlace(13, at, []))!;
    const lastMeal = route.eatenBetween(0, TURN, [{ device: 13, at: barelyInTime }]).find((fruit) => fruit.device === 13)!;

    expect(route.canPlace(13, tooLate.at, [])).toBe(false);
    expect(lastMeal.eatenAt).toBeLessThanOrEqual(TURN - DIVE);
    expect(route.canPlace(13, barelyInTime + 0.25, [])).toBe(false);
    expect(placedBy(route.eatenBetween(0, 2 * TURN, [tooLate]))).toEqual([]);
    expect(placedBy(route.eatenBetween(0, 2 * TURN, [inTime]))).toEqual([13]);
    expect(placedBy(route.eatenBetween(0, TURN, olderTurn)).length).toBeGreaterThan(3);
    nextTurn.forEach((t) => expect(route.head(t, olderTurn)).toEqual(route.head(t, [])));
  });

  it('una pantalla que entra tarde, con solo los toques que guarda la sala, ve lo mismo que las demás', () => {
    const route = buildRoute(options);
    const everyTap: SceneTap[] = Array.from({ length: 400 }, (_, k) => ({ device: ownerOfEachScreen[(k * 7) % 4]!, at: 2 + k * 1.37 }));
    const window = TAP_WINDOWS.get('snake')!;
    for (let now = 200; now < 500; now += 3.1) {
      const kept = everyTap.filter((tap) => tap.at > now + TAP_LEAD_MS / 1000 - window && tap.at <= now + TAP_LEAD_MS / 1000);
      const known = everyTap.filter((tap) => tap.at <= now + TAP_LEAD_MS / 1000);

      expect(route.bodyAt(now, kept, 0.05)).toEqual(route.bodyAt(now, known, 0.05));
      expect(route.fruitsAt(now, kept)).toEqual(route.fruitsAt(now, known));
      expect(route.lengthAt(now, kept)).toBe(route.lengthAt(now, known));
      expect(route.presenceAt(now, kept)).toBe(route.presenceAt(now, known));
      expect(route.eatenBetween(now - 3.1, now, kept)).toEqual(route.eatenBetween(now - 3.1, now, known));
    }
  });

  it('lo que se ve en cada momento sale de los toques que había, aunque lleguen muchos seguidos', () => {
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

    expect(measured).toBeGreaterThanOrEqual(route.lengthAt(0, []) * 0.15 - 0.01);
    expect(route.bodyAt(-3, [], 0.02)).toEqual(body);
  });

  it('el cuerpo crece con cada fruta y al cerrar la vuelta se achica de a poco', () => {
    const lengths = Array.from({ length: 2000 }, (_, k) => lengthAt((k * 2.5 * CYCLE * SEG) / 2000));
    const largestJump = Math.max(...lengths.slice(1).map((length, k) => Math.abs(length - lengths[k]!)));
    const route = buildRoute(options);
    const fifthFruit = route.eatenBetween(0, 60, [])[4]!;
    const tap = [{ device: 12, at: 5.3 }];
    const tapped = route.eatenBetween(0, 60, tap).find((fruit) => fruit.device === 12)!;

    expect(lengthAt(5 * SEG + 0.1)).toBeGreaterThan(lengthAt(0.1));
    expect(lengthAt((CYCLE - 0.5) * SEG)).toBeGreaterThan(lengthAt((CYCLE + 1.5) * SEG));
    expect(largestJump).toBeLessThanOrEqual(lengthAt(SEG) - lengthAt(0) + 1e-9);
    expect(route.lengthAt(fifthFruit.eatenAt + 0.01, [])).toBeGreaterThan(route.lengthAt(fifthFruit.eatenAt - 0.01, []));
    expect(route.lengthAt(tapped.eatenAt + 0.01, tap)).toBeGreaterThan(route.lengthAt(tapped.eatenAt - 0.01, tap));
    expect(route.lengthAt(tap[0]!.at + 0.01, tap)).toBe(route.lengthAt(tap[0]!.at - 0.01, tap));
  });

  it('el cuerpo sigue el camino que hizo la cabeza, también el de una salida de hace un rato, y mide lo que le toca', () => {
    const route = buildRoute(options);
    const olderTap = [{ device: 12, at: 27.5 }];
    const body = route.bodyAt(30, olderTap, 0.02);
    const measured = body.slice(1).reduce((sum, point, k) => sum + distance(point.at, body[k]!.at), 0);

    expect(body[0]!.at).toEqual(route.head(30, olderTap));
    expect(body).not.toEqual(route.bodyAt(30, [], 0.02));
    body.forEach((point) => expect(point.at).toEqual(route.head(point.time, olderTap)));
    expect(measured).toBeGreaterThanOrEqual(route.lengthAt(30, olderTap) * 0.15 - 0.01);
  });
});
