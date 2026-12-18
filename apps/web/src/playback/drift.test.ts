import { describe, expect, it } from 'vitest';
import { correctDrift, loopDrift } from './drift';

describe('loopDrift', () => {
  it('mide la deriva por el camino corto al dar la vuelta el loop', () => {
    const justLooped = loopDrift(0.1, 19.9, 20);
    const aboutToLoop = loopDrift(19.95, 0.05, 20);

    expect(justLooped).toBeCloseTo(0.2);
    expect(aboutToLoop).toBeCloseTo(-0.1);
  });
});

describe('correctDrift', () => {
  it('salta con seek si está muy desfasado, salvo que acabe de saltar', () => {
    expect(correctDrift(0.6, 5000)).toEqual({ kind: 'seek' });
    expect(correctDrift(0.6, 300)).toMatchObject({ kind: 'rate' });
  });

  it('frena si va adelantado, acelera si va atrasado y no toca nada si está en sincronía', () => {
    const ahead = correctDrift(0.05, 5000);
    const behind = correctDrift(-0.05, 5000);

    expect(ahead).toMatchObject({ kind: 'rate', rate: expect.toSatisfy((r: number) => r < 1) });
    expect(behind).toMatchObject({ kind: 'rate', rate: expect.toSatisfy((r: number) => r > 1) });
    expect(correctDrift(0.01, 5000)).toEqual({ kind: 'rate', rate: 1 });
  });

  it('nunca cambia la velocidad más de un 8%', () => {
    const almostSeek = correctDrift(0.24, 5000);

    expect(almostSeek).toEqual({ kind: 'rate', rate: 0.92 });
  });
});
