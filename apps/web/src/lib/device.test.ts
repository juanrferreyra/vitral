import { describe, expect, it } from 'vitest';
import { funnyName } from './device';

describe('apodos', () => {
  it('le pone al aparato un adjetivo que concuerda con él, distinto según el azar', () => {
    const rolls = [0, 0.2, 0.5, 0.8, 0.999999];
    const forPhone = rolls.map((roll) => funnyName('iPhone', roll));
    const forComputer = rolls.map((roll) => funnyName('Compu', roll));

    expect(new Set(forPhone).size).toBe(rolls.length);
    forPhone.forEach((name) => expect(name).toMatch(/^iPhone \p{L}+[^a]$/u));
    forComputer.forEach((name) => expect(name).toMatch(/^Compu \p{L}+a$/u));
    expect(funnyName('Tablet', 1)).toMatch(/^Tablet \p{L}+a$/u);
  });
});
