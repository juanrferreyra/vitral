import * as THREE from 'three';
import { insideQuad, samplePath } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, type Content, type SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent, SoundKind, SoundLoop } from '../audio/cues';
import { colorFor } from '../lib/device';
import type { Layer, Press } from '../render/warpedRenderer';
import { cometsAt } from './comets';
import { seededRandom } from './random';
import { cometNote, droneAt, noteOf } from './riverMusic';
import { canPulse, DRAG_FROM, EFFECTS, HOLD_FROM, MAX_PULSES, originsFor, PULSE_LIFE, pulsesAt, pulseSpeed, RING_SPEED, RING_WIDTH, type EffectKind, type River } from './riverPulses';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const PATH_SAMPLES = 512;
const PARTICLES = 1100;
const TRAIL = 3;
/** Puntos de la estela de cada cometa y cuántos cometas puede haber a la vez en el cielo. */
const COMET_TAIL = 32;
const COMET_SLOTS = 3;
/** Nubes de color del fondo, estrellas por cada escala cuadrada de lienzo (con tope) y motas de polvo que derivan. */
const NEBULAS = 8;
const STARS_PER_SCALE = 16;
const MAX_STARS = 900;
const DUST = 90;
/** Cuánto apretado hace falta para la carga completa (s) y cuánto sigue a la vista un gesto ya soltado, hasta que vuelve de la sala. */
const CHARGE_SECONDS = 2;
const PRESS_LINGER = TAP_LEAD_MS / 1000 + 0.4;
const SOUNDS: Record<EffectKind, SoundKind> = { wave: 'wave', ring: 'bell', shoal: 'shoal', swirl: 'swirl', flash: 'glint', burst: 'burst', current: 'current' };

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

/**
 * Efectos que lanzan los toques: la misma cuenta que pulseGlow y ringGlow. Necesita uClosed declarado antes.
 * uPulses lleva origen, comienzo, tipo (0 si no hay, si no su lugar en EFFECTS más uno) y fuerza; uPulseAt, el punto
 * del lienzo y el sentido.
 */
const PULSES = /* glsl */ `
  uniform vec4 uPulses[${MAX_PULSES}];
  uniform vec3 uPulseAt[${MAX_PULSES}];
  uniform vec3 uPulseColors[${MAX_PULSES}];
  uniform float uPulseSpeed;
  uniform float uPulseWidth;
  uniform float uScale;
  float bell(float front) {
    return exp(-front * front);
  }
  float trailing(float ahead, float front, float tail) {
    return clamp(ahead / uPulseWidth + 1.0, 0.0, 1.0) * (front > 0.0 ? bell(front) : exp(front * tail));
  }
  float alongGlow(vec4 pulse, float direction, float u, float t) {
    float age = t - pulse.y;
    int kind = int(pulse.z + 0.5);
    if (kind == 0 || kind == 2 || age < 0.0 || age >= LIFE) return 0.0;
    float along = uClosed > 0.5 ? fract(u - pulse.x + 0.5) - 0.5 : u - pulse.x;
    float apart = abs(along);
    float fade = 1.0 - age / LIFE;
    float reach = uPulseSpeed * age;
    if (kind == 1) return bell((apart - reach) / uPulseWidth) * fade;
    if (kind == 5) return 1.5 * bell((apart - 3.5 * reach) / (0.5 * uPulseWidth)) * fade;
    if (kind == 3) return trailing(along, (along - 1.6 * reach) / uPulseWidth, 0.6) * fade;
    if (kind == 4) return 0.6 * bell(apart / (1.5 * uPulseWidth)) * fade;
    if (kind == 6) return (1.0 + pulse.w) * bell((apart - reach) / (uPulseWidth * (1.0 + 1.5 * pulse.w))) * fade;
    return trailing(along * direction, (along * direction - (0.8 + 1.6 * pulse.w) * reach) / (2.0 * uPulseWidth), 0.4) * fade;
  }
  float ringGlow(vec4 pulse, vec2 at, vec2 p, float t) {
    float age = t - pulse.y;
    if (int(pulse.z + 0.5) != 2 || age < 0.0 || age >= LIFE) return 0.0;
    return bell((distance(p, at) - ${RING_SPEED.toFixed(2)} * uScale * age) / (${RING_WIDTH.toFixed(2)} * uScale)) * (1.0 - age / LIFE);
  }
  vec4 pulseAt(float u, vec2 p, float t) {
    vec3 color = vec3(0.0);
    float total = 0.0;
    for (int i = 0; i < ${MAX_PULSES}; i++) {
      float glow = alongGlow(uPulses[i], uPulseAt[i].z, u, t) + ringGlow(uPulses[i], uPulseAt[i].xy, p, t);
      color += uPulseColors[i] * glow;
      total += glow;
    }
    return vec4(color, total);
  }
`.replaceAll('LIFE', PULSE_LIFE.toFixed(1));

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
    // El estallido abre el cauce, el cardumen lo hace culebrear y la corriente arrastra río abajo o río arriba.
    float widen = 0.0;
    float wiggle = 0.0;
    float push = 0.0;
    for (int i = 0; i < ${MAX_PULSES}; i++) {
      int kind = int(uPulses[i].z + 0.5);
      if (kind != 3 && kind != 6 && kind != 7) continue;
      float glow = alongGlow(uPulses[i], uPulseAt[i].z, u, uTime);
      if (kind == 6) widen += glow * uPulses[i].w;
      if (kind == 3) wiggle += glow;
      if (kind == 7) push += glow * uPulseAt[i].z;
    }
    float pushed = u + push * uPulseWidth * 1.2;
    vec4 s = pathAt(uClosed > 0.5 ? fract(pushed) : clamp(pushed, 0.0, 1.0));
    float lateral = aLateral * (1.0 + 1.2 * widen) + 0.18 * sin(t * aFreq + aPhase) + 0.35 * min(wiggle, 1.0) * sin(t * 7.0 + aPhase * 3.0);
    vec2 p = s.xy + s.zw * lateral * uWidth;
    // El remolino hace girar lo que tiene cerca: se enrosca y se vuelve a soltar.
    for (int i = 0; i < ${MAX_PULSES}; i++) {
      float age = uTime - uPulses[i].y;
      if (int(uPulses[i].z + 0.5) != 4 || age < 0.0 || age >= ${PULSE_LIFE.toFixed(1)}) continue;
      vec2 away = p - uPulseAt[i].xy;
      float turn = 4.0 * exp(-dot(away, away) / (0.07 * uScale * uScale)) * sin(3.14159265 * age / ${PULSE_LIFE.toFixed(1)});
      p = uPulseAt[i].xy + mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * away;
    }

    vec4 clip = projectionMatrix * modelViewMatrix * vec4(p, 0.0, 1.0);
    // El tamaño se define en el lienzo: se proyecta un desplazamiento chico para saber cuántos píxeles ocupa acá.
    vec4 side = projectionMatrix * modelViewMatrix * vec4(p + vec2(uWidth * 0.09 * aSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    vec4 pulse = pulseAt(u, p, uTime);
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
  varying vec2 vP;
  void main() {
    vU = aU;
    vV = aV;
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const bedFragment = /* glsl */ `
  ${HSV}
  uniform float uTime;
  uniform float uLength;
  uniform float uWidth;
  uniform float uClosed;
  uniform float uHalo;
  ${PULSES}
  varying float vU;
  varying float vV;
  varying vec2 vP;
  void main() {
    float across = 1.0 - abs(vV);
    float along = vU * uLength / uWidth;
    float ripples = 0.5 + 0.5 * sin(along * 2.2 - uTime * 3.0);
    float ends = uClosed > 0.5 ? 1.0 : smoothstep(0.0, 0.05, vU) * (1.0 - smoothstep(0.95, 1.0, vU));
    float hueU = uClosed > 0.5 ? 0.5 - 0.5 * cos(vU * 6.2831853) : vU;
    vec3 color = hsv2rgb(vec3(fract(0.55 + 0.3 * hueU), 0.8, 1.0));
    float intensity = (pow(across, 2.5) * 0.22 + pow(across, 8.0) * ripples * 0.25) * ends;
    vec4 pulse = pulseAt(vU, vP, uTime);
    // El resplandor es una cinta más ancha y mucho más tenue: la luz del río sobre lo que tiene alrededor.
    gl_FragColor = uHalo > 0.5
      ? vec4((color * 0.05 + pulse.xyz * 0.16) * across * across * ends, 1.0)
      : vec4(color * intensity + pulse.xyz * pow(across, 1.5) * 0.6 * ends, 1.0);
  }
`;

const skyVertex = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** El fondo: nubes de color tenues, los anillos y estallidos de los toques, y la luz que se junta bajo el dedo. */
const skyFragment = /* glsl */ `
  uniform float uTime;
  uniform float uClosed;
  uniform vec4 uNebulas[${NEBULAS}];
  uniform vec3 uNebulaColors[${NEBULAS}];
  uniform vec4 uPress;
  uniform vec3 uPressFrom;
  uniform vec3 uPressColor;
  ${PULSES}
  varying vec2 vP;
  void main() {
    vec3 color = vec3(0.0);
    for (int i = 0; i < ${NEBULAS}; i++) {
      vec2 d = (vP - uNebulas[i].xy) / uNebulas[i].z;
      float wisps = 0.62 + 0.38 * sin(d.x * 3.1 + uNebulas[i].w + 0.05 * uTime) * sin(d.y * 2.3 - 1.7 * uNebulas[i].w + 0.04 * uTime);
      color += uNebulaColors[i] * exp(-dot(d, d)) * wisps;
    }
    for (int i = 0; i < ${MAX_PULSES}; i++) {
      vec4 pulse = uPulses[i];
      color += uPulseColors[i] * ringGlow(pulse, uPulseAt[i].xy, vP, uTime) * 0.4;
      float age = uTime - pulse.y;
      if (int(pulse.z + 0.5) != 6 || age < 0.0 || age >= ${PULSE_LIFE.toFixed(1)}) continue;
      float reach = (0.35 + 0.9 * pulse.w) * uScale * (0.4 + age);
      vec2 away = (vP - uPulseAt[i].xy) / reach;
      color += uPulseColors[i] * exp(-dot(away, away)) * exp(-1.6 * age) * (0.5 + pulse.w);
    }
    if (uPress.w > 0.5) {
      // La distancia al trazo del dedo: un punto si no se movió, una estela si se arrastró.
      vec2 drag = uPress.xy - uPressFrom.xy;
      vec2 from = vP - uPressFrom.xy;
      vec2 nearest = from - drag * clamp(dot(from, drag) / max(dot(drag, drag), 1e-9), 0.0, 1.0);
      float charge = uPress.z;
      float radius = (0.05 + 0.22 * charge) * uScale;
      float throb = 1.0 + 0.25 * charge * sin(uTime * 14.0);
      color += uPressColor * exp(-dot(nearest, nearest) / (radius * radius)) * (0.2 + 0.45 * charge) * throb;
      vec2 tip = vP - uPress.xy;
      color += vec3(1.0) * exp(-dot(tip, tip) / (0.0009 * uScale * uScale)) * 0.5;
    }
    gl_FragColor = vec4(color, 1.0);
  }
`;

/** Estrellas y polvo: puntos fijos que titilan, y motas más grandes y apagadas que derivan en círculos lentos. */
const starVertex = /* glsl */ `
  uniform float uTime;
  uniform float uScale;
  uniform vec2 uPixels;
  attribute float aSize;
  attribute float aPhase;
  attribute float aDrift;
  attribute vec3 aTint;
  varying vec3 vColor;
  varying float vSoft;
  void main() {
    float turn = uTime * (0.05 + 0.04 * fract(aPhase)) + aPhase;
    vec2 p = position.xy + aDrift * uScale * vec2(cos(turn), sin(turn * 0.8));
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(p, 0.0, 1.0);
    vec4 side = projectionMatrix * modelViewMatrix * vec4(p + vec2(uScale * aSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    gl_PointSize = clamp(length(pixels) * 2.0, 1.5, 48.0);
    gl_Position = clip;
    float twinkle = aDrift > 0.0 ? 0.5 : 0.6 + 0.4 * sin(uTime * (0.7 + 2.3 * fract(aPhase * 7.0)) + aPhase * 11.0);
    vColor = aTint * twinkle;
    vSoft = aDrift > 0.0 ? 1.0 : 0.0;
  }
`;

const starFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vSoft;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float glow = exp(-dot(d, d) * mix(22.0, 9.0, vSoft));
    gl_FragColor = vec4(vColor * glow * (1.0 - smoothstep(0.2, 0.25, dot(d, d))), 1.0);
  }
`;

/**
 * Río de luz: partículas que fluyen a lo largo del camino que une las pantallas, sobre un cielo de nubes de color y
 * estrellas. Tocar, mantener apretado o arrastrar sobre tu pantalla lanza un efecto distinto cada vez. Todo es función
 * pura del tiempo, la semilla y los toques, así que cada pantalla calcula el mismo río.
 */
export function riverLayer(content: SceneContent): Layer {
  const path = samplePath(content.path.points, content.path.closed, PATH_SAMPLES);
  const width = content.scale * 0.16;
  const closed = content.path.closed ? 1 : 0;
  const screens = content.screens ?? [];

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

  // Sin un dueño por pantalla no se sabe de dónde sale cada efecto: los toques no hacen nada.
  const owners = content.owners?.length === screens.length ? content.owners! : [];
  const river: River = { path, screens, owners, origins: originsFor(path, screens), scale: content.scale };

  // El cielo cubre todas las pantallas con margen: lo que haya más allá no lo ve nadie.
  const around = [...screens.flat(), ...path.points];
  const margin = 2.5 * content.scale;
  const sky = {
    left: Math.min(...around.map((p) => p.x)) - margin,
    right: Math.max(...around.map((p) => p.x)) + margin,
    top: Math.min(...around.map((p) => p.y)) - margin,
    bottom: Math.max(...around.map((p) => p.y)) + margin,
  };
  const scenery = seededRandom(content.seed * 613 + 29);
  const anywhere = () => ({ x: sky.left + scenery() * (sky.right - sky.left), y: sky.top + scenery() * (sky.bottom - sky.top) });
  const centers = screens.map((quad) => ({ x: quad.reduce((sum, p) => sum + p.x, 0) / quad.length, y: quad.reduce((sum, p) => sum + p.y, 0) / quad.length }));
  // Una nube por pantalla, de su color y corrida para un costado del río; las demás, de tonos fríos, donde caigan.
  const nebulas = Array.from({ length: NEBULAS }, (_, i) => {
    const near = i < centers.length;
    const at = near ? { x: centers[i]!.x + (scenery() - 0.5) * content.scale, y: centers[i]!.y + (scenery() - 0.5) * content.scale } : anywhere();
    const color = near && owners.length ? new THREE.Color(colorFor(owners[i]!)) : new THREE.Color().setHSL(0.55 + scenery() * 0.3, 0.7, 0.5);
    return { at, radius: content.scale * (0.6 + scenery() * 0.8), phase: scenery() * 6.28, color: color.multiplyScalar(0.16 + scenery() * 0.12) };
  });

  const uniforms = {
    uPath: { value: pathTexture },
    uClosed: { value: closed },
    uTime: { value: 0 },
    uWidth: { value: width },
    uLength: { value: path.length },
    uScale: { value: content.scale },
    uPixels: { value: new THREE.Vector2(1, 1) },
    uPulses: { value: Array.from({ length: MAX_PULSES }, () => new THREE.Vector4()) },
    uPulseAt: { value: Array.from({ length: MAX_PULSES }, () => new THREE.Vector3()) },
    uPulseColors: { value: Array.from({ length: MAX_PULSES }, () => new THREE.Color()) },
    uPulseSpeed: { value: pulseSpeed(content.scale, path.length) },
    uPulseWidth: { value: (width * 1.2) / path.length },
    uNebulas: { value: nebulas.map(({ at, radius, phase }) => new THREE.Vector4(at.x, at.y, radius, phase)) },
    uNebulaColors: { value: nebulas.map(({ color }) => color) },
    uPress: { value: new THREE.Vector4() },
    uPressFrom: { value: new THREE.Vector3() },
    uPressColor: { value: new THREE.Color('#ffffff') },
  };
  let taps: SceneTap[] = [];
  const placePulses = (time: number) => {
    const pulses = pulsesAt(time, taps, river);
    uniforms.uPulses.value.forEach((slot, i) => {
      const pulse = pulses[i];
      slot.set(pulse?.origin ?? 0, pulse?.start ?? 0, pulse ? EFFECTS.indexOf(pulse.kind) + 1 : 0, pulse?.power ?? 0);
      if (!pulse) return;
      // El remolino gira alrededor del río, no del dedo: lejos del cauce no tendría qué arrastrar.
      const center = (pulse.kind === 'swirl' && pointAt(pulse.origin)) || pulse.at;
      uniforms.uPulseAt.value[i]!.set(center.x, center.y, pulse.direction);
      uniforms.uPulseColors.value[i]!.set(colorFor(pulse.device)).offsetHSL(pulse.hue, 0, 0);
    });
  };

  // Lo que se está por lanzar, solo en la pantalla de quien toca: la luz que se junta bajo el dedo.
  let press: Press | null = null;
  let released = 0;
  /** Cuánto lleva cargado el gesto en curso, de 0 a 1. */
  const chargeAt = (time: number) => (press ? Math.min(1, Math.max(0, (press.hold ?? time - press.since) / CHARGE_SECONDS)) : 0);
  const placePress = (time: number) => {
    // Por reloj de pared: en pausa el tiempo de la escena no avanza y la luz quedaría clavada en la pantalla.
    if (press && press.hold !== undefined && (performance.now() - released > PRESS_LINGER * 1000 || time < press.since)) press = null;
    uniforms.uPress.value.set(press?.to.x ?? 0, press?.to.y ?? 0, chargeAt(time), press ? 1 : 0);
    if (press) uniforms.uPressFrom.value.set(press.from.x, press.from.y, 0);
  };

  const additive = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending };
  const particleMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: particleVertex, fragmentShader: particleFragment, ...additive });

  // El cauce: una cinta a lo largo del camino, con brillo que ondula en la dirección de la corriente.
  // Más ancha que el radio de curvatura del camino, la cinta se pliega sobre sí misma y dibuja abanicos.
  const ribbon = (halfWidth: number) => {
    const strip = content.path.closed ? PATH_SAMPLES + 1 : PATH_SAMPLES;
    const positions = new Float32Array(strip * 2 * 3);
    const alongs = new Float32Array(strip * 2);
    const acrosses = new Float32Array(strip * 2);
    for (let i = 0; i < strip; i++) {
      const j = i % PATH_SAMPLES;
      const p = path.points[j]!;
      const n = path.normals[j]!;
      const u = i / (content.path.closed ? PATH_SAMPLES : PATH_SAMPLES - 1);
      [-1, 1].forEach((side, k) => {
        const index = i * 2 + k;
        positions.set([p.x + n.x * side * halfWidth, p.y + n.y * side * halfWidth, 0], index * 3);
        alongs[index] = u;
        acrosses[index] = side;
      });
    }
    const index: number[] = [];
    for (let i = 0; i < strip - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aU', new THREE.BufferAttribute(alongs, 1));
    geometry.setAttribute('aV', new THREE.BufferAttribute(acrosses, 1));
    geometry.setIndex(index);
    return geometry;
  };
  const bed = ribbon(width * 1.2);
  const halo = ribbon(width * 2.6);
  const bedMaterial = (isHalo: number) =>
    new THREE.ShaderMaterial({ uniforms: { ...uniforms, uHalo: { value: isHalo } }, vertexShader: bedVertex, fragmentShader: bedFragment, side: THREE.DoubleSide, ...additive });
  const bedPaint = bedMaterial(0);
  const haloPaint = bedMaterial(1);

  const skyGeometry = new THREE.BufferGeometry();
  skyGeometry.setAttribute('position', new THREE.Float32BufferAttribute([sky.left, sky.top, 0, sky.right, sky.top, 0, sky.right, sky.bottom, 0, sky.left, sky.bottom, 0], 3));
  skyGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  const skyMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.DoubleSide, ...additive });

  const starCount = Math.min(MAX_STARS, Math.round((STARS_PER_SCALE * (sky.right - sky.left) * (sky.bottom - sky.top)) / (content.scale * content.scale)));
  const lights = starCount + DUST;
  const starPositions = new Float32Array(lights * 3);
  const starSize = new Float32Array(lights);
  const starPhase = new Float32Array(lights);
  const starDrift = new Float32Array(lights);
  const starTint = new Float32Array(lights * 3);
  const tint = new THREE.Color();
  for (let i = 0; i < lights; i++) {
    const dust = i >= starCount;
    const at = anywhere();
    starPositions.set([at.x, at.y, 0], i * 3);
    // Muchas estrellas chicas y unas pocas grandes.
    starSize[i] = dust ? 0.05 + scenery() * 0.07 : 0.006 + scenery() ** 4 * 0.03;
    starPhase[i] = scenery() * 6.28;
    starDrift[i] = dust ? 0.15 + scenery() * 0.3 : 0;
    tint.setHSL(0.5 + scenery() * 0.25, dust ? 0.6 : 0.35 * scenery(), dust ? 0.08 : 0.35 + scenery() * 0.45);
    starTint.set([tint.r, tint.g, tint.b], i * 3);
  }
  const stars = new THREE.BufferGeometry();
  stars.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  stars.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));
  stars.setAttribute('aPhase', new THREE.BufferAttribute(starPhase, 1));
  stars.setAttribute('aDrift', new THREE.BufferAttribute(starDrift, 1));
  stars.setAttribute('aTint', new THREE.BufferAttribute(starTint, 3));
  const starMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: starVertex, fragmentShader: starFragment, ...additive });

  // Cometas: una cabeza brillante con estela que cruza el río de vez en cuando, más rápido que la corriente.
  const cometOptions = { seed: content.seed, closed: content.path.closed, length: path.length, scale: content.scale };
  const cometPoints = COMET_SLOTS * (COMET_TAIL + 1);
  const cometPositions = new Float32Array(cometPoints * 3);
  const cometGlow = new Float32Array(cometPoints);
  const cometSize = new Float32Array(cometPoints);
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
          cometSize[index] = 1.1 * comet.size * (1 - k / (COMET_TAIL + 2)) ** 1.5;
        }
      });
    for (const name of ['position', 'aGlow', 'aSize']) cometGeometry.attributes[name]!.needsUpdate = true;
  };

  const group = new THREE.Group();
  const add = <T extends THREE.Object3D>(object: T) => {
    object.frustumCulled = false;
    object.renderOrder = group.children.length;
    group.add(object);
    return object;
  };
  add(new THREE.Mesh(skyGeometry, skyMaterial));
  add(new THREE.Points(stars, starMaterial));
  add(new THREE.Mesh(halo, haloPaint));
  add(new THREE.Mesh(bed, bedPaint));
  add(new THREE.Points(particles, particleMaterial));
  add(new THREE.Points(cometGeometry, cometMaterial));

  return {
    object: group,
    animated: true,
    background: '#04050b',
    update({ time, pixelWidth, pixelHeight }) {
      uniforms.uTime.value = Math.max(0, time);
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);
      placeComets(time);
      placePulses(Math.max(0, time));
      placePress(time);
    },
    audio: {
      movers: (time) =>
        cometsAt(time, cometOptions).map((comet) => ({ id: comet.id, kind: 'comet', at: pointAt(comet.u), pitch: cometNote(comet.slot, comet.size, content.seed) })),
      // Cada efecto suena donde se tocó, con la nota que le toca en la melodía.
      events: (from, to) =>
        pulsesAt(to, taps, river)
          .filter((pulse) => pulse.start > from)
          .map(({ start, device, at, kind, power }): SoundEvent => ({ kind: SOUNDS[kind], time: start, at, pitch: noteOf(start, device, content.seed) / (power > 0.65 ? 2 : 1) })),
      // El fondo suena en todas las pantallas, afinado con el acorde de ahora y más abierto cuantos más efectos hay; la
      // carga, solo donde está el dedo.
      loops: (time) => {
        const stirred = Math.min(1, pulsesAt(Math.max(0, time), taps, river).length / 4);
        const drones = centers.map((at, i): SoundLoop => ({ id: `drone${i}`, kind: 'drone', at, level: 1, load: stirred, pitch: droneAt(time, content.seed) }));
        if (!press || press.hold !== undefined) return drones;
        const dragged = Math.hypot(press.to.x - press.from.x, press.to.y - press.from.y) / content.scale;
        const held = time - press.since;
        const charging = held >= HOLD_FROM || dragged >= DRAG_FROM;
        // Suena desde el centro de la pantalla que se toca: siguiendo al dedo, se apagaría en los bordes y desafinaría al arrastrar.
        const { from } = press;
        const at = centers.find((_, i) => insideQuad(screens[i]!, from)) ?? press.to;
        return [...drones, { id: 'charge', kind: 'charge', at, level: charging ? 1 : 0, rate: chargeAt(time), load: Math.min(1, dragged) }];
      },
    },
    interaction: {
      setTaps(next) {
        taps = next;
      },
      press(next) {
        if (next && next.hold !== undefined && press?.hold === undefined) released = performance.now();
        press = next;
      },
      hint(device, time) {
        if (!owners.includes(device)) return null;
        uniforms.uPressColor.value.set(colorFor(device));
        const enabled = canPulse(device, Math.max(0, time) + TAP_LEAD_MS / 1000, taps, owners);
        return { text: enabled ? 'Tocá, mantené apretado o arrastrá sobre el río' : 'Esperá un poquito para el próximo…', color: colorFor(device), enabled };
      },
    },
    dispose() {
      for (const geometry of [particles, cometGeometry, bed, halo, skyGeometry, stars]) geometry.dispose();
      for (const material of [particleMaterial, cometMaterial, bedPaint, haloPaint, skyMaterial, starMaterial]) material.dispose();
      pathTexture.dispose();
    },
  };
}
