import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, isRoomCode, parseClientMessage, type ClientMessage, type RoomState } from './messages';
import { applyMessage, createRoom, disconnect } from './room';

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
      framing: { x: 0, y: 0, width: 1, height: 0.5 },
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
