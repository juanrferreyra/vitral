import { DoubleSide } from 'three';
import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { sceneContent } from '../../director/framing';
import { sceneLayer } from '../index';
import { FLIP, PERIOD } from './board';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

describe('capa del tablero de aeropuerto', () => {
  const screens = [screenAt(0, 0.3), screenAt(0.3, 0.32)];
  const players = [{ number: 5, name: 'Juan' }, { number: 6, name: 'Sofía' }];
  const build = (names = [...players, { number: 1, name: 'Un director de nombre largo' }]) => {
    const layer = sceneLayer(sceneContent('flap', screens, 3, [5, 6]))!;
    layer.setNames!(names);
    const points = layer.object.children.find((child) => (child as { isPoints?: boolean }).isPoints) as unknown as { geometry: { attributes: Record<'aGlow' | 'aSize' | 'aColor' | 'position', { array: Float32Array }> } };
    const litAt = (time: number) => {
      layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });
      const { aGlow, position } = points.geometry.attributes;
      return [...aGlow.array].flatMap((glow, k) => (glow > 0 ? [{ x: position.array[k * 3]!, y: position.array[k * 3 + 1]! }] : []));
    };
    const ghosts = () => {
      const { aGlow, aSize, aColor } = points.geometry.attributes;
      return [...aGlow.array].filter((glow, k) => glow === 0 && (aSize.array[k]! > 0 || aColor.array[k * 3]! + aColor.array[k * 3 + 1]! + aColor.array[k * 3 + 2]! > 0)).length;
    };
    return { layer, litAt, ghosts };
  };

  it('prende las letras adentro de cada pantalla, nada antes de empezar a girar y distinto cuando cambia el turno', () => {
    const { layer, litAt, ghosts } = build();
    const settled = litAt(FLIP + 0.1);
    const nextTurn = litAt(PERIOD + FLIP + 0.1);
    const leftOver = ghosts();
    const inside = ({ x, y }: Vec2) => screens.some((quad) => x >= quad[0]!.x && x <= quad[1]!.x && y >= quad[0]!.y && y <= quad[2]!.y);
    layer.dispose();

    expect(build().litAt(0)).toEqual([]);
    expect(settled.length).toBeGreaterThan(60);
    expect(settled.every(inside)).toBe(true);
    expect(nextTurn).not.toEqual(settled);
    expect(leftOver).toBe(0);
    expect(build(players).litAt(FLIP + 0.1)).toEqual(settled);
  });

  it('dibuja una plaquita de dos mitades atrás de cada letra, visible aunque la pantalla espeje el dibujo', () => {
    const { layer } = build();
    const plates = layer.object.children.find((child) => (child as { isMesh?: boolean }).isMesh) as unknown as { material: { side: number }; geometry: { attributes: { position: { array: Float32Array } } } };
    const corners = plates.geometry.attributes.position.array;
    const drawn = Array.from({ length: corners.length / 3 }, (_, k) => ({ x: corners[k * 3]!, y: corners[k * 3 + 1]! })).filter(({ x, y }) => x !== 0 || y !== 0);
    const tilesPerScreen = 2 * 12;
    layer.dispose();

    expect(plates.material.side).toBe(DoubleSide);
    expect(drawn).toHaveLength(screens.length * tilesPerScreen * 12);
    expect(drawn.every(({ x, y }) => screens.some((quad) => x >= quad[0]!.x && x <= quad[1]!.x && y >= quad[0]!.y && y <= quad[2]!.y))).toBe(true);
  });

  it('un toque del dueño cambia lo que se lee en su pantalla, suenan los clics y la ayuda avisa cuándo se puede', () => {
    const { layer, litAt } = build();
    const quiet = PERIOD + FLIP + 1;
    const before = litAt(quiet + FLIP + 0.5);
    const openBefore = layer.interaction!.hint(6, quiet - 0.5)!.enabled;
    layer.interaction!.setTaps([{ device: 6, at: quiet }]);
    const after = litAt(quiet + FLIP + 0.5);
    const onScreen = (points: Vec2[], screen: number) => points.filter(({ x }) => x >= screens[screen]![0]!.x && x <= screens[screen]![1]!.x);
    const kinds = layer.audio!.events!(quiet, quiet + FLIP + 0.5).map(({ kind }) => kind);
    const openAfter = [quiet + 1, 2 * PERIOD - 1, 2 * PERIOD + 1, 2 * PERIOD + FLIP + 0.5].map((time) => layer.interaction!.hint(6, time)!.enabled);
    const spectator = layer.interaction!.hint(1, quiet);
    layer.dispose();

    expect(onScreen(after, 1)).not.toEqual(onScreen(before, 1));
    expect(onScreen(after, 0)).toEqual(onScreen(before, 0));
    expect(kinds.filter((kind) => kind === 'shake').length).toBeGreaterThan(3);
    expect(kinds.filter((kind) => kind === 'pluck')).toHaveLength(1);
    expect(openBefore).toBe(true);
    expect(openAfter).toEqual([false, false, false, true]);
    expect(spectator).toBeNull();
  });
});
