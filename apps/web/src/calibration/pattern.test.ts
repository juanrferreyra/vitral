import { describe, expect, it } from 'vitest';
import { patternLayout } from './pattern';

describe('patrón de marcadores', () => {
  it.each([
    [390, 844],
    [844, 390],
    [1024, 768],
    [1371, 913],
    [601, 1003],
  ])('en %ix%i informa cada marcador en píxeles enteros, que es donde dibuja su borde exterior', (width, height) => {
    const edges = patternLayout(2, width, height).flatMap((marker) => marker.corners.flatMap((corner) => [corner.x * width, corner.y * height]));

    edges.forEach((edge) => expect(Math.abs(edge - Math.round(edge))).toBeLessThan(1e-9));
  });
});
