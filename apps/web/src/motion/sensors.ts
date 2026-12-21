import type { MotionSample } from './tracker';

type MotionPermission = { requestPermission?: () => Promise<'granted' | 'denied'> };

/**
 * iPhone pide permiso para los sensores y solo lo acepta dentro de un toque; Android y las compus no preguntan.
 * Se pide sin esperar la respuesta para no gastar el gesto, que también usa la pantalla completa.
 */
export function requestMotionPermission(): void {
  if (motionNeedsPermission()) void (DeviceMotionEvent as unknown as Required<MotionPermission>).requestPermission().catch(() => undefined);
}

export function motionNeedsPermission(): boolean {
  return typeof (globalThis.DeviceMotionEvent as unknown as MotionPermission | undefined)?.requestPermission === 'function';
}

/** Escucha los sensores de movimiento. Devuelve la función para dejar de escuchar. */
export function listenMotion(onSample: (sample: MotionSample) => void): () => void {
  let last: number | null = null;
  const handle = (event: DeviceMotionEvent) => {
    const rate = event.rotationRate;
    const g = event.accelerationIncludingGravity;
    const rotationRate = rate && rate.alpha !== null ? { alpha: rate.alpha, beta: rate.beta ?? 0, gamma: rate.gamma ?? 0 } : null;
    const gravity = g && g.x !== null && g.y !== null && g.z !== null ? { x: g.x, y: g.y, z: g.z } : null;
    // Sin sensores, Chrome igual manda un evento vacío al empezar a escuchar: no cuenta como lectura.
    if (!rotationRate && !gravity) return;
    // `interval` no es confiable entre navegadores (Safari lo daba en segundos): se mide con el timestamp del evento.
    const dt = last === null ? 0 : (event.timeStamp - last) / 1000;
    last = event.timeStamp;
    onSample({ dt, rotationRate, accelerationIncludingGravity: gravity });
  };
  window.addEventListener('devicemotion', handle);
  return () => window.removeEventListener('devicemotion', handle);
}
