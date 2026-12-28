import { describe, expect, it } from 'vitest';
import {
  MAX_HOLD,
  PROTOCOL_VERSION,
  contentKey,
  isRoomCode,
  parseClientMessage,
  playbackPosition,
  type ClientMessage,
  type Content,
  type RoomState,
} from './messages';
import { MAX_TAPS, MAX_TAPS_PER_DEVICE, PLAY_LEAD_MS, TAP_INTERVAL_MS, TAP_LEAD_MS, TAP_WINDOWS, applyMessage, createRoom, disconnect } from './room';
import { screenHomography } from './screen';

const phoneViewport = { width: 390, height: 844, dpr: 3 };

function hello(deviceId: string, name = 'Celu'): ClientMessage {
  return { type: 'hello', v: PROTOCOL_VERSION, deviceId, secret: `${deviceId}-secret-value`, name, viewport: phoneViewport };
}

function apply(room: RoomState, deviceId: string, message: ClientMessage): RoomState {
  const result = applyMessage(room, deviceId, message, 1);
  if (!result.ok) throw new Error(result.message);
  return result.room;
}

function roomWith(...deviceIds: string[]): RoomState {
  return deviceIds.reduce((room, id) => apply(room, id, hello(id)), createRoom('ABCD', 0));
}

const juan = 'device-juan-1';
const ana = 'device-ana-22';
const luz = 'device-luz-333';

describe('applyMessage', () => {
  it('asigna el número libre más chico a cada pantalla nueva', () => {
    const room = roomWith(juan, ana, luz);
    const withoutAna = { ...room, devices: room.devices.filter((d) => d.id !== ana) };
    const rejoined = apply(withoutAna, 'device-nuevo-4', hello('device-nuevo-4'));

    expect(room.devices.map((d) => d.number)).toEqual([0, 1, 2]);
    expect(rejoined.devices.find((d) => d.id === 'device-nuevo-4')?.number).toBe(1);
  });

  it('conserva número y calibración cuando un dispositivo se reconecta', () => {
    const calibrated: RoomState = {
      ...roomWith(juan, ana),
      devices: roomWith(juan, ana).devices.map((d) => ({ ...d, calibration: { status: 'ok', markers: 2 } })),
    };
    const reconnected = apply(disconnect(calibrated, ana, 2), ana, hello(ana, 'Ana'));
    const anaDevice = reconnected.devices.find((d) => d.id === ana);

    expect(anaDevice).toMatchObject({ number: 1, connected: true, name: 'Ana', calibration: { status: 'ok' } });
  });

  it('invalida la calibración si al reconectar el viewport cambió', () => {
    const calibrated: RoomState = {
      ...roomWith(juan),
      devices: roomWith(juan).devices.map((d) => ({ ...d, calibration: { status: 'ok', markers: 2 } })),
    };
    const withoutFullscreen = { ...hello(juan), viewport: { ...phoneViewport, height: 700 } } as ClientMessage;

    const reconnected = apply(disconnect(calibrated, juan, 2), juan, withoutFullscreen);

    expect(reconnected.devices[0]?.calibration?.status).toBe('missing');
  });

  it('descarta los desconectados sin calibración antes de sumar a alguien nuevo', () => {
    const calibrating = apply(roomWith(juan, ana, luz), juan, { type: 'claimDirector' });
    const anaCalibrated: RoomState = {
      ...calibrating,
      devices: calibrating.devices.map((d) =>
        d.id === ana ? { ...d, calibration: { status: 'ok', markers: 2, homography: [1, 0, 0, 0, 1, 0, 0, 0, 1] } } : d,
      ),
    };
    const everyoneLeft = [juan, ana, luz].reduce((room, id) => disconnect(room, id, 2), anaCalibrated);

    const withNewcomer = apply(everyoneLeft, 'device-nuevo-4', hello('device-nuevo-4'));

    expect(withNewcomer.devices.map((d) => d.id)).toEqual([juan, ana, 'device-nuevo-4']);
    expect(withNewcomer.devices.at(-1)?.number).toBe(2);
  });

  it('rechaza clientes con otra versión del protocolo', () => {
    const outdatedHello = { ...hello(juan), v: PROTOCOL_VERSION + 1 } as ClientMessage;

    expect(applyMessage(createRoom('ABCD', 0), juan, outdatedHello, 1)).toMatchObject({ ok: false, code: 'version' });
  });

  it('pasa a calibración cuando alguien se postula y no deja que otro le saque el lugar', () => {
    const calibrating = apply(roomWith(juan, ana), juan, { type: 'claimDirector' });

    expect(calibrating).toMatchObject({ phase: 'calibrating', directorId: juan });
    expect(applyMessage(calibrating, ana, { type: 'claimDirector' }, 2)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(applyMessage(disconnect(calibrating, juan, 2), ana, { type: 'claimDirector' }, 3)).toMatchObject({ ok: true });
  });

  it('cualquiera puede volver al lobby si quien sacaba la foto se desconectó', () => {
    const calibrating = apply(roomWith(juan, ana), juan, { type: 'claimDirector' });

    expect(applyMessage(calibrating, ana, { type: 'releaseDirector' }, 2)).toMatchObject({ ok: false, code: 'forbidden' });
    const released = apply(disconnect(calibrating, juan, 2), ana, { type: 'releaseDirector' });
    expect(released).toMatchObject({ phase: 'lobby', directorId: undefined });
  });

  it('solo el director puede publicar la calibración', () => {
    const calibrating = apply(roomWith(juan, ana), juan, { type: 'claimDirector' });
    const calibration: ClientMessage = {
      type: 'calibration',
      photo: { width: 1920, height: 1080 },
      devices: { [ana]: { status: 'ok', markers: 2, homography: [1, 0, 0, 0, 1, 0, 0, 0, 1], error: 0.4 } },
      framing: { x: 0, y: 0, width: 1, height: 0.5, rotation: 0 },
      content: { kind: 'testImage' },
    };

    expect(applyMessage(calibrating, ana, calibration, 2)).toMatchObject({ ok: false, code: 'forbidden' });
    const showing = apply(calibrating, juan, calibration);
    expect(showing.phase).toBe('showing');
    expect(showing.devices.find((d) => d.id === ana)?.calibration?.status).toBe('ok');
  });

  it('marca la pantalla como no calibrada si su viewport cambia', () => {
    const calibrated: RoomState = {
      ...roomWith(juan),
      devices: roomWith(juan).devices.map((d) => ({ ...d, calibration: { status: 'ok', markers: 2 } })),
    };
    const rotated = apply(calibrated, juan, { type: 'viewport', viewport: { width: 844, height: 390, dpr: 3 } });

    expect(rotated.devices[0]?.calibration?.status).toBe('missing');
  });
});

describe('movimiento de las pantallas', () => {
  function calibratedRoom(): RoomState {
    const calibrating = apply(roomWith(juan, ana), juan, { type: 'claimDirector' });
    return apply(calibrating, juan, {
      type: 'calibration',
      photo: { width: 1920, height: 1080 },
      devices: { [ana]: { status: 'ok', markers: 2, homography: [1, 0, 0, 0, 1, 0, 0, 0, 1] } },
      framing: { x: 0, y: 0, width: 1, height: 0.5, rotation: 0 },
      content: { kind: 'testImage' },
    });
  }

  it('guarda lo que giró una pantalla calibrada y lo aplica a su homografía', () => {
    const turned = apply(calibratedRoom(), ana, { type: 'motion', angle: Math.PI / 2, moved: false });
    const anaScreen = turned.devices.find((d) => d.id === ana)!;
    const turnedHomography = screenHomography(anaScreen)!;

    expect(anaScreen.motion).toEqual({ angle: Math.PI / 2, moved: false });
    expect(turnedHomography[0]).toBeCloseTo(0);
    expect(turnedHomography[1]).toBeCloseTo(phoneViewport.height / phoneViewport.width);
  });

  it('olvida el movimiento al recalibrar', () => {
    const moved = apply(calibratedRoom(), ana, { type: 'motion', angle: 0.3, moved: true });
    const recalibrating = apply(moved, juan, { type: 'recalibrate' });

    expect(recalibrating.devices.find((d) => d.id === ana)?.motion).toBeUndefined();
  });

  it('olvida el movimiento al llegar una calibración nueva', () => {
    const moved = apply(calibratedRoom(), ana, { type: 'motion', angle: 0.3, moved: true });
    const recalibrated = apply(moved, juan, {
      type: 'calibration',
      photo: { width: 1920, height: 1080 },
      devices: { [ana]: { status: 'ok', markers: 2, homography: [1, 0, 0, 0, 1, 0, 0, 0, 1] } },
      framing: { x: 0, y: 0, width: 1, height: 0.5, rotation: 0 },
      content: { kind: 'testImage' },
    });

    expect(recalibrated.devices.find((d) => d.id === ana)?.motion).toBeUndefined();
  });

  it('olvida el movimiento cuando la pantalla cambia de tamaño', () => {
    const moved = apply(calibratedRoom(), ana, { type: 'motion', angle: 0.3, moved: true });
    const resized = apply(moved, ana, { type: 'viewport', viewport: { ...phoneViewport, width: phoneViewport.height, height: phoneViewport.width } });

    expect(resized.devices.find((d) => d.id === ana)?.motion).toBeUndefined();
  });

  it('ignora el movimiento de una pantalla que no está calibrada', () => {
    const waiting = apply(roomWith(juan, ana), ana, { type: 'motion', angle: 0.3, moved: true });

    expect(waiting.devices.find((d) => d.id === ana)?.motion).toBeUndefined();
  });
});

describe('reproducción', () => {
  function showingRoom(): RoomState {
    const calibrating = apply(roomWith(juan, ana), juan, { type: 'claimDirector' });
    return apply(calibrating, juan, {
      type: 'calibration',
      photo: { width: 1920, height: 1080 },
      devices: {},
      framing: { x: 0, y: 0, width: 1, height: 0.5, rotation: 0 },
      content: { kind: 'testImage' },
    });
  }

  function at(room: RoomState, deviceId: string, message: ClientMessage, now: number): RoomState {
    const result = applyMessage(room, deviceId, message, now);
    if (!result.ok) throw new Error(result.message);
    return result.room;
  }

  it('programa el arranque en el futuro y retoma desde donde se pausó', () => {
    const playing = at(showingRoom(), juan, { type: 'play' }, 10_000);
    const paused = at(playing, juan, { type: 'pause' }, 10_000 + PLAY_LEAD_MS + 4_000);
    const resumed = at(paused, juan, { type: 'play' }, 60_000);

    expect(playing.playback).toEqual({ playing: true, position: 0, startAt: 10_000 + PLAY_LEAD_MS });
    expect(paused.playback).toMatchObject({ playing: false, position: 4 });
    expect(playbackPosition(resumed.playback!, 60_000 + PLAY_LEAD_MS)).toBe(4);
  });

  it('cambiar de contenido detiene la reproducción y conserva el encuadre', () => {
    const playing = at(showingRoom(), juan, { type: 'play' }, 10_000);
    const withVideo = at(playing, juan, { type: 'setContent', content: { kind: 'video', id: 'aurora' } }, 11_000);

    expect(withVideo.playback).toEqual({ playing: false, startAt: 0, position: 0 });
    expect(withVideo.framing).toEqual(playing.framing);
    expect(contentKey(withVideo.content!)).toBe('video:aurora');
  });

  it('solo el director controla la reproducción, pero cualquiera informa que cargó', () => {
    const room = showingRoom();
    const anaLoaded = at(room, ana, { type: 'assetReady', key: 'testImage' }, 1);

    expect(applyMessage(room, ana, { type: 'play' }, 1)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(anaLoaded.devices.find((d) => d.id === ana)?.assetReady).toBe('testImage');
  });

  const race = {
    kind: 'scene' as const,
    id: 'grandprix',
    seed: 7,
    path: { points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], closed: false },
    scale: 0.2,
    screens: [],
    owners: [],
  };
  const located = { status: 'ok' as const, markers: 4, homography: [1, 0, 0, 0, 1, 0, 0, 0, 1] };

  function racingRoom(content: Content = race): RoomState {
    const calibrating = apply(roomWith(juan, ana, luz), juan, { type: 'claimDirector' });
    const showing = apply(calibrating, juan, {
      type: 'calibration',
      photo: { width: 1920, height: 1080 },
      devices: { [ana]: located, [luz]: located },
      framing: { x: 0, y: 0, width: 1, height: 0.5, rotation: 0 },
      content,
    });
    return at(showing, juan, { type: 'play' }, 10_000);
  }

  it('agenda cada toque un poco en el futuro de la reproducción, con el número de la pantalla', () => {
    const tapTime = 10_000 + PLAY_LEAD_MS + 3_000;
    const tapped = at(racingRoom(), ana, { type: 'tap' }, tapTime);
    const anaNumber = tapped.devices.find((d) => d.id === ana)!.number;

    expect(tapped.taps).toEqual([{ device: anaNumber, at: 3 + TAP_LEAD_MS / 1000 }]);
  });

  it('guarda cómo fue el toque cuando se mantuvo apretado, igual para todas las pantallas', () => {
    const gesture = { from: { x: 0.31, y: 0.42 }, to: { x: 0.36, y: 0.4 }, hold: 1.75 };
    const tapped = at(racingRoom(), ana, { type: 'tap', gesture }, 10_000 + PLAY_LEAD_MS + 3_000);
    const anaNumber = tapped.devices.find((d) => d.id === ana)!.number;

    expect(tapped.taps).toEqual([{ device: anaNumber, at: 3 + TAP_LEAD_MS / 1000, gesture }]);
  });

  it('en el agujero negro guarda los toques mantenidos, con el gesto más largo que se acepta', () => {
    const gesture = { from: { x: 0.31, y: 0.42 }, to: { x: 0.31, y: 0.42 }, hold: MAX_HOLD };
    const tapped = at(racingRoom({ ...race, id: 'blackhole' }), ana, { type: 'tap', gesture }, 20_000);

    expect(tapped.taps?.[0]?.gesture).toEqual(gesture);
  });

  it('rechaza un toque con un gesto fuera de rango', () => {
    const tooLong = { from: { x: 0.3, y: 0.4 }, to: { x: 0.3, y: 0.4 }, hold: MAX_HOLD + 1 };
    const farAway = { from: { x: 1e9, y: 0.4 }, to: { x: 0.3, y: 0.4 }, hold: 1 };
    const negative = { from: { x: 0.3, y: 0.4 }, to: { x: 0.3, y: 0.4 }, hold: -0.5 };

    [tooLong, farAway, negative].forEach((gesture) => expect(parseClientMessage({ type: 'tap', gesture })).toBeNull());
    expect(parseClientMessage({ type: 'tap' })).toEqual({ type: 'tap' });
  });

  it('deja a cada uno cambiarse el nombre, sin tocar el de los demás ni aceptar uno vacío', () => {
    const renamed = apply(roomWith(juan, ana), ana, { type: 'rename', name: 'Compu Desubicada' });

    expect(renamed.devices.find((device) => device.id === ana)!.name).toBe('Compu Desubicada');
    expect(renamed.devices.find((device) => device.id === juan)!.name).toBe('Celu');
    expect(apply(racingRoom(), ana, { type: 'rename', name: 'Otra' }).devices.find((device) => device.id === ana)!.name).not.toBe('Otra');
    expect(parseClientMessage({ type: 'rename', name: '   ' })).toBeNull();
    expect(parseClientMessage({ type: 'rename', name: '  Lu  ' })).toEqual({ type: 'rename', name: 'Lu' });
  });

  it('ignora los toques sin una escena interactiva en marcha, de quien no muestra la escena y las ráfagas', () => {
    const otherScene = racingRoom({ ...race, id: 'vida' });
    const paused = at(racingRoom(), juan, { type: 'pause' }, 15_000);
    const firstTap = at(racingRoom(), ana, { type: 'tap' }, 20_000);
    const burst = at(firstTap, ana, { type: 'tap' }, 20_000 + TAP_INTERVAL_MS / 2);
    const later = at(burst, ana, { type: 'tap' }, 20_000 + TAP_INTERVAL_MS);

    expect(at(otherScene, ana, { type: 'tap' }, 20_000).taps).toBeUndefined();
    expect(at(paused, ana, { type: 'tap' }, 20_000).taps).toBeUndefined();
    expect(at(racingRoom(), juan, { type: 'tap' }, 20_000).taps).toBeUndefined();
    expect(burst.taps).toHaveLength(1);
    expect(later.taps).toHaveLength(2);
  });

  it('ignora los toques que harían efecto antes de la largada y los de una pantalla que no se pudo ubicar', () => {
    const duringPlayLead = at(racingRoom(), ana, { type: 'tap' }, 10_000 + PLAY_LEAD_MS - TAP_LEAD_MS - 100);
    const justAfterStart = at(racingRoom(), ana, { type: 'tap' }, 10_000 + PLAY_LEAD_MS - TAP_LEAD_MS + 100);
    const racing = racingRoom();
    const luzLost = { ...racing, devices: racing.devices.map((d) => (d.id === luz ? { ...d, calibration: { status: 'missing' as const, markers: 0 } } : d)) };

    expect(duringPlayLead.taps).toBeUndefined();
    expect(justAfterStart.taps).toHaveLength(1);
    expect(at(luzLost, luz, { type: 'tap' }, 20_000).taps).toBeUndefined();
  });

  it('con la sala llena de toques rechaza los nuevos de cualquier pantalla', () => {
    const otherScreens = Array.from({ length: MAX_TAPS }, (_, k) => ({ device: 10 + (k % 20), at: 5 + k / 1000 }));
    const crowded = { ...racingRoom(), taps: otherScreens };
    const anaTapped = at(crowded, ana, { type: 'tap' }, 20_000);

    expect(anaTapped.taps).toEqual(otherScreens);
  });

  it('al llenarse rechaza los toques nuevos en vez de borrar los de la carrera en curso', () => {
    let room = racingRoom();
    for (let k = 0; k < MAX_TAPS_PER_DEVICE + 5; k++) room = at(room, ana, { type: 'tap' }, 20_000 + k * TAP_INTERVAL_MS);
    const anaTaps = room.taps!;
    const luzStillCounts = at(room, luz, { type: 'tap' }, 20_000 + (MAX_TAPS_PER_DEVICE + 5) * TAP_INTERVAL_MS);

    expect(anaTaps).toHaveLength(MAX_TAPS_PER_DEVICE);
    expect(anaTaps[0]!.at).toBeCloseTo((20_000 - 10_000 - PLAY_LEAD_MS + TAP_LEAD_MS) / 1000, 9);
    expect(luzStillCounts.taps).toHaveLength(MAX_TAPS_PER_DEVICE + 1);
  });

  it('olvida los toques más viejos que la ventana y todos al cambiar de contenido', () => {
    const early = at(racingRoom(), ana, { type: 'tap' }, 20_000);
    const muchLater = at(early, luz, { type: 'tap' }, 20_000 + (TAP_WINDOWS.get('grandprix')! + 1) * 1000);
    const otherRace = at(early, juan, { type: 'setContent', content: { ...race, seed: 8 } }, 30_000);

    expect(muchLater.taps?.map((tap) => tap.device)).toEqual([muchLater.devices.find((d) => d.id === luz)!.number]);
    expect(otherRace.taps).toBeUndefined();
  });

  it('en el Saltarín guarda los toques menos tiempo que en el Gran Premio, y en una escena desconocida no los guarda', () => {
    const hopper = racingRoom({ ...race, id: 'hopper' });
    const early = at(hopper, ana, { type: 'tap' }, 20_000);
    const afterHopperWindow = at(early, luz, { type: 'tap' }, 20_000 + (TAP_WINDOWS.get('hopper')! + 1) * 1000);
    const constructorScene = racingRoom({ ...race, id: 'constructor' });

    expect(TAP_WINDOWS.get('hopper')).toBeLessThan(TAP_WINDOWS.get('grandprix')!);
    expect(at(constructorScene, ana, { type: 'tap' }, 20_000).taps ?? []).toEqual([]);
    expect(early.taps).toHaveLength(1);
    expect(afterHopperWindow.taps?.map((tap) => tap.device)).toEqual([afterHopperWindow.devices.find((d) => d.id === luz)!.number]);
  });

  it('no acepta contenido antes de calibrar', () => {
    const calibrating = apply(roomWith(juan), juan, { type: 'claimDirector' });

    expect(applyMessage(calibrating, juan, { type: 'setContent', content: { kind: 'testImage' } }, 1)).toMatchObject({ ok: false });
  });
});

describe('ubicar una pantalla a mano', () => {
  const whole = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const corner = [0.2, 0, 0.1, 0, 0.3, 0.4, 0, 0, 1];
  const showing = (): RoomState => {
    const claimed = apply(roomWith(juan, ana), juan, { type: 'claimDirector' });
    const calibrated = apply(claimed, juan, {
      type: 'calibration',
      photo: { width: 1280, height: 720 },
      devices: { [ana]: { status: 'ok', markers: 4, homography: corner } },
      framing: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
      content: { kind: 'scene', id: 'river', seed: 3, path: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], closed: false }, scale: 0.3, screens: [], owners: [] },
    });
    return apply(calibrated, juan, { type: 'play' });
  };
  const calibrationOf = (room: RoomState, id: string) => room.devices.find((d) => d.id === id)?.calibration;

  it('quien entra con la función andando se ubica solo sin tocar a nadie más ni frenar la reproducción', () => {
    const before = showing();
    const joined = apply(before, luz, hello(luz));
    const seeingAll = apply(joined, luz, { type: 'place', status: 'overview', homography: whole });
    const placed = apply(seeingAll, luz, { type: 'place', status: 'manual', homography: corner });

    expect(calibrationOf(seeingAll, luz)).toEqual({ status: 'overview', markers: 0, homography: whole });
    expect(calibrationOf(placed, luz)).toEqual({ status: 'manual', markers: 0, homography: corner });
    expect(placed.phase).toBe('showing');
    expect(placed.playback).toEqual(before.playback);
    expect(placed.content).toEqual(before.content);
    expect(calibrationOf(placed, ana)).toEqual(calibrationOf(before, ana));
  });

  it('quien dirige puede ubicarse y acomodar a otro; los demás solo a sí mismos, y nadie antes de calibrar', () => {
    const room = showing();
    const directorJoins = apply(room, juan, { type: 'place', status: 'manual', homography: corner });
    const moved = apply({ ...room, devices: room.devices.map((d) => (d.id === ana ? { ...d, motion: { angle: 0.4, moved: true } } : d)) }, juan, { type: 'place', device: ana, status: 'manual', homography: whole });
    const byAnother = applyMessage(room, ana, { type: 'place', device: juan, status: 'manual', homography: whole }, 1);
    const gone = applyMessage(room, juan, { type: 'place', device: 'device-nadie-99', status: 'manual', homography: whole }, 1);
    const tooEarly = applyMessage(roomWith(juan), juan, { type: 'place', status: 'manual', homography: whole }, 1);

    expect(calibrationOf(directorJoins, juan)?.homography).toEqual(corner);
    expect(calibrationOf(moved, ana)).toEqual({ status: 'manual', markers: 0, homography: whole });
    expect(moved.devices.find((d) => d.id === ana)?.motion).toBeUndefined();
    expect(byAnother).toMatchObject({ ok: false, code: 'forbidden' });
    expect(gone).toMatchObject({ ok: false, code: 'invalid' });
    expect(tooEarly).toMatchObject({ ok: false, code: 'invalid' });
    expect(applyMessage(room, ana, { type: 'place', status: 'manual', homography: [0, 0, 0, 0, 0, 0, 0, 0, 0] }, 1)).toMatchObject({ ok: false, code: 'invalid' });
    expect(applyMessage(room, ana, { type: 'place', status: 'manual', homography: [1, 0, 0, 0, 1, 0, -1, 0, 1] }, 1)).toMatchObject({ ok: false, code: 'invalid' });
    expect(applyMessage(room, ana, { type: 'place', status: 'manual', homography: [50, 0, 0, 0, 50, 0, 0, 0, 1] }, 1)).toMatchObject({ ok: false, code: 'invalid' });
    expect(applyMessage(room, ana, { type: 'place', status: 'manual', homography: [5, 0, 0, 0, 5, 0, 0, 0, 1] }, 1)).toMatchObject({ ok: false, code: 'invalid' });
    expect(applyMessage(room, ana, { type: 'place', status: 'overview', homography: [50, 0, 0, 0, 50, 0, 0, 0, 1] }, 1)).toMatchObject({ ok: true });
    expect(applyMessage(room, ana, { type: 'place', status: 'overview', homography: [500, 0, 0, 0, 500, 0, 0, 0, 1] }, 1)).toMatchObject({ ok: false, code: 'invalid' });
    expect(parseClientMessage({ type: 'place', status: 'ok', homography: whole })).toBeNull();
    expect(parseClientMessage({ type: 'place', status: 'manual', homography: [1, 2, 3] })).toBeNull();
    expect(parseClientMessage({ type: 'place', status: 'manual', homography: whole.map(() => Infinity) })).toBeNull();
  });

  it('rearmar la escena con `resume` sigue reproduciendo desde el principio; sin eso, o en pausa, queda frenada', () => {
    const playing = showing();
    const content = playing.content!;
    const resumed = applyMessage(playing, juan, { type: 'setContent', content, resume: true }, 50_000);
    const plain = apply(playing, juan, { type: 'setContent', content });
    const paused = apply(apply(playing, juan, { type: 'pause' }), juan, { type: 'setContent', content, resume: true });

    expect(resumed.ok && resumed.room.playback).toEqual({ playing: true, position: 0, startAt: 50_000 + PLAY_LEAD_MS });
    expect(plain.playback?.playing).toBe(false);
    expect(paused.playback?.playing).toBe(false);
  });

  it('quien mira la escena entera sin haber elegido lugar no puede tocar; cuando elige, sí', () => {
    const room = { ...showing(), content: { kind: 'scene' as const, id: 'grandprix', seed: 3, path: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], closed: false }, scale: 0.3, screens: [], owners: [] } };
    const watching = apply(apply(room, luz, hello(luz)), luz, { type: 'place', status: 'overview', homography: whole });
    const tappedWatching = applyMessage(watching, luz, { type: 'tap' }, 60_000);
    const tappedPlaced = applyMessage(apply(watching, luz, { type: 'place', status: 'manual', homography: corner }), luz, { type: 'tap' }, 60_000);

    expect(tappedWatching.ok && tappedWatching.room.taps).toBeUndefined();
    expect(tappedPlaced.ok && tappedPlaced.room.taps).toHaveLength(1);
  });

  it('al entrar alguien nuevo se limpian los desconectados que solo miraban la escena entera, no los que tenían lugar', () => {
    const room = showing();
    const watcher = apply(apply(room, luz, hello(luz)), luz, { type: 'place', status: 'overview', homography: whole });
    const bothGone = disconnect(disconnect(watcher, luz, 2), ana, 2);
    const afterNewcomer = apply(bothGone, 'device-nuevo-4', hello('device-nuevo-4'));

    expect(afterNewcomer.devices.map((d) => d.id)).toEqual([juan, ana, 'device-nuevo-4']);
  });
});

describe('isRoomCode', () => {
  it('acepta solo 4 letras del alfabeto sin ambigüedades', () => {
    expect(isRoomCode('ABCD')).toBe(true);
    expect(isRoomCode('AB1D')).toBe(false);
    expect(isRoomCode('ABID')).toBe(false);
    expect(isRoomCode('ABCDE')).toBe(false);
  });
});

describe('parseClientMessage', () => {
  it('descarta mensajes mal formados', () => {
    const homographyWithEightValues = { type: 'calibration', photo: { width: 1, height: 1 }, devices: { [ana]: { status: 'ok', markers: 1, homography: [1, 2, 3, 4, 5, 6, 7, 8] } }, framing: { x: 0, y: 0, width: 1, height: 1 }, content: { kind: 'testImage' } };

    expect(parseClientMessage({ type: 'nope' })).toBeNull();
    expect(parseClientMessage(homographyWithEightValues)).toBeNull();
    expect(parseClientMessage(hello(juan))).not.toBeNull();
  });
});
