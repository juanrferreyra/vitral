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

  describe('masas que se suman tocando', () => {
    const screens = layouts['tres pantallas'];
    const owners = [4, 7, 9];
    const finger = { x: 0.4, y: 0.38 };
    const holdTap = { device: 7, at: 20, gesture: { from: finger, to: finger, hold: 1.5 } };
    const build = () => {
      const layer = sceneLayer(sceneContent('blackhole', screens, 7, owners))!;
      const frame = (time: number) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });
      const dentCount = () => ((layer.object.children[0] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uCount!.value as number;
      const sphereSlots = () => (layer.object.children[4] as THREE.Mesh).geometry.attributes;
      const sphereAt = (slot: number) => Array.from((sphereSlots().aSphere!.array as Float32Array).slice(slot * 12, slot * 12 + 3));
      const ringAt = (slot: number) => (sphereSlots().aPaint!.array as Float32Array)[slot * 16 + 3]!;
      const firstSphere = () => sphereAt(0);
      return { layer, frame, dentCount, firstSphere, sphereAt, ringAt };
    };

    it('invita a mantener apretado solo a los dueños de las pantallas, y no justo después de su toque', () => {
      const { layer } = build();
      layer.interaction!.setTaps([holdTap]);

      expect(layer.interaction!.hint(9, 30)?.enabled).toBe(true);
      expect(layer.interaction!.hint(7, 19.5)?.enabled).toBe(false);
      expect(layer.interaction!.hint(7, 30)?.enabled).toBe(true);
      expect(layer.interaction!.hint(12, 30)).toBeNull();
      layer.dispose();
    });

    it('un toque mantenido suma un pozo con su esfera desde que hace efecto, y uno de quien no tiene pantalla no', () => {
      const { layer, frame, dentCount, firstSphere } = build();
      const stranger = { ...holdTap, device: 12 };
      frame(19);
      const untouchedBefore = dentCount();
      frame(25);
      const untouchedAfter = dentCount();

      layer.interaction!.setTaps([holdTap, stranger]);
      frame(19);
      const beforeEffect = dentCount();
      frame(25);

      expect(beforeEffect).toBe(untouchedBefore);
      expect(dentCount()).toBe(untouchedAfter + 1);
      expect(firstSphere()[2]).toBeGreaterThan(0);
      layer.dispose();
    });

    it('la esfera crece bajo el dedo mientras se mantiene, queda al soltar hasta que vuelve el toque y se va si se cancela', () => {
      const { layer, frame, firstSphere } = build();

      layer.interaction!.press!({ from: finger, to: finger, since: 10 });
      frame(10.5);
      const early = firstSphere()[2]!;
      frame(12);
      const later = firstSphere()[2]!;
      layer.interaction!.press!({ from: finger, to: finger, since: 10, hold: 2 });
      frame(12.4);
      const released = firstSphere()[2]!;
      layer.interaction!.press!(null);
      frame(12.5);

      expect(later).toBeGreaterThan(early);
      expect(released).toBeCloseTo(later, 6);
      expect(firstSphere()[2]).toBe(0);
      layer.dispose();
    });

    it('si se cancela mientras se mantiene, no queda ni la esfera ni el anillo que marcaba el tope', () => {
      const { layer, frame, firstSphere, ringAt } = build();

      layer.interaction!.press!({ from: finger, to: finger, since: 10 });
      frame(11);
      const ringWhileHolding = ringAt(0);
      layer.interaction!.press!(null);
      frame(11.1);

      expect(ringWhileHolding).toBeGreaterThan(0);
      expect(firstSphere()[2]).toBe(0);
      expect(ringAt(0)).toBe(0);
      layer.dispose();
    });

    it('la esfera del dedo se va cuando el toque vuelve de la sala, o si la sala no lo acepta', () => {
      const { layer, frame, firstSphere, sphereAt } = build();
      const landed = { device: 7, at: 12.6, gesture: { from: finger, to: finger, hold: 2 } };

      layer.interaction!.press!({ from: finger, to: finger, since: 10, hold: 2 });
      layer.interaction!.setTaps([landed]);
      frame(12.7);
      const spheresAfterLanding = firstSphere()[2]!;
      layer.interaction!.setTaps([]);
      layer.interaction!.press!({ from: finger, to: finger, since: 10, hold: 2 });
      frame(14);
      const waiting = firstSphere()[2]!;
      frame(15.1);

      expect(spheresAfterLanding).toBeGreaterThan(0);
      expect(sphereAt(1)[2]).toBe(0);
      expect(waiting).toBeGreaterThan(0);
      expect(firstSphere()[2]).toBe(0);
      layer.dispose();
    });

    it('al volver el toque la esfera queda donde estaba bajo el dedo, y la malla se hunde debajo', () => {
      const { layer, frame, firstSphere } = build();
      const landed = { device: 7, at: 12.6, gesture: { from: finger, to: finger, hold: 2 } };

      layer.interaction!.press!({ from: finger, to: finger, since: 10, hold: 2 });
      frame(12.5);
      const [, underFinger] = firstSphere();
      layer.interaction!.setTaps([landed]);
      frame(12.65);
      const [, justLanded] = firstSphere();

      expect(Math.abs(justLanded! - underFinger!)).toBeLessThan(0.01);
      layer.dispose();
    });

    it('un toque fuera de la pantalla de quien lo hizo no suma masa', () => {
      const { layer, frame, dentCount } = build();
      const onSomeoneElses = { device: 7, at: 20, gesture: { from: { x: 0.05, y: 0.35 }, to: { x: 0.05, y: 0.35 }, hold: 2 } };
      frame(23);
      const untouched = dentCount();

      layer.interaction!.setTaps([onSomeoneElses]);
      frame(23);

      expect(dentCount()).toBe(untouched);
      layer.dispose();
    });

    it('de cada pantalla cuentan solo sus toques más nuevos', () => {
      const { layer, frame, dentCount } = build();
      const spot = (k: number) => ({ x: 0.33 + (k % 5) * 0.02, y: 0.36 + Math.floor(k / 5) * 0.015 });
      const burst = Array.from({ length: 12 }, (_, k) => ({ device: 7, at: 10 + k * 1.1, gesture: { from: spot(k), to: spot(k), hold: 2 } }));
      frame(23);
      const untouched = dentCount();

      layer.interaction!.setTaps(burst);
      frame(23);

      expect(dentCount()).toBe(untouched + 6);
      layer.dispose();
    });

    it('con la sala llena de toques no pasa de los pozos que entran y las masas de las pantallas siguen', () => {
      const crowdOwners = crowd.map((_, k) => k);
      const layer = sceneLayer(sceneContent('blackhole', crowd, 7, crowdOwners))!;
      const material = (layer.object.children[0] as THREE.Mesh).material as THREE.ShaderMaterial;
      const centers = crowd.map((quad) => ({ x: quad.reduce((sum, p) => sum + p.x, 0) / 4, y: quad.reduce((sum, p) => sum + p.y, 0) / 4 }));
      const flood = crowdOwners.flatMap((device) => [0, 1, 2].map((k) => ({ device, at: 10 + k * 1.2, gesture: { from: centers[device]!, to: centers[device]!, hold: 0.4 } })));
      const dentsNow = (count: number) => (material.uniforms.uDents!.value as THREE.Vector4[]).slice(0, count).map((dent) => dent.toArray());
      layer.update?.({ time: 14, pixelWidth: 640, pixelHeight: 360 });
      const untouched = material.uniforms.uCount!.value as number;
      const screensOwn = dentsNow(untouched);

      layer.interaction!.setTaps(flood);
      layer.update?.({ time: 14, pixelWidth: 640, pixelHeight: 360 });

      expect(material.uniforms.uCount!.value).toBe(64);
      expect(untouched).toBeLessThan(64);
      expect(dentsNow(untouched)).toEqual(screensOwn);
      layer.dispose();
    });
  });
});
