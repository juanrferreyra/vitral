import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { FONT_CHARS, FONT_ROWS, GLYPH_HEIGHT, GLYPH_WIDTH, glyphColumns, signText } from './font';
import { messageColumnAt, messageOf, panelsFor, ROWS, SPEED, WAVE } from './ticker';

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
