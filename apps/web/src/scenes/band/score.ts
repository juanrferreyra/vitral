import type { SceneTap } from '@vitral/shared/protocol';

/**
 * Arreglo propio, a cuatro voces y sin letra, sobre el pasaje del «Fígaro» de «Largo al factotum» (Rossini, 1816,
 * dominio público): llamadas que saltan de un cantante a otro, cada vez más seguidas, una escala que se pasan entre
 * todos y un final juntos. El tiempo se mide en corcheas de un compás de 6/8.
 */
export const EIGHTH = 0.16;
const BAR = 6;
const BARS = 21;
/** Silencio antes de empezar y duración de cada vuelta (s): al terminar, la pieza vuelve a empezar. */
export const INTRO = 1.2;
export const PERIOD = 24;

/** Las cuatro voces, de grave a aguda, y dos acompañantes que solo entran si sobran pantallas. */
export const PARTS = ['bass', 'baritone', 'tenor', 'soprano', 'pluck', 'clap'] as const;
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
// Los acompañantes: el contrabajo pulsa los tiempos fuertes y las palmas contestan.
const ROOTS = [36, 36, 36, 36, 41, 43, 36, 43, 36, 43, 36, 36, 36, 36, 36, 43, 36, 41, 43, 43, 36];
ROOTS.forEach((root, bar) => {
  written.push([4, bar * BAR, 2, root, A], [4, bar * BAR + 3, 2, root + (bar % 2 ? 7 : 0), A]);
  written.push([5, bar * BAR + 2, 1, 60, A], [5, bar * BAR + 5, 1, 60, A]);
});

const SCORE: Note[] = written
  .map(([part, eighth, eighths, midi, vowel]) => ({ part, start: INTRO + eighth * EIGHTH, length: eighths * EIGHTH * 0.92, midi, vowel }))
  .sort((a, b) => a.start - b.start || a.part - b.part);

/** Con qué notas se asoma fuera de libreto cada cantante, según el acorde del compás. */
const AD_LIB: Record<number, number[][]> = {
  36: [[48, 48, 43], [55, 55, 52], [67, 67, 64], [76, 76, 72]],
  41: [[53, 53, 48], [57, 57, 53], [69, 69, 65], [77, 77, 72]],
  43: [[43, 43, 47], [55, 55, 50], [67, 67, 62], [74, 74, 71]],
};
/** Desde cuánto arrastre (en pantallas) un gesto es un ajuste de tiempo y no un toque. */
export const DRAG_FROM = 0.15;

/** Qué partes le tocan a cada pantalla: con menos de cuatro se reparten las voces; con más, entran los acompañantes. */
export function partsFor(screen: number, screens: number): number[] {
  if (screens >= SINGERS) return [screen < PARTS.length ? screen : screen % SINGERS];
  return Array.from({ length: SINGERS }, (_, part) => part).filter((part) => part % Math.max(1, screens) === screen);
}

/** Notas escritas de `part` que empiezan en (from, to], vuelta tras vuelta. */
export function scoredNotes(part: number, from: number, to: number): Note[] {
  const notes: Note[] = [];
  for (let lap = Math.max(0, Math.floor(from / PERIOD)); lap * PERIOD <= to; lap++) {
    for (const note of SCORE) {
      const start = note.start + lap * PERIOD;
      if (note.part === part && start > from && start <= to) notes.push({ ...note, start });
    }
  }
  return notes;
}

/**
 * El «¡Fígaro!» fuera de libreto de un toque: arranca una corchea después de la siguiente, con las notas del acorde de ese compás,
 * y solo si a ese cantante no le toca cantar justo ahí. Un arrastre no cuenta: es el ajuste de tiempo de esa pantalla.
 */
export function adLib(tap: SceneTap, part: number, scale: number): Note[] {
  if (part >= SINGERS) return [];
  const { gesture } = tap;
  if (gesture && Math.hypot(gesture.to.x - gesture.from.x, gesture.to.y - gesture.from.y) >= DRAG_FROM * scale) return [];
  // La cuadrícula de corcheas arranca con la pieza, no con el reloj.
  // Deja una corchea de aire: el toque tarda en llegar a las pantallas y el sonido se pide con anticipación.
  const start = INTRO + (Math.ceil((tap.at - INTRO) / EIGHTH - 1e-9) + 1) * EIGHTH;
  const within = start - Math.floor(start / PERIOD) * PERIOD - INTRO;
  const bar = Math.floor(within / (BAR * EIGHTH));
  const notes = AD_LIB[ROOTS[bar >= 0 && bar < BARS ? bar : 0]!]![part]!;
  // Termina justo antes de la cuarta corchea: una nota escrita que empieza ahí no molesta.
  const end = start + 3.9 * EIGHTH;
  if (scoredNotes(part, start - 2 - EIGHTH / 2, end).some((note) => note.start + note.length > start - EIGHTH / 2)) return [];
  return notes.map((midi, k) => ({ part, start: start + k * EIGHTH, length: (k === 2 ? 2 : 1) * EIGHTH * 0.92, midi, vowel: [I, A, O][k]! }));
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
export const LONGEST_NOTE = 6 * EIGHTH;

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
