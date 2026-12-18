/** Diferencia entre lo que muestra el video y donde debería estar, en segundos, considerando el loop. */
export function loopDrift(current: number, target: number, duration: number): number {
  let drift = current - target;
  if (duration > 0) {
    if (drift > duration / 2) drift -= duration;
    if (drift < -duration / 2) drift += duration;
  }
  return drift;
}

export type Correction = { kind: 'seek' } | { kind: 'rate'; rate: number };

const SEEK_THRESHOLD_S = 0.25;
const DEAD_ZONE_S = 0.015;
const MAX_RATE_CHANGE = 0.08;
/** Un seek tarda en asentarse: repetirlos enseguida empeora la deriva en vez de corregirla. */
const MIN_MS_BETWEEN_SEEKS = 1200;

/**
 * Corrección de deriva: los saltos grandes se arreglan con un seek; los chicos, acelerando o frenando
 * apenas la reproducción, que a la vista no se nota.
 */
export function correctDrift(drift: number, msSinceLastSeek: number): Correction {
  if (Math.abs(drift) > SEEK_THRESHOLD_S && msSinceLastSeek >= MIN_MS_BETWEEN_SEEKS) return { kind: 'seek' };
  if (Math.abs(drift) <= DEAD_ZONE_S) return { kind: 'rate', rate: 1 };
  const change = Math.max(-MAX_RATE_CHANGE, Math.min(MAX_RATE_CHANGE, -drift * 0.8));
  return { kind: 'rate', rate: 1 + change };
}
