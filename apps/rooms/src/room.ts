import { DurableObject } from 'cloudflare:workers';
import {
  applyMessage,
  createRoom,
  disconnect,
  parseClientMessage,
  type RoomState,
  type ServerMessage,
} from '@vitral/shared/protocol';

/** Una sala sin actividad y sin nadie conectado durante este tiempo se borra. */
const IDLE_TTL_MS = 2 * 60 * 60 * 1000;
/** El cliente manda "ping" cada 15 s; el runtime responde "pong" sin despertar al objeto y anota cuándo. */
const HEARTBEAT_TIMEOUT_MS = 60_000;
/** Cada cuánto se revisan los sockets mientras haya alguno abierto. */
const SWEEP_INTERVAL_MS = 30_000;
const OPEN = 1;
const MAX_MESSAGE_BYTES = 16 * 1024;
const STORAGE_KEY = 'room';
/** Secretos por deviceId: van aparte del estado de la sala porque el estado se difunde a todos. */
const SECRETS_KEY = 'secrets';

interface Attachment {
  deviceId?: string;
  openedAt: number;
}

/**
 * Un Durable Object por sala. Usa la WebSocket Hibernation API: mientras nadie habla, el objeto se descarga
 * de memoria. Por eso el estado vive en storage y cada socket guarda su deviceId en el attachment.
 */
export class Room extends DurableObject<Env> {
  private room: RoomState | undefined;
  private secrets: Record<string, string> = {};

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.room = await ctx.storage.get<RoomState>(STORAGE_KEY);
      this.secrets = (await ctx.storage.get<Record<string, string>>(SECRETS_KEY)) ?? {};
      await this.reconcileConnections();
    });
  }

  /**
   * Un deploy o un reinicio corta todos los sockets sin que se ejecute webSocketClose: el estado guardado
   * diría "conectado" para siempre. Al arrancar, solo cuenta como conectado quien tiene un socket vivo.
   */
  private async reconcileConnections(): Promise<void> {
    if (!this.room) return;
    const live = new Set(this.liveSockets().map((ws) => attachmentOf(ws).deviceId));
    const now = Date.now();
    let room = this.room;
    for (const device of room.devices) {
      if (device.connected && !live.has(device.id)) room = disconnect(room, device.id, now);
    }
    if (room !== this.room) await this.save(room);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.endsWith('/init') && request.method === 'POST') {
      if (this.room) return new Response('Ya existe', { status: 409 });
      const code = url.pathname.split('/')[1]!;
      await this.save(createRoom(code, Date.now()));
      return new Response('ok');
    }

    const { 0: client, 1: server } = new WebSocketPair();
    if (!this.room) {
      // Se acepta y se cierra con un código propio: un 404 HTTP le llega al navegador como un 1006 genérico.
      server.accept();
      server.close(4404, 'El grupo no existe');
      return new Response(null, { status: 101, webSocket: client });
    }

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ openedAt: Date.now() } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (!this.room) return ws.close(4404, 'El grupo no existe');
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_BYTES) return this.send(ws, invalid('Mensaje inválido'));

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return this.send(ws, invalid('JSON inválido'));
    }
    const message = parseClientMessage(json);
    if (!message) return this.send(ws, invalid('Mensaje inválido'));

    if (message.type === 'clockPing') {
      // Date.now() en Workers es la hora de llegada del mensaje: justo lo que necesita la estimación tipo NTP.
      return this.send(ws, { type: 'clockPong', t0: message.t0, server: Date.now() });
    }

    const attachment = attachmentOf(ws);
    const deviceId = message.type === 'hello' ? message.deviceId : attachment.deviceId;
    if (!deviceId) return this.send(ws, invalid('Primero hay que unirse al grupo'));

    if (message.type === 'hello') {
      if (attachment.deviceId && attachment.deviceId !== deviceId) {
        return this.send(ws, invalid('Esta conexión ya pertenece a otro dispositivo'));
      }
      const known = this.secrets[deviceId];
      if (known !== undefined && known !== message.secret) {
        this.send(ws, { type: 'error', code: 'forbidden', message: 'Ese dispositivo ya está en el grupo.' });
        return ws.close(4400, 'Identidad inválida');
      }
    }

    const result = applyMessage(this.room, deviceId, message, Date.now());
    if (!result.ok) {
      this.send(ws, { type: 'error', code: result.code, message: result.message });
      if (result.code === 'version' || result.code === 'full') ws.close(4400, result.message);
      return;
    }

    if (message.type === 'hello') {
      // Si el mismo dispositivo tenía otra conexión abierta (recargó la página), se cierra la vieja.
      for (const other of this.ctx.getWebSockets()) {
        if (other !== ws && attachmentOf(other).deviceId === deviceId) other.close(4000, 'Reemplazada');
      }
      ws.serializeAttachment({ ...attachment, deviceId } satisfies Attachment);
      // El reducer puede haber descartado dispositivos fantasma: sus secretos ya no sirven.
      const members = new Set(result.room.devices.map((d) => d.id));
      const secrets = Object.fromEntries(Object.entries(this.secrets).filter(([id]) => members.has(id)));
      secrets[deviceId] ??= message.secret;
      this.secrets = secrets;
      await this.ctx.storage.put(SECRETS_KEY, this.secrets);
    }

    // Un mensaje ignorado (un toque de más, un movimiento sin calibración) no cambia nada que difundir.
    if (result.room === this.room) return;
    // El movimiento llega seguido y no vale la pena escribirlo en disco: si se pierde, la pantalla lo vuelve a mandar.
    if (message.type === 'motion') this.room = result.room;
    else await this.save(result.room);
    this.broadcast();
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.handleGone(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleGone(ws);
  }

  override async alarm(): Promise<void> {
    // Conexiones medio abiertas (celular bloqueado, WiFi caído): nunca disparan webSocketClose por sí solas.
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState === OPEN && !this.isAlive(ws)) {
        ws.close(4408, 'Sin respuesta');
        await this.handleGone(ws);
      }
    }

    const now = Date.now();
    if (this.room && this.liveSockets().length > 0) {
      await this.ctx.storage.setAlarm(now + SWEEP_INTERVAL_MS);
      return;
    }
    if (this.room && now - this.room.updatedAt < IDLE_TTL_MS) {
      await this.ctx.storage.setAlarm(this.room.updatedAt + IDLE_TTL_MS);
      return;
    }
    for (const ws of this.ctx.getWebSockets()) ws.close(4410, 'El grupo expiró');
    this.room = undefined;
    this.secrets = {};
    await this.ctx.storage.deleteAll();
  }

  private async handleGone(ws: WebSocket): Promise<void> {
    const { deviceId } = attachmentOf(ws);
    if (!this.room || !deviceId) return;
    const stillConnected = this.liveSockets().some((other) => other !== ws && attachmentOf(other).deviceId === deviceId);
    if (stillConnected) return;
    await this.save(disconnect(this.room, deviceId, Date.now()));
    this.broadcast();
  }

  private isAlive(ws: WebSocket): boolean {
    const lastPong = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? attachmentOf(ws).openedAt;
    return Date.now() - lastPong < HEARTBEAT_TIMEOUT_MS;
  }

  private liveSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === OPEN && this.isAlive(ws));
  }

  private async save(room: RoomState): Promise<void> {
    this.room = room;
    await this.ctx.storage.put(STORAGE_KEY, room);
    // Con gente conectada, el barrido de sockets muertos tiene que correr pronto; sin nadie, basta la expiración.
    const next = this.ctx.getWebSockets().length > 0 ? Date.now() + SWEEP_INTERVAL_MS : room.updatedAt + IDLE_TTL_MS;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > next) await this.ctx.storage.setAlarm(next);
  }

  private broadcast(): void {
    if (!this.room) return;
    for (const ws of this.ctx.getWebSockets()) {
      const { deviceId } = attachmentOf(ws);
      if (deviceId && ws.readyState === OPEN) this.send(ws, { type: 'state', room: this.room, you: deviceId });
    }
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // El socket se está cerrando; webSocketClose se encarga.
    }
  }
}

function attachmentOf(ws: WebSocket): Attachment {
  return (ws.deserializeAttachment() as Attachment | null) ?? { openedAt: 0 };
}

function invalid(message: string): ServerMessage {
  return { type: 'error', code: 'invalid', message };
}
