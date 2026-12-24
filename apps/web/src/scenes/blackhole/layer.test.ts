import type * as THREE from 'three';
import { AlwaysDepth, LessDepth } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Vec2 } from '@vitral/shared/geometry';
import { MAX_DEVICES_PER_ROOM } from '@vitral/shared/protocol';
import { sceneContent } from '../../director/framing';
import { cameraFor, HOLD_FULL, lifetimeOf, placeHole, plainFraming, TAP_MASS, zoomed, zoomFor } from './well';
import { sceneLayer } from '../index';
import { CATCH_UP, SETTLE_MS } from './index';
import { STEP } from './planets';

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

  describe('encuadre', () => {
    const screens = layouts['tres pantallas'];
    const plain = plainFraming(screens);
    const lowerAndBigger = { x: plain.x - 0.1, y: plain.y + 0.15, width: plain.width * 1.5, height: plain.height * 1.5, rotation: 0 };
    const build = () => {
      const layer = sceneLayer(sceneContent('blackhole', screens, 7, [4, 7, 9]))!;
      const frame = (time: number) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });
      const dents = () => ((layer.object.children[0] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uDents!.value.map((dent: THREE.Vector4) => dent.toArray());
      const sheetOf = () => (layer.object.children[0] as THREE.Mesh).geometry;
      const firstSphere = () => Array.from(((layer.object.children[4] as THREE.Mesh).geometry.attributes.aSphere!.array as Float32Array).slice(0, 3));
      return { layer, frame, dents, sheetOf, firstSphere };
    };

    it('el disco del agujero queda caído al fondo de su embudo, en el medio de su pantalla', () => {
      const { layer, frame } = build();
      const hole = placeHole(screens, sceneContent('blackhole', screens, 7).scale, cameraFor(screens));
      frame(10);
      const discSeen = ((layer.object.children[2] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uSeen!.value as THREE.Vector2;
      layer.dispose();

      expect(Math.hypot(discSeen.x - hole.throat.x, discSeen.y - hole.throat.y)).toBeLessThan(0.01);
    });

    it('con el encuadre de arranque la escena se ve tal cual', () => {
      const { layer } = build();
      const finger = { x: 0.4, y: 0.38 };
      layer.setFraming!(plain);

      expect(layer.object.scale.toArray()).toEqual([1, 1, 1]);
      expect(layer.object.position.x).toBeCloseTo(0, 12);
      expect(layer.object.position.y).toBeCloseTo(0, 12);
      expect(layer.interaction!.toScene!(finger).x).toBeCloseTo(finger.x, 12);
      expect(layer.interaction!.toScene!(finger).y).toBeCloseTo(finger.y, 12);
      layer.dispose();
    });

    it('corre y agranda la escena entera, y un punto tocado vuelve a la escena sin el encuadre', () => {
      const { layer } = build();
      const sceneSpot = { x: 0.42, y: 0.36 };
      layer.setFraming!(lowerAndBigger);
      const seen = zoomed(zoomFor(screens, lowerAndBigger), sceneSpot);
      const back = layer.interaction!.toScene!(seen);

      expect(layer.object.scale.x).toBeCloseTo(1.5, 12);
      expect(layer.object.position.x + layer.object.scale.x * sceneSpot.x).toBeCloseTo(seen.x, 12);
      expect(layer.object.position.y + layer.object.scale.y * sceneSpot.y).toBeCloseTo(seen.y, 12);
      expect(back.x).toBeCloseTo(sceneSpot.x, 12);
      expect(back.y).toBeCloseTo(sceneSpot.y, 12);
      layer.dispose();
    });

    it('cambiar el encuadre no mueve los pozos de la malla, ni los de las masas ya tocadas', () => {
      const { layer, frame, dents } = build();
      const finger = { x: 0.4, y: 0.38 };
      layer.interaction!.setTaps([{ device: 7, at: 20, gesture: { from: finger, to: finger, hold: 2 } }]);
      frame(25);
      const before = dents();
      layer.setFraming!(lowerAndBigger);
      frame(25);

      expect(dents()).toEqual(before);
      layer.dispose();
    });

    it('al alejar el encuadre la pantalla rearma la malla para todo lo que pasa a ver', () => {
      const { layer, sheetOf } = build();
      const farther = { x: plain.x + plain.width * 0.25, y: plain.y + plain.height * 0.25, width: plain.width * 0.5, height: plain.height * 0.5, rotation: 0 };
      layer.setView!(screens[1]!);
      const near = sheetOf();
      layer.setFraming!(plain);
      const unchanged = sheetOf();
      layer.setFraming!(farther);
      const far = sheetOf();
      const widthOf = (geometry: THREE.BufferGeometry) => {
        geometry.computeBoundingBox();
        return geometry.boundingBox!.max.x - geometry.boundingBox!.min.x;
      };

      expect(unchanged).toBe(near);
      expect(far).not.toBe(near);
      expect(widthOf(far)).toBeGreaterThan(1.5 * widthOf(near));
      layer.dispose();
    });

    it('mientras se arrastra el encuadre casi no rearma la malla, y al quedarse quieto la rearma con todo el detalle', () => {
      vi.useFakeTimers();
      const { layer, sheetOf } = build();
      layer.setView!(screens[1]!);
      const sheets = new Set([sheetOf()]);
      const dragged = (k: number) => ({ ...plain, x: plain.x + k * 0.01, y: plain.y + k * 0.01 });
      for (let k = 1; k <= 10; k++) {
        layer.setFraming!(dragged(k));
        vi.advanceTimersByTime(100);
        sheets.add(sheetOf());
      }
      const whileDragging = sheetOf();
      const verticesOf = (geometry: THREE.BufferGeometry) => geometry.attributes.position!.count;
      const areaOf = (geometry: THREE.BufferGeometry) => {
        geometry.computeBoundingBox();
        const box = geometry.boundingBox!;
        return (box.max.x - box.min.x) * (box.max.y - box.min.y);
      };
      vi.advanceTimersByTime(SETTLE_MS);
      const settled = sheetOf();
      layer.dispose();
      vi.useRealTimers();

      expect(sheets.size).toBeLessThanOrEqual(3);
      expect(settled).not.toBe(whileDragging);
      expect(verticesOf(settled) / areaOf(settled)).toBeGreaterThan(2 * (verticesOf(whileDragging) / areaOf(whileDragging)));
    });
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

    it('la masa de un dueño vale aunque caiga lejos de su pantalla, porque con el encuadre su pantalla puede ver otra parte', () => {
      const { layer, frame, dentCount } = build();
      const farFromScreenOfSeven = { x: 0.05, y: 0.35 };
      frame(23);
      const untouched = dentCount();

      layer.interaction!.setTaps([{ device: 7, at: 20, gesture: { from: farFromScreenOfSeven, to: farFromScreenOfSeven, hold: 2 } }]);
      frame(23);

      expect(dentCount()).toBe(untouched + 1);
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
  describe('planetas', () => {
    const screens = layouts['tres pantallas'];
    const owners = [4, 7, 9];
    const finger = { x: 0.1, y: 0.37 };
    const aimed = { x: 0.13, y: 0.355 };
    const launch = (device: number, at: number, from = finger) => ({ device, at, gesture: { from, to: { x: from.x + aimed.x - finger.x, y: from.y + aimed.y - finger.y }, hold: 1.5 } });
    const build = () => {
      const layer = sceneLayer(sceneContent('blackhole', screens, 7, owners))!;
      const frame = (time: number) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 });
      const dentCount = () => ((layer.object.children[0] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uCount!.value as number;
      const spheres = () => {
        const array = (layer.object.children[4] as THREE.Mesh).geometry.attributes.aSphere!.array as Float32Array;
        return Array.from({ length: array.length / 12 }, (_, slot) => Array.from(array.slice(slot * 12, slot * 12 + 3))).filter(([, , radius]) => radius! > 0);
      };
      return { layer, frame, dentCount, spheres };
    };

    it('deslizar y mantener lanza un planeta que se mueve, sin sumar una masa quieta', () => {
      const { layer, frame, dentCount, spheres } = build();
      frame(21);
      const [dentsBefore, spheresBefore] = [dentCount(), spheres().length];
      layer.interaction!.setTaps([launch(7, 20)]);
      frame(21);
      const [first] = spheres();
      frame(21.5);
      const [later] = spheres();

      expect(dentCount()).toBe(dentsBefore + 1);
      expect(spheres().length).toBe(spheresBefore + 1);
      expect(Math.hypot(later![0]! - first![0]!, later![1]! - first![1]!)).toBeGreaterThan(0.001);
      layer.dispose();
    });

    it('mientras se mantiene apretado y deslizado se ve el planeta y la flecha hacia donde va a salir', () => {
      const { layer, frame, spheres } = build();
      layer.interaction!.press!({ from: finger, to: aimed, since: 10 });
      frame(11);
      const aiming = spheres().length;
      layer.interaction!.press!({ from: finger, to: finger, since: 10 });
      frame(11);
      const holdingStill = spheres().length;
      layer.dispose();

      expect(holdingStill).toBe(1);
      expect(aiming).toBeGreaterThan(5);
    });

    it('una pantalla que entra tarde ve el planeta en el mismo lugar que la que lo vio salir', () => {
      const watched = build();
      const lateComer = build();
      watched.layer.interaction!.setTaps([launch(7, 20)]);
      lateComer.layer.interaction!.setTaps([launch(7, 20)]);
      for (let t = 20; t <= 45; t += 1 / 30) watched.frame(t);
      watched.frame(45);
      for (let k = 0; k < 10; k++) lateComer.frame(45);

      expect(lateComer.spheres()).toEqual(watched.spheres());
      watched.layer.dispose();
      lateComer.layer.dispose();
    });

    it('una pantalla muy atrasada no muestra el planeta hasta ponerse al día', () => {
      const watched = build();
      const lateComer = build();
      const now = 20 + 1.2 * CATCH_UP * STEP;
      const longLived = { device: 7, at: 20, gesture: { from: { x: 0.1, y: 0.36 }, to: { x: 0.12, y: 0.34 }, hold: 1.5 } };
      [watched, lateComer].forEach(({ layer }) => layer.interaction!.setTaps([longLived]));
      for (let t = 20; t <= now; t += 0.5) watched.frame(t);
      watched.frame(now);
      lateComer.frame(now);
      const firstFrame = lateComer.spheres().length;
      lateComer.frame(now);

      expect(watched.spheres()).toHaveLength(1);
      expect(firstFrame).toBe(0);
      expect(lateComer.spheres()).toEqual(watched.spheres());
      watched.layer.dispose();
      lateComer.layer.dispose();
    });

    it('si la reproducción vuelve atrás, el planeta vuelve a donde estaba en ese momento', () => {
      const rewound = build();
      const fresh = build();
      [rewound, fresh].forEach(({ layer }) => layer.interaction!.setTaps([launch(7, 20)]));
      for (let t = 20; t <= 32; t += 0.5) rewound.frame(t);
      rewound.frame(24);
      fresh.frame(24);

      expect(fresh.spheres()).toHaveLength(1);
      expect(rewound.spheres()).toEqual(fresh.spheres());
      rewound.layer.dispose();
      fresh.layer.dispose();
    });

    it('una masa larga se sigue viendo aunque su toque llegue antes que uno más viejo y corto', () => {
      const lasting = { device: 7, at: 30, gesture: { from: { x: 0.65, y: 0.35 }, to: { x: 0.65, y: 0.35 }, hold: HOLD_FULL } };
      const brief = { device: 7, at: 10, gesture: { from: { x: 0.05, y: 0.35 }, to: { x: 0.05, y: 0.35 }, hold: 0 } };
      const outOfOrder = build();
      const inOrder = build();
      outOfOrder.layer.interaction!.setTaps([lasting, brief]);
      inOrder.layer.interaction!.setTaps([brief, lasting]);
      const whileLastingLives = 10 + lifetimeOf(TAP_MASS.most) + 1;
      outOfOrder.frame(whileLastingLives);
      inOrder.frame(whileLastingLives);
      const withoutAnyTap = build();
      withoutAnyTap.frame(whileLastingLives);

      expect(inOrder.dentCount()).toBe(withoutAnyTap.dentCount() + 1);
      expect(outOfOrder.dentCount()).toBe(inOrder.dentCount());
      [outOfOrder, inOrder, withoutAnyTap].forEach(({ layer }) => layer.dispose());
    });

    it('un planeta lejos se ve más chico que uno cerca, y los dos hunden la malla lo mismo', () => {
      const lastDimple = ({ layer, dentCount }: ReturnType<typeof build>) =>
        (((layer.object.children[0] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uDents!.value as THREE.Vector4[])[dentCount() - 1]!.z;
      const near = build();
      const far = build();
      near.layer.interaction!.setTaps([launch(7, 20, { x: 0.1, y: 0.415 })]);
      far.layer.interaction!.setTaps([launch(7, 20, { x: 0.1, y: 0.305 })]);
      near.frame(20.01);
      far.frame(20.01);
      const [nearRadius, farRadius] = [near.spheres()[0]![2]!, far.spheres()[0]![2]!];

      expect(farRadius).toBeLessThan(nearRadius * 0.9);
      expect(lastDimple(far)).toBeCloseTo(lastDimple(near), 9);
      near.layer.dispose();
      far.layer.dispose();
    });

    it('cada planeta lleva su dibujo y las masas quietas siguen lisas', () => {
      const { layer, frame } = build();
      const stillMass = { device: 4, at: 20, gesture: { from: { x: 0.35, y: 0.4 }, to: { x: 0.35, y: 0.4 }, hold: 1 } };
      layer.interaction!.setTaps([stillMass, launch(7, 20)]);
      frame(20.5);
      const array = (layer.object.children[4] as THREE.Mesh).geometry.attributes.aLook!.array as Float32Array;
      const patterns = [Math.floor(array[3]!), Math.floor(array[19]!)].sort();
      layer.dispose();

      expect(patterns[0]).toBe(0);
      expect(patterns[1]).toBeGreaterThanOrEqual(1);
    });

    it('el planeta deja una estela de su color que se apaga hacia atrás', () => {
      const { layer, frame } = build();
      const inkOf = () => Array.from((layer.object.children[5] as THREE.Mesh).geometry.attributes.aInk!.array as Float32Array);
      frame(20);
      const beforeLaunch = inkOf();
      layer.interaction!.setTaps([launch(7, 20)]);
      for (let t = 20; t <= 22; t += 0.25) frame(t);
      const glows = inkOf().filter((_, index) => index % 8 === 3).filter((glow) => glow > 0);
      layer.dispose();

      expect(beforeLaunch.every((value) => value === 0)).toBe(true);
      expect(glows.length).toBeGreaterThan(8);
      expect(glows).toEqual([...glows].sort((a, b) => b - a));
      expect(glows.at(-1)).toBeLessThan(glows[0]! * 0.95);
    });

    it('la malla se vuelve a dibujar al final, solo donde queda delante de lo que cayó en un pozo', () => {
      const { layer, frame } = build();
      layer.interaction!.setTaps([{ device: 7, at: 20, gesture: { from: finger, to: finger, hold: 2 } }]);
      frame(26);
      const [sheet, , disc, , balls, , over] = layer.object.children as THREE.Mesh[];
      const overMaterial = over!.material as THREE.ShaderMaterial;
      const depthOfSphere = Array.from((balls!.geometry.attributes.aNear!.array as Float32Array).slice(0, 4));
      const depthOfDisc = (disc!.material as THREE.ShaderMaterial).uniforms.uNear!.value as number;
      const everyOrder = (layer.object.children as THREE.Mesh[]).map((child) => child.renderOrder);
      const drawnLast = over!.renderOrder === Math.max(...everyOrder);
      const sameMesh = over!.geometry === sheet!.geometry;
      const tests = { over: overMaterial.depthFunc, sphere: (balls!.material as THREE.ShaderMaterial).depthFunc, disc: (disc!.material as THREE.ShaderMaterial).depthFunc };
      const writes = { over: overMaterial.depthWrite, sphere: (balls!.material as THREE.ShaderMaterial).depthWrite, disc: (disc!.material as THREE.ShaderMaterial).depthWrite };
      layer.dispose();

      expect(drawnLast).toBe(true);
      expect(sameMesh).toBe(true);
      expect(tests).toEqual({ over: LessDepth, sphere: AlwaysDepth, disc: AlwaysDepth });
      expect(writes).toEqual({ over: false, sphere: true, disc: true });
      expect(new Set(depthOfSphere).size).toBe(1);
      expect(depthOfSphere[0]).toBeGreaterThan(0);
      expect(depthOfSphere[0]).toBeLessThan(0.99);
      expect(depthOfDisc).toBeGreaterThan(0);
      expect(depthOfDisc).toBeLessThan(0.99);
    });

    it('la punta de la estela sale del centro de la esfera del planeta', () => {
      const { layer, frame, spheres } = build();
      layer.interaction!.setTaps([launch(7, 20)]);
      for (let t = 20; t <= 23; t += 0.25) frame(t);
      const [sphereX, sphereY, radius] = spheres()[0]!;
      const ribbon = Array.from((layer.object.children[5] as THREE.Mesh).geometry.attributes.position!.array as Float32Array);
      const head = { x: (ribbon[0]! + ribbon[3]!) / 2, y: (ribbon[1]! + ribbon[4]!) / 2 };
      const nextMark = { x: (ribbon[6]! + ribbon[9]!) / 2, y: (ribbon[7]! + ribbon[10]!) / 2 };
      layer.dispose();

      expect(Math.hypot(head.x - sphereX!, head.y - sphereY!)).toBeLessThan(1e-6);
      expect(Math.hypot(nextMark.x - sphereX!, nextMark.y - sphereY!)).toBeGreaterThan(radius! * 0.1);
    });

    it('la estela queda donde pasó el planeta aunque después se hunda la malla ahí', () => {
      const massWhereItStarted = { device: 4, at: 24, gesture: { from: finger, to: finger, hold: 1 } };
      const untouched = build();
      const sunkLater = build();
      untouched.layer.interaction!.setTaps([launch(7, 20)]);
      sunkLater.layer.interaction!.setTaps([launch(7, 20), massWhereItStarted]);
      const oldPartOf = ({ layer }: ReturnType<typeof build>) =>
        Array.from((layer.object.children[5] as THREE.Mesh).geometry.attributes.position!.array as Float32Array).slice(20 * 6, 48 * 6);
      for (let t = 20; t <= 26; t += 0.25) [untouched, sunkLater].forEach(({ frame }) => frame(t));

      expect(sunkLater.dentCount()).toBe(untouched.dentCount() + 1);
      expect(new Set(oldPartOf(untouched)).size).toBeGreaterThan(40);
      expect(oldPartOf(sunkLater)).toEqual(oldPartOf(untouched));
      untouched.layer.dispose();
      sunkLater.layer.dispose();
    });

    it('cerca del agujero, donde la malla ya está hundida, la masa aparece igual bajo el dedo', () => {
      const { layer, frame, spheres } = build();
      const hole = placeHole(screens, sceneContent('blackhole', screens, 7).scale, cameraFor(screens));
      const nearHole = { x: hole.throat.x + 0.03, y: hole.throat.y - 0.02 };
      layer.interaction!.setTaps([{ device: owners[hole.screen]!, at: 20, gesture: { from: nearHole, to: nearHole, hold: 2 } }]);
      frame(20.001);
      const [seenX, seenY, radius] = spheres()[0]!;
      layer.dispose();

      expect(Math.hypot(seenX! - nearHole.x, seenY! + 0.8 * radius! - nearHole.y)).toBeLessThan(2e-3);
    });

    it('una masa aparece en el punto tocado y cae con la malla sin cambiar de tamaño', () => {
      const { layer, frame, spheres } = build();
      layer.interaction!.setTaps([{ device: 7, at: 20, gesture: { from: finger, to: finger, hold: 2 } }]);
      frame(20.001);
      const [startX, startY, startRadius] = spheres()[0]!;
      frame(21.4);
      const [sunkX, sunkY, sunkRadius] = spheres()[0]!;
      layer.dispose();

      expect(Math.hypot(startX! - finger.x, startY! + 0.8 * startRadius! - finger.y)).toBeLessThan(1e-3);
      expect(sunkY! - startY!).toBeGreaterThan(0.02);
      expect(sunkRadius).toBeCloseTo(startRadius!, 6);
      expect(Math.abs(sunkX! - startX!)).toBeLessThan(0.05);
    });

    it('por encima del horizonte no deja empezar un toque: ahí no hay malla', () => {
      const { layer } = build();
      const horizon = cameraFor(screens).horizon;
      const accepts = layer.interaction!.accepts!;
      layer.dispose();

      expect(accepts({ x: 0.4, y: horizon - 0.01 })).toBe(false);
      expect(accepts({ x: 0.4, y: horizon + 0.01 })).toBe(true);
      expect(accepts(finger)).toBe(true);
    });

    it('un saltito atrás del reloj no hace rehacer un vuelo largo', () => {
      const { layer, frame, spheres } = build();
      const from = { x: 0.1, y: 0.4 };
      layer.interaction!.setTaps([{ device: 7, at: 20, gesture: { from, to: { x: 0.13, y: 0.4 }, hold: 1.5 } }]);
      for (let t = 20; t <= 85; t += 0.5) frame(t);
      const before = spheres();
      frame(84.98);
      const after = spheres();
      layer.dispose();

      expect(before).toHaveLength(1);
      expect(after).toEqual(before);
    });

    it('de cada pantalla vuelan a la vez solo sus planetas más nuevos', () => {
      const { layer, frame, spheres } = build();
      const spot = (k: number) => ({ x: 0.04 + k * 0.012, y: 0.36 });
      layer.interaction!.setTaps(Array.from({ length: 7 }, (_, k) => launch(7, 20 + k * 1.1, spot(k))));
      frame(28.4);
      const flying = spheres().length;
      layer.dispose();

      expect(flying).toBe(4);
    });

    it('un toque que llega con un momento ya simulado rehace los vuelos, igual que si hubiera estado desde el principio', () => {
      const late = build();
      const fresh = build();
      const massNearby = { device: 9, at: 22, gesture: { from: { x: 0.42, y: 0.36 }, to: { x: 0.42, y: 0.36 }, hold: 3 } };
      late.layer.interaction!.setTaps([launch(7, 20)]);
      for (let t = 20; t <= 30; t += 0.5) late.frame(t);
      late.layer.interaction!.setTaps([launch(7, 20), massNearby]);
      fresh.layer.interaction!.setTaps([launch(7, 20), massNearby]);
      late.frame(30);
      fresh.frame(30);

      expect(late.spheres()).toEqual(fresh.spheres());
      late.layer.dispose();
      fresh.layer.dispose();
    });
  });
});
