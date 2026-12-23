import * as THREE from 'three';
import { samplePath } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, type Content, type SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent } from '../audio/cues';
import { colorFor } from '../lib/device';
import type { Layer } from '../render/warpedRenderer';
import { cometsAt } from './comets';
import { seededRandom } from './random';
import { canPulse, MAX_PULSES, originsFor, PULSE_LIFE, pulsesAt, pulseSpeed } from './riverPulses';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const PATH_SAMPLES = 512;
const PARTICLES = 1100;
const TRAIL = 3;
/** Puntos de la estela de cada cometa y cuántos cometas puede haber a la vez en el cielo. */
const COMET_TAIL = 32;
const COMET_SLOTS = 3;

const HSV = /* glsl */ `
  vec3 hsv2rgb(vec3 c) {
    vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
    return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
  }
`;

/** Posición y normal del camino en la fracción `u` (0..1), interpolando entre muestras de la textura. */
const PATH_LOOKUP = /* glsl */ `
  uniform sampler2D uPath;
  uniform float uClosed;
  vec4 pathAt(float u) {
    float n = ${PATH_SAMPLES.toFixed(1)};
    float f = u * (uClosed > 0.5 ? n : n - 1.0);
    float i0 = floor(f);
    float i1 = uClosed > 0.5 ? mod(i0 + 1.0, n) : min(i0 + 1.0, n - 1.0);
    vec4 a = texture2D(uPath, vec2((i0 + 0.5) / n, 0.5));
    vec4 b = texture2D(uPath, vec2((i1 + 0.5) / n, 0.5));
    return mix(a, b, fract(f));
  }
`;

/** Olas de color que lanzan los toques: la misma cuenta que pulseGlow. Necesita uClosed declarado antes. */
const PULSES = /* glsl */ `
  uniform vec4 uPulses[${MAX_PULSES}];
  uniform vec3 uPulseColors[${MAX_PULSES}];
  uniform float uPulseSpeed;
  uniform float uPulseWidth;
  vec4 pulseAt(float u, float t) {
    vec3 color = vec3(0.0);
    float total = 0.0;
    for (int i = 0; i < ${MAX_PULSES}; i++) {
      vec4 pulse = uPulses[i];
      float age = t - pulse.y;
      if (pulse.z < 0.5 || age < 0.0 || age >= ${PULSE_LIFE.toFixed(1)}) continue;
      float apart = uClosed > 0.5 ? abs(fract(u - pulse.x + 0.5) - 0.5) : abs(u - pulse.x);
      float front = (apart - uPulseSpeed * age) / uPulseWidth;
      float glow = exp(-front * front) * (1.0 - age / ${PULSE_LIFE.toFixed(1)});
      color += uPulseColors[i] * glow;
      total += glow;
    }
    return vec4(color, total);
  }
`;

const particleVertex = /* glsl */ `
  ${PATH_LOOKUP}
  ${HSV}
  ${PULSES}
  uniform float uTime;
  uniform float uWidth;
  uniform vec2 uPixels;
  attribute float aOffset;
  attribute float aSpeed;
  attribute float aLateral;
  attribute float aFreq;
  attribute float aPhase;
  attribute float aSize;
  attribute float aHue;
  attribute float aTrail;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float t = uTime - aTrail * 0.045;
    float u = fract(aOffset + aSpeed * t);
    vec4 s = pathAt(u);
    float lateral = aLateral + 0.18 * sin(t * aFreq + aPhase);
    vec2 p = s.xy + s.zw * lateral * uWidth;

    vec4 clip = projectionMatrix * modelViewMatrix * vec4(p, 0.0, 1.0);
    // El tamaño se define en el lienzo: se proyecta un desplazamiento chico para saber cuántos píxeles ocupa acá.
    vec4 side = projectionMatrix * modelViewMatrix * vec4(p + vec2(uWidth * 0.09 * aSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    vec4 pulse = pulseAt(u, uTime);
    float lit = min(pulse.w, 1.0);
    gl_PointSize = clamp(length(pixels) * 2.0 * (1.0 - aTrail * 0.22) * (1.0 + lit), 1.0, 96.0);
    gl_Position = clip;

    float ends = uClosed > 0.5 ? 1.0 : smoothstep(0.0, 0.05, u) * (1.0 - smoothstep(0.95, 1.0, u));
    float hueU = uClosed > 0.5 ? 0.5 - 0.5 * cos(u * 6.2831853) : u;
    vec3 calm = hsv2rgb(vec3(fract(0.52 + 0.3 * hueU + aHue), 0.7, 1.0));
    vColor = mix(calm, pulse.xyz / max(pulse.w, 1e-4), lit);
    vAlpha = ends * 0.75 * (1.0 - aTrail * 0.3) * (1.0 + lit);
  }
`;

const particleFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float glow = exp(-dot(d, d) * 16.0);
    float core = exp(-dot(d, d) * 90.0);
    gl_FragColor = vec4((vColor * glow + core) * vAlpha, 1.0);
  }
`;

const cometVertex = /* glsl */ `
  uniform vec2 uPixels;
  uniform float uWidth;
  attribute float aSize;
  attribute float aGlow;
  varying float vGlow;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 side = projectionMatrix * modelViewMatrix * vec4(position.xy + vec2(uWidth * aSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    gl_PointSize = aGlow > 0.0 ? clamp(length(pixels) * 2.0, 1.0, 128.0) : 0.0;
    gl_Position = clip;
    vGlow = aGlow;
  }
`;

const cometFragment = /* glsl */ `
  varying float vGlow;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float glow = exp(-dot(d, d) * 14.0);
    float core = exp(-dot(d, d) * 70.0);
    gl_FragColor = vec4((vec3(0.55, 0.8, 1.0) * glow + vec3(core)) * vGlow, 1.0);
  }
`;

const bedVertex = /* glsl */ `
  attribute float aU;
  attribute float aV;
  varying float vU;
  varying float vV;
  void main() {
    vU = aU;
    vV = aV;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const bedFragment = /* glsl */ `
  ${HSV}
  uniform float uTime;
  uniform float uLength;
  uniform float uWidth;
  uniform float uClosed;
  ${PULSES}
  varying float vU;
  varying float vV;
  void main() {
    float across = 1.0 - abs(vV);
    float along = vU * uLength / uWidth;
    float ripples = 0.5 + 0.5 * sin(along * 2.2 - uTime * 3.0);
    float ends = uClosed > 0.5 ? 1.0 : smoothstep(0.0, 0.05, vU) * (1.0 - smoothstep(0.95, 1.0, vU));
    float hueU = uClosed > 0.5 ? 0.5 - 0.5 * cos(vU * 6.2831853) : vU;
    vec3 color = hsv2rgb(vec3(fract(0.55 + 0.3 * hueU), 0.8, 1.0));
    float intensity = (pow(across, 2.5) * 0.22 + pow(across, 8.0) * ripples * 0.25) * ends;
    vec4 pulse = pulseAt(vU, uTime);
    gl_FragColor = vec4(color * intensity + pulse.xyz * pow(across, 1.5) * 0.6 * ends, 1.0);
  }
`;

/**
 * Río de luz: partículas que fluyen a lo largo del camino que une las pantallas. Tocar tu pantalla manda una ola de tu
 * color por el río. Todo es función pura del tiempo, la semilla y los toques, así que cada pantalla calcula el mismo río.
 */
export function riverLayer(content: SceneContent): Layer {
  const path = samplePath(content.path.points, content.path.closed, PATH_SAMPLES);
  const width = content.scale * 0.16;
  const closed = content.path.closed ? 1 : 0;

  const pathData = new Float32Array(PATH_SAMPLES * 4);
  path.points.forEach((p, i) => pathData.set([p.x, p.y, path.normals[i]!.x, path.normals[i]!.y], i * 4));
  const pathTexture = new THREE.DataTexture(pathData, PATH_SAMPLES, 1, THREE.RGBAFormat, THREE.FloatType);
  pathTexture.magFilter = THREE.NearestFilter;
  pathTexture.minFilter = THREE.NearestFilter;
  pathTexture.needsUpdate = true;

  const random = seededRandom(content.seed);
  const count = PARTICLES * TRAIL;
  const attributes: Record<string, Float32Array> = Object.fromEntries(
    ['aOffset', 'aSpeed', 'aLateral', 'aFreq', 'aPhase', 'aSize', 'aHue', 'aTrail'].map((name) => [name, new Float32Array(count)]),
  );
  for (let i = 0; i < PARTICLES; i++) {
    // Suma de uniformes ≈ normal: más partículas por el centro del cauce que por los bordes.
    const lateral = (random() + random() + random() - 1.5) / 1.5;
    const speed = (content.scale * (0.5 + random() * 0.9)) / path.length;
    const values = [random(), speed, lateral, 0.6 + random() * 1.8, random() * Math.PI * 2, 0.4 + random() ** 3 * 1.6, random() * 0.12];
    for (let k = 0; k < TRAIL; k++) {
      const index = i * TRAIL + k;
      ['aOffset', 'aSpeed', 'aLateral', 'aFreq', 'aPhase', 'aSize', 'aHue'].forEach((name, j) => (attributes[name]![index] = values[j]!));
      attributes.aTrail![index] = k;
    }
  }
  const particles = new THREE.BufferGeometry();
  particles.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  for (const [name, data] of Object.entries(attributes)) particles.setAttribute(name, new THREE.BufferAttribute(data, 1));

  const uniforms = {
    uPath: { value: pathTexture },
    uClosed: { value: closed },
    uTime: { value: 0 },
    uWidth: { value: width },
    uLength: { value: path.length },
    uPixels: { value: new THREE.Vector2(1, 1) },
    uPulses: { value: Array.from({ length: MAX_PULSES }, () => new THREE.Vector4()) },
    uPulseColors: { value: Array.from({ length: MAX_PULSES }, () => new THREE.Color()) },
    uPulseSpeed: { value: pulseSpeed(content.scale, path.length) },
    uPulseWidth: { value: (width * 1.2) / path.length },
  };
  // Sin un dueño por pantalla no se sabe de dónde sale cada ola: los toques no hacen nada.
  const owners = content.owners?.length === content.screens?.length ? content.owners! : [];
  const origins = originsFor(path, content.screens ?? []);
  let taps: SceneTap[] = [];
  const placePulses = (time: number) => {
    const pulses = pulsesAt(time, taps, owners, origins);
    uniforms.uPulses.value.forEach((slot, i) => {
      const pulse = pulses[i];
      slot.set(pulse?.origin ?? 0, pulse?.start ?? 0, pulse ? 1 : 0, 0);
      if (pulse) uniforms.uPulseColors.value[i]!.set(colorFor(pulse.device));
    });
  };
  const additive = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending };
  const particleMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: particleVertex, fragmentShader: particleFragment, ...additive });

  // El cauce: una cinta a lo largo del camino, con brillo que ondula en la dirección de la corriente.
  // Más ancha que el radio de curvatura del camino, la cinta se pliega sobre sí misma y dibuja abanicos.
  const bedHalfWidth = width * 1.2;
  const strip = content.path.closed ? PATH_SAMPLES + 1 : PATH_SAMPLES;
  const bedPositions = new Float32Array(strip * 2 * 3);
  const bedU = new Float32Array(strip * 2);
  const bedV = new Float32Array(strip * 2);
  for (let i = 0; i < strip; i++) {
    const j = i % PATH_SAMPLES;
    const p = path.points[j]!;
    const n = path.normals[j]!;
    const u = i / (content.path.closed ? PATH_SAMPLES : PATH_SAMPLES - 1);
    [-1, 1].forEach((side, k) => {
      const index = i * 2 + k;
      bedPositions.set([p.x + n.x * side * bedHalfWidth, p.y + n.y * side * bedHalfWidth, 0], index * 3);
      bedU[index] = u;
      bedV[index] = side;
    });
  }
  const bedIndex: number[] = [];
  for (let i = 0; i < strip - 1; i++) bedIndex.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  const bed = new THREE.BufferGeometry();
  bed.setAttribute('position', new THREE.BufferAttribute(bedPositions, 3));
  bed.setAttribute('aU', new THREE.BufferAttribute(bedU, 1));
  bed.setAttribute('aV', new THREE.BufferAttribute(bedV, 1));
  bed.setIndex(bedIndex);
  const bedMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: bedVertex,
    fragmentShader: bedFragment,
    side: THREE.DoubleSide,
    ...additive,
  });

  // Cometas: una cabeza brillante con estela que cruza el río de vez en cuando, más rápido que la corriente.
  const cometOptions = { seed: content.seed, closed: content.path.closed, length: path.length, scale: content.scale };
  const cometPoints = COMET_SLOTS * (COMET_TAIL + 1);
  const cometPositions = new Float32Array(cometPoints * 3);
  const cometGlow = new Float32Array(cometPoints);
  const cometSize = Float32Array.from({ length: cometPoints }, (_, i) => 1.1 * (1 - (i % (COMET_TAIL + 1)) / (COMET_TAIL + 2)) ** 1.5);
  const cometGeometry = new THREE.BufferGeometry();
  cometGeometry.setAttribute('position', new THREE.BufferAttribute(cometPositions, 3));
  cometGeometry.setAttribute('aSize', new THREE.BufferAttribute(cometSize, 1));
  cometGeometry.setAttribute('aGlow', new THREE.BufferAttribute(cometGlow, 1));
  const cometMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: cometVertex, fragmentShader: cometFragment, ...additive });
  const tailStep = (content.scale * 0.03) / path.length;
  /** Punto del camino en la fracción `u`, o null si se sale de las puntas de un camino abierto. */
  const pointAt = (u: number) => {
    if (!content.path.closed && (u < 0 || u > 1)) return null;
    const f = (content.path.closed ? u - Math.floor(u) : u) * (content.path.closed ? PATH_SAMPLES : PATH_SAMPLES - 1);
    const i0 = Math.floor(f);
    const a = path.points[i0 % PATH_SAMPLES]!;
    const b = path.points[content.path.closed ? (i0 + 1) % PATH_SAMPLES : Math.min(i0 + 1, PATH_SAMPLES - 1)]!;
    return { x: a.x + (b.x - a.x) * (f - i0), y: a.y + (b.y - a.y) * (f - i0) };
  };
  /** En un camino abierto aparecen y se apagan en las puntas, como el río. */
  const endsFade = (u: number) => (content.path.closed ? 1 : Math.min(1, u / 0.05, (1 - u) / 0.05));
  const placeComets = (time: number) => {
    cometGlow.fill(0);
    cometsAt(time, cometOptions)
      .slice(-COMET_SLOTS)
      .forEach((comet, slot) => {
        for (let k = 0; k <= COMET_TAIL; k++) {
          const u = comet.u - k * tailStep;
          const p = pointAt(u);
          if (!p) continue;
          const index = slot * (COMET_TAIL + 1) + k;
          cometPositions.set([p.x, p.y, 0], index * 3);
          cometGlow[index] = endsFade(u) * (1 - k / (COMET_TAIL + 1)) ** 1.3;
        }
      });
    cometGeometry.attributes.position!.needsUpdate = true;
    cometGeometry.attributes.aGlow!.needsUpdate = true;
  };

  const group = new THREE.Group();
  group.add(new THREE.Mesh(bed, bedMaterial));
  group.add(new THREE.Points(particles, particleMaterial));
  const comets = new THREE.Points(cometGeometry, cometMaterial);
  comets.frustumCulled = false;
  group.add(comets);

  return {
    object: group,
    animated: true,
    background: '#04050b',
    update({ time, pixelWidth, pixelHeight }) {
      uniforms.uTime.value = Math.max(0, time);
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);
      placeComets(time);
      placePulses(Math.max(0, time));
    },
    audio: {
      movers: (time) => cometsAt(time, cometOptions).map((comet) => ({ id: comet.id, kind: 'comet', at: pointAt(comet.u) })),
      // Cada ola suena en la pantalla de quien tocó: su centro siempre está adentro.
      events: (from, to) =>
        pulsesAt(to, taps, owners, origins)
          .filter((pulse) => pulse.start > from)
          .map(({ start, device }): SoundEvent => {
            const quad = content.screens![owners.indexOf(device)]!;
            return { kind: 'wave', time: start, at: { x: quad.reduce((sum, p) => sum + p.x, 0) / 4, y: quad.reduce((sum, p) => sum + p.y, 0) / 4 } };
          }),
    },
    interaction: {
      setTaps(next) {
        taps = next;
      },
      hint(device, time) {
        if (!owners.includes(device)) return null;
        const enabled = canPulse(device, Math.max(0, time) + TAP_LEAD_MS / 1000, taps, owners);
        return { text: enabled ? 'Tocá tu pantalla para mandar una ola de color' : 'Esperá un poquito para la próxima ola…', color: colorFor(device), enabled };
      },
    },
    dispose() {
      particles.dispose();
      cometGeometry.dispose();
      cometMaterial.dispose();
      bed.dispose();
      particleMaterial.dispose();
      bedMaterial.dispose();
      pathTexture.dispose();
    },
  };
}
