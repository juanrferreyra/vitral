import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type MarkerPlacement,
  type DeviceState,
  type RoomState,
  type ServerMessage,
} from '@vitral/shared/protocol';
import { roomSocketUrl } from '../lib/config';
import { deviceId, deviceName, deviceSecret } from '../lib/device';
import { currentViewport } from '../lib/screen.svelte';
import { ClockSync } from './clockSync';

/** 4000: otra pestaña abrió el grupo con la misma identidad (por ejemplo, "Duplicar pestaña"). */
const FATAL_CLOSE_CODES = new Set([4000, 4400, 4404, 4410]);
/** El servidor da por muerta una conexión que no manda "ping" en 60 s. */
const PING_INTERVAL_MS = 15_000;
/** Si nunca se llegó a conectar, no tiene sentido reintentar para siempre (servidor caído, origen rechazado). */
const MAX_ATTEMPTS_WITHOUT_OPEN = 6;

export class RoomClient {
  room = $state<RoomState | null>(null);
  you = deviceId();
  connected = $state(false);
  error = $state<string | null>(null);
  fatal = $state(false);

  me = $derived<DeviceState | undefined>(this.room?.devices.find((d) => d.id === this.you));
  isDirector = $derived(this.room?.directorId === this.you);
  /** Error máximo del reloj sincronizado (rtt/2), en ms; null hasta la primera medición. */
  clockError = $state<number | null>(null);

  readonly clock = new ClockSync(
    (t0) => this.send({ type: 'clockPing', t0 }),
    () => (this.clockError = Math.round(this.clock.rtt / 2)),
  );

  private socket: WebSocket | null = null;
  private retries = 0;
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private everOpened = false;
  private pattern: MarkerPlacement[] | null = null;
  private onResize = () => this.scheduleViewport();
  private resizeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly code: string) {
    this.connect();
    window.addEventListener('resize', this.onResize);
  }

  send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  /** El patrón se reenvía al reconectar: si se perdió, el director vería la pantalla como "Sin patrón" para siempre. */
  sendPattern(markers: MarkerPlacement[]): void {
    this.pattern = markers;
    this.send({ type: 'pattern', markers });
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.resizeTimer);
    clearInterval(this.pingTimer);
    this.clock.stop();
    window.removeEventListener('resize', this.onResize);
    this.socket?.close();
  }

  private connect(): void {
    if (this.closed) return;
    const socket = new WebSocket(roomSocketUrl(this.code));
    this.socket = socket;

    socket.onopen = () => {
      this.connected = true;
      this.everOpened = true;
      this.retries = 0;
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => socket.readyState === WebSocket.OPEN && socket.send('ping'), PING_INTERVAL_MS);
      this.send({
        type: 'hello',
        v: PROTOCOL_VERSION,
        deviceId: this.you,
        secret: deviceSecret(),
        name: deviceName(),
        viewport: currentViewport(),
      });
      if (this.pattern) this.send({ type: 'pattern', markers: this.pattern });
      this.clock.start();
    };

    socket.onmessage = (event) => {
      if (event.data === 'pong') return;
      const message = JSON.parse(event.data as string) as ServerMessage;
      if (message.type === 'state') {
        this.room = message.room;
        this.error = null;
      } else if (message.type === 'clockPong') {
        this.clock.onPong(message.t0, message.server);
      } else {
        this.error = message.message;
      }
    };

    socket.onclose = (event) => {
      this.connected = false;
      if (this.closed || socket !== this.socket) return;
      clearInterval(this.pingTimer);
      this.clock.stop();
      if (!this.everOpened && this.retries >= MAX_ATTEMPTS_WITHOUT_OPEN) {
        this.fatal = true;
        this.error = 'No pude conectarme con el servidor. Probá de nuevo en un rato.';
        return;
      }
      if (FATAL_CLOSE_CODES.has(event.code)) {
        this.fatal = true;
        this.error =
          event.code === 4404
            ? 'Ese grupo no existe.'
            : event.code === 4000
              ? 'Abriste este grupo en otra pestaña. Seguí desde esa.'
              : (this.error ?? (event.reason || 'Se cerró la conexión.'));
        return;
      }
      const delay = Math.min(500 * 2 ** this.retries++, 5000);
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };
  }

  private scheduleViewport(): void {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => this.send({ type: 'viewport', viewport: currentViewport() }), 250);
  }
}
