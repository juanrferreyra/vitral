import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, type Content, type SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import { colorFor } from '../../lib/device';
import type { Layer } from '../../render/warpedRenderer';
import { ColoredShapes, sceneBuilder } from '../draw';
import { seededRandom } from '../random';
import { buildShow, MAX_SHOW_ROCKETS, MAX_TAP_ROCKETS, rocketAt, sparksAt, type Rocket } from './show';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const TRAIL = 3;
const TRAIL_STEP = 0.05;
const ROCKET_TAIL = 10;
const FLASH = 0.18;
const STARS = 260;
/** Chispas de la explosión más grande. */
const MOST_SPARKS = 120;
/** Lugares para puntos de luz: alcanza para todos los cohetes que puede haber a la vez, con su estela y su destello. */
export const CAPACITY = STARS + (MAX_SHOW_ROCKETS + MAX_TAP_ROCKETS) * (MOST_SPARKS * TRAIL + ROCKET_TAIL + 1);

const vertex = /* glsl */ `
  uniform vec2 uPixels;
  uniform float uSize;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aGlow;
  varying vec3 vColor;
  varying float vGlow;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    // El tamaño se define en el lienzo: se proyecta un desplazamiento chico para saber cuántos píxeles ocupa acá.
    vec4 side = projectionMatrix * modelViewMatrix * vec4(position.xy + vec2(uSize * aSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    gl_PointSize = aGlow > 0.0 ? clamp(length(pixels) * 2.0, 1.0, 160.0) : 0.0;
    gl_Position = clip;
    vColor = aColor;
    vGlow = aGlow;
  }
`;

const fragment = /* glsl */ `
  varying vec3 vColor;
  varying float vGlow;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float glow = exp(-dot(d, d) * 14.0);
    float core = exp(-dot(d, d) * 80.0);
    gl_FragColor = vec4((vColor * glow + vec3(core) * 0.8) * vGlow, 1.0);
  }
`;

/**
 * Fuegos artificiales: cohetes que salen del pie de las pantallas y explotan cubriendo varias. El programa sale de la
 * semilla y los toques suman cohetes del color de quien tocó: todas las pantallas dibujan lo mismo.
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

  // Edificios recortados al pie de cada pantalla, para que los cohetes salgan de una ciudad. Todo en una sola malla.
  const city = new ColoredShapes();
  content.screens.forEach((quad) => {
    const xs = quad.map((p) => p.x);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const bottom = Math.max(...quad.map((p) => p.y));
    const height = bottom - Math.min(...quad.map((p) => p.y));
    for (let x = left; x < right; ) {
      const width = (0.04 + random() * 0.07) * (right - left);
      const top = bottom - (0.06 + random() * 0.16) * height;
      const end = Math.min(right, x + width);
      city.quad([{ x, y: top }, { x: end, y: top }, { x: end, y: bottom }, { x, y: bottom }], '#0b0e1c');
      const [wx0, wx1] = [x + width * 0.3, Math.min(end, x + width * 0.45)];
      for (let wy = top + 0.02 * height; wx1 > wx0 && wy < bottom - 0.03 * height; wy += 0.035 * height) {
        if (random() < 0.3) city.quad([{ x: wx0, y: wy }, { x: wx1, y: wy }, { x: wx1, y: wy + 0.012 * height }, { x: wx0, y: wy + 0.012 * height }], '#7d6a45');
      }
      x += width;
    }
  });
  add(root, city.mesh());

  const positions = new Float32Array(CAPACITY * 3);
  const colors = new Float32Array(CAPACITY * 3);
  const sizes = new Float32Array(CAPACITY);
  const glows = new Float32Array(CAPACITY);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aGlow', new THREE.BufferAttribute(glows, 1));
  const uniforms = { uPixels: { value: new THREE.Vector2(1, 1) }, uSize: { value: content.scale * 0.025 } };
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
  const light = (at: Vec2, color: THREE.Color, size: number, glow: number) => {
    if (used >= CAPACITY || glow <= 0) return;
    positions.set([at.x, at.y, 0], used * 3);
    colors.set([color.r, color.g, color.b], used * 3);
    sizes[used] = size;
    glows[used] = glow;
    used++;
  };
  const randomStars = seededRandom(content.seed ^ 0x5bd1e995);
  const starAt = Array.from({ length: STARS }, () => ({ x: minX + randomStars() * (maxX - minX), y: minY + randomStars() * (maxY - minY) }));

  const drawRocket = (rocket: Rocket, t: number) => {
    const tint = colorOf(rocket.device === null ? '#ffd9a0' : colorFor(rocket.device));
    for (let k = 0; k < ROCKET_TAIL; k++) {
      const at = rocketAt(rocket, t - k * 0.025);
      if (at) light(at, k === 0 ? white : tint, k === 0 ? 1.4 : 1 - k / ROCKET_TAIL, k === 0 ? 1 : 0.6 * (1 - k / ROCKET_TAIL));
    }
    const since = t - rocket.launch - rocket.flight;
    if (since < 0) return;
    if (since < FLASH) light(rocket.to, white, 12 * (rocket.burst.radius / content.scale), 0.5 * (1 - since / FLASH));
    const palette = rocket.burst.colors.map(colorOf);
    for (let k = 0; k < TRAIL; k++) {
      for (const spark of sparksAt(rocket.burst, rocket.to, since - k * TRAIL_STEP)) {
        light(spark.at, palette[spark.color]!, (k === 0 ? 1.9 : 1.3) * (1 - k * 0.25), spark.glow * (1 - k * 0.3));
      }
    }
  };

  return {
    object: root,
    animated: true,
    background: '#03040c',
    interaction: {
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
          if (boom > from && boom <= to) found.push({ kind: 'boom', time: boom, at: rocket.to });
        }
        return found;
      },
    },
    update({ time, pixelWidth, pixelHeight }) {
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);
      const t = Math.max(0, time);
      used = 0;
      starAt.forEach((at, i) => light(at, starColor, 0.5, 0.25 + 0.2 * Math.sin(t * 1.7 + starPhase[i]!)));
      if (time >= 0) for (const rocket of show.rocketsAt(t, taps, colorFor)) drawRocket(rocket, t);
      geometry.setDrawRange(0, used);
      for (const name of ['position', 'aColor', 'aSize', 'aGlow']) geometry.attributes[name]!.needsUpdate = true;
    },
    dispose,
  };
}
