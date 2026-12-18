import { estimateOffset, type ClockSample } from '@vitral/shared/time';

const MAX_SAMPLES = 40;
const INITIAL_BURST = 10;
const RESYNC_BURST = 4;
const BURST_SPACING_MS = 120;
const RESYNC_INTERVAL_MS = 20_000;

/** Hora local monótona en milisegundos de época (no salta si el sistema ajusta la hora). */
export function localNow(): number {
  return performance.timeOrigin + performance.now();
}

/** Mantiene la diferencia entre el reloj local y el del servidor de la sala. */
export class ClockSync {
  offset = 0;
  rtt = Infinity;
  synced = false;
  private samples: ClockSample[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];
  private interval: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly ping: (t0: number) => void,
    private readonly onChange: () => void = () => undefined,
  ) {}

  /** Hora del servidor estimada, en milisegundos de época. */
  now(): number {
    return localNow() + this.offset;
  }

  start(): void {
    this.stop();
    this.restart();
    this.interval = setInterval(() => this.burst(RESYNC_BURST), RESYNC_INTERVAL_MS);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  stop(): void {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    clearInterval(this.interval);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  /**
   * performance.now() no avanza mientras el equipo duerme (Android, iOS): al despertar, el offset real saltó
   * y las muestras viejas dominarían la mediana durante minutos. Se descartan y se mide de cero.
   */
  private onVisibility = () => {
    if (document.visibilityState === 'visible') this.restart();
  };

  private restart(): void {
    this.samples = [];
    this.burst(INITIAL_BURST);
  }

  onPong(t0: number, server: number): void {
    this.samples.push({ t0, t1: localNow(), server });
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    const estimate = estimateOffset(this.samples);
    if (!estimate) return;
    this.offset = estimate.offset;
    this.rtt = estimate.rtt;
    this.synced = true;
    this.onChange();
  }

  private burst(count: number): void {
    for (let i = 0; i < count; i++) this.timers.push(setTimeout(() => this.ping(localNow()), i * BURST_SPACING_MS));
  }
}
