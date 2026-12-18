import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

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

export const calibrationStatusSchema = z.enum(['ok', 'partial', 'doubtful', 'missing']);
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

export const rectSchema = z.object({ x: finite, y: finite, width: z.number().positive(), height: z.number().positive() });

export const contentSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('testImage') })]);
export type Content = z.infer<typeof contentSchema>;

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
  z.object({ type: z.literal('claimDirector') }),
  z.object({ type: z.literal('releaseDirector') }),
  z.object({ type: z.literal('pattern'), markers: z.array(markerPlacementSchema).max(MARKERS_PER_DEVICE) }),
  z.object({ type: z.literal('scanStatus'), statuses: z.record(deviceId, calibrationStatusSchema) }),
  z.object({
    type: z.literal('calibration'),
    photo: z.object({ width: z.number().positive(), height: z.number().positive() }),
    devices: z.record(deviceId, deviceCalibrationSchema),
    framing: rectSchema,
    content: contentSchema,
  }),
  z.object({ type: z.literal('recalibrate') }),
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
}

export interface RoomState {
  code: string;
  createdAt: number;
  updatedAt: number;
  phase: RoomPhase;
  devices: DeviceState[];
  directorId?: string;
  photo?: { width: number; height: number };
  framing?: z.infer<typeof rectSchema>;
  content?: Content;
}

export type ServerMessage =
  | { type: 'state'; room: RoomState; you: string }
  | { type: 'error'; code: 'version' | 'full' | 'invalid' | 'forbidden'; message: string };

export function parseClientMessage(raw: unknown): ClientMessage | null {
  const result = clientMessageSchema.safeParse(raw);
  return result.success ? result.data : null;
}
