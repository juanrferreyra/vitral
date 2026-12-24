import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { groundItems, groundMesh } from './ground';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

const grown = (quad: Vec2[], by: number): Vec2[] => [
  { x: quad[0]!.x - by, y: quad[0]!.y - by },
  { x: quad[1]!.x + by, y: quad[1]!.y - by },
  { x: quad[2]!.x + by, y: quad[2]!.y + by },
  { x: quad[3]!.x - by, y: quad[3]!.y + by },
];

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29)];
const scale = 0.15;

describe('suelo de la serpiente', () => {
  it('reparte tierra, piedras, pasto y flores en cada pantalla, apenas pasando el borde', () => {
    const items = groundItems(row, 7, scale);
    const nearEachScreen = row.map((quad) => items.filter((item) => insideQuad(grown(quad, 0.02), item.at)));

    expect(items.every((item) => row.some((quad) => insideQuad(grown(quad, 0.02), item.at)))).toBe(true);
    nearEachScreen.forEach((near) => expect(new Set(near.map((item) => item.kind))).toEqual(new Set(['patch', 'stone', 'grass', 'flower'])));
    expect(nearEachScreen.map((near) => near.length)).toEqual([36, 36, 36]);
    expect(items.some((item) => !row.some((quad) => insideQuad(quad, item.at)))).toBe(true);
  });

  it('sale igual de la misma semilla y distinto de otra, así todas las pantallas dibujan el mismo suelo', () => {
    expect(groundItems(row, 7, scale)).toEqual(groundItems(row, 7, scale));
    expect(groundItems(row, 8, scale)).not.toEqual(groundItems(row, 7, scale));
  });

  it('pinta las manchas debajo de todo y deja el pasto y las flores derechos', () => {
    const items = groundItems(row, 7, scale);
    const paintOrder = items.map((item) => item.kind).filter((kind, k, all) => k === 0 || kind !== all[k - 1]);
    const upright = items.filter((item) => item.kind === 'grass' || item.kind === 'flower');
    const largestOf = (kind: string) => Math.max(...items.filter((item) => item.kind === kind).map((item) => item.size));

    expect(paintOrder).toEqual(['patch', 'stone', 'grass', 'flower']);
    expect(upright.every((item) => item.turn === 0)).toBe(true);
    expect(largestOf('stone')).toBeLessThan(0.05 * scale);
    expect(largestOf('grass')).toBeLessThan(0.09 * scale);
  });

  it('arma un cuadrado por cosa, del tamaño y en el lugar de cada una', () => {
    const items = groundItems(row, 7, scale);
    const mesh = groundMesh(items);
    const corners = mesh.geometry.getAttribute('position');
    const lastItem = items.length - 1;
    const cornersOfLast = [0, 1, 2, 3].map((corner) => ({ x: corners.getX(4 * lastItem + corner), y: corners.getY(4 * lastItem + corner) }));
    const centre = { x: (cornersOfLast[0]!.x + cornersOfLast[2]!.x) / 2, y: (cornersOfLast[0]!.y + cornersOfLast[2]!.y) / 2 };

    expect(corners.count).toBe(4 * items.length);
    expect(mesh.geometry.getIndex()!.count).toBe(6 * items.length);
    expect(centre.x).toBeCloseTo(items[lastItem]!.at.x, 6);
    expect(centre.y).toBeCloseTo(items[lastItem]!.at.y, 6);
    expect(cornersOfLast[1]!.x - cornersOfLast[0]!.x).toBeCloseTo(2 * items[lastItem]!.size, 6);
    mesh.geometry.dispose();
    mesh.material.dispose();
  });
});
