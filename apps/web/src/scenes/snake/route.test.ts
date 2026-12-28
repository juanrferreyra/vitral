import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { MAX_TAPS_PER_DEVICE, TAP_LEAD_MS, TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { BASE, buildRoute, DIVE, EMERGE, GOLD, HOLD_FOR_MUSHROOM, KINDS, LONGEST, MUSHROOM, PENDING, RELEVANT, SHED, SPEED, TURN } from './route';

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

    unchanged.forEach((t) => expect(route.head(t, [tap])).toEqual(route.head(t, [])));
    expect(insideQuad(row[3]!, tapped.at)).toBe(true);
    expect(route.fruitsAt(tap.at - 0.01, [tap]).some((fruit) => fruit.device !== null)).toBe(false);
    expect(distance(route.head(tap.at + 0.2, [tap]), route.head(tap.at + 0.2, []))).toBeGreaterThan(0);
    expect(distance(route.head(tapped.eatenAt, [tap]), tapped.at)).toBeLessThan(1e-9);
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

  it('si la desvían cuando ya salió de una fruta de su recorrido rumbo a la siguiente, no vuelve a comerse la que dejó atrás', () => {
    const scenarios = [9, 31, 58, 104].flatMap((seed) => {
      const route = buildRoute({ ...options, seed });
      const first = { device: 13, at: 3.2 };
      const rejoined = route.eatenBetween(0, TURN, [first]).filter((fruit) => fruit.device === null && fruit.eatenAt > first.at);
      return [0.15, 0.6, 1.1].map((later) => ({ route, taps: [first, { device: 11, at: rejoined[0]!.eatenAt + later }, { device: 12, at: rejoined[0]!.eatenAt + later + 6 }] }));
    });

    scenarios.forEach(({ route, taps }) => {
      const fromRoute = route.eatenBetween(0, TURN - DIVE, taps).filter((fruit) => fruit.device === null).map((fruit) => fruit.index);
      expect(fromRoute.length).toBeGreaterThan(3);
      expect(fromRoute).toEqual(fromRoute.map((_, k) => fromRoute[0]! + k));
    });
  });

  it('un toque no cambia el largo, las mudas ni las frutas de antes de él, aunque después haya hongos y más toques', () => {
    const route = buildRoute(options);
    const mushroom = { from: { x: 0.7, y: 0.35 }, to: { x: 0.7, y: 0.35 }, hold: 1 };
    const taps: SceneTap[] = [{ device: 13, at: 3.2 }, { device: 12, at: 8.4, gesture: mushroom }, { device: 10, at: 15.7 }, { device: 11, at: 16.9 }, { device: 12, at: 24.3, gesture: mushroom }];
    const seenAt = (time: number, known: SceneTap[]) => ({ length: route.lengthAt(time, known), molts: route.moltsAt(time, known), fruits: route.fruitsAt(time, known), head: route.head(time, known) });

    taps.forEach((tap, k) => {
      const justBefore = tap.at - 0.001;
      expect(seenAt(justBefore, taps)).toEqual(seenAt(justBefore, taps.slice(0, k)));
      expect(route.eatenBetween(0, justBefore, taps)).toEqual(route.eatenBetween(0, justBefore, taps.slice(0, k)));
    });
  });

  it('la que vuelve a salir después de hundirse no deja una piel que nunca mudó', () => {
    const route = buildRoute(options);
    const step = 0.05;
    const firstMolt = Array.from({ length: 8000 }, (_, k) => k * step).find((time) => route.moltsAt(time, []) === 1)!;
    const turn = Math.floor(firstMolt / TURN);
    const diverted = [{ device: 12, at: turn * TURN + 1 }];
    const afterSurfacing = (turn + 1) * TURN + 0.5;
    const moltedLateInTurn = Array.from({ length: 400 }, (_, k) => 5 + k).map((seed) => {
      const other = buildRoute({ ...options, seed });
      const molt = Array.from({ length: 5000 }, (_, k) => k * 0.1).find((time) => other.moltsAt(time, []) === 1);
      return { other, molt };
    }).find(({ molt }) => molt !== undefined && molt % TURN > TURN - 3)!;
    const lateTurn = Math.floor(moltedLateInTurn.molt! / TURN);
    const justSurfaced = (lateTurn + 1) * TURN + 0.5;

    expect(route.lastMolt(afterSurfacing, diverted)).toBeNull();
    expect(moltedLateInTurn.other.lastMolt(justSurfaced, [])).not.toBeNull();
    expect(moltedLateInTurn.other.lastMolt(justSurfaced, [{ device: 12, at: lateTurn * TURN + 1 }])).toBeNull();
  });

  it('nunca dobla en seco: va a buscar la fruta con una curva, aunque se la pongan justo atrás, al costado o mientras va por otra', () => {
    const route = buildRoute(options);
    const stride = 0.01;
    const sharpestTurn = (taps: SceneTap[], from: number, to: number) => {
      const heads = Array.from({ length: Math.round((to - from) / stride) + 1 }, (_, k) => route.head(from + k * stride, taps));
      const courses = heads.slice(1).map((head, k) => Math.atan2(head.y - heads[k]!.y, head.x - heads[k]!.x));
      return Math.max(...courses.slice(1).map((course, k) => Math.abs(Math.atan2(Math.sin(course - courses[k]!), Math.cos(course - courses[k]!)))));
    };
    const around = (time: number) => {
      const [head, earlier] = [route.head(time, []), route.head(time - 0.3, [])];
      const beside = { x: head.x + (head.y - earlier.y), y: head.y - (head.x - earlier.x) };
      const justAhead = { x: head.x + 0.2 * (head.x - earlier.x), y: head.y + 0.2 * (head.y - earlier.y) };
      return [earlier, beside, justAhead].flatMap((spot) => {
        const owner = ownerOfEachScreen[row.findIndex((quad) => insideQuad(quad, spot))];
        return owner === undefined ? [] : [{ device: owner, at: time, gesture: { from: spot, to: spot, hold: 0 } }];
      });
    };
    const awkwardFruits = Array.from({ length: 230 }, (_, k) => 2 + k * 0.1).flatMap(around);
    const backOnRoute = (tap: SceneTap) => route.eatenBetween(tap.at, tap.at + 45, [tap]).filter((fruit) => fruit.device === null)[1]!.eatenAt;
    const chained: SceneTap[] = [{ device: 13, at: 3.2 }, { device: 10, at: 3.9 }, { device: 12, at: 4.4 }, { device: 11, at: 9.7 }];

    expect(awkwardFruits.length).toBeGreaterThan(200);
    awkwardFruits.forEach((tap) => expect(sharpestTurn([tap], tap.at - 0.2, backOnRoute(tap) + 1)).toBeLessThan(0.6));
    expect(sharpestTurn(chained, 2, 30)).toBeLessThan(0.6);
    expect(sharpestTurn([], 0, 30)).toBeLessThan(0.6);
  });

  it('entre todas las pantallas reparten los tipos de fruta: con pocas cada una pone varios, y mantener apretado pone un hongo', () => {
    const kindsPlacedBy = (screens: Vec2[][], owners: number[], device: number) => {
      const route = buildRoute({ screens, seed: 4, owners, scale: 0.15 });
      return new Set(Array.from({ length: 40 }, (_, k) => 2 + k * 0.31).map((at) => route.fruitsAt(at, [{ device, at }]).find((fruit) => fruit.device === device)!.kind));
    };
    const pair = row.slice(0, 2);
    const eight = Array.from({ length: 8 }, (_, k) => screenAt(k * 0.3, 0.3));
    const eightOwners = eight.map((_, k) => 20 + k);
    const route = buildRoute(options);
    const held = (hold: number) => ({ device: 12, at: 5.3, gesture: { from: { x: 0.7, y: 0.35 }, to: { x: 0.7, y: 0.35 }, hold } });
    const placedKind = (tap: SceneTap) => route.fruitsAt(tap.at, [tap]).find((fruit) => fruit.device === 12)!.kind;

    expect(kindsPlacedBy(pair, [10, 11], 10)).toEqual(new Set([0, 2, 4]));
    expect(kindsPlacedBy(pair, [10, 11], 11)).toEqual(new Set([1, 3, 5]));
    expect(kindsPlacedBy([row[0]!], [10], 10).size).toBe(KINDS);
    expect(new Set(ownerOfEachScreen.flatMap((device) => [...kindsPlacedBy(row, ownerOfEachScreen, device)])).size).toBe(KINDS);
    eightOwners.forEach((device) => expect(kindsPlacedBy(eight, eightOwners, device).size).toBe(1));
    expect(new Set(eightOwners.flatMap((device) => [...kindsPlacedBy(eight, eightOwners, device)])).size).toBe(KINDS);
    expect(placedKind(held(HOLD_FOR_MUSHROOM + 0.01))).toBe(MUSHROOM);
    expect(placedKind(held(HOLD_FOR_MUSHROOM - 0.01))).toBeLessThan(KINDS);
    expect(placedKind(held(HOLD_FOR_MUSHROOM - 0.01))).toBe(placedKind({ device: 12, at: 5.3 }));
  });

  it('crece con cada fruta, más con la dorada, y un hongo la achica de a poco, nunca por debajo de como empezó', () => {
    const route = buildRoute(options);
    const settle = 2;
    const onTime = route.eatenBetween(0, 200, []);
    const growthFrom = (fruit: { eatenAt: number }, taps: SceneTap[]) => route.lengthAt(fruit.eatenAt + settle, taps) - route.lengthAt(fruit.eatenAt - 0.01, taps);
    const common = onTime.slice(1, 12).find((fruit, k) => fruit.kind < KINDS && onTime[k + 2]!.eatenAt - fruit.eatenAt > settle)!;
    const golden = onTime.find((fruit, k) => fruit.kind === GOLD && onTime[k + 1]!.eatenAt - fruit.eatenAt > settle && route.moltsAt(fruit.eatenAt + settle, []) === route.moltsAt(fruit.eatenAt - 1, []))!;
    const mushroomAt = (at: number): SceneTap => ({ device: 12, at, gesture: { from: { x: 0.7, y: 0.35 }, to: { x: 0.7, y: 0.35 }, hold: 1 } });
    const late = [mushroomAt(40)];
    const early = [mushroomAt(1.2)];
    const eatenLate = route.eatenBetween(0, 60, late).find((fruit) => fruit.kind === MUSHROOM)!;
    const eatenEarly = route.eatenBetween(0, 60, early).find((fruit) => fruit.kind === MUSHROOM)!;
    const whileShrinking = route.lengthAt(eatenLate.eatenAt + 0.4, late);

    expect(onTime.some((fruit) => fruit.kind === GOLD)).toBe(true);
    expect(new Set(onTime.filter((fruit) => fruit.kind < KINDS).map((fruit) => fruit.kind)).size).toBe(KINDS);
    expect(onTime[0]!.kind).toBeLessThan(KINDS);
    expect(growthFrom(common, [])).toBeGreaterThan(0);
    expect(growthFrom(golden, [])).toBeGreaterThan(2.5 * growthFrom(common, []));
    expect(route.lengthAt(eatenLate.eatenAt + settle, late)).toBeLessThan(route.lengthAt(eatenLate.eatenAt - 0.01, late) - 3 * growthFrom(common, []));
    expect(whileShrinking).toBeLessThan(route.lengthAt(eatenLate.eatenAt - 0.01, late));
    expect(whileShrinking).toBeGreaterThan(route.lengthAt(eatenLate.eatenAt + settle, late));
    expect(route.lengthAt(eatenEarly.eatenAt + settle, early)).toBeCloseTo(BASE);
    expect(route.lengthAt(late[0]!.at + 0.01, late)).toBeCloseTo(route.lengthAt(late[0]!.at - 0.01, late), 3);
  });

  it('cuando no da más de larga muda la piel: queda chica, con otro color, y la piel vieja se ve un rato', () => {
    const route = buildRoute(options);
    const step = 0.05;
    const lengths = Array.from({ length: 8000 }, (_, k) => route.lengthAt(k * step, []));
    const firstMolt = Array.from({ length: 8000 }, (_, k) => k * step).find((time) => route.moltsAt(time, []) === 1)!;
    const largestJump = Math.max(...lengths.slice(1).map((length, k) => Math.abs(length - lengths[k]!)));

    expect(firstMolt).toBeGreaterThan(90);
    expect(Math.max(...lengths)).toBeLessThan(LONGEST);
    expect(Math.max(...lengths)).toBeGreaterThan(LONGEST - 0.2);
    expect(Math.min(...lengths)).toBeCloseTo(BASE);
    expect(largestJump).toBeLessThan(0.3);
    expect(route.lengthAt(firstMolt - 0.1, [])).toBeGreaterThan(LONGEST - 0.2);
    expect(route.lengthAt(firstMolt + 3, [])).toBeLessThan(BASE + 0.2);
    expect(route.lastMolt(firstMolt - 0.1, [])).toBeNull();
    expect(route.lastMolt(firstMolt + 1, [])).toBeCloseTo(firstMolt, 1);
    expect(route.lastMolt(firstMolt + SHED + 0.1, [])).toBeNull();
    expect(route.moltsAt(lengths.length * step, [])).toBeGreaterThan(1);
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
