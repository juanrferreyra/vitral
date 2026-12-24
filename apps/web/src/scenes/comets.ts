import { seededRandom } from './random';

/** Cada tantos segundos sale un cometa, en un momento al azar (pero igual en todas las pantallas) del intervalo. */
const SLOT_SECONDS = 9;
/** Cuántas veces `scale` recorre por segundo: bastante más rápido que el río. */
const SPEED = 2.2;

export interface CometOptions {
  seed: number;
  closed: boolean;
  /** Largo del camino y tamaño típico de una pantalla, en el lienzo. */
  length: number;
  scale: number;
}

export interface Comet {
  id: string;
  /** Fracción del camino (0..1) donde va la cabeza; en un camino cerrado puede pasar de 1 (se toma módulo 1). */
  u: number;
  /** Cuánto más grande (o más chico) que uno común. */
  size: number;
  /** En qué intervalo salió. */
  slot: number;
}

/**
 * Cometas en vuelo en el tiempo `time`. En un camino abierto cruzan de punta a punta; en uno cerrado arrancan en un
 * punto cualquiera y dan una vuelta. Un cometa puede tardar más que un intervalo, así que se miran los anteriores.
 */
export function cometsAt(time: number, { seed, closed, length, scale }: CometOptions): Comet[] {
  if (!(length > 0) || time < 0) return [];
  const speed = Math.max(scale * SPEED, length / (SLOT_SECONDS * 1.8));
  const duration = length / speed;
  const lookBack = Math.ceil(duration / SLOT_SECONDS);
  const current = Math.floor(time / SLOT_SECONDS);
  const comets: Comet[] = [];
  for (let slot = Math.max(0, current - lookBack); slot <= current; slot++) {
    const random = seededRandom(seed * 7919 + slot * 104729 + 13);
    const launch = slot * SLOT_SECONDS + 1.5 + random() * (SLOT_SECONDS - 3);
    const start = closed ? random() : 0;
    const size = 0.7 + random() * 0.8;
    const flown = (time - launch) / duration;
    if (flown >= 0 && flown <= 1) comets.push({ id: `comet${slot}`, u: start + flown, size, slot });
  }
  return comets;
}
