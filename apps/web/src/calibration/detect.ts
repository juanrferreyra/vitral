import type { Vec2 } from '@vitral/shared/geometry';
import { DICTIONARY } from './pattern';
import { AR, type ArucoImage } from './vendor/js-aruco2/aruco.js';

export interface DetectedMarker {
  id: number;
  /** Esquinas TL, TR, BR, BL del marcador (las mismas que dibujó la pantalla), en píxeles de la foto. */
  corners: Vec2[];
}

/**
 * js-aruco2 acepta por defecto cualquier código a distancia < 12 bits (la distancia mínima del diccionario),
 * lo que produce marcadores fantasma. Con 3 se corrigen errores de lectura sin inventar ids.
 */
const MAX_HAMMING_DISTANCE = 3;

let detector: InstanceType<typeof AR.Detector> | undefined;

export function detectMarkers(image: ArucoImage): DetectedMarker[] {
  detector ??= new AR.Detector({ dictionaryName: DICTIONARY, maxHammingDistance: MAX_HAMMING_DISTANCE });
  return detector.detect(image).map((marker) => ({
    id: marker.id,
    // js-aruco2 da índices de píxel; acá las coordenadas son de borde de píxel (el (0, 0) es la esquina del primero).
    corners: marker.corners.map(({ x, y }) => ({ x: x + 0.5, y: y + 0.5 })),
  }));
}
