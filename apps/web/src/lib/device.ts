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

/** Apodos para que nadie tenga que escribir su nombre: el aparato con un adjetivo, que concuerda con él. */
const HIS = ['Deforme', 'Presumido', 'Dormilón', 'Chismoso', 'Atolondrado', 'Rezongón', 'Despeinado', 'Distraído', 'Mimoso', 'Cabezón', 'Pachorriento', 'Bailarín', 'Trasnochado', 'Exagerado'];
const HERS = ['Desubicada', 'Presumida', 'Dormilona', 'Chismosa', 'Atolondrada', 'Rezongona', 'Despeinada', 'Distraída', 'Mimosa', 'Cabezona', 'Pachorrienta', 'Bailarina', 'Trasnochada', 'Exagerada'];
const FEMININE = new Set(['Compu', 'Tablet']);

/** Un apodo para un aparato (`random` entre 0 y 1 elige cuál). */
export function funnyName(device: string, random: number): string {
  const nicknames = FEMININE.has(device) ? HERS : HIS;
  return `${device} ${nicknames[Math.min(nicknames.length - 1, Math.floor(random * nicknames.length))]}`;
}

/** Otro apodo para este aparato, distinto de `current`. */
export function anotherName(current: string): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const name = funnyName(guessDeviceName(), Math.random());
    if (name !== current) return name;
  }
  return current;
}

/** El nombre de este aparato: el que se eligió, o un apodo que queda guardado para que no cambie en cada visita. */
export function deviceName(): string {
  if (!current) {
    current = read(sessionStorage) || read(localStorage) || funnyName(guessDeviceName(), Math.random());
    saveDeviceName(current);
  }
  return current;
}

// El de la pestaña manda: otra ventana de la misma compu es otra pantalla, y no tiene que cambiarle el nombre a esta.
let current = '';

function read(storage: Storage): string {
  try {
    return storage.getItem(NAME_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

/** Guarda el nombre para esta pestaña y para la próxima visita. Si el navegador no deja guardar, vale mientras dure la página. */
export function saveDeviceName(name: string): void {
  current = name.trim();
  for (const storage of [sessionStorage, localStorage]) {
    try {
      storage.setItem(NAME_KEY, current);
    } catch {
      continue;
    }
  }
}

const PALETTE = [
  '#ff5d73', '#ffc93c', '#36c5f0', '#7c5cff', '#2eb67d', '#ff8a3d',
  '#e45cff', '#00d1b2', '#f7f052', '#5c8dff', '#ff4fa3', '#9be564',
];

export function colorFor(number: number): string {
  return PALETTE[number % PALETTE.length]!;
}
