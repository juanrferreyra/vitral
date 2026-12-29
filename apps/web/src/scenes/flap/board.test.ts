import { describe, expect, it } from 'vitest';
import { TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { signText } from '../names/font';
import { buildBoard, FEWEST, FLIP, frameOf, layout, MOST, PERIOD, RING, STAGGER, STATUSES, STEP, tileAt, tilesFor } from './board';

const names = [{ number: 3, name: 'Ana' }, { number: 5, name: 'Compu Desubicada' }, { number: 8, name: 'Lu' }];
const owners = [3, 5, 8];
const board = buildBoard({ seed: 11, owners, screens: 3 });
const shownAt = (screen: number, time: number, taps: SceneTap[] = []) => {
  const { rows } = board.showingAt(names, screen, time, taps);
  return rows.map((row) => [...row.to].map((_, tile) => tileAt(row.from, row.to, tile, time - row.since).char).join(''));
};

describe('plaquita', () => {
  it('gira siempre para adelante por todas las letras del medio hasta la que le toca, y ahí se queda quieta', () => {
    const passed = Array.from({ length: 200 }, (_, k) => tileAt('Y', 'C', 0, k * STEP * 0.5).char);
    const order = passed.filter((char, k) => char !== passed[k - 1]);
    const ringFromY = [...RING.slice(RING.indexOf('Y')), ...RING.slice(0, RING.indexOf('C') + 1)];

    expect(order).toEqual(ringFromY);
    expect(tileAt('Y', 'C', 0, 0)).toEqual({ char: 'Y', phase: 0 });
    expect(tileAt('Y', 'C', 0, 60)).toEqual({ char: 'C', phase: 0 });
    expect(tileAt('Q', 'Q', 0, 0.3)).toEqual({ char: 'Q', phase: 0 });
    expect(tileAt('Y', 'C', 0, STEP * 1.25).phase).toBeCloseTo(0.25);
  });

  it('cada una arranca un poco después que la de su izquierda, y un renglón entero termina a tiempo', () => {
    const justStarted = STAGGER * 2.3;
    const moving = [0, 1, 2, 3, 4].map((tile) => tileAt('AAAAA', 'ZZZZZ', tile, justStarted).phase > 0);
    const slowest = Array.from({ length: MOST }, () => RING[RING.length - 1]!).join('');
    const afterFlip = [...slowest].map((_, tile) => tileAt(slowest, ' '.repeat(MOST).replace(/ /g, RING[RING.length - 2]!), tile, FLIP + 1e-9));

    expect(moving).toEqual([true, true, true, false, false]);
    expect(afterFlip.every(({ phase }) => phase === 0)).toBe(true);
    expect(FLIP).toBeLessThan(PERIOD / 2);
  });
});

describe('tablero', () => {
  it('cada pantalla va mostrando a todos, de a uno por turno, y en un mismo turno cada pantalla muestra a alguien distinto', () => {
    const settledIn = (cycle: number) => cycle * PERIOD + FLIP + 0.01;
    const ownersOn = (screen: number) => [0, 1, 2].map((cycle) => board.showingAt(names, screen, settledIn(cycle), []).owner);
    const firstTurn = [0, 1, 2].map((screen) => board.showingAt(names, screen, settledIn(0), []).owner);

    [0, 1, 2].forEach((screen) => expect([...ownersOn(screen)].sort()).toEqual(owners));
    expect([...firstTurn].sort()).toEqual(owners);
    expect(shownAt(1, settledIn(0))[0]).toBe('COMPU DESUBICADA');
    expect(shownAt(0, settledIn(0))[0]).toBe('ANA'.padEnd(MOST, ' '));
    expect(STATUSES.map((status) => status.padEnd(MOST, ' '))).toContain(shownAt(0, settledIn(0))[1]);
  });

  it('arranca vacío, antes del play no gira y sin nombres escribe el del proyecto', () => {
    const empty = buildBoard({ seed: 11, owners: [], screens: 1 });
    const blank = ' '.repeat(tilesFor(names));
    const withoutNames = empty.showingAt([], 0, FLIP + 0.01, []);

    expect(shownAt(0, 0)).toEqual([blank, blank]);
    expect(shownAt(0, -4)).toEqual(shownAt(0, 0));
    expect(withoutNames.owner).toBeNull();
    expect(withoutNames.rows[0]!.to.trim()).toBe('VITRAL');
  });

  it('usa tantas plaquitas como pida el nombre más largo, entre un mínimo que alcanza para cualquier estado y un máximo', () => {
    const short = [{ number: 1, name: 'Lu' }];
    const endless = [{ number: 1, name: 'Un nombre larguísimo de verdad' }];

    expect(tilesFor(short)).toBe(FEWEST);
    expect(tilesFor(names)).toBe(16);
    expect(tilesFor(endless)).toBe(MOST);
    expect(Math.max(...STATUSES.map((status) => status.length))).toBeLessThanOrEqual(FEWEST);
    STATUSES.forEach((status) => expect([...status].every((char) => RING.includes(char)) && signText(status) === status).toBe(true));
    expect(new Set(STATUSES).size).toBe(STATUSES.length);
  });

  it('un toque le cambia el estado a quien está en esa pantalla, desde ese momento y solo ahí', () => {
    const settled = 2 * PERIOD + FLIP + 0.5;
    const taps = [{ device: 5, at: settled }];
    const longAfter = settled + FLIP + 0.01;

    expect(shownAt(1, settled - 0.001, taps)).toEqual(shownAt(1, settled - 0.001));
    expect(shownAt(1, settled, taps)).toEqual(shownAt(1, settled));
    expect(shownAt(1, longAfter, taps)[1]).not.toBe(shownAt(1, longAfter)[1]);
    expect(shownAt(1, longAfter, taps)[0]).toBe(shownAt(1, longAfter)[0]);
    expect(STATUSES.map((status) => status.padEnd(MOST, ' '))).toContain(shownAt(1, longAfter, taps)[1]);
    expect(shownAt(0, longAfter, taps)).toEqual(shownAt(0, longAfter));
    expect(board.showingAt(names, 1, longAfter, taps).rerolled).toBe(settled);
    expect(board.showingAt(names, 1, settled - 0.001, taps).rerolled).toBeNull();
  });

  it('escribe también el apóstrofo, el corazón y la corona que alguien ponga en su nombre', () => {
    const fancy = [{ number: 3, name: "D'Angelo ♥♛" }];
    const solo = buildBoard({ seed: 11, owners: [3], screens: 1 });
    const { rows } = solo.showingAt(fancy, 0, FLIP + 0.01, []);
    const written = [...rows[0]!.to].map((_, tile) => tileAt(rows[0]!.from, rows[0]!.to, tile, FLIP + 0.01).char).join('');

    expect(written.trim()).toBe("D'ANGELO ♥♛");
  });

  it('el toque siempre deja un estado distinto del que había, toque cuando toque', () => {
    const start = 6 * PERIOD;
    const tapTimes = Array.from({ length: 60 }, (_, k) => start + FLIP + k * 0.013);
    const end = start + PERIOD - 0.001;
    const untouched = shownAt(2, end)[1];
    const left = tapTimes.map((at) => shownAt(2, end, [{ device: 8, at }])[1]);

    left.forEach((status) => expect(status).not.toBe(untouched));
    expect(new Set(left).size).toBeGreaterThan(5);
  });

  it('en cada turno vale un solo toque, y ninguno con el tablero todavía girando o que no deje terminar antes del cambio', () => {
    const start = 3 * PERIOD;
    const first = { device: 3, at: start + FLIP + 0.5 };
    const second = { device: 3, at: start + FLIP + 2 };
    const tooEarly = { device: 3, at: start + FLIP - 0.01 };
    const tooLate = { device: 3, at: start + PERIOD - FLIP + 0.01 };
    const lastChance = { device: 3, at: start + PERIOD - FLIP };
    const end = start + PERIOD - 0.001;

    expect(shownAt(0, end, [first, second])).toEqual(shownAt(0, end, [first]));
    expect(shownAt(0, end, [tooEarly])).toEqual(shownAt(0, end));
    expect(shownAt(0, end, [tooEarly, second])).toEqual(shownAt(0, end, [second]));
    expect(shownAt(0, end, [tooLate])).toEqual(shownAt(0, end));
    expect(shownAt(0, end, [lastChance])).not.toEqual(shownAt(0, end));
    expect(board.canReroll(0, start + FLIP + 0.2, [])).toBe(true);
    expect(board.canReroll(0, start + 1, [])).toBe(false);
    expect(board.canReroll(0, second.at, [first])).toBe(false);
    expect(board.canReroll(0, lastChance.at, [])).toBe(false);
    expect(board.canReroll(0, start + PERIOD + FLIP + 1, [first])).toBe(true);
    expect(board.canReroll(0, -1, [])).toBe(false);
  });

  it('el turno siguiente arranca desde el estado que dejó el toque, y lo que se ve no depende de toques más viejos que los que guarda la sala', () => {
    const tap = { device: 3, at: 3 * PERIOD + FLIP + 1 };
    const nextTurn = 4 * PERIOD;
    const kept = TAP_WINDOWS.get('flap')!;
    const onceForgotten = tap.at + kept + 0.5;

    expect(board.showingAt(names, 0, nextTurn + 0.2, [tap]).rows[1]!.from).toBe(shownAt(0, nextTurn - 0.001, [tap])[1]);
    expect(board.showingAt(names, 0, nextTurn + 0.2, [tap]).rows[1]!.from).not.toBe(board.showingAt(names, 0, nextTurn + 0.2, []).rows[1]!.from);
    expect(kept).toBeGreaterThanOrEqual(2 * PERIOD);
    expect(Array.from({ length: 40 }, (_, step) => onceForgotten + step * 0.7).every((time) => JSON.stringify(shownAt(0, time, [tap])) === JSON.stringify(shownAt(0, time)))).toBe(true);
  });

  it('suena un clic por cada paso mientras alguna plaquita gira, con uno final al quedar quieto, y contar de a pedazos da lo mismo', () => {
    const start = 2 * PERIOD;
    const whole = board.clicksBetween(names, 0, start, start + PERIOD, []);
    const pieces = Array.from({ length: 90 }, (_, k) => board.clicksBetween(names, 0, start + k * 0.1, start + (k + 1) * 0.1, [])).flat();

    expect(whole.length).toBeGreaterThan(10);
    expect(whole.filter(({ last }) => last)).toHaveLength(1);
    expect(whole.at(-1)!.last).toBe(true);
    expect(whole.at(-1)!.time).toBeLessThanOrEqual(start + FLIP + STEP);
    expect(board.clicksBetween(names, 0, start + FLIP + STEP, start + PERIOD, [])).toEqual([]);
    expect(pieces.map(({ time }) => time.toFixed(6))).toEqual(whole.map(({ time }) => time.toFixed(6)));
  });
});

describe('plaquitas en la pantalla', () => {
  it('entran las dos filas adentro de la pantalla, con su forma, sea apaisada o parada', () => {
    [6, 2.1, 1, 0.46].forEach((aspect) => {
      const tiles = layout(16, aspect);
      const shape = (tiles[0]!.width * aspect) / tiles[0]!.height;

      expect(tiles).toHaveLength(32);
      tiles.forEach((tile) => {
        expect(tile.left).toBeGreaterThanOrEqual(0.05);
        expect(tile.left + tile.width).toBeLessThanOrEqual(0.95 + 1e-9);
        expect(tile.top).toBeGreaterThanOrEqual(0.05);
        expect(tile.top + tile.height).toBeLessThanOrEqual(0.95 + 1e-9);
      });
      expect(shape).toBeCloseTo(0.68);
      expect(tiles[16]!.top).toBeCloseTo(tiles[0]!.top + tiles[0]!.height);
      expect(tiles[1]!.left).toBeCloseTo(tiles[0]!.left + tiles[0]!.width);
    });
    expect(layout(16, 0)).toEqual([]);
  });

  it('el marco sigue a la pantalla aunque esté girada', () => {
    const upsideDown = frameOf([{ x: 1, y: 0.5 }, { x: 0, y: 0.5 }, { x: 0, y: 0 }, { x: 1, y: 0 }]);
    const standing = frameOf([{ x: 0.2, y: 0 }, { x: 0.2, y: 0.4 }, { x: 0, y: 0.4 }, { x: 0, y: 0 }]);

    expect(upsideDown.at(0, 0)).toEqual({ x: 1, y: 0.5 });
    expect(upsideDown.at(0.25, 1)).toEqual({ x: 0.75, y: 0 });
    expect(upsideDown.aspect).toBeCloseTo(2);
    expect(standing.aspect).toBeCloseTo(2);
    expect(standing.at(0.5, 0.5).x).toBeCloseTo(0.1);
    expect(standing.at(0.5, 0.5).y).toBeCloseTo(0.2);
  });
});
