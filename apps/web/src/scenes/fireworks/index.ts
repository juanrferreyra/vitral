import * as THREE from 'three';
import { TAP_LEAD_MS, type Content, type SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import { colorFor } from '../../lib/device';
import type { Layer } from '../../render/warpedRenderer';
import { ColoredShapes, sceneBuilder } from '../draw';
import { seededRandom } from '../random';
import { buildShow, burstMotion, CRACKLES_AT, MAX_SHOW_ROCKETS, MAX_TAP_ROCKETS, MOST_BURST_LIGHTS, rocketAt, starLight, starsOf, trailOf, type Rocket, type Star } from './show';

type SceneContent = Extract<Content, { kind: 'scene' }>;

/** Puntos de la estela del cohete mientras sube, y cada cuánto (s). */
const ROCKET_TAIL = 12;
const TAIL_STEP = 0.03;
/** Fogonazo al explotar (s) y cuánto tarda en llegar el estruendo: la luz viaja más rápido que el sonido. */
const FLASH = 0.22;
const BOOM_DELAY = 0.25;
const STARS = 260;
/** Radio de un punto de luz de tamaño 1, relativo a la escala: chispas finas, no globos. */
const LIGHT = 0.0065;
/**
 * Lugares para puntos de luz: alcanza para todos los cohetes que puede haber a la vez, con sus estelas, su fogonazo y
 * el resplandor que dejan en el humo.
 */
export const CAPACITY = STARS + (MAX_SHOW_ROCKETS + MAX_TAP_ROCKETS) * (MOST_BURST_LIGHTS + ROCKET_TAIL + 2);

const SKY = '#03040c';
/** Resplandor de la ciudad contra el cielo: hasta qué altura de la pantalla sube. */
const HAZE = 0.3;
const HAZE_COLOR = '#151225';
/**
 * Filas de la ciudad, la de atrás primero: ancho y alto de cada construcción (relativos a la pantalla), cuántas tienen
 * techo a dos aguas, el alto de una ventana y cuántas están prendidas.
 */
const ROWS = [
  { color: '#0c0e20', width: [0.02, 0.045], height: [0.035, 0.115], roofs: 0, window: 0.0045, lit: 0.22 },
  { color: '#06070f', width: [0.025, 0.06], height: [0.018, 0.05], roofs: 0.45, window: 0.005, lit: 0.3 },
] as const;
/** Hasta qué altura de la pantalla llega lo más alto de la ciudad. */
const CITY = 0.14;
const WINDOWS = ['#ffd98a', '#c9a25a', '#8c7440', '#9db4d8'];

const vertex = /* glsl */ `
  uniform vec2 uPixels;
  uniform float uSize;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aGlow;
  attribute float aSoft;
  varying vec3 vColor;
  varying float vGlow;
  varying float vSoft;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    // El tamaño se define en el lienzo: se proyecta un desplazamiento chico para saber cuántos píxeles ocupa acá.
    vec4 side = projectionMatrix * modelViewMatrix * vec4(position.xy + vec2(uSize * aSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    // El punto se dibuja tres veces más ancho que su radio: lo de afuera es el halo.
    gl_PointSize = aGlow > 0.0 ? clamp(length(pixels) * 6.0, 2.0, 256.0) : 0.0;
    gl_Position = clip;
    vColor = aColor;
    vGlow = aGlow;
    vSoft = aSoft;
  }
`;

const fragment = /* glsl */ `
  varying vec3 vColor;
  varying float vGlow;
  varying float vSoft;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r2 = dot(d, d);
    // Una chispa: un centro casi blanco y un halo de su color. Un resplandor: solo una mancha suave.
    float halo = exp(-r2 * 22.0) * 0.8;
    float core = exp(-r2 * 190.0);
    vec3 spark = vColor * halo + mix(vColor, vec3(1.0), 0.6) * core * 2.2;
    vec3 soft = vColor * exp(-r2 * 11.0) * (1.0 - smoothstep(0.2, 0.25, r2));
    gl_FragColor = vec4(mix(spark, soft, vSoft) * vGlow, 1.0);
  }
`;

/**
 * Fuegos artificiales sobre una ciudad de noche: cohetes que salen de entre los techos y explotan en el cielo, cada uno
 * a su manera. El programa sale de la semilla y los toques suman cohetes del color de quien tocó, que explotan donde
 * se tocó: todas las pantallas dibujan lo mismo.
 */
export function fireworksLayer(content: SceneContent): Layer | null {
  if (!content.screens?.length) return null;
  const owners = content.owners ?? [];
  const show = buildShow({ screens: content.screens, scale: content.scale, seed: content.seed, owners });
  const { root, add, dispose } = sceneBuilder();
  const random = seededRandom(content.seed);
  let taps: SceneTap[] = [];

  // Estrellas fijas en todo el cielo que cubren las pantallas; titilan con el brillo.
  const all = content.screens.flat();
  const [minX, maxX] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))];
  const [minY, maxY] = [Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))];
  const starPhase = Array.from({ length: STARS }, () => random() * Math.PI * 2);

  // Al pie de cada pantalla, el resplandor de la ciudad y dos filas de casas y edificios chicos: de ahí salen los cohetes.
  const city = new ColoredShapes();
  const box = (x0: number, y0: number, x1: number, y1: number, color: string) => city.quad([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], color);
  content.screens.forEach((quad) => {
    const xs = quad.map((p) => p.x);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const bottom = Math.max(...quad.map((p) => p.y));
    const height = bottom - Math.min(...quad.map((p) => p.y));
    const wide = right - left;
    const glowTop = bottom - HAZE * height;
    city.triangle({ x: left, y: glowTop }, { x: right, y: glowTop }, { x: right, y: bottom }, SKY, SKY, HAZE_COLOR);
    city.triangle({ x: left, y: glowTop }, { x: right, y: bottom }, { x: left, y: bottom }, SKY, HAZE_COLOR, HAZE_COLOR);
    for (const row of ROWS) {
      for (let x = left; x < right; ) {
        const width = (row.width[0] + random() * (row.width[1] - row.width[0])) * wide;
        const top = bottom - (row.height[0] + random() * random() * (row.height[1] - row.height[0])) * height;
        const end = Math.min(right, x + width);
        box(x, top, end, bottom, row.color);
        const extra = random();
        // Algunas casas tienen techo a dos aguas; algunos edificios, una antena o un tanque.
        if (extra < row.roofs) city.triangle({ x, y: top }, { x: end, y: top }, { x: (x + end) / 2, y: top - 0.35 * (end - x) }, row.color);
        else if (extra < row.roofs + 0.12) box(x + width * 0.45, top - 0.018 * height, x + width * 0.45 + 0.0012 * wide, top, row.color);
        else if (extra < row.roofs + 0.2) box(x + width * 0.2, top - 0.006 * height, Math.min(end, x + width * 0.55), top, row.color);
        const pane = row.window * height;
        for (let wy = top + pane; wy < bottom - 1.5 * pane; wy += 2.2 * pane) {
          for (let wx = x + 0.6 * pane; wx + 0.6 * pane < end - 0.4 * pane; wx += 1.5 * pane) {
            const lit = random();
            if (lit < row.lit) box(wx, wy, wx + 0.6 * pane, wy + pane, WINDOWS[Math.floor((lit / row.lit) * WINDOWS.length)]!);
          }
        }
        x += width;
      }
    }
  });
  add(root, city.mesh());

  const positions = new Float32Array(CAPACITY * 3);
  const colors = new Float32Array(CAPACITY * 3);
  const sizes = new Float32Array(CAPACITY);
  const glows = new Float32Array(CAPACITY);
  const softs = new Float32Array(CAPACITY);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aGlow', new THREE.BufferAttribute(glows, 1));
  geometry.setAttribute('aSoft', new THREE.BufferAttribute(softs, 1));
  const uniforms = { uPixels: { value: new THREE.Vector2(1, 1) }, uSize: { value: content.scale * LIGHT } };
  const lights = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  lights.frustumCulled = false;
  add(root, lights);

  const paint = new Map<string, THREE.Color>();
  const colorOf = (css: string) => {
    let found = paint.get(css);
    if (!found) paint.set(css, (found = new THREE.Color(css)));
    return found;
  };
  const white = colorOf('#ffffff');
  const starColor = colorOf('#c9d6ff');

  let used = 0;
  const light = (x: number, y: number, color: THREE.Color, size: number, glow: number, soft = 0) => {
    if (used >= CAPACITY || glow <= 0) return;
    positions[used * 3] = x;
    positions[used * 3 + 1] = y;
    colors[used * 3] = color.r;
    colors[used * 3 + 1] = color.g;
    colors[used * 3 + 2] = color.b;
    sizes[used] = size;
    glows[used] = glow;
    softs[used] = soft;
    used++;
  };
  const randomStars = seededRandom(content.seed ^ 0x5bd1e995);
  // Las estrellas van en el cielo: las que caerían sobre la ciudad de alguna pantalla no se ponen.
  const overCity = (at: { x: number; y: number }) =>
    content.screens.some((quad) => {
      const [xs, ys] = [quad.map((p) => p.x), quad.map((p) => p.y)];
      const bottom = Math.max(...ys);
      return at.x >= Math.min(...xs) && at.x <= Math.max(...xs) && at.y <= bottom && at.y > bottom - CITY * (bottom - Math.min(...ys));
    });
  const starAt = Array.from({ length: STARS }, () => ({ x: minX + randomStars() * (maxX - minX), y: minY + randomStars() * (maxY - minY) })).filter((at) => !overCity(at));

  // Las chispas de cada explosión no cambian mientras se ve: se arman una vez.
  const keyOf = (rocket: Rocket) => `${rocket.launch}:${rocket.device}:${rocket.burst.seed}`;
  const bursts = new Map<string, { stars: Star[]; palette: THREE.Color[] }>();
  const burstOf = (rocket: Rocket) => {
    let found = bursts.get(keyOf(rocket));
    if (!found) bursts.set(keyOf(rocket), (found = { stars: starsOf(rocket.burst), palette: rocket.burst.colors.map(colorOf) }));
    return found;
  };
  const opens = new Float32Array(64);
  const falls = new Float32Array(64);
  const gold = colorOf('#ffcf8a');

  const drawRocket = (rocket: Rocket, t: number) => {
    const { burst, to } = rocket;
    const since = t - rocket.launch - rocket.flight;
    if (since < 0) {
      // Subiendo casi no se ve: una punta tenue y la cola de chispas que deja; las que caen con cola suben con más.
      const tint = rocket.device === null ? gold : colorOf(colorFor(rocket.device));
      const bright = burst.kind === 'palm' || burst.kind === 'willow' ? 1.6 : 1;
      for (let k = 0; k < ROCKET_TAIL; k++) {
        const at = rocketAt(rocket, t - k * TAIL_STEP);
        if (at) light(at.x, at.y, k === 0 ? white : tint, k === 0 ? 0.9 : 0.75 * (1 - k / ROCKET_TAIL), (k === 0 ? 0.6 : 0.45 * (1 - k / ROCKET_TAIL) ** 2) * bright);
      }
      return;
    }
    const { stars, palette } = burstOf(rocket);
    const reach = burst.radius / (content.scale * LIGHT);
    // Los dos resplandores son chicos a propósito: un punto no puede pasar de 256 píxeles, y en una pantalla densa se cortaría.
    if (since < FLASH) light(to.x, to.y, white, 0.16 * reach, 0.7 * (1 - since / FLASH), 1);
    // El humo queda iluminado por las chispas mientras duran.
    light(to.x, to.y + burstMotion(burst, since).fall, palette[0]!, 0.2 * reach, 0.22 * (1 - since / burst.life) ** 2, 1);
    const trail = trailOf(burst);
    let points = 0;
    for (; points < trail.points && since - points * trail.step >= 0; points++) {
      const motion = burstMotion(burst, since - points * trail.step);
      opens[points] = motion.open * burst.radius;
      falls[points] = motion.fall;
    }
    for (const star of stars) {
      const head = starLight(burst, star, since);
      if (head.glow <= 0) continue;
      const tint = palette[head.color]!;
      for (let k = 0; k < points; k++) {
        const fade = 1 - k / trail.points;
        light(to.x + star.reach.x * opens[k]!, to.y + star.reach.y * opens[k]! + falls[k]!, tint, trail.size * (0.45 + 0.55 * fade), head.glow * (k === 0 ? 1 : 0.7 * fade * fade));
      }
    }
  };

  return {
    object: root,
    animated: true,
    background: SKY,
    interaction: {
      aims: true,
      setTaps(next) {
        taps = next;
      },
      hint(device, time) {
        if (!owners.includes(device)) return null;
        // El toque hace efecto un poco después: lo que importa es si en ese momento lanzaría un cohete.
        if (!show.canLaunch(device, Math.max(0, time) + TAP_LEAD_MS / 1000, taps)) return { text: 'Tu cohete está cargando…', color: colorFor(device), enabled: false };
        return { text: 'Tocá tu pantalla para lanzar un cohete', color: colorFor(device), enabled: true };
      },
    },
    audio: {
      events(from, to) {
        if (to <= from) return [];
        const found: SoundEvent[] = [];
        // Un cohete vive más que cualquier tramo: los que salen o explotan en (from, to] siguen vivos en `to`.
        for (const rocket of show.rocketsAt(to, taps, colorFor)) {
          const boom = rocket.launch + rocket.flight;
          if (rocket.launch > from && rocket.launch <= to) found.push({ kind: 'launch', time: rocket.launch, at: rocket.from });
          // Las más grandes suenan más grave.
          const pitch = 1.25 - 0.9 * (rocket.burst.radius / content.scale);
          if (boom > from && boom <= to) found.push({ kind: 'boom', time: boom + BOOM_DELAY, at: rocket.to, pitch });
          const crackles = boom + rocket.burst.life * CRACKLES_AT;
          if (rocket.burst.kind === 'crackle' && crackles > from && crackles <= to) found.push({ kind: 'crackle', time: crackles + BOOM_DELAY, at: rocket.to });
        }
        return found;
      },
    },
    update({ time, pixelWidth, pixelHeight }) {
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);
      const t = Math.max(0, time);
      used = 0;
      starAt.forEach((at, i) => light(at.x, at.y, starColor, 0.55 + (0.35 * ((i * 7) % 5)) / 4, 0.14 + 0.12 * Math.sin(t * 1.7 + starPhase[i]!)));
      const rockets = time >= 0 ? show.rocketsAt(t, taps, colorFor) : [];
      for (const rocket of rockets) drawRocket(rocket, t);
      if (bursts.size > rockets.length) for (const key of bursts.keys()) if (!rockets.some((rocket) => keyOf(rocket) === key)) bursts.delete(key);
      geometry.setDrawRange(0, used);
      // Solo se sube lo que se usó: el lugar reservado es para el peor momento, que casi nunca llega.
      for (const name of ['position', 'aColor', 'aSize', 'aGlow', 'aSoft']) {
        const attribute = geometry.attributes[name] as THREE.BufferAttribute;
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, used * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    },
    dispose,
  };
}
