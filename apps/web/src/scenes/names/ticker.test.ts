import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { FONT_CHARS, FONT_ROWS, GLYPH_HEIGHT, GLYPH_WIDTH, glyphColumns, signText } from './font';
import { TAP_LEAD_MS, TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { cheersFrom, columnOf, COUNTED, heatAt, leaderAt, liftOf, messageColumnAt, messageOf, panelsFor, ROWS, scoresAt, sinceCheer, SPEED, STYLES, WARM, WAVE } from './ticker';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29)];
const textOf = (columns: { bits: number }[]) => columns.map((column) => column.bits);

describe('letras del cartel', () => {
  it('todas tienen 7 filas de 5 LEDs', () => {
    FONT_CHARS.forEach((char) => {
      expect(FONT_ROWS[char]).toHaveLength(GLYPH_HEIGHT);
      FONT_ROWS[char]!.forEach((line) => expect(line).toMatch(new RegExp(`^[01]{${GLYPH_WIDTH}}$`)));
    });
  });

  it('escribe en mayúsculas, saca las tildes salvo la de la Ñ y cambia cada carácter que no tiene por un signo de pregunta', () => {
    expect(signText('Sofía Muñoz')).toBe('SOFIA MUÑOZ');
    expect(signText('Ümit')).toBe('UMIT');
    expect(signText('Ana 🎉')).toBe('ANA ?');
    expect(signText('Mun\u0303oz Jose\u0301')).toBe('MUÑOZ JOSE');
    expect(signText('👨‍👩‍👧 ❤️ 🇦🇷')).toBe('? ? ?');
    expect(signText('Straße')).toBe('STRASSE');
  });

  it('cada letra se prende distinto', () => {
    const shapes = FONT_CHARS.map((char) => glyphColumns(char).join(','));

    expect(new Set(shapes).size).toBe(FONT_CHARS.length);
  });
});

describe('mensaje', () => {
  it('pone los nombres por número de pantalla, cada uno de su dueño, separados por corazones', () => {
    const message = messageOf([{ number: 7, name: 'Lu' }, { number: 2, name: 'Ana' }]);
    const owners = message.filter((column) => column.bits).map((column) => column.owner);
    const firstOfLu = owners.indexOf(7);

    expect(owners.slice(0, 3 * GLYPH_WIDTH).every((owner) => owner === 2)).toBe(true);
    expect(owners.slice(firstOfLu).filter((owner) => owner !== null).every((owner) => owner === 7)).toBe(true);
    expect(message.filter((column) => column.owner === null && column.bits).length).toBe(2 * GLYPH_WIDTH);
    expect(textOf(message.slice(0, GLYPH_WIDTH))).toEqual(glyphColumns('A'));
  });

  it('sin nombres escribe el nombre del proyecto', () => {
    expect(textOf(messageOf([]).slice(0, GLYPH_WIDTH))).toEqual(glyphColumns('V'));
  });

  it('quien va ganando lleva una corona adelante en lugar del corazón, sin que el cartel cambie de largo', () => {
    const names = [{ number: 2, name: 'Ana' }, { number: 7, name: 'Lu' }, { number: 9, name: 'Sol' }];
    const [plain, luLeads, anaLeads] = [messageOf(names), messageOf(names, 7), messageOf(names, 2)];
    const crownStart = (message: typeof plain) => message.findIndex((column) => column.crown);
    const firstOf = (message: typeof plain, owner: number) => message.findIndex((column) => column.owner === owner);

    expect(plain.some((column) => column.crown)).toBe(false);
    expect([luLeads.length, anaLeads.length]).toEqual([plain.length, plain.length]);
    expect(textOf(luLeads.slice(crownStart(luLeads), crownStart(luLeads) + GLYPH_WIDTH))).toEqual(glyphColumns('♛'));
    expect(firstOf(luLeads, 7) - crownStart(luLeads)).toBe(firstOf(plain, 7) - plain.findIndex((column) => column.owner === null && column.bits));
    expect(crownStart(anaLeads)).toBeGreaterThan(firstOf(anaLeads, 9));
    expect(luLeads.map((column) => column.owner)).toEqual(plain.map((column) => column.owner));
  });

  it('cada columna sabe a qué nombre alienta: sus letras, sus huecos y el separador que le sigue', () => {
    const message = messageOf([{ number: 2, name: 'Ana' }, { number: 7, name: 'Lu' }]);
    const firstOfLu = message.findIndex((column) => column.owner === 7);

    expect(message.slice(0, firstOfLu).every((column) => column.fan === 2)).toBe(true);
    expect(message.slice(firstOfLu).every((column) => column.fan === 7)).toBe(true);
    expect(messageOf([]).every((column) => column.fan === null)).toBe(true);
    expect(message.filter((column) => column.owner === 2).map((column) => column.letter)).toEqual([0, 1, 2].flatMap((letter) => Array(GLYPH_WIDTH).fill(letter)));
  });
});

describe('hinchada', () => {
  const screens = [screenAt(0, 0.3), screenAt(0.3, 0.32)];
  const panels = panelsFor(screens);
  const message = messageOf([{ number: 2, name: 'Ana' }, { number: 7, name: 'Lu' }]);
  const lead = TAP_LEAD_MS / 1000;
  const tapOn = (owner: number, from: number, device = 2): SceneTap => {
    const steadyOn = (touchedAt: number) => (across: number) => [-0.05, 0, 0.05].every((nudge) => messageColumnAt(message, across, touchedAt + nudge).owner === owner);
    const columnsOf = ({ offset, columns }: (typeof panels)[number]) => Array.from({ length: columns }, (_, k) => offset + k);
    const touchedAt = Array.from({ length: 100 }, (_, k) => from + k * 0.1).find((time) => panels.some((panel) => columnsOf(panel).some(steadyOn(time))))!;
    const panel = panels.find((candidate) => columnsOf(candidate).some(steadyOn(touchedAt)))!;
    const at = panel.at(columnsOf(panel).find(steadyOn(touchedAt))! - panel.offset, 3);
    return { device, at: touchedAt + lead, gesture: { from: at, to: at, hold: 0 } };
  };
  const cheer = (owner: number, time: number) => ({ owner, time, at: { x: 0, y: 0 } });

  it('un toque alienta al nombre que pasaba por ahí cuando se apoyó el dedo, no al que pasa cuando el toque hace efecto', () => {
    const [onAna, onLu] = [tapOn(2, 4), tapOn(7, 6, 7)];
    const column = columnOf(panels, onAna.gesture!.to.x)!;
    const lastOfAna = Array.from({ length: 400 }, (_, k) => 3 + k * 0.05).find((time) => messageColumnAt(message, column, time).fan === 2 && messageColumnAt(message, column, time + lead).fan === 7);

    expect(cheersFrom([onAna, onLu], message, panels)).toEqual([
      { owner: 2, time: onAna.at, at: onAna.gesture!.to },
      { owner: 7, time: onLu.at, at: onLu.gesture!.to },
    ]);
    expect(lastOfAna).toBeDefined();
    expect(cheersFrom([{ ...onAna, at: lastOfAna! + lead }], message, panels)).toEqual([{ owner: 2, time: lastOfAna! + lead, at: onAna.gesture!.to }]);
  });

  it('no alienta a nadie un toque sin lugar, ni cuando todavía no hay nombres o el cartel no se pudo armar', () => {
    const onAna = tapOn(2, 4);

    expect(cheersFrom([{ device: 2, at: 4 }], message, panels)).toEqual([]);
    expect(cheersFrom([onAna], messageOf([]), panels)).toEqual([]);
    expect(cheersFrom([onAna], message, panelsFor([[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }]]))).toEqual([]);
  });

  it('va ganando el más alentado del último rato; en un empate nadie, y los alientos viejos dejan de contar', () => {
    const cheers = [cheer(2, 10), cheer(7, 11), cheer(7, 12), cheer(2, 30)];

    expect(leaderAt(cheers, 9)).toBeNull();
    expect(leaderAt(cheers, 10)).toBe(2);
    expect(leaderAt(cheers, 11)).toBeNull();
    expect(leaderAt(cheers, 12)).toBe(7);
    expect(leaderAt(cheers, 30)).toBeNull();
    expect(leaderAt(cheers, 10 + COUNTED)).toBe(7);
    expect(leaderAt(cheers, 12 + COUNTED)).toBe(2);
    expect([...scoresAt(cheers, 30 + COUNTED)]).toEqual([]);
    expect(COUNTED).toBeLessThan(TAP_WINDOWS.get('names')!);
  });

  it('cada aliento enciende a su nombre, varios seguidos lo llevan al máximo y después se apaga solo', () => {
    const cheers = [cheer(2, 10), cheer(2, 10.5), cheer(2, 11), cheer(2, 11.5), cheer(2, 12), cheer(7, 20)];

    expect(heatAt(cheers, 2, 9.9)).toBe(0);
    expect(heatAt(cheers, 2, 10)).toBeGreaterThan(0);
    expect(heatAt(cheers, 2, 10)).toBeLessThan(heatAt(cheers, 2, 11));
    expect(heatAt(cheers, 2, 12)).toBe(1);
    expect(heatAt(cheers, 2, 16)).toBeLessThan(heatAt(cheers, 2, 13));
    expect(heatAt(cheers, 2, 12 + WARM)).toBe(0);
    expect(heatAt(cheers, 7, 12)).toBe(0);
    expect(sinceCheer(cheers, 7, 19)).toBeNull();
    expect(sinceCheer(cheers, 2, 13)).toBe(1);
  });

  it('cada manera de moverse queda adentro del lugar del cartel, también alentada y en pleno salto, y quieta no es igual a alentada', () => {
    const samples = STYLES.flatMap((style) =>
      Array.from({ length: 400 }, (_, k) => ({ style, column: k * 3, letter: (k % 9) - 1, time: k * 0.173 })),
    );
    const lifts = (heat: number, kick: number) => samples.map(({ style, column, letter, time }) => liftOf(style, column, letter, time, heat, kick));
    const reachOf = (values: number[]) => Math.max(...values.map(Math.abs));

    [lifts(0, 0), lifts(1, 0), lifts(1, 1), lifts(0.4, 0.6)].forEach((values) => expect(reachOf(values)).toBeLessThanOrEqual(1));
    expect(reachOf(lifts(0, 0))).toBeLessThan(reachOf(lifts(1, 0)));
    expect(lifts(0, 1).every((lift, k) => lift >= lifts(0, 0)[k]!)).toBe(true);
    STYLES.forEach((style) => expect(liftOf(style, 30, 2, -5, 0, 0)).toBe(liftOf(style, 30, 2, 0, 0, 0)));
    expect(new Set(STYLES.map((style) => liftOf(style, 30, 2, 7.3, 0, 0))).size).toBe(STYLES.length);
  });
});

describe('carteles', () => {
  const rightToLeft = [screenAt(0.6, 0.29), screenAt(0.3, 0.32), screenAt(0, 0.3)];
  const turned = (quad: Vec2[], angle: number) => {
    const center = { x: quad.reduce((sum, p) => sum + p.x, 0) / 4, y: quad.reduce((sum, p) => sum + p.y, 0) / 4 };
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    return quad.map((p) => ({ x: center.x + (p.x - center.x) * c - (p.y - center.y) * s, y: center.y + (p.x - center.x) * s + (p.y - center.y) * c }));
  };

  it('cada pantalla muestra su pedazo del cartel adentro de su contorno, aunque esté girada y con la ola', () => {
    const narrow = [{ x: 0.95, y: 0.3 }, { x: 0.99, y: 0.3 }, { x: 0.99, y: 0.42 }, { x: 0.95, y: 0.42 }];
    const angles = Array.from({ length: 40 }, (_, k) => (k * Math.PI) / 40);
    const layouts = angles.map((angle) => [row[0]!, turned(row[1]!, angle), turned(row[2]!, Math.PI / 2), narrow]);
    const outside = layouts.flatMap((screens) =>
      panelsFor(screens).flatMap((panel, i) =>
        Array.from({ length: panel.columns }, (_, column) => [-WAVE, ROWS - 1 + WAVE].map((line) => panel.at(column, line))).flat().filter((led) => !insideQuad(screens[i]!, led)),
      ),
    );
    const [straight] = layouts.map((screens) => panelsFor(screens));

    expect(outside).toEqual([]);
    expect(straight![0]!.columns).toBeGreaterThan(20);
    expect(straight![2]!.columns).toBeGreaterThan(5);
  });

  it('una pantalla aplastada no muestra nada ni achica el cartel de las demás', () => {
    const flat = [{ x: 0.9, y: 0.3 }, { x: 1.1, y: 0.3 }, { x: 1.1, y: 0.3 }, { x: 0.9, y: 0.3 }];
    const panels = panelsFor([...row, flat]);

    expect(panels[3]!.columns).toBe(0);
    expect(panels[0]!.pitch).toBe(panelsFor(row)[0]!.pitch);
  });

  it('las columnas van en el lienzo de izquierda a derecha, sin importar el orden del camino ni si la pantalla está girada', () => {
    const inPathOrder = panelsFor(row);
    const reversed = panelsFor(rightToLeft).reverse();
    const withOneTurned = panelsFor([row[0]!, turned(row[1]!, Math.PI), row[2]!]);

    [inPathOrder, reversed, withOneTurned].forEach((panels) => {
      panels.slice(1).forEach((panel, i) => {
        const previous = panels[i]!;
        const lastOfPrevious = previous.at(previous.columns - 1, 0).x;
        const gapColumns = panel.offset - previous.offset - previous.columns;
        expect(panel.at(0, 0).x).toBeGreaterThan(lastOfPrevious);
        expect(panel.at(0, 0).x - lastOfPrevious).toBeCloseTo((gapColumns + 1) * panel.pitch, 9);
      });
    });
    expect(reversed.map((panel) => panel.offset)).toEqual(inPathOrder.map((panel) => panel.offset));
  });

  it('la letra que sale por el borde izquierdo de una pantalla entra por el derecho de la de su izquierda después de cruzar el hueco', () => {
    const message = messageOf([{ number: 1, name: 'Juan' }, { number: 2, name: 'Sofía' }]);
    const [left, right] = panelsFor(row) as [ReturnType<typeof panelsFor>[number], ReturnType<typeof panelsFor>[number]];
    const firstOfRight = right.offset;
    const lastOfLeft = left.offset + left.columns - 1;
    const crossing = (firstOfRight - lastOfLeft) / SPEED;

    for (let t = 1; t < 20; t += 0.37) {
      expect(messageColumnAt(message, lastOfLeft, t + crossing)).toBe(messageColumnAt(message, firstOfRight, t));
    }
  });

  it('antes del play el cartel queda quieto y el mensaje se repite sin fin', () => {
    const message = messageOf([{ number: 1, name: 'Juan' }]);

    expect(messageColumnAt(message, 5, -3)).toBe(messageColumnAt(message, 5, 0));
    expect(messageColumnAt(message, 5, 3600 + message.length / SPEED)).toBe(messageColumnAt(message, 5, 3600));
  });
});
