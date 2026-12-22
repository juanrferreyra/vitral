import { describe, expect, it } from 'vitest';
import { digitsWidth, litSegments, shownDigits } from './digits';

describe('números de siete segmentos', () => {
  it('enciende los segmentos de cada cifra: el 8 todos, el 1 solo los de la derecha', () => {
    expect(litSegments(8).every(Boolean)).toBe(true);
    expect(litSegments(1)).toEqual([false, true, true, false, false, false, false]);
    expect(litSegments(0)[6]).toBe(false);
  });

  it('muestra el número alineado a la izquierda, sin ceros de relleno, y se queda en el máximo si no entra', () => {
    expect(shownDigits(42, 4)).toEqual([4, 2, null, null]);
    expect(shownDigits(0, 3)).toEqual([0, null, null]);
    expect(shownDigits(123456, 4)).toEqual([9, 9, 9, 9]);
  });

  it('cada cifra de más ocupa el mismo ancho', () => {
    const oneDigit = digitsWidth(1, 1);
    const step = digitsWidth(2, 1) - oneDigit;

    expect(digitsWidth(4, 1)).toBeCloseTo(oneDigit + 3 * step);
    expect(digitsWidth(4, 2)).toBeCloseTo(2 * digitsWidth(4, 1));
  });
});
