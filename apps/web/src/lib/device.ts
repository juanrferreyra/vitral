const DEVICE_KEY = 'vitral:device-id';
const SECRET_KEY = 'vitral:device-secret';
const NAME_KEY = 'vitral:name';

function randomHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function stored(key: string, bytes: number): string {
  let value = sessionStorage.getItem(key);
  if (!value) {
    value = randomHex(bytes);
    sessionStorage.setItem(key, value);
  }
  return value;
}

/** Identidad pública del dispositivo dentro de la pestaña: sobrevive a recargas y reconexiones, no a cerrar la pestaña. */
export function deviceId(): string {
  return stored(DEVICE_KEY, 12);
}

/** Secreto que acompaña al deviceId: el id viaja a todos en el estado de la sala, el secreto solo al servidor. */
export function deviceSecret(): string {
  return stored(SECRET_KEY, 24);
}

function guessDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android' : 'Tablet';
  return 'Compu';
}

export function deviceName(): string {
  return localStorage.getItem(NAME_KEY) || guessDeviceName();
}

export function saveDeviceName(name: string): void {
  localStorage.setItem(NAME_KEY, name.trim());
}

const PALETTE = [
  '#ff5d73', '#ffc93c', '#36c5f0', '#7c5cff', '#2eb67d', '#ff8a3d',
  '#e45cff', '#00d1b2', '#f7f052', '#5c8dff', '#ff4fa3', '#9be564',
];

export function colorFor(number: number): string {
  return PALETTE[number % PALETTE.length]!;
}
