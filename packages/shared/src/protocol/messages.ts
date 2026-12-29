import { z } from 'zod';

export const PROTOCOL_VERSION = 20;

/** Sin letras que se confundan al dictarlas o leerlas (I/1, O/0). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const ROOM_CODE_LENGTH = 4;
const ROOM_CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

export function isRoomCode(value: string): boolean {
  return ROOM_CODE_PATTERN.test(value);
}
export const MAX_DEVICES_PER_ROOM = 40;
/** El diccionario ARUCO_MIP_36h12 tiene 250 ids y cada pantalla usa hasta 4. */
export const MARKERS_PER_DEVICE = 4;
export const MAX_SCREEN_NUMBER = 61;

const finite = z.number().finite();
const vec2 = z.object({ x: finite, y: finite });
const mat3 = z.array(finite).length(9);

export const viewportSchema = z.object({
  width: z.number().positive().max(10_000),
  height: z.number().positive().max(10_000),
  dpr: z.number().positive().max(10),
});
export type Viewport = z.infer<typeof viewportSchema>;

/** Un marcador dibujado en la pantalla: esquinas TL, TR, BR, BL en coordenadas normalizadas del viewport. */
export const markerPlacementSchema = z.object({
  id: z.number().int().min(0).max(249),
  corners: z.array(vec2).length(4),
});
export type MarkerPlacement = z.infer<typeof markerPlacementSchema>;

/**
 * Cómo quedó ubicada una pantalla. Las cuatro primeras salen de la foto. `manual`: la acomodaron a mano, sin foto.
 * `overview`: todavía no eligió lugar y ve la escena entera; no cuenta como una pantalla más del juego.
 */
export const calibrationStatusSchema = z.enum(['ok', 'partial', 'doubtful', 'missing', 'manual', 'overview']);
export type CalibrationStatus = z.infer<typeof calibrationStatusSchema>;

export const deviceCalibrationSchema = z.object({
  status: calibrationStatusSchema,
  /** Homografía pantalla normalizada → lienzo. */
  homography: mat3.optional(),
  /** Error de reproyección RMS en píxeles de la foto. */
  error: finite.optional(),
  markers: z.number().int().min(0).max(MARKERS_PER_DEVICE),
});
export type DeviceCalibration = z.infer<typeof deviceCalibrationSchema>;

/** Rectángulo del contenido en el lienzo, rotado `rotation` radianes alrededor de su centro. */
export const framingSchema = z.object({
  x: finite,
  y: finite,
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: finite.default(0),
});
export type Framing = z.infer<typeof framingSchema>;

/** Punto del lienzo: las pantallas quedan cerca de [0, 1]; el tope evita desbordes a infinito en las escenas. */
export const CANVAS_LIMIT = 100;
const canvasPoint = z.object({ x: finite.min(-CANVAS_LIMIT).max(CANVAS_LIMIT), y: finite.min(-CANVAS_LIMIT).max(CANVAS_LIMIT) });

/** Más que esto no cambia nada en ninguna escena: el tope evita guardar números absurdos. */
export const MAX_HOLD = 30;
/** Cómo fue el toque, para las escenas en que se mantiene apretado (ver TapGesture). */
const tapGestureSchema = z.object({ from: canvasPoint, to: canvasPoint, hold: finite.min(0).max(MAX_HOLD) });

/** Se interpola en rutas de archivos (videos/{id}.mp4): solo minúsculas, dígitos y guiones. */
const contentId = z.string().regex(/^[a-z0-9-]{1,40}$/);

/** Camino que recorren las escenas, calculado una sola vez por el director para que todas las pantallas usen el mismo. */
export const scenePathSchema = z.object({
  points: z.array(vec2).min(2).max(64),
  closed: z.boolean(),
});
export type ScenePath = z.infer<typeof scenePathSchema>;

export const contentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('testImage') }),
  z.object({ kind: z.literal('video'), id: contentId }),
  z.object({
    kind: z.literal('scene'),
    id: contentId,
    seed: z.number().int().min(0).max(2 ** 31),
    path: scenePathSchema,
    /** Tamaño típico de una pantalla en el lienzo: las escenas dimensionan todo en proporción. */
    scale: z.number().positive().max(10),
    /** Contorno de cada pantalla en el lienzo, en el orden en que las recorre el camino. */
    screens: z.array(z.array(canvasPoint).length(4)).max(MAX_DEVICES_PER_ROOM).default([]),
    /** Número del dispositivo de cada pantalla (mismo orden que `screens`): a quién le corresponde un toque. */
    owners: z.array(z.number().int().min(0)).max(MAX_DEVICES_PER_ROOM).default([]),
  }),
]);
export type Content = z.infer<typeof contentSchema>;

/** Identifica el recurso que cada pantalla tiene que tener cargado antes del play. */
export function contentKey(content: Content): string {
  switch (content.kind) {
    case 'testImage':
      return 'testImage';
    case 'video':
      return `video:${content.id}`;
    case 'scene':
      return `scene:${content.id}:${content.seed}`;
  }
}

/** Reproducción: si `playing`, la posición en segundos es (ahoraServidor - startAt) / 1000; si no, `position`. */
export interface Playback {
  playing: boolean;
  startAt: number;
  position: number;
}

export function playbackPosition(playback: Playback, serverNow: number): number {
  return playback.playing ? (serverNow - playback.startAt) / 1000 : playback.position;
}

const deviceId = z.string().min(8).max(64);

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    v: z.number().int(),
    deviceId,
    /** Prueba de identidad: el servidor la guarda aparte y nunca la difunde, a diferencia del deviceId. */
    secret: z.string().min(16).max(128),
    name: z.string().trim().min(1).max(40),
    viewport: viewportSchema,
  }),
  z.object({ type: z.literal('viewport'), viewport: viewportSchema }),
  z.object({ type: z.literal('ready'), ready: z.boolean() }),
  /** Cambia el nombre con que los demás ven esta pantalla. */
  z.object({ type: z.literal('rename'), name: z.string().trim().min(1).max(40) }),
  z.object({ type: z.literal('claimDirector') }),
  z.object({ type: z.literal('releaseDirector') }),
  z.object({ type: z.literal('pattern'), markers: z.array(markerPlacementSchema).max(MARKERS_PER_DEVICE) }),
  z.object({ type: z.literal('scanStatus'), statuses: z.record(deviceId, calibrationStatusSchema) }),
  z.object({
    type: z.literal('calibration'),
    photo: z.object({ width: z.number().positive(), height: z.number().positive() }),
    devices: z.record(deviceId, deviceCalibrationSchema),
    framing: framingSchema,
    content: contentSchema,
  }),
  z.object({ type: z.literal('recalibrate') }),
  /** `resume`: si se estaba reproduciendo, arranca solo desde el principio en vez de quedar en pausa. */
  z.object({ type: z.literal('setContent'), content: contentSchema, framing: framingSchema.optional(), resume: z.boolean().optional() }),
  /**
   * Ubica una pantalla a mano, sin foto ni interrumpir a las demás: la propia, o cualquiera si lo manda quien dirige.
   */
  z.object({ type: z.literal('place'), device: deviceId.optional(), status: z.enum(['manual', 'overview']), homography: mat3 }),
  z.object({ type: z.literal('setFraming'), framing: framingSchema }),
  z.object({ type: z.literal('play') }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('assetReady'), key: z.string().max(120) }),
  /** El dueño de la pantalla la tocó durante una escena (ver SceneTap). */
  z.object({ type: z.literal('tap'), gesture: tapGestureSchema.optional() }),
  z.object({ type: z.literal('motion'), angle: finite.min(-2 * Math.PI).max(2 * Math.PI), moved: z.boolean() }),
  /** Sincronización de reloj: el servidor responde solo a quien pregunta, sin tocar el estado. */
  z.object({ type: z.literal('clockPing'), t0: finite }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

export const roomPhaseSchema = z.enum(['lobby', 'calibrating', 'showing']);
export type RoomPhase = z.infer<typeof roomPhaseSchema>;

export interface DeviceState {
  id: string;
  name: string;
  number: number;
  connected: boolean;
  ready: boolean;
  viewport: Viewport;
  markers?: MarkerPlacement[];
  scanStatus?: CalibrationStatus;
  calibration?: DeviceCalibration;
  /** `contentKey` del último contenido que esta pantalla terminó de cargar. */
  assetReady?: string;
  /** Lo que midieron los sensores desde la última calibración (ver ScreenMotion). */
  motion?: ScreenMotion;
}

/**
 * Movimiento de una pantalla desde que se calibró. `angle`: cuánto giró sobre la mesa (radianes, antihorario visto de
 * frente), que se compensa sin cámara. `moved`: la inclinaron o los sensores dejaron de leer, y la homografía ya no es confiable.
 */
export interface ScreenMotion {
  angle: number;
  moved: boolean;
}

/**
 * Un toque del dueño de una pantalla durante una escena. `at` es la posición de la reproducción (segundos) en la que hace
 * efecto, un poco en el futuro: así le llega a todas las pantallas antes y todas recalculan la escena igual.
 */
export interface SceneTap {
  device: number;
  at: number;
  gesture?: TapGesture;
}

/**
 * En las escenas en que se mantiene apretado, el toque se manda al soltar: dónde se apoyó el dedo (`from`), dónde se
 * soltó (`to`), en el lienzo, y cuántos segundos se mantuvo (`hold`).
 */
export interface TapGesture {
  from: { x: number; y: number };
  to: { x: number; y: number };
  hold: number;
}

export interface RoomState {
  code: string;
  createdAt: number;
  updatedAt: number;
  phase: RoomPhase;
  devices: DeviceState[];
  directorId?: string;
  photo?: { width: number; height: number };
  framing?: Framing;
  content?: Content;
  playback?: Playback;
  /** Toques de la escena actual, en el orden en que los recibió el servidor. */
  taps?: SceneTap[];
}

export type ServerMessage =
  | { type: 'state'; room: RoomState; you: string }
  | { type: 'clockPong'; t0: number; server: number }
  | { type: 'error'; code: 'version' | 'full' | 'invalid' | 'forbidden'; message: string };

export function parseClientMessage(raw: unknown): ClientMessage | null {
  const result = clientMessageSchema.safeParse(raw);
  return result.success ? result.data : null;
}
