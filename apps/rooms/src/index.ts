import { isRoomCode, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@vitral/shared/protocol';
import { Room } from './room';

export { Room };

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ROOM_CODE_LENGTH));
  return [...bytes].map((b) => ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]).join('');
}

function isAllowedOrigin(origin: string | null, env: Env): boolean {
  const allowed = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());
  if (allowed.includes('*')) return true;
  return origin !== null && allowed.includes(origin);
}

function corsHeaders(origin: string | null): HeadersInit {
  return {
    'Access-Control-Allow-Origin': origin ?? '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

function roomStub(env: Env, code: string) {
  return env.ROOMS.get(env.ROOMS.idFromName(code));
}

async function createRoom(env: Env): Promise<string | null> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomCode();
    const response = await roomStub(env, code).fetch(`https://room/${code}/init`, { method: 'POST' });
    if (response.ok) return code;
  }
  return null;
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    // En desarrollo, Vite hace proxy de /api/* hacia acá.
    const path = url.pathname.replace(/^\/api(?=\/)/, '');

    if (path === '/health') return new Response('ok');
    if (!isAllowedOrigin(origin, env)) return new Response('Origen no permitido', { status: 403 });

    if (path === '/rooms') {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
      if (request.method !== 'POST') return new Response('Método no permitido', { status: 405 });
      const code = await createRoom(env);
      if (!code) return new Response('No se pudo crear el grupo', { status: 503, headers: corsHeaders(origin) });
      return Response.json({ code }, { headers: corsHeaders(origin) });
    }

    const match = path.match(/^\/rooms\/([A-Z0-9]+)\/ws$/);
    if (match && isRoomCode(match[1]!)) {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Se esperaba un WebSocket', { status: 426 });
      return roomStub(env, match[1]!).fetch(request);
    }

    return new Response('No encontrado', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
