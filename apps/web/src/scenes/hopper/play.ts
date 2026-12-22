import type { Vec2 } from '@vitral/shared/geometry';
import type { SceneTap } from '@vitral/shared/protocol';
import type { Lap } from './course';
import { poseAt, type HopperScript, type Pose } from './script';

/** Salto para agarrar una estrella: cuánto dura (s) y cuánto sube (en tamaños del personaje). */
export const HOP_DURATION = 0.45;
export const HOP_RISE = 1.3;
/** Margen entre el salto y la llegada o la salida de la pantalla. */
const MARGIN = 0.05;
/** Un toque deja lista la próxima estrella de su pantalla si pasa dentro de este tiempo (s). */
export const REACH = 25;

/** Estrella en el aire: se ve en `at` y el personaje pasa debajo en `time` (dentro de la vuelta). */
export interface Star {
  visit: number;
  time: number;
  at: Vec2;
}

/** Quién dejó lista cada estrella de una vuelta (mismo índice que sus estrellas) y cuándo, o null si nadie. */
export type Play = ({ device: number; tapped: number } | null)[];

/** Altura del salto (en tamaños) a `since` segundos de empezar: una parábola de HOP_DURATION. */
export function hopHeight(since: number): number {
  if (since < 0 || since > HOP_DURATION) return 0;
  const u = since / HOP_DURATION;
  return 4 * HOP_RISE * u * (1 - u);
}

/** Una estrella por visita, a mitad del piso y a la altura de la cabeza en lo más alto del salto, si el salto entra. */
export function starsOf(script: HopperScript): Star[] {
  return script.visits.flatMap((visit, index) => {
    if (visit.takeoff - visit.arrive < HOP_DURATION + 2 * MARGIN) return [];
    const time = (visit.arrive + visit.takeoff) / 2;
    const feet = floorUnder(visit, poseAt(script, time).position);
    return [{ visit: index, time, at: { x: feet.x, y: feet.y - (HOP_RISE + 0.5) * script.size } }];
  });
}

/** Punto del piso de la visita debajo de `p` (al saltar un obstáculo el personaje va por encima del piso). */
function floorUnder(visit: { entry: Vec2; exit: Vec2 }, p: Vec2): Vec2 {
  const dx = visit.exit.x - visit.entry.x;
  if (Math.abs(dx) < 1e-9) return { x: p.x, y: visit.entry.y };
  const u = Math.min(1, Math.max(0, (p.x - visit.entry.x) / dx));
  return { x: visit.entry.x + dx * u, y: visit.entry.y + (visit.exit.y - visit.entry.y) * u };
}

export interface StarRef {
  lap: number;
  star: number;
}

/**
 * Estrella que deja lista un toque en `at` en la pantalla `screen`: la próxima que el personaje alcanza a saltar ahí,
 * si pasa dentro de REACH. Así no importa cuánto tarda el toque en hacer efecto.
 */
export function targetOf(screen: number, at: number, lapAt: (t: number) => Lap, lap: (index: number) => Lap): StarRef | null {
  for (let current = lapAt(Math.max(0, at)); current.start <= at + REACH; current = lap(current.index + 1)) {
    const star = current.stars.findIndex(
      (candidate) => current.script.visits[candidate.visit]!.screen === screen && current.start + candidate.time - HOP_DURATION / 2 >= at,
    );
    if (star >= 0) return current.start + current.stars[star]!.time <= at + REACH ? { lap: current.index, star } : null;
  }
  return null;
}

/**
 * Qué estrellas de la vuelta `index` quedaron listas con estos toques. Cada toque deja lista solo la próxima estrella
 * de la pantalla de quien tocó; tocar de nuevo antes de que pase no hace nada. Depende solo de los toques, así que
 * todas las pantallas llegan a lo mismo.
 */
export function playOf(index: number, taps: SceneTap[], owners: number[], lapAt: (t: number) => Lap, lap: (index: number) => Lap): Play {
  const { start, script, stars } = lap(index);
  const play: Play = stars.map(() => null);
  // Un toque solo alcanza estrellas posteriores y a menos de REACH: los demás no hace falta mirarlos.
  const reaching = taps.filter((tap) => tap.at >= start - REACH && tap.at < start + script.period);
  for (const tap of reaching.sort((a, b) => a.at - b.at || a.device - b.device)) {
    const screen = owners.indexOf(tap.device);
    if (screen < 0) continue;
    const target = targetOf(screen, tap.at, lapAt, lap);
    if (target?.lap === index && !play[target.star]) play[target.star] = { device: tap.device, tapped: tap.at };
  }
  return play;
}

/** Comienzo (dentro de la vuelta) del salto en curso en `t`, si hay. */
export function hopStartAt(lap: Lap, play: Play, t: number): number | null {
  for (const [i, star] of lap.stars.entries()) {
    const start = star.time - HOP_DURATION / 2;
    if (play[i] && t >= start && t <= start + HOP_DURATION) return start;
  }
  return null;
}

/** La pose del guion con el salto encima: sube derecho, sin cambiar lo que hacen las piernas al correr. */
export function withHop(pose: Pose, height: number, size: number): Pose {
  if (height <= 0) return pose;
  return { ...pose, position: { x: pose.position.x, y: pose.position.y - height * size }, airborne: true, squash: 1.06, action: 'air' };
}
