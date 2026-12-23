import { describe, expect, it } from 'vitest';
import { rotatedCorners, type RotatedRect, type Vec2 } from '@vitral/shared/geometry';
import { cameraFor, plainFraming, START_VIEW, zoomed, zoomFor } from '../scenes/blackhole/well';
import { coverScreens, pinch, rotateAround, sceneContent, startFraming, zoomAround } from './framing';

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
