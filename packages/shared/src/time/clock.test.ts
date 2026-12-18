import { describe, expect, it } from 'vitest';
import { estimateOffset, type ClockSample } from './clock';

const serverAhead = 5000;

function sample(t0: number, uplink: number, downlink: number): ClockSample {
  return { t0, server: t0 + uplink + serverAhead, t1: t0 + uplink + downlink };
}

describe('estimateOffset', () => {
  it('recupera el desfasaje exacto con latencia simétrica', () => {
    const symmetric = [sample(0, 20, 20), sample(100, 15, 15), sample(200, 30, 30)];

    expect(estimateOffset(symmetric)).toEqual({ offset: serverAhead, rtt: 30 });
  });

  it('ignora las muestras demoradas por cola en la red', () => {
    const fast = [sample(0, 10, 11), sample(100, 11, 10), sample(200, 10, 10)];
    const queuedUplink = [sample(300, 400, 10), sample(400, 250, 12), sample(500, 600, 9), sample(600, 300, 10)];

    const estimate = estimateOffset([...fast, ...queuedUplink])!;

    expect(Math.abs(estimate.offset - serverAhead)).toBeLessThanOrEqual(1);
  });

  it('descarta muestras imposibles y no estima sin datos', () => {
    const answeredBeforeAsking = { t0: 100, t1: 50, server: 0 };

    expect(estimateOffset([answeredBeforeAsking])).toBeNull();
    expect(estimateOffset([])).toBeNull();
  });
});
