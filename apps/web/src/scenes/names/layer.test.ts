import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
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

describe('capa de la ola de nombres', () => {
  it('muestra solo los nombres de las pantallas de la escena', () => {
    const screens = [screenAt(0, 0.3), screenAt(0.3, 0.32)];
    const glowsWith = (names: { number: number; name: string }[]) => {
      const layer = sceneLayer(sceneContent('names', screens, 3, [5, 6]))!;
      layer.setNames!(names);
      layer.update?.({ time: 4, pixelWidth: 640, pixelHeight: 360 });
      const points = layer.object.children.find((child) => (child as { isPoints?: boolean }).isPoints) as unknown as { geometry: { attributes: { aGlow: { array: Float32Array } } } };
      const glows = [...points.geometry.attributes.aGlow.array];
      layer.dispose();
      return glows;
    };
    const owners = [{ number: 5, name: 'Juan' }, { number: 6, name: 'Sofía' }];
    const withDirector = [...owners, { number: 1, name: 'Director' }];

    expect(glowsWith(withDirector)).toEqual(glowsWith(owners));
  });

  it('alentar a un nombre lo enciende, suena un aplauso y avisa quién va ganando', () => {
    const screens = [screenAt(0, 0.3), screenAt(0.3, 0.32)];
    const layer = sceneLayer(sceneContent('names', screens, 3, [5, 6]))!;
    layer.setNames!([{ number: 5, name: 'Juan' }, { number: 6, name: 'Sofía' }]);
    const points = layer.object.children.find((child) => (child as { isPoints?: boolean }).isPoints) as unknown as { geometry: { attributes: { aGlow: { array: Float32Array } } } };
    const glowsAt = (time: number) => {
      layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });
      return [...points.geometry.attributes.aGlow.array];
    };
    const calm = glowsAt(4.7);
    const touched = { x: 0.1, y: 0.36 };
    layer.interaction!.setTaps([{ device: 6, at: 4.6, gesture: { from: touched, to: touched, hold: 0 } }]);
    const cheered = glowsAt(4.7);
    const hint = layer.interaction!.hint(5, 4.7)!;
    const sparks = (glows: number[]) => glows.filter((glow) => glow > 0 && glow < 1).length;

    expect(Math.max(...cheered)).toBeGreaterThan(Math.max(...calm));
    expect(sparks(calm)).toBe(0);
    expect(sparks(cheered)).toBeGreaterThan(0);
    expect(layer.audio!.events!(4.5, 4.7).map(({ kind, at }) => ({ kind, at }))).toEqual([{ kind: 'clap', at: touched }, { kind: 'bell', at: touched }]);
    expect(layer.audio!.events!(4.7, 5)).toEqual([]);
    expect(hint.text).toMatch(/^Va ganando (Juan|Sofía) · /);
    expect(layer.interaction!.hint(5, 4)!.text).not.toContain('ganando');
    expect(layer.interaction!.hint(1, 4.7)).toBeNull();
    layer.dispose();
  });

  it('la campana de la corona suena una sola vez aunque dos la alienten a la vez, y no suena si no cambia de dueño', () => {
    const layer = sceneLayer(sceneContent('names', [screenAt(0, 0.3), screenAt(0.3, 0.32)], 3, [5, 6]))!;
    layer.setNames!([{ number: 5, name: 'Juan' }, { number: 6, name: 'Sofía' }, { number: 7, name: 'Un nombre larguísimo de verdad' }]);
    const touched = { x: 0.1, y: 0.36 };
    const gesture = { from: touched, to: touched, hold: 0 };
    layer.interaction!.setTaps([{ device: 5, at: 4.6, gesture }, { device: 6, at: 4.6, gesture }, { device: 5, at: 4.7, gesture }]);
    const kindsBetween = (from: number, to: number) => layer.audio!.events!(from, to).map(({ kind }) => kind);

    expect(kindsBetween(4.5, 4.6)).toEqual(['clap', 'bell', 'clap']);
    expect(kindsBetween(4.6, 4.8)).toEqual(['clap']);
    layer.dispose();
  });

  it('la pastilla de ayuda recorta el nombre de quien va ganando para que entre en un renglón', () => {
    const layer = sceneLayer(sceneContent('names', [screenAt(0, 0.3), screenAt(0.3, 0.32)], 3, [5, 6]))!;
    layer.setNames!([{ number: 5, name: 'Un nombre larguísimo de verdad' }]);
    const touched = { x: 0.1, y: 0.36 };
    layer.interaction!.setTaps([{ device: 6, at: 4.6, gesture: { from: touched, to: touched, hold: 0 } }]);
    const hint = layer.interaction!.hint(6, 5)!.text;
    layer.dispose();

    expect(hint).toContain('Va ganando Un nombre');
    expect(hint).not.toContain('de verdad');
    expect(hint.length).toBeLessThanOrEqual(45);
  });

  it('cambia lo que se prende cuando cambian los nombres de la sala', () => {
    const layer = sceneLayer(sceneContent('names', [screenAt(0, 0.3), screenAt(0.3, 0.32)], 3))!;
    const glows = () => {
      layer.update?.({ time: 4, pixelWidth: 640, pixelHeight: 360 });
      const points = layer.object.children.find((child) => (child as { isPoints?: boolean }).isPoints) as unknown as { geometry: { attributes: { aGlow: { array: Float32Array } } } };
      return [...points.geometry.attributes.aGlow.array];
    };
    const beforeNames = glows();
    layer.setNames!([{ number: 1, name: 'Juan' }, { number: 2, name: 'Sofía' }]);
    const withNames = glows();
    const beforePlay = () => layer.update?.({ time: -1, pixelWidth: 640, pixelHeight: 360 });

    expect(withNames).not.toEqual(beforeNames);
    expect(withNames.some((glow) => glow > 0)).toBe(true);
    expect(beforePlay).not.toThrow();
    layer.dispose();
  });
});
