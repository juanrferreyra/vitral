import type { SampledPath, Vec2 } from '@vitral/shared/geometry';
import { TAP_INTERVAL_MS, type SceneTap } from '@vitral/shared/protocol';

/** Cuánto dura una ola de color y cuánto avanza por segundo (en escalas). */
export const PULSE_LIFE = 4;
const PULSE_SPEED = 1.4;
/**
 * En cada tramo de PULSE_LIFE segundos entran PER_SLOT olas, las primeras; las demás no salen. Así nunca hay más de
 * MAX_PULSES a la vez y ninguna se corta en el medio, y cada tramo se decide solo con sus toques.
 */
const PER_SLOT = 4;
export const MAX_PULSES = 2 * PER_SLOT;

export interface Pulse {
  /** Dónde arranca, como fracción del camino (0..1). */
  origin: number;
  start: number;
  device: number;
}

/** Fracción del camino más cercana al centro de cada pantalla: de ahí sale la ola que lanza su dueño. */
export function originsFor(path: SampledPath, screens: Vec2[][]): number[] {
  const steps = path.closed ? path.points.length : path.points.length - 1;
  return screens.map((quad) => {
    const center = { x: quad.reduce((sum, p) => sum + p.x, 0) / quad.length, y: quad.reduce((sum, p) => sum + p.y, 0) / quad.length };
    let best = 0;
    path.points.forEach((p, i) => {
      if (Math.hypot(p.x - center.x, p.y - center.y) < Math.hypot(path.points[best]!.x - center.x, path.points[best]!.y - center.y)) best = i;
    });
    return best / Math.max(1, steps);
  });
}

/** Cuánto avanza una ola por segundo, como fracción del camino. */
export const pulseSpeed = (scale: number, length: number) => (PULSE_SPEED * scale) / Math.max(length, 1e-9);

/** Toques de dueños que lanzan una ola: los primeros PER_SLOT de cada tramo. */
function launching(taps: SceneTap[], owners: number[]): SceneTap[] {
  const perSlot = new Map<number, number>();
  return [...taps]
    .filter((tap) => owners.includes(tap.device))
    .sort((a, b) => a.at - b.at || a.device - b.device)
    .filter((tap) => {
      const slot = Math.floor(tap.at / PULSE_LIFE);
      const count = perSlot.get(slot) ?? 0;
      perSlot.set(slot, count + 1);
      return count < PER_SLOT;
    });
}

/** Olas que se ven en `t`. Se miran los toques desde el principio del tramo de la ola más vieja que puede verse. */
export function pulsesAt(t: number, taps: SceneTap[], owners: number[], origins: number[]): Pulse[] {
  const earliest = Math.floor((t - PULSE_LIFE) / PULSE_LIFE) * PULSE_LIFE;
  return launching(taps.filter((tap) => tap.at >= earliest && tap.at <= t), owners)
    .filter((tap) => t < tap.at + PULSE_LIFE)
    .map((tap) => ({ origin: origins[owners.indexOf(tap.device)]!, start: tap.at, device: tap.device }));
}

/** Si un toque de `device` en `at` lanzaría una ola (y si la sala lo aceptaría: espera un segundo entre toques). */
export function canPulse(device: number, at: number, taps: SceneTap[], owners: number[]): boolean {
  const earlier = taps.filter((tap) => tap.at <= at);
  if (earlier.some((tap) => tap.device === device && tap.at > at - TAP_INTERVAL_MS / 1000)) return false;
  const candidate = { device, at };
  return launching([...earlier.filter((tap) => tap.at >= Math.floor(at / PULSE_LIFE) * PULSE_LIFE), candidate], owners).includes(candidate);
}

/**
 * Brillo de una ola en el punto `u` del camino: dos frentes que salen del origen hacia los dos lados y se apagan.
 * El shader hace la misma cuenta.
 */
export function pulseGlow(pulse: Pulse, u: number, t: number, speed: number, width: number, closed: boolean): number {
  const age = t - pulse.start;
  if (age < 0 || age >= PULSE_LIFE) return 0;
  const apart = closed ? Math.abs(((u - pulse.origin + 0.5) % 1 + 1) % 1 - 0.5) : Math.abs(u - pulse.origin);
  const front = (apart - speed * age) / width;
  return Math.exp(-front * front) * (1 - age / PULSE_LIFE);
}
