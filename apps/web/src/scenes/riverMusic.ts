import { seededRandom } from './random';

/** Cada cuánto cambia el acorde de fondo (s). */
export const CHORD_SECONDS = 14;
/** Vueltas de cuatro acordes, como semitonos sobre la tónica de una escala menor: todas suenan a algo que no termina de resolverse. */
const PROGRESSIONS = [
  [0, 8, 3, 10],
  [0, 5, 8, 7],
  [0, 10, 8, 10],
  [0, 3, 5, 8],
  [0, 8, 5, 7],
];
/** Pentatónica menor: cualquier nota suya queda bien sobre cualquiera de esos acordes. */
const PENTATONIC = [0, 3, 5, 7, 10];
/** El orden en que se recorre la escala: sube y baja sin repetir dos veces seguidas la misma nota. */
const MELODY = [0, 2, 4, 3, 5, 7, 6, 4, 8, 5, 3, 6, 2, 4, 1, 3];

const ratio = (semitones: number) => 2 ** (semitones / 12);

/** Tónica de la función (semitonos, de 0 a 11) y su vuelta de acordes: salen de la semilla. */
function keyOf(seed: number): { tonic: number; progression: number[] } {
  const random = seededRandom(seed * 31 + 977);
  return { tonic: Math.floor(random() * 12), progression: PROGRESSIONS[Math.floor(random() * PROGRESSIONS.length)]! };
}

/**
 * Afinación del fondo en `time`, como proporción sobre la nota base de la receta: la fundamental del acorde de ahora,
 * siempre dentro de una octava para que no salte de registro.
 */
export function droneAt(time: number, seed: number): number {
  const { tonic, progression } = keyOf(seed);
  const step = Math.floor(Math.max(0, time) / CHORD_SECONDS) % progression.length;
  return ratio((tonic + progression[step]!) % 12);
}

/**
 * Nota de un toque, como proporción sobre la nota base: la que sigue en la melodía. Depende solo de cuándo y quién
 * tocó, así que todas las pantallas oyen la misma y dos toques seguidos casi nunca la repiten.
 */
export function noteOf(at: number, device: number, seed: number): number {
  const turn = Math.floor(Math.max(0, at) * 1.7) + 5 * Math.floor(Math.abs(device));
  const degree = MELODY[turn % MELODY.length]!;
  return ratio(keyOf(seed).tonic + PENTATONIC[degree % PENTATONIC.length]! + 12 * Math.floor(degree / PENTATONIC.length));
}

/** Nota de un cometa: una de la escala, más grave cuanto más grande es. */
export function cometNote(slot: number, size: number, seed: number): number {
  return ratio(keyOf(seed).tonic + PENTATONIC[(slot * 3) % PENTATONIC.length]! - (size > 1.15 ? 12 : 0));
}
