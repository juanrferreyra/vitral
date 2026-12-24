import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, type Content, type SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import { colorFor } from '../../lib/device';
import type { Layer } from '../../render/warpedRenderer';
import { sceneBuilder } from '../draw';
import { BOLT_POINTS, boltGlow, boltReach, boltShape, branchGlow, buildStorm, LEADER, MAX_BOLTS, MAX_SHEETS, SHEET_LIFE, sheetGlow, type Bolt, type Stroke } from './storm';

type SceneContent = Extract<Content, { kind: 'scene' }>;

/** Vértices para todos los rayos que puede haber a la vez: dos por punto, uno a cada lado del trazo. */
const VERTICES = MAX_BOLTS * BOLT_POINTS * 2;
const FLASHES = MAX_BOLTS + MAX_SHEETS;
/** Medio ancho del resplandor del canal principal (relativo a la escala); el filo blanco ocupa CORE de ese ancho. */
const WIDTH = 0.03;
const CORE = 0.13;
/** El trueno llega un poco después del rayo; el de un relámpago lejano, bastante después. */
const THUNDER_DELAY = 0.35;
const RUMBLE_DELAY = 1.4;
/** Cada cuánto se encadena un tramo de sonido de lluvia (s). */
const RAIN_EVERY = 2;
const RAIN_START = 0.05;
const BOLT_COLOR = '#b9c8ff';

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

  float drops(vec2 p, vec2 grain, float speed, float length) {
    vec2 r = vec2(p.x + p.y * 0.22, p.y) * grain;
    float column = floor(r.x);
    // Velocidades enteras: con uRain (el segundo en curso) la gota queda igual que con el reloj entero, sin perder precisión.
    // El tiempo se resta: el lienzo tiene la y hacia abajo, y sumándolo la gota subiría.
    float drop = fract(r.y - uRain * (speed + floor(3.0 * hash(vec2(column, 1.0)))) + hash(vec2(column, 2.0)));
    // No todas las columnas llevan gota, y cada una está corrida de su columna: si no, se ve una reja.
    float shift = (hash(vec2(column, 3.0)) - 0.5) * 0.7;
    float across = abs(fract(r.x) - 0.5 - shift) / max(fwidth(r.x), 1e-4);
    float lit = step(0.45, hash(vec2(column, 4.0))) * (0.4 + 0.6 * hash(vec2(column, 5.0)));
    return (1.0 - min(across, 1.0)) * smoothstep(0.0, length, drop) * step(drop, length) * lit;
  }

  void main() {
    vec2 p = vPos / uScale;
    float cover = smoothstep(0.35, 0.85, clouds(p * 1.4 + vec2(uTime * 0.03, 0.0)));
    vec3 sky = mix(vec3(0.018, 0.022, 0.04), vec3(0.085, 0.1, 0.155), cover);

    // Lluvia: dos capas de rayitas inclinadas, las de adelante más largas, rápidas y espaciadas que las de atrás.
    float rain = 0.45 * drops(p, vec2(34.0, 3.2), 6.0, 0.2) + 0.25 * drops(p + vec2(3.7, 1.3), vec2(70.0, 6.0), 4.0, 0.3);

    // Fogonazos: cada rayo ilumina las nubes alrededor de donde cae.
    float light = 0.0;
    // Además de iluminar alrededor, cada descarga aclara un poco todo el cielo.
    float glare = 0.0;
    for (int i = 0; i < ${FLASHES}; i++) {
      vec4 flash = uFlashes[i];
      glare += flash.w;
      light += flash.w * exp(-length(p - flash.xy / uScale) / max(flash.z / uScale, 1e-4));
    }
    vec3 color = sky + vec3(0.55, 0.6, 0.8) * rain * (1.0 + 2.0 * min(light + glare, 1.0)) + vec3(0.45, 0.5, 0.75) * (light + 0.1 * glare) * (0.35 + cover);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const boltVertex = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSide;
  attribute float aGlow;
  varying vec3 vColor;
  varying float vSide;
  varying float vGlow;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vColor = aColor;
    vSide = aSide;
    vGlow = aGlow;
  }
`;

const boltFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vSide;
  varying float vGlow;
  void main() {
    float d = abs(vSide);
    // Un filo blanco en el medio y un resplandor de color que se apaga hacia los bordes del trazo.
    float core = 1.0 - smoothstep(${(CORE * 0.4).toFixed(3)}, ${CORE.toFixed(3)}, d);
    float halo = max(0.0, exp(-d * d * 7.0) - exp(-7.0));
    gl_FragColor = vec4((vColor * halo * 0.8 + vec3(1.0) * core * 1.5) * vGlow, 1.0);
  }
`;

/** Un trazo listo para dibujar: por cada punto, dónde está, hacia dónde queda su costado, cuánto lleva andado y cuánto brilla. */
interface Ribbon {
  main: boolean;
  starts: number;
  x: Float32Array;
  y: Float32Array;
  nx: Float32Array;
  ny: Float32Array;
  along: Float32Array;
  fade: Float32Array;
}

/** El canal se afina poco hacia donde cae; las ramas, hasta casi nada, y además se apagan hacia la punta. */
function ribbonOf(stroke: Stroke, width: number): Ribbon {
  const { points } = stroke;
  const count = points.length;
  const main = stroke.weight === 1;
  const ribbon: Ribbon = { main, starts: stroke.starts, x: new Float32Array(count), y: new Float32Array(count), nx: new Float32Array(count), ny: new Float32Array(count), along: new Float32Array(count), fade: new Float32Array(count) };
  let walked = 0;
  const lengths = points.map((point, k) => (k === 0 ? 0 : (walked += Math.hypot(point.x - points[k - 1]!.x, point.y - points[k - 1]!.y))));
  points.forEach((point, k) => {
    // El costado de cada punto es perpendicular al rumbo entre sus dos vecinos: así la tira no se abre en los codos.
    const [before, after] = [points[Math.max(0, k - 1)]!, points[Math.min(count - 1, k + 1)]!];
    const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
    const along = walked > 0 ? lengths[k]! / walked : 0;
    const wide = width * stroke.weight * (main ? 1 - 0.4 * along : 1 - 0.8 * along);
    ribbon.x[k] = point.x;
    ribbon.y[k] = point.y;
    ribbon.nx[k] = (-(after.y - before.y) / length) * wide;
    ribbon.ny[k] = ((after.x - before.x) / length) * wide;
    ribbon.along[k] = along;
    ribbon.fade[k] = main ? 1 : 1 - 0.75 * along;
  });
  return ribbon;
}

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

  const positions = new Float32Array(VERTICES * 3);
  const colors = new Float32Array(VERTICES * 3);
  const sides = new Float32Array(VERTICES);
  const glows = new Float32Array(VERTICES);
  const corners = new Uint16Array(VERTICES * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
  geometry.setAttribute('aGlow', new THREE.BufferAttribute(glows, 1));
  geometry.setIndex(new THREE.BufferAttribute(corners, 1));
  const channels = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({ vertexShader: boltVertex, fragmentShader: boltFragment, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
  );
  channels.frustumCulled = false;
  add(root, channels);

  const paint = new Map<string, THREE.Color>();
  const colorOf = (css: string) => {
    let found = paint.get(css);
    if (!found) paint.set(css, (found = new THREE.Color(css)));
    return found;
  };
  // La forma de cada rayo no cambia mientras se ve: se arma una vez, con el costado de cada punto ya calculado.
  const shapes = new Map<string, Ribbon[]>();
  const keyOf = (bolt: Bolt) => `${bolt.start}:${bolt.device}`;
  const shapeOf = (bolt: Bolt) => {
    let found = shapes.get(keyOf(bolt));
    if (!found) shapes.set(keyOf(bolt), (found = boltShape(bolt).map((stroke) => ribbonOf(stroke, WIDTH * content.scale))));
    return found;
  };

  let [vertices, indices] = [0, 0];
  /** Suma un trazo a la malla: una tira de triángulos con un vértice a cada lado de cada punto. */
  const drawRibbon = (ribbon: Ribbon, color: THREE.Color, glow: number, reach: number) => {
    // Mientras el trazo baja, una rama recién aparece cuando el canal llega a donde nace.
    const shown = ribbon.main ? reach : reach >= 1 ? 1 : Math.max(0, (reach - ribbon.starts) / Math.max(1 - ribbon.starts, 1e-6));
    if (glow <= 0 || shown <= 0) return;
    const count = ribbon.along.length;
    for (let k = 0; k < count && vertices + 2 <= VERTICES; k++) {
      const visible = ribbon.along[k]! <= shown ? glow * ribbon.fade[k]! : 0;
      for (const side of [-1, 1]) {
        positions[vertices * 3] = ribbon.x[k]! + side * ribbon.nx[k]!;
        positions[vertices * 3 + 1] = ribbon.y[k]! + side * ribbon.ny[k]!;
        colors[vertices * 3] = color.r;
        colors[vertices * 3 + 1] = color.g;
        colors[vertices * 3 + 2] = color.b;
        sides[vertices] = side;
        glows[vertices] = visible;
        vertices++;
      }
      if (k > 0) {
        const last = vertices - 4;
        corners.set([last, last + 1, last + 2, last + 1, last + 3, last + 2], indices);
        indices += 6;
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
        if (to <= from) return [];
        // Cada trueno suena distinto: más grave o más agudo según el rayo.
        const pitchOf = (seed: number) => 0.8 + 0.4 * ((seed % 1000) / 1000);
        const zaps = storm.boltsBetween(from - LEADER, to - LEADER, taps).map((bolt): SoundEvent => ({ kind: 'zap', time: bolt.start + LEADER, at: bolt.from }));
        const thunders = storm
          .boltsBetween(from - THUNDER_DELAY, to - THUNDER_DELAY, taps)
          .map((bolt): SoundEvent => ({ kind: 'thunder', time: bolt.start + THUNDER_DELAY, at: bolt.to, pitch: pitchOf(bolt.seed) }));
        const rumbles = storm
          .sheetsBetween(from - RUMBLE_DELAY, to - RUMBLE_DELAY)
          .map((sheet): SoundEvent => ({ kind: 'rumble', time: sheet.start + RUMBLE_DELAY, at: sheet.at, pitch: pitchOf(sheet.seed) }));
        // La lluvia suena en todas las pantallas: un tramo detrás de otro, encadenados.
        const rain: SoundEvent[] = [];
        // El primero sale apenas arranca: los eventos son de (from, to], así que en el cero justo no sonaría.
        for (let k = Math.max(0, Math.ceil((from - RAIN_START) / RAIN_EVERY)); k * RAIN_EVERY + RAIN_START <= to; k++) {
          const time = k * RAIN_EVERY + RAIN_START;
          if (time > from) storm.centers.forEach((at) => rain.push({ kind: 'rain', time, at }));
        }
        return [...zaps, ...thunders, ...rumbles, ...rain];
      },
    },
    update({ time }) {
      const t = Math.max(0, time);
      skyUniforms.uTime.value = t;
      skyUniforms.uRain.value = t % 1;
      [vertices, indices] = [0, 0];
      const bolts = time >= 0 ? storm.boltsAt(t, taps) : [];
      flashes.forEach((flash) => flash.set(0, 0, 1, 0));
      bolts.forEach((bolt, i) => {
        const since = t - bolt.start;
        const [glow, reach] = [boltGlow(since), boltReach(since)];
        const tint = colorOf(bolt.device === null ? BOLT_COLOR : colorFor(bolt.device));
        for (const ribbon of shapeOf(bolt)) drawRibbon(ribbon, tint, ribbon.main ? glow : branchGlow(since), reach);
        const center = midpoint(bolt);
        const spread = Math.hypot(bolt.to.x - bolt.from.x, bolt.to.y - bolt.from.y) * 0.6 + content.scale * 0.2;
        flashes[i]?.set(center.x, center.y, spread, glow * 0.9);
      });
      if (time >= 0) storm.sheetsBetween(t - SHEET_LIFE, t).forEach((sheet, i) => flashes[MAX_BOLTS + i]?.set(sheet.at.x, sheet.at.y, sheet.reach, 0.55 * sheetGlow(sheet, t - sheet.start)));
      if (shapes.size > bolts.length) for (const key of shapes.keys()) if (!bolts.some((bolt) => keyOf(bolt) === key)) shapes.delete(key);
      geometry.setDrawRange(0, indices);
      if (indices > 0) {
        // Solo se sube lo que se usó: el lugar reservado es para el peor momento, que casi nunca llega.
        for (const attribute of [geometry.attributes.position!, geometry.attributes.aColor!, geometry.attributes.aSide!, geometry.attributes.aGlow!, geometry.index!] as THREE.BufferAttribute[]) {
          attribute.clearUpdateRanges();
          attribute.addUpdateRange(0, (attribute === geometry.index ? indices : vertices) * attribute.itemSize);
          attribute.needsUpdate = true;
        }
      }
    },
    dispose,
  };
}
