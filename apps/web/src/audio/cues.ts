import { invert, project, type Mat3, type Vec2 } from '@vitral/shared/geometry';

export type SoundKind = 'comet' | 'hop' | 'longJump' | 'spring' | 'land' | 'goal' | 'light' | 'go' | 'car' | 'finish' | 'skid' | 'coin' | 'cannon' | 'portal' | 'zip' | 'stomp' | 'bump' | 'launch' | 'boom' | 'zap' | 'thunder' | 'chomp' | 'wave' | 'crackle' | 'rain' | 'rumble';

/** Algo que suena en un instante y un lugar del lienzo (segundos de reproducción). */
export interface SoundEvent {
  kind: SoundKind;
  time: number;
  at: Vec2;
  /** Afinación propia (1 = la de la receta): una explosión grande suena más grave que una chica. */
  pitch?: number;
}

/** Algo que se mueve por el lienzo y suena cuando entra a una pantalla. `at` es null mientras no está en juego. */
export interface SoundMover {
  id: string;
  kind: SoundKind;
  at: Vec2 | null;
  /** Afinación propia (1 = la de la receta): dos autos distintos no suenan igual. */
  pitch?: number;
}

/**
 * Sonidos de una escena. Como el dibujo, son funciones puras del tiempo: cada pantalla calcula los mismos eventos
 * y hace sonar solo los que caen dentro de ella.
 */
export interface SceneAudio {
  /** Eventos con tiempo en (from, to]. */
  events?(from: number, to: number): SoundEvent[];
  movers?(time: number): SoundMover[];
}

/** Un sonido para tocar ya: cuánto falta (segundos), de qué lado de la pantalla (−1 izquierda, 1 derecha). */
export interface Cue {
  kind: SoundKind;
  delay: number;
  pan: number;
  pitch?: number;
}

/** Eventos de un guion que se repite cada `period` segundos, en (from, to]. */
export function periodicEvents(events: SoundEvent[], period: number, from: number, to: number): SoundEvent[] {
  if (!(period > 0) || to <= from) return [];
  const found: SoundEvent[] = [];
  for (let cycle = Math.floor(from / period); cycle * period <= to; cycle++) {
    for (const event of events) {
      const time = cycle * period + event.time;
      if (time > from && time <= to) found.push({ ...event, time });
    }
  }
  return found;
}

/** Más que esto entre dos cuadros es un salto (arranque, pausa, adelanto): no se tocan los eventos salteados. */
const MAX_STEP = 0.25;
/** Varios autos que entran juntos suenan como uno. */
const MOVER_COOLDOWN: Partial<Record<SoundKind, number>> = { car: 0.18 };

/**
 * Decide qué sonidos le tocan a esta pantalla en cada cuadro. Se le da la homografía (pantalla → lienzo) y en cada
 * cuadro el tiempo de reproducción; devuelve lo que hay que tocar.
 */
export class SoundDirector {
  private canvasToScreen: Mat3 | null = null;
  private last: number | null = null;
  private inside = new Map<string, boolean>();
  private quietUntil = new Map<SoundKind, number>();

  constructor(private audio: SceneAudio) {}

  setScreen(screenToCanvas: Mat3 | null): void {
    this.canvasToScreen = screenToCanvas && invert(screenToCanvas);
  }

  tick(time: number): Cue[] {
    const from = this.last;
    // La corrección del reloj puede retroceder unos milisegundos: se espera a volver a pasar por ahí, para no repetir.
    if (from !== null && time <= from && from - time <= MAX_STEP) return [];
    this.last = time;
    if (!this.canvasToScreen) return [];
    // Después de un salto se anota dónde está cada cosa, pero no suena nada: no se sabe qué pasó en el medio.
    const continuous = from !== null && time > from && time - from <= MAX_STEP;
    const cues: Cue[] = [];
    if (continuous) {
      for (const event of this.audio.events?.(from, time) ?? []) {
        const pan = this.panAt(event.at);
        if (pan !== null) cues.push({ kind: event.kind, delay: event.time - time, pan, ...(event.pitch === undefined ? {} : { pitch: event.pitch }) });
      }
    } else {
      this.inside.clear();
      this.quietUntil.clear();
    }
    const seen = new Set<string>();
    for (const mover of this.audio.movers?.(time) ?? []) {
      if (!mover.at) continue;
      seen.add(mover.id);
      const pan = this.panAt(mover.at);
      const before = this.inside.get(mover.id);
      this.inside.set(mover.id, pan !== null);
      if (!continuous || pan === null || before !== false || time < (this.quietUntil.get(mover.kind) ?? -Infinity)) continue;
      this.quietUntil.set(mover.kind, time + (MOVER_COOLDOWN[mover.kind] ?? 0));
      cues.push({ kind: mover.kind, delay: 0, pan, ...(mover.pitch === undefined ? {} : { pitch: mover.pitch }) });
    }
    for (const id of this.inside.keys()) if (!seen.has(id)) this.inside.delete(id);
    return cues;
  }

  /** Dónde cae un punto del lienzo en esta pantalla: null si queda afuera. */
  private panAt(at: Vec2): number | null {
    const screen = project(this.canvasToScreen!, at);
    if (!(screen.x >= 0 && screen.x <= 1 && screen.y >= 0 && screen.y <= 1)) return null;
    return Math.max(-1, Math.min(1, (screen.x - 0.5) * 1.6));
  }
}
