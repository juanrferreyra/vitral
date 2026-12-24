import { describe, expect, it } from 'vitest';
import { insideQuad, samplePath, type Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { sceneContent } from '../director/framing';
import { sceneLayer } from './index';
import { CHORD_SECONDS, droneAt, noteOf } from './riverMusic';
import { canPulse, EFFECTS, MAX_PULSES, originsFor, PULSE_LIFE, pulseGlow, pulseOf, pulsesAt, RING_SPEED, ringGlow, type EffectKind, type Pulse, type River } from './riverPulses';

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
const content = sceneContent('river', row, 3, ownerOfEachQuad);
const path = samplePath(content.path.points, content.path.closed, 512);
const river: River = { path, screens: content.screens!, owners: ownerOfEachQuad, origins: [0.1, 0.5, 0.9], scale: content.scale };
const effect = (kind: EffectKind, origin: number, start: number, more: Partial<Pulse> = {}): Pulse => ({ origin, at: { x: 0.4, y: 0.38 }, start, device: 1, kind, power: 0, direction: 1, hue: 0, ...more });
const middleOf = (quad: Vec2[], dx = 0, dy = 0): Vec2 => ({ x: (quad[0]!.x + quad[2]!.x) / 2 + dx, y: (quad[0]!.y + quad[2]!.y) / 2 + dy });

describe('olas de color del río', () => {
  it('cada ola sale del punto del río que pasa por la pantalla de quien tocó', () => {
    const origins = originsFor(path, content.screens!);

    origins.forEach((origin, i) => expect(insideQuad(content.screens![i]!, path.points[Math.round(origin * 511)]!)).toBe(true));
  });

  it('se abre hacia los dos lados y se apaga al terminar', () => {
    const pulse = effect('wave', 0.5, 10);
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
    const nearSeam = effect('wave', 0.98, 0);

    expect(pulseGlow(nearSeam, 0.03, 0.5, 0.1, 0.02, true)).toBeGreaterThan(0.5);
    expect(pulseGlow(nearSeam, 0.03, 0.5, 0.1, 0.02, false)).toBeLessThan(0.01);
  });

  it('en cada tramo salen las primeras olas hasta el tope, y las que salen duran enteras', () => {
    const many: SceneTap[] = Array.from({ length: 80 }, (_, k) => ({ device: ownerOfEachQuad[k % 3]!, at: 23 + k * 0.2 }));
    const seenAt = (t: number) => pulsesAt(t, many, river).map((pulse) => pulse.start);
    const largest = Math.max(...Array.from({ length: 160 }, (_, k) => seenAt(23 + k * 0.1).length));

    expect(largest).toBeLessThanOrEqual(MAX_PULSES);
    expect(largest).toBeGreaterThan(MAX_PULSES / 2);
    expect(seenAt(23.7)).toEqual([23, 23.2, 23.4, 23.6].map((at) => expect.closeTo(at)));
    expect(seenAt(28.5)).toEqual([24.6, 28, 28.2, 28.4].map((at) => expect.closeTo(at)));
    seenAt(25).forEach((start) => expect(seenAt(start + PULSE_LIFE - 0.01).some((other) => Math.abs(other - start) < 1e-9)).toBe(true));
    expect(pulsesAt(35.99, many.filter((tap) => tap.at > 35.99 + TAP_LEAD_MS / 1000 - TAP_WINDOWS.get('river')!), river)).toEqual(pulsesAt(35.99, many, river));
    expect(pulsesAt(21, [{ device: 99, at: 20 }], river)).toEqual([]);
    expect(pulsesAt(19.9, [{ device: 1, at: 20 }], river)).toEqual([]);
    expect(pulsesAt(20 + PULSE_LIFE, [{ device: 1, at: 20 }], river)).toEqual([]);
    expect(pulsesAt(21, [{ device: 7, at: 20 }], river)[0]!.origin).toBe(0.9);
  });

  it('el efecto sale de donde se tocó si fue en la pantalla propia, y si no del centro', () => {
    const touched = middleOf(row[1]!, 0.05, 0.01);
    const inOwnScreen = pulseOf({ device: 1, at: 20, gesture: { from: touched, to: touched, hold: 0.1 } }, river);
    const inAnotherScreen = pulseOf({ device: 1, at: 20, gesture: { from: middleOf(row[0]!), to: middleOf(row[0]!), hold: 0.1 } }, river);
    const onThePath = path.points[Math.round(inOwnScreen.origin * 511)]!;
    const closestOfAll = Math.min(...path.points.map((p) => Math.hypot(p.x - touched.x, p.y - touched.y)));

    expect(inOwnScreen.at).toEqual(touched);
    expect(Math.hypot(onThePath.x - touched.x, onThePath.y - touched.y)).toBeCloseTo(closestOfAll, 6);
    expect(inAnotherScreen.origin).toBe(0.5);
    expect(Math.hypot(inAnotherScreen.at.x - middleOf(row[1]!).x, inAnotherScreen.at.y - middleOf(row[1]!).y)).toBeLessThan(1e-9);
  });

  it('mantener apretado da un estallido más fuerte cuanto más se aguanta, y arrastrar una corriente hacia donde se arrastró', () => {
    const from = middleOf(row[1]!);
    const held = (hold: number) => pulseOf({ device: 1, at: 20, gesture: { from, to: from, hold } }, river);
    const dragged = (dx: number) => pulseOf({ device: 1, at: 20, gesture: { from, to: { x: from.x + dx, y: from.y }, hold: 3 } }, river);

    expect(held(0.2).kind).not.toBe('burst');
    expect(held(0.2).power).toBe(0);
    expect([held(0.5), held(1.2), held(2), held(9)].map((pulse) => pulse.kind)).toEqual(['burst', 'burst', 'burst', 'burst']);
    expect(held(1.2).power).toBeGreaterThan(held(0.5).power);
    expect(held(2).power).toBeCloseTo(1);
    expect(held(9).power).toBeCloseTo(1);
    expect(dragged(0.01 * content.scale).kind).toBe('burst');
    expect([dragged(0.5 * content.scale).kind, dragged(-0.5 * content.scale).kind]).toEqual(['current', 'current']);
    expect(dragged(0.5 * content.scale).direction).toBe(1);
    expect(dragged(-0.5 * content.scale).direction).toBe(-1);
    expect(dragged(0.9 * content.scale).power).toBeGreaterThan(dragged(0.5 * content.scale).power);
    expect(dragged(5 * content.scale).power).toBe(1);
  });

  it('los toques cortos se van turnando entre los cinco efectos y corren el tono del color, igual en todas las pantallas', () => {
    const pulsesInARow = Array.from({ length: 12 }, (_, k) => pulseOf({ device: 4, at: 30 + k * 1.3 }, river));
    const kinds = pulsesInARow.map((pulse) => pulse.kind);
    const repeats = kinds.filter((kind, k) => k > 0 && kind === kinds[k - 1]).length;

    expect(new Set(kinds)).toEqual(new Set(EFFECTS.slice(0, 5)));
    expect(repeats).toBe(0);
    expect(new Set(pulsesInARow.map((pulse) => pulse.hue)).size).toBeGreaterThan(2);
    pulsesInARow.forEach((pulse) => expect(Math.abs(pulse.hue)).toBeLessThan(0.1));
  });

  it('la corriente y el cardumen avanzan para un solo lado; el anillo se abre en el lienzo y no sigue el camino', () => {
    const downstream = effect('current', 0.5, 10, { power: 0.5, direction: 1 });
    const upstream = effect('current', 0.5, 10, { power: 0.5, direction: -1 });
    const shoal = effect('shoal', 0.5, 10);
    const ring = effect('ring', 0.5, 10);
    const [speed, width] = [0.05, 0.01];
    const onTheRing = { x: ring.at.x + RING_SPEED * river.scale, y: ring.at.y };

    expect(pulseGlow(downstream, 0.5 + 1.6 * speed, 11, speed, width, false)).toBeGreaterThan(0.7);
    expect(pulseGlow(downstream, 0.5 - 1.6 * speed, 11, speed, width, false)).toBeLessThan(0.01);
    expect(pulseGlow(upstream, 0.5 - 1.6 * speed, 11, speed, width, false)).toBeGreaterThan(0.7);
    expect(pulseGlow(upstream, 0.5 + 1.6 * speed, 11, speed, width, false)).toBeLessThan(0.01);
    expect(pulseGlow(shoal, 0.5 + 1.6 * speed, 11, speed, width, false)).toBeGreaterThan(0.7);
    expect(pulseGlow(shoal, 0.5 - 1.6 * speed, 11, speed, width, false)).toBeLessThan(0.01);
    expect(pulseGlow(ring, 0.5, 10.5, speed, width, false)).toBe(0);
    expect(pulseGlow(effect('flash', 0.5, 10), 0.5 + 3.5 * speed, 11, speed, width, false)).toBeGreaterThan(1);
    expect(pulseGlow(effect('swirl', 0.5, 10), 0.5, 12, speed, width, false)).toBeCloseTo(0.3);
    expect(pulseGlow(effect('swirl', 0.5, 10), 0.5 + speed, 11, speed, width, false)).toBeLessThan(0.01);
    expect(pulseGlow(effect('burst', 0.5, 10, { power: 1 }), 0.5 + speed, 11, speed, width, false)).toBeCloseTo(2 * pulseGlow(effect('wave', 0.5, 10), 0.5 + speed, 11, speed, width, false));
    expect(pulseGlow(effect('burst', 0.5, 10, { power: 1 }), 0.5 + speed + 2 * width, 11, speed, width, false)).toBeGreaterThan(3 * pulseGlow(effect('wave', 0.5, 10), 0.5 + speed + 2 * width, 11, speed, width, false));
    expect(ringGlow(ring, onTheRing, 11, river.scale)).toBeCloseTo(1 - 1 / PULSE_LIFE);
    expect(ringGlow(ring, ring.at, 11, river.scale)).toBeLessThan(0.01);
    expect(ringGlow(ring, onTheRing, 10 + PULSE_LIFE, river.scale)).toBe(0);
    expect(ringGlow(shoal, onTheRing, 11, river.scale)).toBe(0);
  });

  it('el acorde de fondo dura un rato y después cambia, y cada toque toca otra nota de la misma escala', () => {
    const chords = Array.from({ length: 4 }, (_, k) => droneAt((k + 0.5) * CHORD_SECONDS, 3));
    const notes = Array.from({ length: 10 }, (_, k) => noteOf(30 + k * 1.3, 4, 3));
    const semitones = notes.map((note) => 12 * Math.log2(note / notes[0]!));
    const keys = new Set(Array.from({ length: 20 }, (_, seed) => droneAt(0, seed)));

    expect(droneAt(0.1, 3)).toBe(droneAt(CHORD_SECONDS - 0.1, 3));
    expect(new Set(chords).size).toBeGreaterThan(2);
    expect(droneAt(4.5 * CHORD_SECONDS, 3)).toBe(chords[0]);
    chords.forEach((chord) => expect(chord >= 1 && chord < 2).toBe(true));
    expect(notes.filter((note, k) => k > 0 && note === notes[k - 1])).toEqual([]);
    expect(new Set(notes).size).toBeGreaterThan(4);
    semitones.forEach((interval) => expect(Math.abs(interval - Math.round(interval))).toBeLessThan(1e-9));
    expect(keys.size).toBeGreaterThan(5);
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
    expect(inPieces[0]!.pitch).toBe(noteOf(3.25, 7, 3));
    expect(new Set(inPieces.map((event) => event.kind)).size).toBeGreaterThan(1);
    expect(stranger).toBeNull();
    expect(owner).toMatchObject({ enabled: true });
  });

  it('el fondo suena en cada pantalla con el acorde de ahora, y la carga solo mientras se mantiene apretado o se arrastra', () => {
    const layer = sceneLayer(sceneContent('river', row, 3, ownerOfEachQuad))!;
    const finger = middleOf(row[0]!, 0.03, 0.02);
    const calm = layer.audio!.loops!(5);
    layer.interaction!.press!({ from: finger, to: finger, since: 5 });
    const justTouched = layer.audio!.loops!(5.1).find((loop) => loop.kind === 'charge')!;
    const holding = layer.audio!.loops!(6).find((loop) => loop.kind === 'charge')!;
    const holdingLonger = layer.audio!.loops!(6.8).find((loop) => loop.kind === 'charge')!;
    layer.interaction!.press!({ from: finger, to: { x: finger.x + 0.08, y: finger.y }, since: 5 });
    const dragging = layer.audio!.loops!(5.1).find((loop) => loop.kind === 'charge')!;
    const draggingFrom = dragging.at;
    layer.interaction!.press!({ from: finger, to: finger, since: 5, hold: 1.5 });
    const released = layer.audio!.loops!(6.6);
    layer.interaction!.press!(null);
    const cancelled = layer.audio!.loops!(6.6);
    layer.dispose();

    expect(calm.map((loop) => loop.kind)).toEqual(['drone', 'drone', 'drone']);
    calm.forEach((loop, i) => expect(insideQuad(row[i]!, loop.at!)).toBe(true));
    calm.forEach((loop) => expect(loop.pitch).toBe(droneAt(5, 3)));
    expect(justTouched.level).toBe(0);
    expect(holding.level).toBe(1);
    expect(Math.hypot(holding.at!.x - middleOf(row[0]!).x, holding.at!.y - middleOf(row[0]!).y)).toBeLessThan(1e-9);
    expect(holdingLonger.rate!).toBeGreaterThan(holding.rate!);
    expect(dragging.level).toBe(1);
    expect(draggingFrom).toEqual(holding.at);
    expect(dragging.load!).toBeGreaterThan(holding.load!);
    expect(released.map((loop) => loop.kind)).toEqual(['drone', 'drone', 'drone']);
    expect(cancelled.map((loop) => loop.kind)).toEqual(['drone', 'drone', 'drone']);
  });
});
