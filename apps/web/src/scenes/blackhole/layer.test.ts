import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { MAX_DEVICES_PER_ROOM } from '@vitral/shared/protocol';
import { sceneContent } from '../../director/framing';
import { sceneLayer } from '../index';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

describe('capa del agujero negro', () => {
  const crowd = Array.from({ length: MAX_DEVICES_PER_ROOM }, (_, k) => screenAt((k % 8) * 0.25, Math.floor(k / 8) * 0.16));
  const layouts = { 'una pantalla': [screenAt(0.3, 0.3)], 'tres pantallas': [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29)], 'la sala llena': crowd };

  it.each(Object.entries(layouts))('se arma, corre antes y después del play y se libera, con %s', (_, screens) => {
    const layer = sceneLayer(sceneContent('blackhole', screens, 7))!;
    const frame = (time: number) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });
    const sheetOf = () => (layer.object.children[0] as THREE.Mesh).geometry;
    const beforeView = sheetOf();

    layer.setView?.(screens[0]!);
    const sheet = sheetOf().attributes.position!.array;

    expect(beforeView.attributes.position).toBeUndefined();
    expect(sheet.length).toBeGreaterThan(3 * 150 * 150);
    expect(Array.from(sheet).every(Number.isFinite)).toBe(true);
    expect(() => [-1.5, 0, 12.3, 3600].forEach(frame)).not.toThrow();
    expect(layer.animated).toBe(true);
    expect(() => layer.dispose()).not.toThrow();
  });

  it('solo rearma la malla si lo que ve la pantalla se sale de lo armado, no si gira o se corre un poco', () => {
    const screens = layouts['tres pantallas'];
    const layer = sceneLayer(sceneContent('blackhole', screens, 7))!;
    const sheetOf = () => (layer.object.children[0] as THREE.Mesh).geometry;
    const screen = screens[1]!;
    const center = { x: screen.reduce((sum, p) => sum + p.x, 0) / 4, y: screen.reduce((sum, p) => sum + p.y, 0) / 4 };
    const moveAround = (angle: number, dx: number) =>
      screen.map((p) => ({
        x: center.x + dx + (p.x - center.x) * Math.cos(angle) - (p.y - center.y) * Math.sin(angle),
        y: center.y + (p.x - center.x) * Math.sin(angle) + (p.y - center.y) * Math.cos(angle),
      }));

    layer.setView?.(screen);
    const first = sheetOf();
    layer.setView?.(moveAround(0.7, 0));
    layer.setView?.(moveAround(-1.2, 0.01));
    const afterSmallMoves = sheetOf();
    layer.setView?.(moveAround(0, 0.08));

    expect(afterSmallMoves).toBe(first);
    expect(sheetOf()).not.toBe(first);
    layer.dispose();
  });
});
