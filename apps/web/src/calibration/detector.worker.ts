import { detectMarkers, type DetectedMarker } from './detect';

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

  return detectMarkers(ctx.getImageData(0, 0, w, h)).map((marker) => ({
    id: marker.id,
    corners: marker.corners.map((c) => ({ x: c.x / scale, y: c.y / scale })),
  }));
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
