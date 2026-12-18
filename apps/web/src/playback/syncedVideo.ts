import { correctDrift, loopDrift } from './drift';

const MAX_SEEK_LATENCY_S = 1.5;

export interface SyncedVideoEvents {
  onReady(): void;
  /** El navegador no dejó arrancar la reproducción sin un toque (p.ej. iOS en modo ahorro de energía). */
  onBlocked(blocked: boolean): void;
}

/**
 * Un <video> que sigue a un reloj externo: cada pantalla reproduce el mismo archivo por su cuenta
 * y se corrige sola contra la posición que dicta el reloj sincronizado.
 */
export class SyncedVideo {
  readonly element: HTMLVideoElement;
  private lastSeekAt = -Infinity;
  private seekStartedAt: number | null = null;
  /** Cuánto tarda en este dispositivo un salto hasta que el video vuelve a avanzar, en segundos. */
  private seekLatency = 0;
  private starting = false;
  private blocked = false;
  private disposed = false;

  constructor(
    src: string,
    private readonly events: SyncedVideoEvents,
  ) {
    const video = document.createElement('video');
    // Sin sonido y en línea: es lo único que los navegadores móviles dejan reproducir sin un toque.
    video.muted = true;
    video.playsInline = true;
    video.loop = true;
    video.preload = 'auto';
    video.setAttribute('playsinline', '');
    video.addEventListener('canplaythrough', () => !this.disposed && events.onReady(), { once: true });
    video.addEventListener('seeked', this.onSeeked);
    video.src = src;
    video.load();
    this.element = video;
  }

  /** `position` en segundos según el reloj de la sala (negativa = todavía no arrancó). */
  sync(position: number, playing: boolean): void {
    const video = this.element;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    if (video.readyState < HTMLMediaElement.HAVE_METADATA || duration === 0) return;
    const wrap = (t: number) => ((Math.max(0, t) % duration) + duration) % duration;

    if (!playing || position < 0) {
      if (!video.paused) video.pause();
      if (Math.abs(video.currentTime - wrap(position)) > 0.05 && !video.seeking) video.currentTime = wrap(position);
      return;
    }

    if (video.paused) {
      if (this.starting || this.blocked) return;
      this.seek(wrap(position + this.seekLatency));
      this.start();
      return;
    }
    if (video.seeking) return;

    const correction = correctDrift(loopDrift(video.currentTime, wrap(position), duration), performance.now() - this.lastSeekAt);
    if (correction.kind === 'seek') {
      // Mientras salta, el reloj sigue: se apunta adonde va a estar cuando el video vuelva a avanzar.
      this.seek(wrap(position + this.seekLatency));
      video.playbackRate = 1;
    } else if (Math.abs(video.playbackRate - correction.rate) > 0.001) {
      video.playbackRate = correction.rate;
    }
  }

  /** Reintento desde un toque del usuario, que es lo que habilita la reproducción bloqueada. */
  resume(): void {
    this.blocked = false;
    this.events.onBlocked(false);
    this.start();
  }

  dispose(): void {
    this.disposed = true;
    this.element.removeEventListener('seeked', this.onSeeked);
    this.element.pause();
    this.element.removeAttribute('src');
    this.element.load();
  }

  private seek(target: number): void {
    this.element.currentTime = target;
    this.lastSeekAt = performance.now();
    this.seekStartedAt = this.lastSeekAt;
  }

  private start(): void {
    this.starting = true;
    this.element
      .play()
      .catch((error: unknown) => {
        if (this.disposed || (error as DOMException)?.name !== 'NotAllowedError') return;
        this.blocked = true;
        this.events.onBlocked(true);
      })
      .finally(() => (this.starting = false));
  }

  private onSeeked = () => {
    if (this.seekStartedAt === null) return;
    const latency = Math.min(MAX_SEEK_LATENCY_S, (performance.now() - this.seekStartedAt) / 1000);
    this.seekStartedAt = null;
    // Promedio suave: un salto aislado lento no debería desajustar los siguientes.
    this.seekLatency = this.seekLatency === 0 ? latency : this.seekLatency * 0.7 + latency * 0.3;
  };
}
