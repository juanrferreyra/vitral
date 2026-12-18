import type { CalibrationStatus, MarkerPlacement } from '@vitral/shared/protocol';
import {
  findHomographyRansac,
  isConvexQuad,
  screenQuad,
  type Mat3,
  type PointPair,
  type Vec2,
} from '@vitral/shared/geometry';
import type { DetectedMarker } from './detect';

export interface PhotoSize {
  width: number;
  height: number;
}

export interface ScreenTarget {
  deviceId: string;
  markers: MarkerPlacement[];
}

export interface DeviceSolution {
  deviceId: string;
  status: CalibrationStatus;
  markers: number;
  /** Pantalla normalizada → lienzo (píxeles de la foto / ancho de la foto). */
  homography?: Mat3;
  /** Error RMS en píxeles de la foto. */
  error?: number;
  /** Contorno de la pantalla en píxeles de la foto, para dibujar el overlay. */
  quad?: Vec2[];
}

const RANSAC_THRESHOLD_PX = 4;
const DOUBTFUL_ERROR_PX = 3;

/** Lienzo = coordenadas de la foto divididas por su ancho: conserva la relación de aspecto y no depende de la resolución. */
export function photoToCanvas(p: Vec2, photo: PhotoSize): Vec2 {
  return { x: p.x / photo.width, y: p.y / photo.width };
}

export function canvasToPhoto(p: Vec2, photo: PhotoSize): Vec2 {
  return { x: p.x * photo.width, y: p.y * photo.width };
}

export function solveDevice(target: ScreenTarget, detections: DetectedMarker[], photo: PhotoSize): DeviceSolution {
  const byId = new Map(detections.map((d) => [d.id, d]));
  const pairs: PointPair[] = [];
  let found = 0;
  for (const placement of target.markers) {
    const detection = byId.get(placement.id);
    if (!detection) continue;
    found++;
    placement.corners.forEach((from, i) => pairs.push({ from, to: photoToCanvas(detection.corners[i]!, photo) }));
  }
  if (found === 0) return { deviceId: target.deviceId, status: 'missing', markers: 0 };

  const ransac = findHomographyRansac(pairs, { threshold: RANSAC_THRESHOLD_PX / photo.width });
  if (!ransac) return { deviceId: target.deviceId, status: 'missing', markers: found };

  const error = ransac.error * photo.width;
  const quad = screenQuad(ransac.homography).map((p) => canvasToPhoto(p, photo));
  const enough = found >= Math.min(2, target.markers.length);
  const status: CalibrationStatus =
    !isConvexQuad(quad) || error > DOUBTFUL_ERROR_PX ? 'doubtful' : enough ? 'ok' : 'partial';
  return { deviceId: target.deviceId, status, markers: found, homography: ransac.homography, error, quad };
}

export function solveCalibration(targets: ScreenTarget[], detections: DetectedMarker[], photo: PhotoSize): DeviceSolution[] {
  return targets.map((target) => solveDevice(target, detections, photo));
}

const WINDOW_MS = 2500;
const MAX_SAMPLES = 9;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Junta detecciones de varios frames del escaneo en vivo: una pantalla que aparece en un frame
 * y no en el siguiente (reflejo, mano temblando) igual queda, y la mediana reduce el ruido de las esquinas.
 */
export class MarkerAccumulator {
  private samples = new Map<number, { at: number; corners: Vec2[] }[]>();

  add(detections: DetectedMarker[], at: number): void {
    for (const detection of detections) {
      const list = this.samples.get(detection.id) ?? [];
      list.push({ at, corners: detection.corners });
      if (list.length > MAX_SAMPLES) list.shift();
      this.samples.set(detection.id, list);
    }
  }

  snapshot(now: number): DetectedMarker[] {
    const result: DetectedMarker[] = [];
    for (const [id, list] of this.samples) {
      const recent = list.filter((s) => now - s.at <= WINDOW_MS);
      if (recent.length === 0) continue;
      const corners = [0, 1, 2, 3].map((i) => ({
        x: median(recent.map((s) => s.corners[i]!.x)),
        y: median(recent.map((s) => s.corners[i]!.y)),
      }));
      result.push({ id, corners });
    }
    return result;
  }

  clear(): void {
    this.samples.clear();
  }
}
