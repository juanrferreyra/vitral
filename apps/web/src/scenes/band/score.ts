import type { SceneTap } from '@vitral/shared/protocol';

/**
 * El programa de La Banda: dos piezas de dominio público, en arreglos propios a cuatro voces y sin letra, que se
 * turnan una y otra vez.
 *
 * La primera, sobre el pasaje del «Fígaro» de «Largo al factotum» (Rossini, 1816): llamadas que saltan de un cantante
 * a otro, cada vez más seguidas, una escala que se pasan entre todos y un final juntos. En corcheas de un compás de 6/8.
 *
 * La segunda, sobre «En la gruta del rey de la montaña» (Grieg, 1875): arranca el bajo solo, en puntas de pie, y en
 * cada vuelta del tema entra alguien más y todo va más rápido, hasta el estruendo final. En corcheas de un compás de 4/4.
 */
export const EIGHTH = 0.16;
const BAR = 6;
/** Silencio antes de empezar el «Fígaro» y lo que dura con sus silencios (s). */
export const INTRO = 1.2;
export const FIGARO = 24;

/** Las cuatro voces, de grave a aguda, y los acompañantes que solo entran si sobran pantallas: cada uno con un golpe distinto de la batería. */
export const PARTS = ['bass', 'baritone', 'tenor', 'soprano', 'pluck', 'clap', 'drum', 'shaker'] as const;
export type Part = (typeof PARTS)[number];
const SINGERS = 4;

/** Vocales de una nota cantada, por su lugar en esta lista: «Fí-ga-ro» es i, a, o. */
export const VOWELS = ['a', 'e', 'i', 'o', 'u'] as const;
const [A, I, O] = [0, 2, 3];

export interface Note {
  part: number;
  /** Segundos de reproducción. */
  start: number;
  length: number;
  /** Altura como nota MIDI (60 es el do central). */
  midi: number;
  vowel: number;
}

type Written = [part: number, eighth: number, eighths: number, midi: number, vowel: number];
const written: Written[] = [];
/** «Fí-ga-ro»: dos notas cortas y una que dura `last` corcheas. */
const call = (part: number, at: number, [first, second, third]: number[], last: number) =>
  written.push([part, at, 1, first!, I], [part, at + 1, 1, second!, A], [part, at + 2, last, third!, O]);
/** «Fí-ga-ro qua»: tres cortas y una larga. */
const shout = (part: number, at: number, notes: number[]) => notes.forEach((midi, k) => written.push([part, at + k, k === 3 ? 3 : 1, midi, [I, A, O, A][k]!]));
/** Todos a la vez, cada uno con su nota del acorde. */
const together = (at: number, eighths: number, chord: number[], vowel: number) => chord.forEach((midi, part) => written.push([part, at, eighths, midi, vowel]));

const [C, F, G, G7] = [
  [48, 55, 64, 72],
  [53, 57, 65, 72],
  [55, 59, 62, 74],
  [43, 53, 62, 71],
];

// Las llamadas, de a uno por compás y después de a uno por medio compás.
call(2, 0, [67, 67, 64], 3);
call(0, 6, [48, 48, 43], 3);
call(3, 12, [76, 76, 72], 3);
call(1, 18, [55, 55, 52], 3);
call(2, 24, [69, 69, 65], 1);
call(3, 27, [77, 77, 72], 1);
call(1, 30, [55, 55, 53], 1);
call(0, 33, [43, 43, 47], 1);
call(2, 36, [67, 67, 72], 1);
call(3, 39, [76, 76, 79], 1);
call(1, 42, [59, 59, 55], 1);
call(0, 45, [50, 50, 43], 1);
// «Fígaro acá, Fígaro allá, Fígaro arriba, Fígaro abajo», de a dos.
shout(2, 48, [67, 67, 67, 72]);
shout(1, 48, [52, 52, 52, 55]);
shout(3, 54, [74, 74, 74, 71]);
shout(0, 54, [55, 55, 55, 43]);
shout(2, 60, [64, 67, 72, 76]);
shout(1, 60, [48, 52, 55, 60]);
shout(3, 66, [79, 76, 72, 67]);
shout(0, 66, [48, 43, 40, 36]);
// La escala que sube pasando de un cantante al siguiente, tres notas cada uno.
[48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67].forEach((midi, k) => written.push([Math.floor(k / 3) % SINGERS, 72 + k, 1, midi, A]));
// El trabalenguas, todos juntos, y el final.
[C, C, C, F, F, F, G, G, G, G7, G7, G7].forEach((chord, k) => together(84 + k, 1, chord, A));
together(96, 3, C, A);
together(99, 3, C, O);
together(102, 3, F, I);
together(105, 3, G, I);
together(108, 6, [43, 53, 62, 77], O);
together(114, 1, G7, I);
together(115, 1, G7, A);
together(116, 1, C, O);
together(120, 5, [36, 55, 64, 79], A);
// Los acompañantes: el contrabajo y el bombo marcan los tiempos fuertes, las palmas contestan y las maracas rellenan.
const ROOTS = [36, 36, 36, 36, 41, 43, 36, 43, 36, 43, 36, 36, 36, 36, 36, 43, 36, 41, 43, 43, 36];
ROOTS.forEach((root, bar) => {
  written.push([4, bar * BAR, 2, root, A], [4, bar * BAR + 3, 2, root + (bar % 2 ? 7 : 0), A]);
  written.push([5, bar * BAR + 2, 1, 60, A], [5, bar * BAR + 5, 1, 60, A]);
  written.push([6, bar * BAR, 1, 36, A], [6, bar * BAR + 3, 1, 36, A]);
  [1, 2, 4, 5].forEach((eighth) => written.push([7, bar * BAR + eighth, 1, 72, A]));
});

/** Con qué notas se asoma fuera de libreto cada cantante en el «Fígaro», según el acorde del compás. */
const AD_LIB: Record<number, number[][]> = {
  36: [[48, 48, 43], [55, 55, 52], [67, 67, 64], [76, 76, 72]],
  41: [[53, 53, 48], [57, 57, 53], [69, 69, 65], [77, 77, 72]],
  43: [[43, 43, 47], [55, 55, 50], [67, 67, 62], [74, 74, 71]],
};

/** «La gruta»: cada vuelta del tema dura 32 corcheas, y cada una va más rápido que la anterior (segundos por corchea). */
const PASS = 32;
const STEPS = [0.21, 0.19, 0.17, 0.15, 0.13, 0.11];
const GRUTA_INTRO = 0.8;
export const GRUTA = 35;
const grutaAt = (eighth: number) => {
  const pass = Math.min(STEPS.length - 1, Math.floor(eighth / PASS));
  return GRUTA_INTRO + STEPS.slice(0, pass).reduce((sum, step) => sum + step * PASS, 0) + (eighth - pass * PASS) * STEPS[pass]!;
};
/** El tema y su respuesta: [corchea, cuántas dura, semitonos sobre la nota de partida]. */
const THEME = [[0, 1, 0], [1, 1, 2], [2, 1, 3], [3, 1, 5], [4, 1, 7], [5, 1, 3], [6, 2, 7], [8, 1, 6], [9, 1, 2], [10, 2, 6], [12, 1, 5], [13, 1, 1], [14, 2, 5], [16, 1, 0], [17, 1, 2], [18, 1, 3], [19, 1, 5], [20, 1, 7], [21, 1, 3], [22, 1, 7], [23, 1, 12], [24, 1, 10], [25, 1, 7], [26, 1, 3], [27, 1, 7], [28, 4, 10]];
const ANSWER = [[0, 1, 0], [1, 1, 2], [2, 1, 4], [3, 1, 5], [4, 1, 7], [5, 1, 4], [6, 2, 7], [8, 1, 8], [9, 1, 4], [10, 2, 8], [12, 1, 7], [13, 1, 4], [14, 2, 7], [16, 1, 0], [17, 1, 2], [18, 1, 4], [19, 1, 5], [20, 1, 7], [21, 1, 4], [22, 2, 7], [24, 1, 8], [25, 1, 4], [26, 2, 8], [28, 4, 7]];
const cave: Written[] = [];
const tune = (part: number, pass: number, shape: number[][], from: number, vowel: number) => shape.forEach(([at, eighths, up]) => cave.push([part, pass * PASS + at!, eighths!, from + up!, vowel]));
/** Un golpe por compás en cada una de esas corcheas, turnando las notas. */
const pulse = (part: number, pass: number, eighths: number[], notes: number[], vowel = A) =>
  [0, 8, 16, 24].forEach((bar) => eighths.forEach((eighth, k) => cave.push([part, pass * PASS + bar + eighth, 1, notes[k % notes.length]!, vowel])));

// El bajo solo, en puntas de pie.
tune(0, 0, THEME, 47, O);
pulse(4, 0, [0, 4], [35, 42]);
// Se suma el barítono; el bajo pasa a marcar el paso.
tune(1, 1, THEME, 47, O);
pulse(0, 1, [0, 4], [47, 42], O);
pulse(4, 1, [0, 4], [35, 42]);
// La respuesta, una quinta arriba: entra el tenor, y el bombo.
tune(2, 2, ANSWER, 54, A);
pulse(0, 2, [0, 4], [42, 49], O);
pulse(1, 2, [2, 6], [58], A);
pulse(4, 2, [0, 4], [42, 37]);
pulse(6, 2, [0, 4], [36]);
// El tema otra vez, con la soprano arriba y las palmas.
tune(2, 3, THEME, 59, A);
tune(3, 3, THEME, 71, A);
pulse(0, 3, [0, 4], [47, 42], O);
pulse(1, 3, [2, 6], [54], A);
pulse(4, 3, [0, 4], [35, 42]);
pulse(6, 3, [0, 4], [36]);
pulse(5, 3, [2, 6], [60]);
// La respuesta con todos, y las maracas.
tune(2, 4, ANSWER, 54, A);
tune(3, 4, ANSWER, 66, A);
pulse(0, 4, [0, 4], [42, 49], O);
pulse(1, 4, [2, 6], [58], A);
pulse(4, 4, [0, 4], [42, 37]);
pulse(6, 4, [0, 4], [36]);
pulse(5, 4, [2, 6], [60]);
pulse(7, 4, [0, 1, 2, 3, 4, 5, 6, 7], [72]);
// El tema a tres octavas, lo más rápido que da.
tune(1, 5, THEME, 47, O);
tune(2, 5, THEME, 59, A);
tune(3, 5, THEME, 71, A);
pulse(0, 5, [0, 2, 4, 6], [47, 42], O);
pulse(4, 5, [0, 4], [35, 42]);
pulse(6, 5, [0, 4], [36]);
pulse(5, 5, [2, 6], [60]);
pulse(7, 5, [0, 1, 2, 3, 4, 5, 6, 7], [72]);
// El estruendo final: tres golpes y el último, largo.
const END = STEPS.length * PASS;
[[0, 1], [2, 1], [4, 1], [8, 4]].forEach(([at, eighths]) => {
  [47, 54, 62, 71].forEach((midi, part) => cave.push([part, END + at!, eighths!, midi, eighths! > 1 ? O : A]));
  [[4, 35], [5, 60], [6, 36], [7, 72]].forEach(([part, midi]) => cave.push([part!, END + at!, 1, midi!, A]));
});
/** Con qué notas se asoma fuera de libreto cada cantante en «La gruta»: según suene el tema o su respuesta. */
const CAVE_AD_LIB = [
  [[47, 47, 42], [54, 54, 50], [66, 66, 62], [74, 74, 71]],
  [[42, 42, 49], [58, 58, 54], [66, 66, 61], [73, 73, 70]],
];

/** El pulso de una pieza: cuándo empieza cada corchea y con qué notas se asomaría ahí cada cantante. */
interface Beat {
  time: number;
  shout: number[][];
}
interface Piece {
  notes: Note[];
  beats: Beat[];
  length: number;
  /** Vocales de las tres notas de un fuera de libreto: «Fí-ga-ro» o «pa-pa-pom». */
  vowels: number[];
}
function piece(lines: Written[], at: (eighth: number) => number, length: number, shout: (eighth: number) => number[][], vowels: number[]): Piece {
  const notes = lines.map(([part, eighth, eighths, midi, vowel]) => ({ part, start: at(eighth), length: (at(eighth + eighths) - at(eighth)) * 0.92, midi, vowel }));
  const beats: Beat[] = [];
  for (let eighth = 0; at(eighth) < length; eighth++) beats.push({ time: at(eighth), shout: shout(eighth) });
  return { notes, beats, length, vowels };
}

const PROGRAM = [
  piece(written, (eighth) => INTRO + eighth * EIGHTH, FIGARO, (eighth) => AD_LIB[ROOTS[Math.floor(eighth / BAR)] ?? ROOTS[0]!]!, [I, A, O]),
  piece(cave, grutaAt, GRUTA, (eighth) => CAVE_AD_LIB[[0, 0, 1, 0, 1, 0][Math.floor(eighth / PASS)] ?? 0]!, [A, A, O]),
];
/** Lo que dura el programa entero (s): al terminar, vuelve a empezar. */
export const PERIOD = PROGRAM.reduce((sum, { length }) => sum + length, 0);
/** Cada pieza con el momento del programa en que empieza. */
const SHOWN = PROGRAM.map((each, k) => ({ ...each, from: PROGRAM.slice(0, k).reduce((sum, { length }) => sum + length, 0) }));
/** Las notas de cada parte en todo el programa, en orden. */
const SCORE: Note[][] = PARTS.map((_, part) =>
  SHOWN.flatMap(({ notes, from }) => notes.filter((note) => note.part === part).map((note) => ({ ...note, start: from + note.start }))).sort((a, b) => a.start - b.start),
);
/** Desde cuánto arrastre (en pantallas) un gesto es un ajuste de tiempo y no un toque. */
export const DRAG_FROM = 0.15;

/** Qué partes le tocan a cada pantalla: con menos de cuatro se reparten las voces; con más, entran los acompañantes. */
export function partsFor(screen: number, screens: number): number[] {
  if (screens >= SINGERS) return [screen < PARTS.length ? screen : screen % SINGERS];
  return Array.from({ length: SINGERS }, (_, part) => part).filter((part) => part % Math.max(1, screens) === screen);
}

/** Notas escritas de `part` que empiezan en (from, to], vuelta tras vuelta del programa. */
export function scoredNotes(part: number, from: number, to: number): Note[] {
  const notes: Note[] = [];
  for (let lap = Math.max(0, Math.floor(from / PERIOD)); lap * PERIOD <= to; lap++) {
    for (const note of SCORE[part] ?? []) {
      const start = note.start + lap * PERIOD;
      if (start > from && start <= to) notes.push({ ...note, start });
    }
  }
  return notes;
}

/**
 * El grito fuera de libreto de un toque: arranca una corchea después de la siguiente, con las notas del acorde de ese
 * momento y al pulso que lleve la pieza, y solo si a ese cantante no le toca cantar justo ahí. Un arrastre no cuenta:
 * es el ajuste de tiempo de esa pantalla.
 */
export function adLib(tap: SceneTap, part: number, scale: number): Note[] {
  if (part >= SINGERS) return [];
  const { gesture } = tap;
  if (gesture && Math.hypot(gesture.to.x - gesture.from.x, gesture.to.y - gesture.from.y) >= DRAG_FROM * scale) return [];
  const lap = Math.floor(tap.at / PERIOD) * PERIOD;
  const within = tap.at - lap;
  const playing = SHOWN.filter((each) => each.from <= within).at(-1) ?? SHOWN[0]!;
  // Deja una corchea de aire: el toque tarda en llegar a las pantallas y el sonido se pide con anticipación.
  // Cuando la pieza va muy rápido una corchea no alcanza: se espera a la primera que deje al menos `EIGHTH` de aire.
  const next = playing.beats.findIndex((beat) => playing.from + beat.time >= within - 1e-9) + 1;
  const first = next < 1 ? 0 : next + Math.max(0, playing.beats.slice(next).findIndex((beat) => playing.from + beat.time >= within + EIGHTH - 1e-9));
  // Hacen falta cinco corcheas de la misma pieza por delante: tres notas, y la última dura dos.
  if (first < 1 || first + 4 >= playing.beats.length) return [];
  const when = (k: number) => lap + playing.from + playing.beats[first + k]!.time;
  const step = when(1) - when(0);
  // Termina justo antes de la cuarta corchea: una nota escrita que empieza ahí no molesta.
  const end = when(4) - 0.1 * step;
  if (scoredNotes(part, when(0) - 2 - step / 2, end).some((note) => note.start + note.length > when(0) - step / 2)) return [];
  return playing.beats[first]!.shout[part]!.map((midi, k) => ({ part, start: when(k), length: (when(k === 2 ? 4 : k + 1) - when(k)) * 0.92, midi, vowel: playing.vowels[k]! }));
}

/** Todo lo que canta `part` y empieza en (from, to]: lo escrito y lo que agregan los toques de `devices`. */
export function notesOf(part: number, from: number, to: number, taps: SceneTap[], devices: number[], scale: number): Note[] {
  const extra = taps
    .filter((tap) => devices.includes(tap.device))
    .flatMap((tap) => adLib(tap, part, scale))
    .filter((note) => note.start > from && note.start <= to);
  return [...scoredNotes(part, from, to), ...extra].sort((a, b) => a.start - b.start);
}

/** Cuánto antes de cantar se asoma un músico, cuánto tarda en subir, y cuánto se queda y tarda en esconderse después (s). */
export const PEEK = 0.24;
const RISE = 0.14;
const LINGER = 0.3;
const DROP = 0.22;
/** Lo más que dura una nota (s): para saber hasta dónde mirar hacia atrás. */
export const LONGEST_NOTE = Math.max(...SCORE.flat().map((note) => note.length));

/** Cuánto asoma un músico en `time` con esas notas: 0 escondido, 1 frente al micrófono. Entre notas seguidas no baja. */
export function presence(notes: Note[], time: number): number {
  let up = 0;
  for (const note of notes) {
    const rising = (time - (note.start - PEEK)) / RISE;
    const dropping = (note.start + note.length + LINGER + DROP - time) / DROP;
    up = Math.max(up, Math.min(1, rising, dropping));
  }
  return Math.max(0, up);
}

/** La nota que suena en `time` y cuánto está abierta la boca (0 a 1), o null si calla. */
export function singing(notes: Note[], time: number): { note: Note; open: number } | null {
  const note = notes.filter((candidate) => time >= candidate.start && time < candidate.start + candidate.length).at(-1);
  return note ? { note, open: Math.min(1, (time - note.start) / 0.04, (note.start + note.length - time) / 0.05) } : null;
}

/** Frecuencia de una nota MIDI (Hz). */
export const frequencyOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
