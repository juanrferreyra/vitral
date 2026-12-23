import { detectMarkers, type DetectedMarker } from './detect';
import { refineInPhoto } from './refine';

export interface DetectRequest {
  frame: ImageBitmap;
  /** Ancho máximo al que se reduce el frame antes de detectar (velocidad vs. precisión). */
  maxWidth: number;
}

export interface DetectResponse {
  markers: DetectedMarker[];
  width: number;
  height: number;
  ms: number;
  error?: string;
}

let canvas: OffscreenCanvas | null = null;
let full: OffscreenCanvas | null = null;

function detect(frame: ImageBitmap, maxWidth: number): DetectedMarker[] {
  const scale = Math.min(1, maxWidth / frame.width);
  const w = Math.round(frame.width * scale);
  const h = Math.round(frame.height * scale);

  canvas ??= new OffscreenCanvas(w, h);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('OffscreenCanvas 2D no disponible');
  ctx.drawImage(frame, 0, 0, w, h);

  const found = detectMarkers(ctx.getImageData(0, 0, w, h)).map((marker) => ({
    id: marker.id,
    corners: marker.corners.map((c) => ({ x: c.x / scale, y: c.y / scale })),
  }));
  if (found.length === 0) return found;

  // El refinamiento lee el frame a resolución completa: se dibuja una sola vez y de ahí salen los recortes de cada marcador.
  let fullCtx = ctx;
  if (scale < 1) {
    full ??= new OffscreenCanvas(frame.width, frame.height);
    if (full.width !== frame.width || full.height !== frame.height) {
      full.width = frame.width;
      full.height = frame.height;
    }
    const drawn = full.getContext('2d', { willReadFrequently: true });
    if (!drawn) return found;
    drawn.drawImage(frame, 0, 0);
    fullCtx = drawn;
  }
  return refineInPhoto(found, (left, top, width, height) => fullCtx.getImageData(left, top, width, height).data, frame.width, frame.height);
}

/** Siempre responde, aunque la detección falle: el director espera la respuesta para mandar el próximo frame. */
self.onmessage = (event: MessageEvent<DetectRequest>) => {
  const started = performance.now();
  const { frame, maxWidth } = event.data;
  const { width, height } = frame;
  let markers: DetectedMarker[] = [];
  let error: string | undefined;
  try {
    markers = detect(frame, maxWidth);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  } finally {
    frame.close();
  }
  const response: DetectResponse = { markers, width, height, ms: performance.now() - started, error };
  self.postMessage(response);
};
