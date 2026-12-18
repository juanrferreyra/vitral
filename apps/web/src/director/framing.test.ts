import { describe, expect, it } from 'vitest';
import { rotatedCorners, type RotatedRect, type Vec2 } from '@vitral/shared/geometry';
import { pinch, rotateAround, zoomAround } from './framing';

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
