/** Base HTTP del servidor de salas. En desarrollo, Vite hace proxy de /api al Worker local. */
export const ROOMS_URL = (import.meta.env.VITE_ROOMS_URL ?? `${location.origin}/api`).replace(/\/$/, '');

export function roomSocketUrl(code: string): string {
  return `${ROOMS_URL.replace(/^http/, 'ws')}/rooms/${code}/ws`;
}

export function joinUrl(code: string): string {
  return `${location.origin}${import.meta.env.BASE_URL}?r=${code}`;
}
