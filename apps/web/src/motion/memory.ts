import type { MotionState } from './tracker';

const STORAGE_KEY = 'vitral:motion';

/**
 * Lo que giró la pantalla con una calibración, guardado en la propia pantalla: la sala no lo escribe en disco y lo
 * pierde si se duerme, así que al recargar la página se retoma de acá.
 */
export function rememberMotion(calibration: string, state: Pick<MotionState, 'angle' | 'moved'>): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ calibration, angle: state.angle, moved: state.moved }));
}

export function rememberedMotion(calibration: string): Pick<MotionState, 'angle' | 'moved'> | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    return saved?.calibration === calibration && Number.isFinite(saved.angle) ? { angle: saved.angle, moved: !!saved.moved } : undefined;
  } catch {
    return undefined;
  }
}

/** Al volver a mostrar el patrón viene una calibración nueva: lo anterior ya no sirve aunque la homografía coincida. */
export function forgetMotion(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}
