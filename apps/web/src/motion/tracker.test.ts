import { describe, expect, it } from 'vitest';
import { seededRandom } from '../scenes/random';
import { MotionTracker, type MotionSample } from './tracker';

const HZ = 60;
const DEG = Math.PI / 180;
const flatGravity = { x: 0, y: 0, z: 9.81 };
const tiltedGravity = { x: 0, y: 9.81 * Math.sin(20 * DEG), z: 9.81 * Math.cos(20 * DEG) };

interface Phase {
  seconds: number;
  spin?: number;
  gravity?: { x: number; y: number; z: number };
  sensorBias?: { alpha?: number; beta?: number; gamma?: number };
  jitter?: number;
}

function feed(tracker: MotionTracker, phases: Phase[], seed = 1) {
  const random = seededRandom(seed);
  const noise = (amount: number) => (random() - 0.5) * 2 * amount;
  for (const phase of phases) {
    const jitter = phase.jitter ?? 0;
    const bias = phase.sensorBias ?? {};
    for (let i = 0; i < Math.round(phase.seconds * HZ); i++) {
      const sample: MotionSample = {
        dt: 1 / HZ,
        rotationRate: {
          alpha: (phase.spin ?? 0) + (bias.alpha ?? 0) + noise(jitter),
          beta: (bias.beta ?? 0) + noise(jitter),
          gamma: (bias.gamma ?? 0) + noise(jitter),
        },
        accelerationIncludingGravity: phase.gravity ?? flatGravity,
      };
      tracker.update(sample);
    }
  }
  return tracker.current;
}

function sampleAfter(dt: number, spin = 0): MotionSample {
  return { dt, rotationRate: { alpha: spin, beta: 0, gamma: 0 }, accelerationIncludingGravity: flatGravity };
}

describe('MotionTracker', () => {
  it('sigue un cuarto de vuelta sobre la mesa', () => {
    const quarterTurn = feed(new MotionTracker(), [{ seconds: 1 }, { seconds: 1, spin: 90 }, { seconds: 1 }]);

    expect(quarterTurn.angle / DEG).toBeCloseTo(90, 0);
    expect(quarterTurn.moving).toBe(false);
    expect(quarterTurn.moved).toBe(false);
  });

  it('sigue giros lentos que nunca llegan al umbral de arranque', () => {
    for (const degreesPerSecond of [2.2, 2.5, 5]) {
      const slowTurn = feed(new MotionTracker(), [{ seconds: 1 }, { seconds: 10, spin: degreesPerSecond }, { seconds: 1 }]);
      expect(slowTurn.angle / DEG).toBeGreaterThan(degreesPerSecond * 10 - 2.5);
      expect(slowTurn.angle / DEG).toBeLessThan(degreesPerSecond * 10 + 0.5);
    }
  });

  it('no deriva quieta con un giroscopio ruidoso y con error fijo', () => {
    for (const biasDegreesPerSecond of [0.3, 1, 1.4]) {
      const tenMinutesStill = feed(new MotionTracker(), [{ seconds: 600, sensorBias: { alpha: biasDegreesPerSecond, gamma: biasDegreesPerSecond }, jitter: 0.2 }]);
      expect(Math.abs(tenMinutesStill.angle / DEG)).toBeLessThan(0.5);
      expect(tenMinutesStill.moved).toBe(false);
    }
  });

  it('descuenta del giro el error aprendido', () => {
    const steadyBias = { alpha: 1.2, beta: -0.8, gamma: 1.2 };
    const biasedTurn = feed(new MotionTracker(), [
      { seconds: 60, sensorBias: steadyBias },
      { seconds: 0.5, spin: -120, sensorBias: steadyBias },
      { seconds: 30, sensorBias: steadyBias },
    ]);

    expect(biasedTurn.angle / DEG).toBeCloseTo(-60, 0);
    expect(biasedTurn.moving).toBe(false);
  });

  it('avisa en vez de girar para siempre cuando el error es demasiado grande para aprenderlo', () => {
    const tracker = new MotionTracker();
    const brokenGyroscope = { alpha: 3 };
    feed(tracker, [{ seconds: 25, sensorBias: brokenGyroscope }]);
    const gaveUp = tracker.current;
    const muchLater = feed(tracker, [{ seconds: 60, sensorBias: brokenGyroscope }]);

    expect(gaveUp.moved).toBe(true);
    expect(muchLater.angle).toBe(gaveUp.angle);
  });

  it('toma un giro con ruido del sensor como un giro puro', () => {
    const shakyTurn = feed(new MotionTracker(), [{ seconds: 1 }, { seconds: 1.5, spin: 40, jitter: 3 }, { seconds: 1 }]);

    expect(shakyTurn.angle / DEG).toBeCloseTo(60, 0);
    expect(shakyTurn.moved).toBe(false);
  });

  it('sigue contando el giro durante una traba corta de la página', () => {
    const tracker = new MotionTracker();
    feed(tracker, [{ seconds: 1 }, { seconds: 0.5, spin: 90 }]);
    tracker.update(sampleAfter(0.3, 90));
    const afterStall = feed(tracker, [{ seconds: 0.5, spin: 90 }, { seconds: 1 }]);

    expect(afterStall.angle / DEG).toBeCloseTo(117, 0);
    expect(afterStall.moved).toBe(false);
  });

  it('marca la pantalla después de un rato largo sin lecturas', () => {
    const tracker = new MotionTracker();
    feed(tracker, [{ seconds: 1 }]);
    const afterGap = tracker.update(sampleAfter(5));

    expect(afterGap.moved).toBe(true);
  });

  it('no confunde un giro rápido descentrado con una inclinación', () => {
    const pivotDistance = 0.15;
    const peakRate = 2 * (Math.PI / 2) / 0.4;
    const tracker = new MotionTracker();
    feed(tracker, [{ seconds: 1 }]);
    for (let i = 0; i < 0.4 * HZ; i++) {
      const rate = peakRate * Math.sin((Math.PI * i) / (0.4 * HZ)) ** 2;
      tracker.update({ ...sampleAfter(1 / HZ, rate / DEG), accelerationIncludingGravity: { x: rate * rate * pivotDistance, y: 0, z: 9.81 } });
    }
    const fastTurn = feed(tracker, [{ seconds: 1 }]);

    expect(fastTurn.angle / DEG).toBeCloseTo(90, 0);
    expect(fastTurn.moved).toBe(false);
  });

  it('gira sobre la mesa una pantalla apoyada en ángulo sin marcarla', () => {
    const leaning = (turned: number) => ({ x: 9.81 * Math.sin(15 * DEG) * Math.sin(turned), y: 9.81 * Math.sin(15 * DEG) * Math.cos(turned), z: 9.81 * Math.cos(15 * DEG) });
    const tracker = new MotionTracker();
    feed(tracker, [{ seconds: 1, gravity: leaning(0) }]);
    for (let i = 0; i < HZ; i++) tracker.update({ ...sampleAfter(1 / HZ, 90), accelerationIncludingGravity: leaning((90 * DEG * (i + 1)) / HZ) });
    const quarterTurn = feed(tracker, [{ seconds: 1, gravity: leaning(Math.PI / 2) }]);

    expect(quarterTurn.angle / DEG).toBeCloseTo(90, 0);
    expect(quarterTurn.moved).toBe(false);
  });

  it('marca la pantalla cuando la inclinan', () => {
    const tilted = feed(new MotionTracker(), [{ seconds: 1 }, { seconds: 0.5, spin: 30, gravity: tiltedGravity }, { seconds: 2, gravity: tiltedGravity }]);

    expect(tilted.moved).toBe(true);
  });

  it('sigue los giros aunque no haya acelerómetro', () => {
    const tracker = new MotionTracker();
    for (let i = 0; i < HZ; i++) tracker.update({ ...sampleAfter(1 / HZ, 60), accelerationIncludingGravity: null });
    for (let i = 0; i < HZ; i++) tracker.update({ ...sampleAfter(1 / HZ), accelerationIncludingGravity: null });

    expect(tracker.current.angle / DEG).toBeCloseTo(60, 0);
    expect(tracker.current.moved).toBe(false);
  });

  it('mantiene el ángulo dentro de media vuelta para cada lado', () => {
    const almostTwoTurns = feed(new MotionTracker(), [{ seconds: 1 }, { seconds: 4, spin: 170 }, { seconds: 1 }]);

    expect(almostTwoTurns.angle / DEG).toBeCloseTo(-40, 0);
  });

  it('toma una calibración nueva como la posición de referencia', () => {
    const tracker = new MotionTracker();
    feed(tracker, [{ seconds: 1 }, { seconds: 2, gravity: tiltedGravity }]);
    tracker.update({ ...sampleAfter(5), accelerationIncludingGravity: tiltedGravity });
    tracker.reset();
    const recalibratedTilted = feed(tracker, [{ seconds: 2, gravity: tiltedGravity }]);

    expect(recalibratedTilted).toEqual({ angle: 0, moving: false, moved: false });
  });

  it('sigue marcada si se recarga la página estando movida', () => {
    const tracker = new MotionTracker();
    tracker.restore(30 * DEG, true);
    const stillMoved = feed(tracker, [{ seconds: 1 }, { seconds: 1, spin: 15 }]);

    expect(stillMoved).toEqual({ angle: 30 * DEG, moving: false, moved: true });
  });

  it('retoma donde estaba después de recargar la página', () => {
    const tracker = new MotionTracker();
    tracker.restore(30 * DEG, false);
    const reloadedThenTurned = feed(tracker, [{ seconds: 1 }, { seconds: 1, spin: 15 }, { seconds: 1 }]);

    expect(reloadedThenTurned.angle / DEG).toBeCloseTo(45, 0);
  });

  it('acepta la posición actual cuando alguien decide seguir igual', () => {
    const tracker = new MotionTracker();
    const tilted = feed(tracker, [{ seconds: 1 }, { seconds: 2, gravity: tiltedGravity }]);
    tracker.acceptPosition();
    const keptGoing = feed(tracker, [{ seconds: 2, gravity: tiltedGravity }]);

    expect(tilted.moved).toBe(true);
    expect(keptGoing.moved).toBe(false);
  });
});
