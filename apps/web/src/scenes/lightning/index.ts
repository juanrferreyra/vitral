import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, type Content, type SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import { colorFor } from '../../lib/device';
import type { Layer } from '../../render/warpedRenderer';
import { sceneBuilder } from '../draw';
import { BOLT_SEGMENTS, boltGlow, boltShape, buildStorm, MAX_BOLTS, type Bolt } from './storm';

type SceneContent = Extract<Content, { kind: 'scene' }>;

/** Puntos por tramo del rayo como mucho: un rayo largo queda más punteado, pero siempre entra entero. */
const MOST_PER_SEGMENT = 6;
/** Cada rayo se dibuja dos veces: el color y el centro blanco. */
const CAPACITY = MAX_BOLTS * BOLT_SEGMENTS * MOST_PER_SEGMENT * 2;
const FLASHES = MAX_BOLTS;
/** Distancia entre puntos a lo largo del rayo (relativa a la escala). */
const SPACING = 0.01;
/** El trueno llega un poco después del rayo. */
const THUNDER_DELAY = 0.35;
const BOLT_COLOR = '#c4d2ff';

const skyVertex = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const skyFragment = /* glsl */ `
  uniform float uTime;
  uniform float uRain;
  uniform float uScale;
  uniform vec4 uFlashes[${FLASHES}];
  varying vec2 vPos;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float clouds(vec2 p) {
    float sum = 0.0;
    float amplitude = 0.55;
    for (int k = 0; k < 5; k++) {
      sum += amplitude * noise(p);
      p *= 2.03;
      amplitude *= 0.5;
    }
    return sum;
  }

  void main() {
    vec2 p = vPos / uScale;
    float cover = smoothstep(0.35, 0.85, clouds(p * 1.4 + vec2(uTime * 0.03, 0.0)));
    vec3 sky = mix(vec3(0.03, 0.04, 0.07), vec3(0.13, 0.15, 0.22), cover);

    // Lluvia: rayitas inclinadas que caen, una por columna, cada una a su ritmo.
    vec2 r = vec2(p.x + p.y * 0.18, p.y) * vec2(28.0, 3.0);
    float column = floor(r.x);
    // Velocidades enteras: con uRain (el segundo en curso) la gota queda igual que con el reloj entero, sin perder precisión.
    float drop = fract(r.y + uRain * (5.0 + floor(3.0 * hash(vec2(column, 1.0)))) + hash(vec2(column, 2.0)));
    float across = abs(fract(r.x) - 0.5) / max(fwidth(r.x), 1e-4);
    float rain = (1.0 - min(across, 1.0)) * smoothstep(0.0, 0.25, drop) * step(drop, 0.25) * 0.35;

    // Fogonazos: cada rayo ilumina las nubes alrededor de donde cae.
    float light = 0.0;
    for (int i = 0; i < ${FLASHES}; i++) {
      vec4 flash = uFlashes[i];
      light += flash.w * exp(-length(p - flash.xy / uScale) / max(flash.z / uScale, 1e-4));
    }
    vec3 color = sky + vec3(0.55, 0.6, 0.8) * rain + vec3(0.45, 0.5, 0.75) * light * (0.35 + cover);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const pointVertex = /* glsl */ `
  uniform vec2 uPixels;
  uniform float uSize;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aGlow;
  varying vec3 vColor;
  varying float vGlow;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 side = projectionMatrix * modelViewMatrix * vec4(position.xy + vec2(uSize * aSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    gl_PointSize = aGlow > 0.0 ? clamp(length(pixels) * 2.0, 1.0, 96.0) : 0.0;
    gl_Position = clip;
    vColor = aColor;
    vGlow = aGlow;
  }
`;

const pointFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vGlow;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float glow = exp(-dot(d, d) * 12.0);
    float core = exp(-dot(d, d) * 70.0);
    gl_FragColor = vec4((vColor * glow * 0.6 + vec3(core)) * vGlow, 1.0);
  }
`;

const midpoint = (bolt: Bolt): Vec2 => ({ x: (bolt.from.x + bolt.to.x) / 2, y: (bolt.from.y + bolt.to.y) / 2 });

/**
 * Rayo: una tormenta con lluvia y nubes en todas las pantallas, y rayos que saltan entre pantallas vecinas e iluminan
 * el cielo. Los toques lanzan rayos del color de quien tocó desde su pantalla. Todo sale de la semilla y los toques.
 */
export function lightningLayer(content: SceneContent): Layer | null {
  if (!content.screens?.length) return null;
  const owners = content.owners ?? [];
  const storm = buildStorm({ screens: content.screens, seed: content.seed, owners });
  const { root, add, dispose } = sceneBuilder();
  let taps: SceneTap[] = [];

  const all = content.screens.flat();
  const margin = content.scale * 0.2;
  const [x0, x1] = [Math.min(...all.map((p) => p.x)) - margin, Math.max(...all.map((p) => p.x)) + margin];
  const [y0, y1] = [Math.min(...all.map((p) => p.y)) - margin, Math.max(...all.map((p) => p.y)) + margin];
  const flashes = Array.from({ length: FLASHES }, () => new THREE.Vector4(0, 0, 1, 0));
  const skyUniforms = { uTime: { value: 0 }, uRain: { value: 0 }, uScale: { value: content.scale }, uFlashes: { value: flashes } };
  const sheet = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
  sheet.translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
  add(root, new THREE.Mesh(sheet, new THREE.ShaderMaterial({ uniforms: skyUniforms, vertexShader: skyVertex, fragmentShader: skyFragment, depthTest: false, depthWrite: false, side: THREE.DoubleSide })));

  const positions = new Float32Array(CAPACITY * 3);
  const colors = new Float32Array(CAPACITY * 3);
  const sizes = new Float32Array(CAPACITY);
  const glows = new Float32Array(CAPACITY);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aGlow', new THREE.BufferAttribute(glows, 1));
  const pointUniforms = { uPixels: { value: new THREE.Vector2(1, 1) }, uSize: { value: content.scale * 0.018 } };
  const lights = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({ uniforms: pointUniforms, vertexShader: pointVertex, fragmentShader: pointFragment, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  lights.frustumCulled = false;
  add(root, lights);

  const paint = new Map<string, THREE.Color>();
  const colorOf = (css: string) => {
    let found = paint.get(css);
    if (!found) paint.set(css, (found = new THREE.Color(css)));
    return found;
  };
  // La forma de cada rayo no cambia mientras se ve: se arma una vez.
  const shapes = new Map<string, Vec2[][]>();
  const shapeOf = (bolt: Bolt) => {
    const key = `${bolt.start}:${bolt.device}`;
    let found = shapes.get(key);
    if (!found) shapes.set(key, (found = boltShape(bolt)));
    return found;
  };

  let used = 0;
  const step = SPACING * content.scale;
  const drawLine = (points: Vec2[], color: THREE.Color, size: number, glow: number) => {
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, b] = [points[i]!, points[i + 1]!];
      const count = Math.min(MOST_PER_SEGMENT, Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step)));
      for (let k = 0; k < count && used < CAPACITY; k++) {
        positions.set([a.x + ((b.x - a.x) * k) / count, a.y + ((b.y - a.y) * k) / count, 0], used * 3);
        colors.set([color.r, color.g, color.b], used * 3);
        sizes[used] = size;
        glows[used] = glow;
        used++;
      }
    }
  };

  return {
    object: root,
    animated: true,
    background: '#05060b',
    interaction: {
      aims: true,
      setTaps(next) {
        taps = next;
      },
      hint(device, time) {
        if (!owners.includes(device)) return null;
        // El toque hace efecto un poco después: lo que importa es si en ese momento lanzaría un rayo.
        if (!storm.canLaunch(device, Math.max(0, time) + TAP_LEAD_MS / 1000, taps)) return { text: 'Tu rayo se está cargando…', color: colorFor(device), enabled: false };
        return { text: 'Tocá tu pantalla para lanzar un rayo', color: colorFor(device), enabled: true };
      },
    },
    audio: {
      events(from, to) {
        const zaps = storm.boltsBetween(from, to, taps).map((bolt): SoundEvent => ({ kind: 'zap', time: bolt.start, at: bolt.from }));
        const thunders = storm
          .boltsBetween(from - THUNDER_DELAY, to - THUNDER_DELAY, taps)
          .map((bolt): SoundEvent => ({ kind: 'thunder', time: bolt.start + THUNDER_DELAY, at: bolt.to }));
        return [...zaps, ...thunders];
      },
    },
    update({ time, pixelWidth, pixelHeight }) {
      const t = Math.max(0, time);
      skyUniforms.uTime.value = t;
      skyUniforms.uRain.value = t % 1;
      pointUniforms.uPixels.value.set(pixelWidth, pixelHeight);
      used = 0;
      const bolts = time >= 0 ? storm.boltsAt(t, taps) : [];
      flashes.forEach((flash) => flash.set(0, 0, 1, 0));
      bolts.forEach((bolt, i) => {
        const glow = boltGlow(t - bolt.start);
        const tint = colorOf(bolt.device === null ? BOLT_COLOR : colorFor(bolt.device));
        shapeOf(bolt).forEach((line, k) => {
          drawLine(line, tint, k === 0 ? 1.6 : 0.9, glow);
          drawLine(line, colorOf('#ffffff'), k === 0 ? 0.55 : 0.35, glow);
        });
        const center = midpoint(bolt);
        const reach = Math.hypot(bolt.to.x - bolt.from.x, bolt.to.y - bolt.from.y) * 0.6 + content.scale * 0.2;
        flashes[i]?.set(center.x, center.y, reach, glow * 0.9);
      });
      for (const key of shapes.keys()) if (!bolts.some((bolt) => `${bolt.start}:${bolt.device}` === key)) shapes.delete(key);
      geometry.setDrawRange(0, used);
      for (const name of ['position', 'aColor', 'aSize', 'aGlow']) geometry.attributes[name]!.needsUpdate = true;
    },
    dispose,
  };
}
