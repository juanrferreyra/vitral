import { describe, expect, it } from 'vitest';
import { fitHomography, invert, project, type Mat3, type Vec2 } from '@vitral/shared/geometry';
import { detectMarkers } from './detect';
import { graySampler, refineMarker } from './refine';
import { isBlackAt, patternLayout } from './pattern';
import { MarkerAccumulator, solveCalibration, type ScreenTarget } from './solve';

const PHOTO = { width: 1600, height: 1000 };
const SCREEN_CORNERS: Vec2[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

interface VirtualScreen {
  deviceId: string;
  number: number;
  viewport: { width: number; height: number };
  /** Contorno real de la pantalla en la foto (TL, TR, BR, BL). */
  quad: Vec2[];
}

const portraitPhone: VirtualScreen = {
  deviceId: 'portrait-phone',
  number: 0,
  viewport: { width: 390, height: 844 },
  quad: [{ x: 200, y: 250 }, { x: 430, y: 225 }, { x: 480, y: 720 }, { x: 225, y: 760 }],
};
const landscapePhone: VirtualScreen = {
  deviceId: 'landscape-phone',
  number: 1,
  viewport: { width: 844, height: 390 },
  quad: [{ x: 610, y: 300 }, { x: 1060, y: 335 }, { x: 1040, y: 550 }, { x: 595, y: 505 }],
};
const tiltedTablet: VirtualScreen = {
  deviceId: 'tilted-tablet',
  number: 2,
  viewport: { width: 1024, height: 768 },
  quad: [{ x: 1120, y: 560 }, { x: 1520, y: 610 }, { x: 1470, y: 930 }, { x: 1090, y: 880 }],
};

function truthHomography(screen: VirtualScreen): Mat3 {
  return fitHomography(SCREEN_CORNERS.map((from, i) => ({ from, to: screen.quad[i]! })))!;
}

/** Renderiza una "foto" de la mesa: fondo gris, bisel negro y el patrón de cada pantalla con su perspectiva. */
function renderPhoto(screens: VirtualScreen[]): Uint8ClampedArray {
  const data = new Uint8ClampedArray(PHOTO.width * PHOTO.height * 4);
  const projected = screens.map((screen) => ({
    photoToScreen: invert(truthHomography(screen))!,
    layout: patternLayout(screen.number, screen.viewport.width, screen.viewport.height),
  }));
  const offsets = [0.25, 0.75];

  for (let y = 0; y < PHOTO.height; y++) {
    for (let x = 0; x < PHOTO.width; x++) {
      let sum = 0;
      for (const dy of offsets) {
        for (const dx of offsets) {
          let luminance = 70;
          for (const { photoToScreen, layout } of projected) {
            const { x: s, y: t } = project(photoToScreen, { x: x + dx, y: y + dy });
            if (s >= 0 && s < 1 && t >= 0 && t < 1) luminance = isBlackAt(layout, s, t) ? 25 : 230;
            else if (s >= -0.04 && s < 1.04 && t >= -0.03 && t < 1.03) luminance = 12;
          }
          sum += luminance;
        }
      }
      const index = (y * PHOTO.width + x) * 4;
      data[index] = data[index + 1] = data[index + 2] = sum / 4;
      data[index + 3] = 255;
    }
  }
  return data;
}

function targetOf(screen: VirtualScreen): ScreenTarget {
  return { deviceId: screen.deviceId, markers: patternLayout(screen.number, screen.viewport.width, screen.viewport.height) };
}

describe('calibración sobre una foto sintética', () => {
  const visibleScreens = [portraitPhone, landscapePhone, tiltedTablet];
  const photo = renderPhoto(visibleScreens);
  const detections = detectMarkers({ ...PHOTO, data: photo });

  it('detecta todos los marcadores de las pantallas visibles', () => {
    const expectedIds = visibleScreens.flatMap((screen) => targetOf(screen).markers.map((m) => m.id));

    expect(detections.map((d) => d.id).sort((a, b) => a - b)).toEqual(expectedIds.sort((a, b) => a - b));
  });

  it.each(visibleScreens)('recupera el contorno de $deviceId con error subpíxel', (screen) => {
    const [solution] = solveCalibration([targetOf(screen)], detections, PHOTO);

    expect(solution).toMatchObject({ status: 'ok', markers: targetOf(screen).markers.length });
    expect(solution!.error).toBeLessThan(1.5);
    solution!.quad!.forEach((corner, i) => {
      expect(Math.hypot(corner.x - screen.quad[i]!.x, corner.y - screen.quad[i]!.y)).toBeLessThan(2.5);
    });
  });

  it('el refinamiento subpíxel lleva las esquinas casi a su lugar exacto y baja el error de cada pantalla', () => {
    const sampler = graySampler(photo, PHOTO.width, PHOTO.height);
    const refined = detections.map((marker) => refineMarker(marker, sampler));
    const truthOf = (id: number) => {
      const screen = visibleScreens.find((candidate) => targetOf(candidate).markers.some((marker) => marker.id === id))!;
      return targetOf(screen).markers.find((marker) => marker.id === id)!.corners.map((corner) => project(truthHomography(screen), corner));
    };
    const offsets = (markers: typeof detections) => markers.flatMap((marker) => marker.corners.map((corner, i) => Math.hypot(corner.x - truthOf(marker.id)[i]!.x, corner.y - truthOf(marker.id)[i]!.y)));
    const worst = (markers: typeof detections) => Math.max(...offsets(markers));
    const mean = (markers: typeof detections) => offsets(markers).reduce((sum, offset) => sum + offset, 0) / offsets(markers).length;
    const errorsWith = (markers: typeof detections) => solveCalibration(visibleScreens.map(targetOf), markers, PHOTO).map((solution) => solution.error!);

    expect(mean(refined)).toBeLessThan(mean(detections) / 10);
    expect(worst(refined)).toBeLessThan(0.2);
    errorsWith(refined).forEach((error, i) => expect(error).toBeLessThan(errorsWith(detections)[i]! / 5));
  });

  it('las esquinas que da el detector, sin refinar, no quedan corridas en promedio', () => {
    const shifts = detections.flatMap((marker) => {
      const screen = visibleScreens.find((candidate) => targetOf(candidate).markers.some((placement) => placement.id === marker.id))!;
      const truth = targetOf(screen).markers.find((placement) => placement.id === marker.id)!.corners.map((corner) => project(truthHomography(screen), corner));
      return marker.corners.map((corner, i) => ({ x: corner.x - truth[i]!.x, y: corner.y - truth[i]!.y }));
    });
    const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

    expect(Math.abs(average(shifts.map((shift) => shift.x)))).toBeLessThan(0.2);
    expect(Math.abs(average(shifts.map((shift) => shift.y)))).toBeLessThan(0.2);
  });

  it('marca como faltante una pantalla que no aparece en la foto', () => {
    const offCameraPhone = { ...portraitPhone, deviceId: 'off-camera', number: 3 };

    const [solution] = solveCalibration([targetOf(offCameraPhone)], detections, PHOTO);

    expect(solution).toMatchObject({ status: 'missing', markers: 0 });
  });

  it('el acumulador conserva marcadores vistos en frames anteriores y descarta los viejos', () => {
    const accumulator = new MarkerAccumulator();
    const firstFrame = detections.filter((d) => d.id < 4);
    const secondFrame = detections.filter((d) => d.id >= 4);

    accumulator.add(firstFrame, 0);
    accumulator.add(secondFrame, 1000);

    expect(accumulator.snapshot(1000)).toHaveLength(detections.length);
    expect(accumulator.snapshot(3000)).toHaveLength(secondFrame.length);
  });
});
