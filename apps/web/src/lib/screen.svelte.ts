import type { Viewport } from '@vitral/shared/protocol';
import { unlockAudio } from '../audio/synth';
import { requestMotionPermission } from '../motion/sensors';

export function currentViewport(): Viewport {
  return { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 };
}

/** Navegadores Android viejos (Chrome < 71, Samsung Internet, Mi Browser) solo traen la API con prefijo. */
type PrefixedDocument = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean };
type PrefixedElement = HTMLElement & { webkitRequestFullscreen?: () => void };

const root = document.documentElement as PrefixedElement;

export const fullscreenSupported =
  (typeof root.requestFullscreen === 'function' || typeof root.webkitRequestFullscreen === 'function') &&
  (document.fullscreenEnabled ?? (document as PrefixedDocument).webkitFullscreenEnabled) !== false;

function fullscreenActive(): boolean {
  return Boolean(document.fullscreenElement ?? (document as PrefixedDocument).webkitFullscreenElement);
}

/**
 * En iPhone una página no puede pedir pantalla completa: Safari siempre deja sus barras. La única manera es abrirla
 * desde un ícono de la pantalla de inicio, y eso lo tiene que hacer la persona.
 */
const installed = (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
export const needsHomeScreen = /iPhone|iPod/.test(navigator.userAgent) && !installed;

export const screenState = $state({ fullscreen: fullscreenActive() });

const syncFullscreen = () => (screenState.fullscreen = fullscreenActive());
document.addEventListener('fullscreenchange', syncFullscreen);
document.addEventListener('webkitfullscreenchange', syncFullscreen);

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
 * Se pide sin ningún `await` antes: en navegadores viejos el permiso del gesto se pierde después de la primera espera.
 * No se espera el resultado: algunos WebViews ignoran el pedido sin resolver nunca la promesa.
 */
function requestFullscreen(): void {
  if (fullscreenActive()) return;
  try {
    if (root.requestFullscreen) void root.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
    else root.webkitRequestFullscreen?.();
  } catch {
    // Sin pantalla completa disponible.
  }
}

/**
 * Debe llamarse dentro de un toque del usuario: pantalla completa, pantalla siempre encendida, permiso de los sensores
 * de movimiento y sonido. En iPhone no hay pantalla completa para páginas (ver `needsHomeScreen`); funciona igual porque se
 * calibra el viewport visible.
 */
export async function prepareScreen(): Promise<void> {
  requestFullscreen();
  requestMotionPermission();
  unlockAudio();
  await requestWakeLock();
}
