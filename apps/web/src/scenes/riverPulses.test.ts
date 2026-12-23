import { describe, expect, it } from 'vitest';
import { insideQuad, samplePath, type Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { sceneContent } from '../director/framing';
import { sceneLayer } from './index';
import { canPulse, MAX_PULSES, originsFor, PULSE_LIFE, pulseGlow, pulsesAt } from './riverPulses';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29)];
const ownerOfEachQuad = [4, 1, 7];

describe('olas de color del río', () => {
  it('cada ola sale del punto del río que pasa por la pantalla de quien tocó', () => {
    const content = sceneContent('river', row, 3, ownerOfEachQuad);
    const path = samplePath(content.path.points, content.path.closed, 512);
    const origins = originsFor(path, content.screens!);

    origins.forEach((origin, i) => expect(insideQuad(content.screens![i]!, path.points[Math.round(origin * 511)]!)).toBe(true));
  });

  it('se abre hacia los dos lados y se apaga al terminar', () => {
    const pulse = { origin: 0.5, start: 10, device: 1 };
    const speed = 0.1;
    const width = 0.02;

    expect(pulseGlow(pulse, 0.5, 10, speed, width, false)).toBeCloseTo(1);
    expect(pulseGlow(pulse, 0.6, 11, speed, width, false)).toBeGreaterThan(0.5);
    expect(pulseGlow(pulse, 0.4, 11, speed, width, false)).toBeCloseTo(pulseGlow(pulse, 0.6, 11, speed, width, false));
    expect(pulseGlow(pulse, 0.5, 11, speed, width, false)).toBeLessThan(0.01);
    expect(pulseGlow(pulse, 0.5, 9.99, speed, width, false)).toBe(0);
    expect(pulseGlow(pulse, 0.5 + speed * PULSE_LIFE, 10 + PULSE_LIFE, speed, width, false)).toBe(0);
  });

  it('en un río cerrado la ola da la vuelta por la costura', () => {
    const nearSeam = { origin: 0.98, start: 0, device: 1 };

    expect(pulseGlow(nearSeam, 0.03, 0.5, 0.1, 0.02, true)).toBeGreaterThan(0.5);
    expect(pulseGlow(nearSeam, 0.03, 0.5, 0.1, 0.02, false)).toBeLessThan(0.01);
  });

  it('en cada tramo salen las primeras olas hasta el tope, y las que salen duran enteras', () => {
    const origins = [0.1, 0.5, 0.9];
    const many: SceneTap[] = Array.from({ length: 80 }, (_, k) => ({ device: ownerOfEachQuad[k % 3]!, at: 23 + k * 0.2 }));
    const seenAt = (t: number) => pulsesAt(t, many, ownerOfEachQuad, origins).map((pulse) => pulse.start);
    const largest = Math.max(...Array.from({ length: 160 }, (_, k) => seenAt(23 + k * 0.1).length));

    expect(largest).toBeLessThanOrEqual(MAX_PULSES);
    expect(largest).toBeGreaterThan(MAX_PULSES / 2);
    expect(seenAt(23.7)).toEqual([23, 23.2, 23.4, 23.6].map((at) => expect.closeTo(at)));
    expect(seenAt(28.5)).toEqual([24.6, 28, 28.2, 28.4].map((at) => expect.closeTo(at)));
    seenAt(25).forEach((start) => expect(seenAt(start + PULSE_LIFE - 0.01).some((other) => Math.abs(other - start) < 1e-9)).toBe(true));
    expect(pulsesAt(35.99, many.filter((tap) => tap.at > 35.99 + TAP_LEAD_MS / 1000 - TAP_WINDOWS.get('river')!), ownerOfEachQuad, origins)).toEqual(pulsesAt(35.99, many, ownerOfEachQuad, origins));
    expect(pulsesAt(21, [{ device: 99, at: 20 }], ownerOfEachQuad, origins)).toEqual([]);
    expect(pulsesAt(19.9, [{ device: 1, at: 20 }], ownerOfEachQuad, origins)).toEqual([]);
    expect(pulsesAt(20 + PULSE_LIFE, [{ device: 1, at: 20 }], ownerOfEachQuad, origins)).toEqual([]);
    expect(pulsesAt(21, [{ device: 7, at: 20 }], ownerOfEachQuad, origins)[0]!.origin).toBe(0.9);
  });

  it('la pastilla espera el segundo de la sala y el lugar en el tramo, y la sala guarda los toques que deciden lo que se ve', () => {
    const fullSlot = [4, 1, 7, 4].map((device, k) => ({ device, at: 4.1 + k * 1.1 }));

    expect(canPulse(1, 5.5, [{ device: 1, at: 5 }], ownerOfEachQuad)).toBe(false);
    expect(canPulse(1, 6.1, [{ device: 1, at: 5 }], ownerOfEachQuad)).toBe(true);
    expect(canPulse(4, 5.5, [{ device: 1, at: 5 }], ownerOfEachQuad)).toBe(true);
    expect(canPulse(7, 7.9, fullSlot, ownerOfEachQuad)).toBe(false);
    expect(canPulse(7, 8.1, fullSlot, ownerOfEachQuad)).toBe(true);
    expect(2 * PULSE_LIFE + TAP_LEAD_MS / 1000).toBeLessThan(TAP_WINDOWS.get('river')!);
  });

  it('cada ola que sale suena una vez en la pantalla de quien tocó, la que no entra en el tramo no suena, y solo los dueños tienen pastilla', () => {
    const layer = sceneLayer(sceneContent('river', row, 3, ownerOfEachQuad))!;
    const taps = [{ device: 7, at: 3.25 }, { device: 99, at: 5 }, ...[4, 1, 7, 4, 1].map((device, k) => ({ device, at: 8.1 + k * 0.35 + (k > 2 ? 0.8 : 0) }))];
    layer.interaction!.setTaps(taps);
    const inPieces = Array.from({ length: 47 }, (_, k) => layer.audio!.events!(k * 0.25, (k + 1) * 0.25)).flat();
    const stranger = layer.interaction!.hint(99, 2);
    const owner = layer.interaction!.hint(4, 2);
    layer.update?.({ time: 4, pixelWidth: 640, pixelHeight: 360 });
    const shaders = (layer.object.children[0] as unknown as { material: { uniforms: { uPulses: { value: { z: number; y: number }[] } } } }).material.uniforms;
    const active = shaders.uPulses.value.filter((slot) => slot.z > 0).map((slot) => slot.y);
    expect(() => [-1, 0, 3600].forEach((time) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 }))).not.toThrow();
    layer.dispose();

    expect(active).toEqual([3.25]);

    expect(inPieces.map((event) => event.time)).toEqual([3.25, 8.1, 8.45, 8.8, 9.95].map((time) => expect.closeTo(time)));
    expect(insideQuad(row[2]!, inPieces[0]!.at)).toBe(true);
    expect(stranger).toBeNull();
    expect(owner).toMatchObject({ enabled: true });
  });
});
