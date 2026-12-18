import type { Viewport } from '@vitral/shared/protocol';

export function currentViewport(): Viewport {
  return { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 };
}

let wakeLock: WakeLockSentinel | null = null;

async function requestWakeLock(): Promise<void> {
  try {
    wakeLock = (await navigator.wakeLock?.request('screen')) ?? null;
  } catch {
    wakeLock = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeLock?.released) void requestWakeLock();
});

/**
 * Debe llamarse dentro de un gesto del usuario (el toque de "Estoy listo"): pantalla completa y pantalla siempre
 * encendida. En iPhone no hay pantalla completa para páginas; funciona igual porque se calibra el viewport visible.
 */
export async function prepareScreen(): Promise<void> {
  await requestWakeLock();
  if (!document.fullscreenElement) {
    try {
      await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    } catch {
      // Sin pantalla completa disponible.
    }
  }
}
