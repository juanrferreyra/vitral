import { isConvexQuad, polygonArea, screenQuad, toMat3 } from '../geometry';
import {
  CANVAS_LIMIT,
  MAX_DEVICES_PER_ROOM,
  MAX_SCREEN_NUMBER,
  PROTOCOL_VERSION,
  playbackPosition,
  type ClientMessage,
  type DeviceState,
  type Playback,
  type RoomState,
  type SceneTap,
  type Viewport,
} from './messages';

/** Margen entre el "play" y el arranque real: tiempo para que el estado llegue a todas las pantallas. */
export const PLAY_LEAD_MS = 1500;
/** Cuánto después de recibido hace efecto un toque: alcanza para que el estado llegue a todas las pantallas. */
export const TAP_LEAD_MS = 600;
/** Mínimo entre dos toques de la misma pantalla: evita que una ráfaga llene la lista. */
export const TAP_INTERVAL_MS = 1000;
/**
 * Escenas que usan los toques y cuánto se guarda cada toque (s): más que lo que el toque puede cambiar de lo que se ve.
 * Antes de eso nunca se borra: en el Gran Premio cambiaría una carrera que ya se está viendo (la vuelta más larga
 * dura menos de 300 s); en el Saltarín, una estrella que sigue a la vista (el toque la alcanza hasta 25 s antes y la
 * vuelta dura menos de 60 s aun con 40 pantallas chicas y lejanas); en los fuegos, lo que dura un cohete con sus
 * chispas; en el rayo, lo que se ve un rayo más el tramo en que se decide si sale, y en la serpiente, el turno
 * entero en que se puso una fruta más lo que el cuerpo tarda en pasar; en el río, lo que dura una ola de color, y en el agujero negro, lo que vuela un
 * planeta más lo que dura la masa tocada que más lo pudo atraer, desde que nace; en el cartel de nombres, el rato en que se
 * cuentan los alientos, y en el tablero de aeropuerto, dos cambios de tablero. En las demás escenas no se guardan.
 */
export const TAP_WINDOWS: ReadonlyMap<string, number> = new Map([
  ['grandprix', 300],
  ['hopper', 120],
  ['fireworks', 10],
  ['lightning', 10],
  ['snake', 72],
  ['river', 10],
  ['band', 10],
  ['names', 50],
  ['flap', 30],
  ['blackhole', 320],
]);
/** Topes dentro de la ventana: lo que pasa de acá se rechaza, nunca desaloja un toque anterior. */
export const MAX_TAPS_PER_DEVICE = 60;
export const MAX_TAPS = 1000;

export type RoomResult =
  | { ok: true; room: RoomState }
  | { ok: false; code: 'version' | 'full' | 'invalid' | 'forbidden'; message: string };

export function createRoom(code: string, now: number): RoomState {
  return { code, createdAt: now, updatedAt: now, phase: 'lobby', devices: [] };
}

function smallestFreeNumber(devices: DeviceState[]): number | null {
  const used = new Set(devices.map((d) => d.number));
  for (let n = 0; n <= MAX_SCREEN_NUMBER; n++) if (!used.has(n)) return n;
  return null;
}

/** Si cambia el tamaño del viewport, la homografía de esa pantalla deja de valer. */
function viewportPatch(device: DeviceState, viewport: Viewport): Partial<DeviceState> {
  const changed = device.viewport.width !== viewport.width || device.viewport.height !== viewport.height;
  return { viewport, ...(changed && device.calibration ? { calibration: { status: 'missing', markers: 0 }, motion: undefined } : {}) };
}

/**
 * Cada pestaña nueva es una identidad nueva (re-escanear el QR abre otra). Los desconectados que no son el director ni
 * tienen un lugar vigente (los que solo miraban la escena entera no lo tienen) no aportan nada y, si se acumulan, llenan la sala y corren los números.
 */
function withoutGhosts(room: RoomState): RoomState {
  const placed = (d: DeviceState) => Boolean(d.calibration?.homography) && d.calibration?.status !== 'overview';
  const keep = (d: DeviceState) => d.connected || d.id === room.directorId || placed(d);
  return { ...room, devices: room.devices.filter(keep) };
}

function updateDevice(room: RoomState, deviceId: string, patch: Partial<DeviceState>): RoomState {
  return { ...room, devices: room.devices.map((d) => (d.id === deviceId ? { ...d, ...patch } : d)) };
}

function clearCalibration(room: RoomState): RoomState {
  return {
    ...room,
    photo: undefined,
    framing: undefined,
    content: undefined,
    playback: undefined,
    taps: undefined,
    devices: room.devices.map(({ calibration: _calibration, scanStatus: _scanStatus, motion: _motion, ...device }) => device),
  };
}

/** Lo más lejos y lo más grande que puede quedar una pantalla ubicada a mano, en el lienzo: con más, no se podría armar una escena. */
const PLACE_LIMIT = 10;
const PLACE_MAX_AREA = 16;
const PLACE_MIN_AREA = 1e-6;

/**
 * Si una pantalla puede quedar con esa homografía: su contorno tiene que ser un cuadrilátero de verdad, de tamaño
 * razonable y cerca de las demás. Una vista de la escena entera puede ser más grande, pero no infinita.
 */
export function placeable(homography: readonly number[], status: 'manual' | 'overview'): boolean {
  const quad = screenQuad(toMat3(homography));
  const reach = status === 'overview' ? CANVAS_LIMIT : PLACE_LIMIT;
  if (!quad.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= reach && Math.abs(p.y) <= reach)) return false;
  const area = polygonArea(quad);
  return isConvexQuad(quad) && area >= PLACE_MIN_AREA && (status === 'overview' || area <= PLACE_MAX_AREA);
}

const DIRECTOR_ONLY = new Set<ClientMessage['type']>([
  'scanStatus',
  'calibration',
  'recalibrate',
  'releaseDirector',
  'setContent',
  'setFraming',
  'play',
  'pause',
]);

const STOPPED: Playback = { playing: false, startAt: 0, position: 0 };

/** Si quien sacaba la foto se desconectó, cualquiera puede devolver la sala al lobby para no quedar trabados. */
function directorGone(room: RoomState): boolean {
  return !room.devices.find((d) => d.id === room.directorId)?.connected;
}

/** Aplica un mensaje de un dispositivo al estado de la sala. Es una función pura: el Durable Object solo persiste y difunde. */
export function applyMessage(room: RoomState, deviceId: string, message: ClientMessage, now: number): RoomResult {
  const touched = (next: RoomState): RoomResult => ({ ok: true, room: { ...next, updatedAt: now } });

  if (message.type === 'hello') {
    if (message.v !== PROTOCOL_VERSION) {
      return { ok: false, code: 'version', message: 'Hay una versión nueva de Vitral: recargá la página.' };
    }
    const existing = room.devices.find((d) => d.id === deviceId);
    if (existing) {
      return touched(
        updateDevice(room, deviceId, { connected: true, name: message.name, ...viewportPatch(existing, message.viewport) }),
      );
    }
    room = withoutGhosts(room);
    const number = smallestFreeNumber(room.devices);
    if (number === null || room.devices.length >= MAX_DEVICES_PER_ROOM) {
      return { ok: false, code: 'full', message: 'El grupo está lleno.' };
    }
    const device: DeviceState = {
      id: deviceId,
      name: message.name,
      number,
      connected: true,
      ready: false,
      viewport: message.viewport,
    };
    return touched({ ...room, devices: [...room.devices, device] });
  }

  if (!room.devices.some((d) => d.id === deviceId)) {
    return { ok: false, code: 'invalid', message: 'Primero hay que unirse al grupo.' };
  }
  const releasingAbandoned = message.type === 'releaseDirector' && directorGone(room);
  if (DIRECTOR_ONLY.has(message.type) && room.directorId !== deviceId && !releasingAbandoned) {
    return { ok: false, code: 'forbidden', message: 'Solo quien saca la foto puede hacer esto.' };
  }

  switch (message.type) {
    case 'viewport':
      return touched(updateDevice(room, deviceId, viewportPatch(room.devices.find((d) => d.id === deviceId)!, message.viewport)));
    case 'ready':
      return touched(updateDevice(room, deviceId, { ready: message.ready }));
    case 'rename':
      // Con la función en marcha no: hay escenas que arman lo que muestran con los nombres, y cambiaría lo ya pasado.
      if (room.phase === 'showing') return { ok: true, room };
      return touched(updateDevice(room, deviceId, { name: message.name }));
    case 'claimDirector': {
      const current = room.devices.find((d) => d.id === room.directorId);
      if (current?.connected && current.id !== deviceId) {
        return { ok: false, code: 'forbidden', message: `${current.name} ya está sacando la foto.` };
      }
      return touched({ ...clearCalibration(room), directorId: deviceId, phase: 'calibrating' });
    }
    case 'releaseDirector':
      return touched({ ...clearCalibration(room), directorId: undefined, phase: 'lobby' });
    case 'recalibrate':
      return touched({ ...clearCalibration(room), phase: 'calibrating' });
    case 'pattern':
      return touched(updateDevice(room, deviceId, { markers: message.markers }));
    case 'scanStatus':
      return touched({
        ...room,
        devices: room.devices.map((d) => ({ ...d, scanStatus: message.statuses[d.id] ?? d.scanStatus })),
      });
    case 'calibration':
      return touched({
        ...room,
        phase: 'showing',
        photo: message.photo,
        framing: message.framing,
        content: message.content,
        playback: STOPPED,
        taps: undefined,
        devices: room.devices.map((d) => ({
          ...d,
          calibration: d.id === deviceId ? undefined : (message.devices[d.id] ?? { status: 'missing', markers: 0 }),
          motion: undefined,
        })),
      });
    case 'setContent':
      if (room.phase !== 'showing') return { ok: false, code: 'invalid', message: 'Primero hay que calibrar.' };
      return touched({
        ...room,
        content: message.content,
        framing: message.framing ?? room.framing,
        playback: message.resume && room.playback?.playing ? { playing: true, position: 0, startAt: now + PLAY_LEAD_MS } : STOPPED,
        taps: undefined,
      });
    case 'place': {
      const target = message.device ?? deviceId;
      if (room.phase !== 'showing') return { ok: false, code: 'invalid', message: 'Primero hay que calibrar.' };
      if (target !== deviceId && room.directorId !== deviceId) return { ok: false, code: 'forbidden', message: 'Solo quien dirige puede acomodar otra pantalla.' };
      if (!room.devices.some((d) => d.id === target)) return { ok: false, code: 'invalid', message: 'Esa pantalla ya no está en el grupo.' };
      if (!placeable(message.homography, message.status)) return { ok: false, code: 'invalid', message: 'Ese lugar queda demasiado lejos o es demasiado grande.' };
      // Lo que midieron los sensores era respecto del lugar anterior.
      return touched(updateDevice(room, target, { calibration: { status: message.status, markers: 0, homography: [...message.homography] }, motion: undefined }));
    }
    case 'setFraming':
      if (room.phase !== 'showing') return { ok: false, code: 'invalid', message: 'Primero hay que calibrar.' };
      return touched({ ...room, framing: message.framing });
    case 'play': {
      const playback = room.playback ?? STOPPED;
      if (playback.playing) return touched(room);
      return touched({
        ...room,
        playback: { playing: true, position: playback.position, startAt: now + PLAY_LEAD_MS - playback.position * 1000 },
      });
    }
    case 'pause': {
      const playback = room.playback ?? STOPPED;
      if (!playback.playing) return touched(room);
      return touched({
        ...room,
        playback: { playing: false, startAt: playback.startAt, position: Math.max(0, playbackPosition(playback, now)) },
      });
    }
    case 'tap': {
      const playback = room.playback;
      const device = room.devices.find((d) => d.id === deviceId)!;
      const keepFor = room.content?.kind === 'scene' ? TAP_WINDOWS.get(room.content.id) : undefined;
      // Solo quien muestra su parte de la escena: una pantalla sin ubicar, o que la mira entera sin haber elegido lugar, no maneja un auto.
      const placed = device.calibration?.homography && device.calibration.status !== 'overview';
      if (room.phase !== 'showing' || !keepFor || !playback?.playing || !placed) return { ok: true, room };
      const at = playbackPosition(playback, now + TAP_LEAD_MS);
      // Antes de la largada no hay carrera que cambiar: caería en la vuelta anterior y forzaría a recalcularla.
      if (at < 0) return { ok: true, room };
      const taps = (room.taps ?? []).filter((tap) => tap.at >= at - keepFor);
      const own = taps.filter((tap) => tap.device === device.number);
      const previous = own.at(-1);
      const tooSoon = previous && at - previous.at < TAP_INTERVAL_MS / 1000;
      if (tooSoon || own.length >= MAX_TAPS_PER_DEVICE || taps.length >= MAX_TAPS) return { ok: true, room };
      const tap: SceneTap = message.gesture ? { device: device.number, at, gesture: message.gesture } : { device: device.number, at };
      return touched({ ...room, taps: [...taps, tap] });
    }
    case 'assetReady':
      return touched(updateDevice(room, deviceId, { assetReady: message.key }));
    case 'motion':
      // Sin homografía no hay nada que corregir (por ejemplo, un aviso que llegó mientras se recalibraba).
      if (!room.devices.find((d) => d.id === deviceId)?.calibration?.homography) return { ok: true, room };
      return touched(updateDevice(room, deviceId, { motion: { angle: message.angle, moved: message.moved } }));
    case 'clockPing':
      // Lo responde el Durable Object antes de llegar acá; no cambia el estado.
      return { ok: true, room };
  }
}

export function disconnect(room: RoomState, deviceId: string, now: number): RoomState {
  if (!room.devices.some((d) => d.id === deviceId)) return room;
  return { ...updateDevice(room, deviceId, { connected: false }), updatedAt: now };
}
