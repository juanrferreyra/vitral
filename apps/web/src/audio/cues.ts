import { invert, project, type Mat3, type Vec2 } from '@vitral/shared/geometry';

export type SoundKind = 'comet' | 'hop' | 'longJump' | 'spring' | 'land' | 'goal' | 'light' | 'go' | 'car' | 'finish' | 'skid' | 'coin' | 'cannon' | 'portal' | 'zip' | 'stomp' | 'bump' | 'launch' | 'boom' | 'zap' | 'thunder' | 'chomp' | 'wave' | 'crackle' | 'rain' | 'rumble' | 'bell' | 'shoal' | 'swirl' | 'glint' | 'burst' | 'current' | 'sing' | 'pluck' | 'clap' | 'drum' | 'shake';

/** Algo que suena en un instante y un lugar del lienzo (segundos de reproducción). */
export interface SoundEvent {
  kind: SoundKind;
  time: number;
  at: Vec2;
  /** Afinación propia (1 = la de la receta): una explosión grande suena más grave que una chica. */
  pitch?: number;
  /** Para las notas de una partitura: cuánto dura (s) y con qué timbre suena (en una voz, la vocal). */
  length?: number;
  tone?: number;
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
 * Algo que suena sin parar mientras está en una pantalla: el motor de un auto, el murmullo de una tribuna. La escena
 * dice en cada cuadro cómo suena; cada pantalla lo oye solo mientras lo tiene adentro.
 */
export interface SoundLoop {
  id: string;
  kind: LoopKind;
  /** null mientras no suena. */
  at: Vec2 | null;
  /** Volumen, de 0 a 1. */
  level: number;
  /** Motor: vueltas (0 regulando, 1 al corte), cuánto pisa el acelerador (0 a 1) y cuánto chillan las gomas (0 a 1). */
  /** Fondo del río: `load` es cuánto se abre (0 a 1). Carga de un toque: `rate` es cuánto juntó y `load` cuánto se arrastró. */
  rate?: number;
  load?: number;
  squeal?: number;
  /** Afinación propia (1 = la de la receta). */
  pitch?: number;
}
export type LoopKind = 'engine' | 'crowd' | 'drone' | 'charge';

/** Un sonido continuo tal como lo oye esta pantalla en este cuadro. */
export interface LoopState {
  id: string;
  kind: LoopKind;
  pan: number;
  level: number;
  rate: number;
  load: number;
  squeal: number;
  /** Con el efecto Doppler ya aplicado: más agudo mientras se acerca al centro de la pantalla, más grave al alejarse. */
  pitch: number;
}

/**
 * Sonidos de una escena. Como el dibujo, son funciones puras del tiempo: cada pantalla calcula los mismos eventos
 * y hace sonar solo los que caen dentro de ella.
 */
export interface SceneAudio {
  /** Eventos con tiempo en (from, to]. */
  events?(from: number, to: number): SoundEvent[];
  movers?(time: number): SoundMover[];
  loops?(time: number): SoundLoop[];
}

/** Un sonido para tocar ya: cuánto falta (segundos), de qué lado de la pantalla (−1 izquierda, 1 derecha). */
export interface Cue {
  kind: SoundKind;
  delay: number;
  pan: number;
  pitch?: number;
  length?: number;
  tone?: number;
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
/** Un sonido continuo se empieza a oír un poco antes de entrar a la pantalla y sube hasta este margen adentro. */
const LOOP_EDGE = 0.18;
/** Cuánto cambia el tono por la velocidad con que se acerca (en pantallas por segundo), y el tope. */
const DOPPLER = 0.045;
const DOPPLER_LIMIT = 0.09;

/**
 * Decide qué sonidos le tocan a esta pantalla en cada cuadro. Se le da la homografía (pantalla → lienzo) y en cada
 * cuadro el tiempo de reproducción; devuelve lo que hay que tocar.
 */
export class SoundDirector {
  private canvasToScreen: Mat3 | null = null;
  private last: number | null = null;
  private inside = new Map<string, boolean>();
  private quietUntil = new Map<SoundKind, number>();
  private advancing = false;
  private loopTime: number | null = null;
  private away = new Map<string, number>();

  constructor(private audio: SceneAudio) {}

  setScreen(screenToCanvas: Mat3 | null): void {
    this.canvasToScreen = screenToCanvas && invert(screenToCanvas);
  }

  tick(time: number): Cue[] {
    const from = this.last;
    // La corrección del reloj puede retroceder unos milisegundos: se espera a volver a pasar por ahí, para no repetir.
    // Lo continuo sigue como venía: un motor no se corta por un retoque del reloj. Si es una pausa, lo nota `loops`.
    if (from !== null && time <= from && from - time <= MAX_STEP) return [];
    this.last = time;
    if (!this.canvasToScreen) return [];
    // Después de un salto se anota dónde está cada cosa, pero no suena nada: no se sabe qué pasó en el medio.
    const continuous = from !== null && time > from && time - from <= MAX_STEP;
    this.advancing = continuous;
    const cues: Cue[] = [];
    if (continuous) {
      for (const event of this.audio.events?.(from, time) ?? []) {
        const pan = this.panAt(event.at);
        if (pan === null) continue;
        const { pitch, length, tone } = event;
        cues.push({ kind: event.kind, delay: event.time - time, pan, ...(pitch === undefined ? {} : { pitch }), ...(length === undefined ? {} : { length }), ...(tone === undefined ? {} : { tone }) });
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

  /**
   * Los sonidos continuos que se oyen en esta pantalla en este cuadro; llamar después de `tick`. Con la reproducción
   * en pausa o después de un salto no devuelve ninguno: un motor no puede quedar sonando sobre una imagen quieta.
   */
  loops(time: number): LoopState[] {
    const before = this.loopTime;
    this.loopTime = time;
    // El mismo instante dos veces seguidas es una pausa; un paso atrás de milisegundos es el reloj corrigiéndose.
    if (!this.canvasToScreen || !this.advancing || time === before) {
      this.away.clear();
      return [];
    }
    const elapsed = before === null ? 0 : time - before;
    const heard: LoopState[] = [];
    const seen = new Set<string>();
    for (const loop of this.audio.loops?.(time) ?? []) {
      if (!loop.at) continue;
      const screen = project(this.canvasToScreen, loop.at);
      const distance = Math.hypot(screen.x - 0.5, screen.y - 0.5);
      const known = this.away.get(loop.id);
      seen.add(loop.id);
      this.away.set(loop.id, distance);
      const inside = Math.min(screen.x, 1 - screen.x, screen.y, 1 - screen.y);
      if (!(inside > -LOOP_EDGE)) continue;
      const near = Math.min(1, (inside + LOOP_EDGE) / (2 * LOOP_EDGE));
      const approach = known === undefined || !(elapsed > 0) ? 0 : (known - distance) / elapsed;
      heard.push({
        id: loop.id,
        kind: loop.kind,
        pan: Math.max(-1, Math.min(1, (screen.x - 0.5) * 1.6)),
        level: loop.level * near * near,
        rate: loop.rate ?? 0,
        load: loop.load ?? 0,
        squeal: loop.squeal ?? 0,
        pitch: (loop.pitch ?? 1) * (1 + Math.max(-DOPPLER_LIMIT, Math.min(DOPPLER_LIMIT, approach * DOPPLER))),
      });
    }
    for (const id of this.away.keys()) if (!seen.has(id)) this.away.delete(id);
    return heard;
  }

  /** Dónde cae un punto del lienzo en esta pantalla: null si queda afuera. */
  private panAt(at: Vec2): number | null {
    const screen = project(this.canvasToScreen!, at);
    if (!(screen.x >= 0 && screen.x <= 1 && screen.y >= 0 && screen.y <= 1)) return null;
    return Math.max(-1, Math.min(1, (screen.x - 0.5) * 1.6));
  }
}
