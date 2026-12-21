import { describe, expect, it } from 'vitest';
import { cometsAt } from './comets';

const openPath = { seed: 7, closed: false, length: 1.2, scale: 0.13 };

function sampleFlights(options: typeof openPath, seconds: number) {
  const flights = new Map<string, number[]>();
  for (let t = 0; t <= seconds; t += 1 / 30) {
    for (const comet of cometsAt(t, options)) flights.set(comet.id, [...(flights.get(comet.id) ?? []), comet.u]);
  }
  return flights;
}

describe('cometas del Río de luz', () => {
  it('cruza el camino abierto de punta a punta, siempre hacia adelante', () => {
    const flights = sampleFlights(openPath, 60);

    expect(flights.size).toBeGreaterThanOrEqual(5);
    for (const path of flights.values()) {
      expect(path[0]!).toBeLessThan(0.05);
      expect(path.at(-1)!).toBeGreaterThan(0.95);
      expect(path.every((u, i) => i === 0 || u > path[i - 1]!)).toBe(true);
    }
  });

  it('es igual en todas las pantallas y cambia con la semilla', () => {
    const oneScreen = sampleFlights(openPath, 60);
    const anotherScreen = sampleFlights({ ...openPath }, 60);
    const otherSeed = sampleFlights({ ...openPath, seed: 8 }, 60);

    expect(anotherScreen).toEqual(oneScreen);
    expect(otherSeed).not.toEqual(oneScreen);
  });

  it('da una vuelta completa en un camino cerrado, desde cualquier punto', () => {
    const flights = sampleFlights({ ...openPath, closed: true }, 60);
    const starts = [...flights.values()].map((path) => path[0]!);

    for (const path of flights.values()) expect(path.at(-1)! - path[0]!).toBeGreaterThan(0.95);
    expect(Math.max(...starts) - Math.min(...starts)).toBeGreaterThan(0.2);
  });

  it('no sale antes de que arranque la reproducción', () => {
    expect(cometsAt(-1, openPath)).toEqual([]);
  });
});
