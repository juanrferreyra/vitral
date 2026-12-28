import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { sceneContent } from '../../director/framing';
import { sceneLayer } from '../index';
import { MAX_TRIM, SOUND_LEAD } from './index';
import { adLib, DRAG_FROM, EIGHTH, FIGARO, frequencyOf, GRUTA, INTRO, notesOf, PARTS, partsFor, PERIOD, presence, scoredNotes, singing } from './score';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.36 },
    { x, y: y + 0.36 },
  ];
}

const quartet = [screenAt(0.02, 0.1), screenAt(0.26, 0.12), screenAt(0.5, 0.1), screenAt(0.74, 0.12)];
const ownerOfEachScreen = [5, 2, 8, 3];
const singers = [0, 1, 2, 3];
const everyPart = PARTS.map((_, part) => part);
const wholeLap = (part: number) => scoredNotes(part, 0, PERIOD);
const caveOnly = (part: number) => scoredNotes(part, FIGARO, PERIOD);
const caveStart = FIGARO + 0.8;
const tenorSoloBar = INTRO + 2 * EIGHTH;
const allTogether = INTRO + 121 * EIGHTH;

describe('partitura de La Banda', () => {
  it('ninguna parte canta dos notas a la vez, todas terminan antes de que la pieza vuelva a empezar y cada voz se queda en su registro', () => {
    const ranges = [[36, 59], [47, 60], [54, 76], [64, 83]];

    everyPart.forEach((part) => {
      const notes = wholeLap(part);
      expect(notes.length).toBeGreaterThan(10);
      notes.slice(1).forEach((note, k) => expect(note.start).toBeGreaterThanOrEqual(notes[k]!.start + notes[k]!.length));
      expect(notes.at(-1)!.start + notes.at(-1)!.length).toBeLessThan(PERIOD - 1);
      expect(notes[0]!.start).toBeGreaterThanOrEqual(INTRO);
    });
    singers.forEach((part) => wholeLap(part).forEach((note) => expect(note.midi >= ranges[part]![0]! && note.midi <= ranges[part]![1]!).toBe(true)));
    expect(PERIOD).toBe(FIGARO + GRUTA);
    everyPart.forEach((part) => expect(Math.max(...scoredNotes(part, 0, FIGARO).map((note) => note.start + note.length))).toBeLessThan(FIGARO - 1));
    expect(frequencyOf(69)).toBeCloseTo(440);
    expect(frequencyOf(57)).toBeCloseTo(220);
  });

  it('la pieza se repite igual en cada vuelta', () => {
    everyPart.forEach((part) => {
      const firstLap = wholeLap(part);
      const thirdLap = scoredNotes(part, 2 * PERIOD, 3 * PERIOD);
      expect(thirdLap).toEqual(firstLap.map((note) => ({ ...note, start: expect.closeTo(note.start + 2 * PERIOD, 9) })));
    });
    expect(scoredNotes(2, INTRO + 0.5 * EIGHTH, INTRO + 1.5 * EIGHTH).map((note) => note.midi)).toEqual([67]);
    expect(scoredNotes(2, -5, 0)).toEqual([]);
  });

  it('ningún músico canta escondido: está frente al micrófono cuando empieza cada nota y se va cuando calla un rato', () => {
    everyPart.forEach((part) => {
      const notes = wholeLap(part);
      notes.forEach((note) => expect(presence(notes, note.start)).toBe(1));
      notes.forEach((note) => expect(presence(notes, note.start + note.length / 2)).toBe(1));
    });
    expect(presence(wholeLap(2), tenorSoloBar)).toBe(1);
    expect([0, 1, 3].map((part) => presence(wholeLap(part), tenorSoloBar))).toEqual([0, 0, 0]);
    expect(singers.map((part) => presence(wholeLap(part), allTogether))).toEqual([1, 1, 1, 1]);
    expect(singers.map((part) => presence(wholeLap(part), FIGARO - 1))).toEqual([0, 0, 0, 0]);
    expect(singers.map((part) => presence(wholeLap(part), PERIOD - 1))).toEqual([0, 0, 0, 0]);
    expect(presence(wholeLap(2), INTRO - 0.15)).toBeGreaterThan(0);
    expect(presence(wholeLap(2), INTRO - 0.15)).toBeLessThan(1);
  });

  it('la boca se abre con la vocal de la nota que suena y se cierra en los silencios', () => {
    const tenor = wholeLap(2);
    const firstSyllable = singing(tenor, INTRO + 0.5 * EIGHTH)!;
    const lastSyllable = singing(tenor, INTRO + 3 * EIGHTH)!;

    expect(firstSyllable.note.vowel).toBe(2);
    expect(lastSyllable.note.vowel).toBe(3);
    expect(firstSyllable.open).toBe(1);
    expect(singing(tenor, INTRO + 0.01)!.open).toBeLessThan(0.5);
    expect(singing(tenor, INTRO - 0.01)).toBeNull();
    expect(singing(tenor, INTRO + 5.5 * EIGHTH)).toBeNull();
  });

  it('con pocas pantallas las voces se reparten sin que falte ninguna, y con más entran los acompañantes', () => {
    const cast = (screens: number) => Array.from({ length: screens }, (_, screen) => partsFor(screen, screens));

    expect(cast(1)).toEqual([[0, 1, 2, 3]]);
    expect(cast(2)).toEqual([[0, 2], [1, 3]]);
    expect(cast(3)).toEqual([[0, 3], [1], [2]]);
    expect(cast(4)).toEqual([[0], [1], [2], [3]]);
    expect(cast(6)).toEqual([[0], [1], [2], [3], [4], [5]]);
    expect(cast(8).slice(6)).toEqual([[6], [7]]);
    expect(cast(10).slice(8)).toEqual([[0], [1]]);
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].forEach((screens) => expect(new Set(cast(screens).flat())).toEqual(new Set([...singers, ...everyPart.slice(4, Math.max(4, screens))])));
  });

  it('en «La gruta» arranca el bajo solo, en cada vuelta del tema entra alguien más y todo va cada vez más rápido', () => {
    const firstNoteOf = (part: number) => caveOnly(part)[0]!.start - caveStart;
    const bassTheme = caveOnly(0).slice(0, 7);
    const gaps = (part: number) => caveOnly(part).slice(1).map((note, k) => note.start - caveOnly(part)[k]!.start);
    const tenorGaps = gaps(2);
    const lastHit = Math.max(...everyPart.map((part) => caveOnly(part).at(-1)!.start));

    expect(bassTheme.map((note) => note.midi)).toEqual([47, 49, 50, 52, 54, 50, 54]);
    expect(firstNoteOf(0)).toBeCloseTo(0);
    expect([0, 1, 2, 3].map(firstNoteOf)).toEqual([...[0, 1, 2, 3].map(firstNoteOf)].sort((a, b) => a - b));
    expect(new Set([0, 1, 2, 3].map(firstNoteOf)).size).toBe(4);
    expect([4, 6, 5, 7].map(firstNoteOf)).toEqual([...[4, 6, 5, 7].map(firstNoteOf)].sort((a, b) => a - b));
    expect(Math.min(...tenorGaps.slice(0, 5))).toBeGreaterThan(1.4 * Math.min(...tenorGaps.slice(-30, -8)));
    everyPart.forEach((part) => expect(caveOnly(part).at(-1)!.start).toBeCloseTo(lastHit));
    expect(singers.map((part) => caveOnly(part).at(-1)!.midi)).toEqual([47, 54, 62, 71]);
  });

  it('en «La gruta» el grito de un toque va al pulso de ese momento, y no se cuela en la pieza siguiente', () => {
    const sopranoWaiting = adLib({ device: 3, at: caveStart + 2 }, 3, 0.3);
    const sopranoSinging = adLib({ device: 3, at: caveStart + 19 }, 3, 0.3);
    const duringAnswer = adLib({ device: 3, at: caveStart + 13.5 }, 3, 0.3);
    const step = (notes: { start: number }[]) => notes[1]!.start - notes[0]!.start;
    const afterTheLastHit = Array.from({ length: 12 }, (_, k) => FIGARO + 33.2 + k * 0.013);

    expect(sopranoWaiting.map((note) => note.midi)).toEqual([74, 74, 71]);
    expect(sopranoWaiting.map((note) => note.vowel)).toEqual([0, 0, 3]);
    expect(step(sopranoWaiting)).toBeCloseTo(0.21);
    expect(duringAnswer.map((note) => note.midi)).toEqual([73, 73, 70]);
    expect(step(duringAnswer)).toBeCloseTo(0.17);
    expect(sopranoSinging).toEqual([]);
    expect(sopranoWaiting[0]!.start).toBeGreaterThan(caveStart + 2 + 0.21);
    expect(sopranoWaiting[0]!.start).toBeLessThanOrEqual(caveStart + 2 + 2 * 0.21 + 1e-9);
    afterTheLastHit.forEach((tap) => expect(adLib({ device: 0, at: tap }, 0, 0.3)).toHaveLength(3));
    afterTheLastHit.forEach((tap) => expect(adLib({ device: 0, at: tap }, 0, 0.3)[0]!.start).toBeGreaterThanOrEqual(tap + EIGHTH - 1e-9));
    expect(adLib({ device: 3, at: PERIOD - 0.3 }, 3, 0.3)).toEqual([]);
    expect(adLib({ device: 3, at: PERIOD + caveStart + 2 }, 3, 0.3).map((note) => note.start)).toEqual(sopranoWaiting.map((note) => expect.closeTo(note.start + PERIOD, 9)));
  });

  it('un toque en un silencio agrega un «¡Fígaro!» una corchea después de la siguiente; mientras canta, arrastrando o acompañando, no', () => {
    const duringTenorSolo = INTRO + 0.3 * EIGHTH;
    const bassAdLib = adLib({ device: 5, at: duringTenorSolo }, 0, 0.3);
    const here = { x: 0.1, y: 0.2 };
    const dragged = { from: here, to: { x: here.x + 2 * DRAG_FROM * 0.3, y: here.y }, hold: 1 };
    const tappedInPlace = { from: here, to: here, hold: 0.1 };

    expect(bassAdLib.map((note) => note.midi)).toEqual([48, 48, 43]);
    expect(bassAdLib.map((note) => note.vowel)).toEqual([2, 0, 3]);
    expect(bassAdLib[0]!.start).toBeCloseTo(INTRO + 2 * EIGHTH);
    expect(bassAdLib[1]!.start - bassAdLib[0]!.start).toBeCloseTo(EIGHTH);
    expect(adLib({ device: 5, at: INTRO + 30.2 * EIGHTH }, 3, 0.3).map((note) => note.midi)).toEqual([74, 74, 71]);
    expect(adLib({ device: 8, at: duringTenorSolo }, 2, 0.3)).toEqual([]);
    expect(adLib({ device: 5, at: INTRO + 4.5 * EIGHTH }, 0, 0.3)).toEqual([]);
    expect(adLib({ device: 5, at: duringTenorSolo, gesture: dragged }, 0, 0.3)).toEqual([]);
    expect(adLib({ device: 5, at: duringTenorSolo, gesture: tappedInPlace }, 0, 0.3)).toEqual(bassAdLib);
    expect(adLib({ device: 5, at: duringTenorSolo }, 4, 0.3)).toEqual([]);
    expect(adLib({ device: 5, at: FIGARO - 2 }, 0, 0.3)).toHaveLength(3);
    expect(adLib({ device: 5, at: FIGARO - 2 }, 4, 0.3)).toEqual([]);
    expect(adLib({ device: 5, at: FIGARO - 2 }, 7, 0.3)).toEqual([]);
    expect(adLib({ device: 5, at: FIGARO - 0.3 }, 0, 0.3)).toEqual([]);
    expect(adLib({ device: 5, at: 3 * PERIOD + duringTenorSolo }, 0, 0.3).map((note) => note.midi)).toEqual([48, 48, 43]);
    expect(notesOf(0, 0, INTRO + 5.5 * EIGHTH, [{ device: 5, at: duringTenorSolo }], [5], 0.3)).toHaveLength(3);
    expect(notesOf(0, 0, INTRO + 5.5 * EIGHTH, [{ device: 5, at: duringTenorSolo }], [2], 0.3)).toHaveLength(0);
  });
});

describe('La Banda en cada pantalla', () => {
  const frame = 1 / 60;
  const heardIn = (taps = [] as { device: number; at: number }[]) => {
    const layer = sceneLayer(sceneContent('band', quartet, 7, ownerOfEachScreen))!;
    layer.interaction!.setTaps(taps);
    const events = Array.from({ length: Math.round(PERIOD / frame) }, (_, k) => layer.audio!.events!(k * frame, (k + 1) * frame).map((event) => ({ ...event, asked: (k + 1) * frame }))).flat();
    expect(() => [-1, 0, 3, 20.5, 3600].forEach((time) => layer.update?.({ time, pixelWidth: 640, pixelHeight: 360 }))).not.toThrow();
    layer.dispose();
    return events;
  };

  it('cada nota se pide una sola vez, con anticipación, y suena en la pantalla de su músico', () => {
    const events = heardIn();
    const written = singers.flatMap((part) => scoredNotes(part, SOUND_LEAD, PERIOD + SOUND_LEAD));
    const inScreen = (screen: number) => events.filter((event) => insideQuad(quartet[screen]!, event.at));

    expect(events).toHaveLength(written.length);
    events.forEach((event) => expect(event.time - event.asked).toBeGreaterThan(SOUND_LEAD - frame - 1e-9));
    events.forEach((event) => expect(event.time - event.asked).toBeLessThanOrEqual(SOUND_LEAD + 1e-9));
    events.forEach((event) => expect(event.kind).toBe('sing'));
    singers.forEach((part) => expect(inScreen(part).map((event) => event.time)).toEqual(scoredNotes(part, SOUND_LEAD, PERIOD + SOUND_LEAD).map((note) => expect.closeTo(note.start, 9))));
    expect(inScreen(2)[0]).toMatchObject({ pitch: expect.closeTo(frequencyOf(67) / 220, 9), length: expect.closeTo(EIGHTH * 0.92, 9), tone: 2 });
  });

  it('el «¡Fígaro!» de un toque suena solo en la pantalla de quien tocó, y el de alguien de afuera no suena', () => {
    const scored = heardIn().length;
    const withOwnerTap = heardIn([{ device: 5, at: INTRO + 0.3 * EIGHTH }]);
    const extra = withOwnerTap.filter((event) => insideQuad(quartet[0]!, event.at) && event.time < INTRO + 6 * EIGHTH);

    expect(withOwnerTap).toHaveLength(scored + 3);
    expect(extra).toHaveLength(3);
    expect(heardIn([{ device: 99, at: INTRO + 0.3 * EIGHTH }])).toHaveLength(scored);
  });

  it('cambiar el ajuste de tiempo en plena pieza no repite ni saltea notas, y las corre lo ajustado', () => {
    const notesInALap = singers.flatMap((part) => scoredNotes(part, SOUND_LEAD, PERIOD + SOUND_LEAD)).length;
    const finger = { x: quartet[1]![0]!.x + 0.02, y: quartet[1]![0]!.y + 0.1 };
    const lapWithDragAt = (dragAtFrame: number, towards: number) => {
      const layer = sceneLayer(sceneContent('band', quartet, 7, ownerOfEachScreen))!;
      const events = Array.from({ length: Math.round(PERIOD / frame) }, (_, frameIndex) => {
        if (frameIndex === dragAtFrame) layer.interaction!.press!({ from: finger, to: { x: finger.x + towards, y: finger.y }, since: 0, hold: 1 });
        return layer.audio!.events!(frameIndex * frame, (frameIndex + 1) * frame);
      }).flat();
      layer.dispose();
      return events;
    };
    const later = lapWithDragAt(600, 0.15);
    const earlier = lapWithDragAt(600, -0.15);
    const lastNote = Math.max(...singers.flatMap((part) => scoredNotes(part, 0, PERIOD)).map((note) => note.start));

    expect(later).toHaveLength(notesInALap);
    expect(earlier).toHaveLength(notesInALap);
    expect(new Set(later.map((event) => `${event.time.toFixed(6)} ${event.pitch} ${event.at.x}`)).size).toBe(notesInALap);
    expect(Math.max(...later.map((event) => event.time)) - lastNote).toBeGreaterThan(0.05);
    expect(Math.max(...earlier.map((event) => event.time)) - lastNote).toBeLessThan(-0.05);
    expect(Math.max(...later.map((event) => event.time)) - lastNote).toBeLessThanOrEqual(MAX_TRIM + 1e-9);
  });
});
