import { describe, expect, it } from 'vitest';
import { invert, polygonArea, project, rotatedCorners, screenQuad, type Mat3, type RotatedRect, type Vec2 } from '@vitral/shared/geometry';
import { cameraFor, plainFraming, START_VIEW, zoomed, zoomFor } from '../scenes/blackhole/well';
import { applyMessage, createRoom, parseClientMessage, PROTOCOL_VERSION, type ClientMessage, type RoomState } from '@vitral/shared/protocol';
import { calibratedScreens, coverScreens, dragPlace, dragView, movePlace, overviewHomography, photoless, pinch, rotateAround, sceneContent, screenAt, soloFit, soloStart, staleScene, startFraming, startPlace, zoomAround } from './framing';

const square: RotatedRect = { x: 0, y: 0, width: 2, height: 1, rotation: 0 };

function expectClose(actual: Vec2, expected: Vec2) {
  expect(actual.x).toBeCloseTo(expected.x);
  expect(actual.y).toBeCloseTo(expected.y);
}

describe('gestos de encuadre', () => {
  it('con un dedo solo traslada', () => {
    const finger = { x: 0.5, y: 0.5 };
    const moved = { x: 0.8, y: 0.1 };

    const result = pinch(square, finger, finger, moved, moved);

    expect(result).toMatchObject({ width: 2, height: 1, rotation: 0 });
    expectClose(result, { x: 0.3, y: -0.4 });
  });

  it('el punto bajo cada dedo sigue bajo ese dedo al pellizcar y girar', () => {
    const prevA = { x: 0, y: 0 };
    const prevB = { x: 2, y: 0 };
    const curA = { x: 1, y: 1 };
    const curB = { x: 1, y: 5 };

    const result = pinch(square, prevA, prevB, curA, curB);
    const [topLeft, topRight] = rotatedCorners(result);

    expectClose(topLeft!, curA);
    expectClose(topRight!, curB);
    expect(result.rotation).toBeCloseTo(Math.PI / 2);
  });

  it('el zoom y la rotación dejan fijo el punto de anclaje', () => {
    const anchor = { x: 2, y: 1 };

    const [, , zoomedCorner] = rotatedCorners(zoomAround(square, anchor, 3));
    const [, , rotatedCorner] = rotatedCorners(rotateAround(square, anchor, 0.7));

    expectClose(zoomedCorner!, anchor);
    expectClose(rotatedCorner!, anchor);
  });
});

describe('encuadre de arranque', () => {
  const quads: Vec2[][] = [
    [{ x: 0, y: 0.3 }, { x: 0.2, y: 0.3 }, { x: 0.2, y: 0.42 }, { x: 0, y: 0.42 }],
    [{ x: 0.3, y: 0.35 }, { x: 0.5, y: 0.35 }, { x: 0.5, y: 0.47 }, { x: 0.3, y: 0.47 }],
  ];

  it('una escena arranca vista tal cual y una imagen cubre todas las pantallas', () => {
    const scene = sceneContent('river', quads, 1);

    expect(startFraming(scene, quads, 16 / 9)).toEqual(plainFraming(quads));
    expect(startFraming(scene, quads, 0.5)).toEqual(plainFraming(quads));
    expect(zoomFor(quads, startFraming(scene, quads, 16 / 9))).toEqual({ scale: 1, offset: { x: 0, y: 0 } });
    expect(startFraming({ kind: 'testImage' }, quads, 16 / 9)).toEqual(coverScreens(quads, 16 / 9));
  });

  it('el agujero negro arranca achicado, con el horizonte a la vista arriba de las pantallas', () => {
    const plain = plainFraming(quads);
    const zoom = zoomFor(quads, startFraming(sceneContent('blackhole', quads, 1), quads, 16 / 9));
    const horizonSeen = zoomed(zoom, { x: 0, y: cameraFor(quads).horizon }).y;
    const middleSeen = zoomed(zoom, { x: plain.x + plain.width / 2, y: plain.y + plain.height / 2 });

    expect(zoom.scale).toBeLessThan(1);
    expect(zoom.scale).toBeGreaterThanOrEqual(START_VIEW.smallest);
    expect(horizonSeen).toBeCloseTo(plain.y + START_VIEW.horizon * plain.height, 12);
    expect(middleSeen.x).toBeCloseTo(plain.x + plain.width / 2, 12);
    expect(middleSeen.y).toBeGreaterThanOrEqual(plain.y + START_VIEW.center * plain.height);
    expect(middleSeen.y).toBeLessThanOrEqual(plain.y + START_VIEW.lowest * plain.height);
  });

  it('en una sola pantalla el centro queda apenas por debajo del medio', () => {
    const single = [quads[0]!];
    const plain = plainFraming(single);
    const zoom = zoomFor(single, startFraming(sceneContent('blackhole', single, 1), single, 16 / 9));
    const middleSeen = zoomed(zoom, { x: plain.x + plain.width / 2, y: plain.y + plain.height / 2 });

    expect(zoomed(zoom, { x: 0, y: cameraFor(single).horizon }).y).toBeCloseTo(plain.y + START_VIEW.horizon * plain.height, 12);
    expect(middleSeen.y).toBeCloseTo(plain.y + START_VIEW.center * plain.height, 12);
  });

  it('en una fila de tres teléfonos acostados el horizonte sigue a la vista', () => {
    const phonesInRow = [0, 0.33, 0.66].map((x) => [{ x, y: 0.4 }, { x: x + 0.32, y: 0.4 }, { x: x + 0.32, y: 0.58 }, { x, y: 0.58 }]);
    const plain = plainFraming(phonesInRow);
    const zoom = zoomFor(phonesInRow, startFraming(sceneContent('blackhole', phonesInRow, 1), phonesInRow, 16 / 9));
    const horizonSeen = zoomed(zoom, { x: 0, y: cameraFor(phonesInRow).horizon }).y;

    expect(horizonSeen).toBeGreaterThan(plain.y);
    expect(horizonSeen).toBeLessThan(plain.y + 0.2 * plain.height);
  });

  it('en una fila muy ancha no achica el agujero hasta perderlo ni lo saca de las pantallas', () => {
    const wideRow = [0, 0.25, 0.5, 0.75].map((x) => [{ x, y: 0.4 }, { x: x + 0.2, y: 0.4 }, { x: x + 0.2, y: 0.5 }, { x, y: 0.5 }]);
    const plain = plainFraming(wideRow);
    const zoom = zoomFor(wideRow, startFraming(sceneContent('blackhole', wideRow, 1), wideRow, 16 / 9));
    const middleSeen = zoomed(zoom, { x: plain.x + plain.width / 2, y: plain.y + plain.height / 2 });

    expect(zoom.scale).toBeCloseTo(START_VIEW.smallest, 12);
    expect(middleSeen.y).toBeCloseTo(plain.y + START_VIEW.lowest * plain.height, 12);
  });
});

describe('gestos sin giro', () => {
  it('un pellizco torcido sin giro escala alrededor de los dedos y no corre la escena de costado', () => {
    const start: RotatedRect = { x: 0, y: 0, width: 1, height: 0.5, rotation: 0 };
    const [leftFinger, rightFinger] = [{ x: 0.3, y: 0.25 }, { x: 0.7, y: 0.25 }];
    const [leftTurned, rightTurned] = [{ x: 0.3, y: 0.35 }, { x: 0.7, y: 0.15 }];
    const upright = pinch(start, leftFinger, rightFinger, leftTurned, rightTurned, true);
    const turned = pinch(start, leftFinger, rightFinger, leftTurned, rightTurned);
    const centerOf = (f: RotatedRect) => ({ x: f.x + f.width / 2, y: f.y + f.height / 2 });

    expect(upright.rotation).toBe(0);
    expect(turned.rotation).not.toBe(0);
    expect(centerOf(upright).x).toBeCloseTo(0.5, 12);
    expect(centerOf(upright).y).toBeCloseTo(0.25, 12);
    expect(upright.width).toBeCloseTo(Math.hypot(0.4, 0.2) / 0.4, 12);
  });
});

describe('ubicarse a mano', () => {
  const phone = { width: 400, height: 800 };
  const start: Mat3 = [0.5, 0, 0.1, 0, 1, 0.2, 0, 0, 1];
  const seenAt = (view: Mat3, finger: Vec2) => project(view, { x: finger.x / phone.width, y: finger.y / phone.height });
  const screenOf = (id: string, number: number, homography: number[], status: 'ok' | 'manual' | 'overview' = 'ok') => ({
    id,
    name: id,
    number,
    connected: true,
    ready: true,
    viewport: { width: 400, height: 800, dpr: 2 },
    calibration: { status, markers: 0, homography },
  });
  const roomOf = (...devices: RoomState['devices']): RoomState => ({ code: 'ABCD', createdAt: 0, updatedAt: 0, phase: 'showing', devices });
  const left = [0.2, 0, 0.1, 0, 0.4, 0.1, 0, 0, 1];
  const right = [0.2, 0, 0.6, 0, 0.4, 0.1, 0, 0, 1];

  it('la vista entera muestra todas las pantallas ubicadas, con aire y sin deformar', () => {
    const quads = [screenQuad(left as unknown as Mat3), screenQuad(right as unknown as Mat3)];
    const portrait = screenQuad(overviewHomography(quads, 0.5));
    const landscape = screenQuad(overviewHomography(quads, 2));
    const everyCorner = quads.flat();
    const inside = (view: Vec2[], p: Vec2) => p.x > view[0]!.x && p.x < view[1]!.x && p.y > view[0]!.y && p.y < view[2]!.y;

    everyCorner.forEach((corner) => expect(inside(portrait, corner) && inside(landscape, corner)).toBe(true));
    expect((portrait[1]!.x - portrait[0]!.x) / (portrait[2]!.y - portrait[1]!.y)).toBeCloseTo(0.5);
    expect((landscape[1]!.x - landscape[0]!.x) / (landscape[2]!.y - landscape[1]!.y)).toBeCloseTo(2);
    expect(screenQuad(overviewHomography([], 1))[0]!.x).toBeLessThan(0);
  });

  it('con un dedo la escena sigue al dedo; con dos, lo que estaba bajo cada dedo sigue bajo ese dedo', () => {
    const [fingerA, fingerB] = [{ x: 100, y: 200 }, { x: 300, y: 600 }];
    const [movedA, movedB] = [{ x: 60, y: 350 }, { x: 380, y: 420 }];
    const dragged = dragView(start, phone, fingerA, fingerA, movedA, movedA);
    const pinched = dragView(start, phone, fingerA, fingerB, movedA, movedB);

    expectClose(seenAt(dragged, movedA), seenAt(start, fingerA));
    expectClose(seenAt(dragged, { x: movedA.x + 50, y: movedA.y }), seenAt(start, { x: fingerA.x + 50, y: fingerA.y }));
    expectClose(seenAt(pinched, movedA), seenAt(start, fingerA));
    expectClose(seenAt(pinched, movedB), seenAt(start, fingerB));
    expect(dragView(start, phone, fingerA, fingerB, fingerA, fingerB)).toEqual(start.map((value) => expect.closeTo(value, 9)));
  });

  it('en el mapa el recuadro propio sigue a los dedos: lo que tenía bajo cada dedo sigue bajo ese dedo, y el mapa no se mueve', () => {
    const map: Mat3 = [2, 0, -0.5, 0, 4, -1, 0, 0, 1];
    const place: Mat3 = [0.3, 0, 0.2, 0, 0.6, 0.5, 0, 0, 1];
    const onMap = (point: Vec2) => project(map, { x: point.x / phone.width, y: point.y / phone.height });
    const insidePlace = (at: Mat3, canvasPoint: Vec2) => project(invert(at)!, canvasPoint);
    const [fingerA, fingerB] = [{ x: 150, y: 420 }, { x: 190, y: 470 }];
    const [movedA, movedB] = [{ x: 220, y: 300 }, { x: 310, y: 330 }];
    const slid = dragPlace(place, map, phone, fingerA, fingerA, movedA, movedA);
    const pinched = dragPlace(place, map, phone, fingerA, fingerB, movedA, movedB);

    expectClose(insidePlace(slid, onMap(movedA)), insidePlace(place, onMap(fingerA)));
    expect(polygonArea(screenQuad(slid))).toBeCloseTo(polygonArea(screenQuad(place)));
    expectClose(insidePlace(pinched, onMap(movedA)), insidePlace(place, onMap(fingerA)));
    expectClose(insidePlace(pinched, onMap(movedB)), insidePlace(place, onMap(fingerB)));
    expect(polygonArea(screenQuad(pinched))).toBeGreaterThan(polygonArea(screenQuad(place)));
    expect(dragPlace(place, [0, 0, 0, 0, 0, 0, 0, 0, 1], phone, fingerA, fingerA, movedA, movedA)).toEqual(place);
  });

  it('sobre la foto el contorno de una pantalla sigue a los dedos de quien dirige, sin deformarse', () => {
    const place: Mat3 = [0.3, 0.02, 0.2, -0.01, 0.6, 0.5, 0.05, 0, 1];
    const insidePlace = (at: Mat3, canvasPoint: Vec2) => project(invert(at)!, canvasPoint);
    const [fingerA, fingerB] = [{ x: 0.3, y: 0.7 }, { x: 0.4, y: 0.9 }];
    const [movedA, movedB] = [{ x: 0.6, y: 0.2 }, { x: 0.9, y: 0.3 }];
    const slid = movePlace(place, fingerA, fingerA, movedA, movedA);
    const pinched = movePlace(place, fingerA, fingerB, movedA, movedB);
    const [corner, next] = screenQuad(place);
    const [slidCorner, slidNext] = screenQuad(slid);

    expectClose(insidePlace(slid, movedA), insidePlace(place, fingerA));
    expectClose({ x: slidNext!.x - slidCorner!.x, y: slidNext!.y - slidCorner!.y }, { x: next!.x - corner!.x, y: next!.y - corner!.y });
    expectClose(insidePlace(pinched, movedA), insidePlace(place, fingerA));
    expectClose(insidePlace(pinched, movedB), insidePlace(place, fingerB));
    expect(polygonArea(screenQuad(pinched)) / polygonArea(screenQuad(place))).toBeCloseTo(2);
  });

  it('al tocar la foto se agarra la pantalla que está bajo el dedo, y la más chica si hay dos encimadas', () => {
    const tablet = { deviceId: 'tablet', quad: screenQuad([0.6, 0, 0, 0, 0.4, 0, 0, 0, 1]) };
    const phoneOnTablet = { deviceId: 'celu-encimado', quad: screenQuad([0.1, 0, 0.2, 0, 0.2, 0.1, 0, 0, 1]) };
    const apart = { deviceId: 'celu-aparte', quad: screenQuad([0.1, 0, 0.8, 0, 0.2, 0.5, 0, 0, 1]).reverse() };
    const screens = [tablet, phoneOnTablet, apart];

    expect(screenAt(screens, { x: 0.25, y: 0.2 })?.deviceId).toBe('celu-encimado');
    expect(screenAt(screens, { x: 0.5, y: 0.2 })?.deviceId).toBe('tablet');
    expect(screenAt(screens, { x: 0.85, y: 0.6 })?.deviceId).toBe('celu-aparte');
    expect(screenAt(screens, { x: 0.7, y: 0.6 })).toBeUndefined();
  });

  it('la pantalla que ya está agarrada no se suelta por tener otra igual debajo', () => {
    const calibrated = { deviceId: 'celu-calibrado', quad: screenQuad([0.2, 0, 0.4, 0, 0.4, 0.1, 0, 0, 1]) };
    const justPlaced = { deviceId: 'celu-recién-ubicado', quad: screenQuad([0.2, 0, 0.4, 0, 0.4, 0.1, 0, 0, 1]) };
    const screens = [calibrated, justPlaced];
    const onBoth = { x: 0.5, y: 0.3 };

    expect(screenAt(screens, onBoth)?.deviceId).toBe('celu-calibrado');
    expect(screenAt(screens, onBoth, justPlaced)?.deviceId).toBe('celu-recién-ubicado');
    expect(screenAt(screens, { x: 0.9, y: 0.9 }, justPlaced)).toBeUndefined();
  });

  it('el lugar de arranque tiene el tamaño típico de las demás pantallas, la proporción propia y queda en el medio', () => {
    const small = screenQuad([0.1, 0, 0, 0, 0.2, 0, 0, 0, 1]);
    const typical = screenQuad([0.2, 0, 0.4, 0, 0.4, 0, 0, 0, 1]);
    const tablet = screenQuad([0.6, 0, 1, 0, 0.5, 0, 0, 0, 1]);
    const amongThree = screenQuad(startPlace([small, typical, tablet], 0.5));
    const [first, wide, , below] = amongThree;
    const alone = screenQuad(startPlace([], 2));

    expect(polygonArea(amongThree)).toBeCloseTo(0.08);
    expect((wide!.x - first!.x) / (below!.y - first!.y)).toBeCloseTo(0.5);
    expectClose({ x: (first!.x + wide!.x) / 2, y: (first!.y + below!.y) / 2 }, { x: 0.8, y: 0.25 });
    expect((alone[1]!.x - alone[0]!.x) / (alone[3]!.y - alone[0]!.y)).toBeCloseTo(2);
    expectClose({ x: (alone[0]!.x + alone[1]!.x) / 2, y: (alone[0]!.y + alone[3]!.y) / 2 }, { x: 0.5, y: 0.5 });
  });

  it('quien mira la escena entera no cuenta como pantalla del juego, y la escena avisa si falta alguien o alguien cambió de lugar', () => {
    const playing = roomOf(screenOf('a', 0, left), screenOf('b', 1, right));
    const screens = calibratedScreens(playing);
    const content = sceneContent('river', screens.map((screen) => screen.quad), 5, screens.map((screen) => screen.owner));
    const withWatcher = roomOf(...playing.devices, screenOf('c', 2, [1, 0, 0, 0, 1, 0, 0, 0, 1], 'overview'));
    const withNewcomer = roomOf(...playing.devices, screenOf('c', 2, [0.2, 0, 0.35, 0, 0.4, 0.5, 0, 0, 1], 'manual'));
    const nudged = roomOf(screenOf('a', 0, [0.2, 0, 0.101, 0, 0.4, 0.1, 0, 0, 1]), screenOf('b', 1, right));
    const relocated = roomOf(screenOf('a', 0, [0.2, 0, 0.1, 0, 0.4, 0.6, 0, 0, 1], 'manual'), screenOf('b', 1, right));

    expect(calibratedScreens(withWatcher).map((screen) => screen.owner)).toEqual([0, 1]);
    expect(staleScene(content, playing)).toEqual({ outside: 0, moved: false });
    expect(staleScene(content, withWatcher)).toEqual({ outside: 0, moved: false });
    expect(staleScene(content, withNewcomer)).toEqual({ outside: 1, moved: false });
    expect(staleScene(content, nudged)).toEqual({ outside: 0, moved: false });
    expect(staleScene(content, relocated)).toEqual({ outside: 0, moved: true });
    expect(staleScene(content, roomOf(screenOf('b', 1, right)))).toEqual({ outside: 0, moved: true });
    expect(staleScene({ kind: 'testImage' }, withNewcomer)).toEqual({ outside: 0, moved: false });
  });
});

describe('función sin foto', () => {
  const phone = { width: 390, height: 844 };
  const alone = 'device-sola-1';
  const friend = 'device-amiga-2';

  function lobbyWith(...deviceIds: string[]): RoomState {
    return deviceIds.reduce((room, id) => send(room, id, [{ type: 'hello', v: PROTOCOL_VERSION, deviceId: id, secret: `${id}-secret-value`, name: 'Celu', viewport: { ...phone, dpr: 3 } }]), createRoom('ABCD', 0));
  }

  function send(room: RoomState, deviceId: string, messages: ClientMessage[]): RoomState {
    return messages.reduce((current, message) => {
      const overTheWire = parseClientMessage(JSON.parse(JSON.stringify(message)));
      if (!overTheWire) throw new Error(`La sala no entendería el mensaje ${message.type}`);
      const result = applyMessage(current, deviceId, overTheWire, 1);
      if (!result.ok) throw new Error(result.message);
      return result.room;
    }, room);
  }

  it('una pantalla sola arranca la función sin que nadie la fotografíe y ocupa el lienzo entero', () => {
    const started = send(lobbyWith(alone), alone, soloStart(phone, 0, 7));
    const fit = soloFit(started.content, phone.width / phone.height, 0);
    const fitted = send(started, alone, fit);
    const [screen] = calibratedScreens(fitted);
    const content = fitted.content;

    expect(started).toMatchObject({ phase: 'showing', directorId: alone, playback: { playing: true } });
    expect(calibratedScreens(started)).toEqual([]);
    expect(screen?.owner).toBe(0);
    expect(screen?.quad[2]!.x).toBeCloseTo(1);
    expect(screen?.quad[2]!.y).toBeCloseTo(phone.height / phone.width);
    expect(content).toMatchObject({ kind: 'scene', id: 'fireworks', seed: 7, owners: [0] });
    expect(content?.kind === 'scene' && content.screens).toEqual([screen?.quad]);
    expect(fit.map((message) => message.type)).toEqual(['place']);
    expect(fitted.playback?.playing).toBe(true);
    expect(staleScene(content, fitted)).toEqual({ outside: 0, moved: false });
  });

  it('al girar el teléfono la pantalla sola vuelve a ocupar todo, con la misma escena armada a su nueva medida', () => {
    const upright = send(lobbyWith(alone), alone, soloStart(phone, 0, 7));
    const river = sceneContent('river', [screenQuad([1, 0, 0, 0, 2, 0, 0, 0, 1])], 31, [0]);
    const choseRiver = send(upright, alone, [...soloFit(upright.content, phone.width / phone.height, 0), { type: 'setContent', content: river }, { type: 'play' }]);
    const turned = send(choseRiver, alone, [{ type: 'viewport', viewport: { width: phone.height, height: phone.width, dpr: 3 } }]);
    const refitted = send(turned, alone, soloFit(turned.content, phone.height / phone.width, 0));
    const [screen] = calibratedScreens(refitted);

    expect(calibratedScreens(turned)).toEqual([]);
    expect(screen?.quad[2]!.y).toBeCloseTo(phone.width / phone.height);
    expect(refitted.content).toMatchObject({ kind: 'scene', id: 'river', seed: 31, owners: [0] });
    expect(refitted.content?.kind === 'scene' && refitted.content.screens).toEqual([screen?.quad]);
    expect(refitted.playback?.playing).toBe(true);
  });

  it('sin escena, la pantalla sola igual ocupa el lienzo; un video se vuelve a encuadrar para cubrirla', () => {
    const wide = 2;
    const video = { kind: 'video', id: 'vida' } as const;
    const [, reframe] = soloFit(video, wide, 0);

    expect(soloFit(undefined, wide, 0)).toEqual([{ type: 'place', status: 'manual', homography: [1, 0, 0, 0, 0.5, 0, 0, 0, 1] }]);
    expect(reframe).toMatchObject({ type: 'setContent', content: video, resume: true });
    expect(reframe?.type === 'setContent' && reframe.framing).toMatchObject({ x: 0, width: 1 });
  });

  it('una función es sin foto mientras ninguna pantalla haya sido ubicada por la cámara', () => {
    const withFriend = send(lobbyWith(alone, friend), alone, soloStart(phone, 0, 7));
    const friendByHand = send(withFriend, friend, [{ type: 'place', status: 'manual', homography: [0.3, 0, 0.2, 0, 0.6, 0.1, 0, 0, 1] }]);
    const photographed = send(lobbyWith(alone, friend), alone, [
      { type: 'claimDirector' },
      { type: 'calibration', photo: { width: 1280, height: 720 }, devices: { [friend]: { status: 'partial', markers: 2, homography: [0.3, 0, 0.2, 0, 0.6, 0.1, 0, 0, 1] } }, framing: { x: 0, y: 0, width: 1, height: 1, rotation: 0 }, content: { kind: 'testImage' } },
    ]);

    expect(photoless(lobbyWith(alone))).toBe(false);
    expect(photoless(withFriend)).toBe(true);
    expect(photoless(friendByHand)).toBe(true);
    expect(photoless(photographed)).toBe(false);
  });
});
