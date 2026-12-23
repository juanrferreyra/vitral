import * as THREE from 'three';
import type { Content } from '@vitral/shared/protocol';
import type { Layer } from '../../render/warpedRenderer';
import { DISC_EDGE, infallAt, placeHole, STREAMS, SWIRL } from './well';

type SceneContent = Extract<Content, { kind: 'scene' }>;

/** Lado de cada cuadro de la malla (relativo a la escala) y hacia dónde se corre (cuadros por segundo). */
const CELL = 0.16;
const FLOW = [0.11, 0.07] as const;
/** Estela de cada pedazo de materia que cae. */
const TRAIL = 6;
/** Cada cuánto se renueva el dibujo del disco (ver el shader). */
const SPIN = 8;

const sheetVertex = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const sheetFragment = /* glsl */ `
  uniform vec2 uCenter;
  uniform float uHorizon;
  uniform float uPull;
  uniform float uSwirl;
  uniform float uCell;
  uniform vec2 uFlow;
  uniform float uTime;
  varying vec2 vPos;

  float gridLine(vec2 g) {
    vec2 f = abs(fract(g - 0.5) - 0.5) / max(fwidth(g), vec2(1e-5));
    return 1.0 - min(min(f.x, f.y), 1.0);
  }

  void main() {
    vec2 d = vPos - uCenter;
    float r = max(length(d), 1e-6);
    float h = uHorizon;
    // La misma cuenta que gridPointAt: el espacio se estira y se retuerce al acercarse.
    float stretched = r - uPull * uPull / r;
    float twist = uSwirl * h / max(r, h);
    vec2 u = d / r;
    vec2 p = vec2(u.x * cos(twist) - u.y * sin(twist), u.x * sin(twist) + u.y * cos(twist)) * stretched;
    vec2 g = p / uCell + uFlow * uTime;

    // Las líneas se apagan donde se aprietan tanto que ya no se distinguen, y brillan más hacia el pozo.
    float crowd = clamp(1.0 - length(fwidth(g)) * 1.5, 0.0, 1.0);
    float well = exp(-r / (6.0 * h));
    float rr = r / h;
    float disc = smoothstep(1.5, 1.9, rr) * (1.0 - smoothstep(3.0, ${DISC_EDGE.toFixed(2)}, rr));
    vec3 lines = mix(vec3(0.16, 0.42, 0.95), vec3(0.75, 0.45, 1.0), well) * gridLine(g) * crowd * (0.45 + 1.2 * well) * (1.0 - 0.6 * disc);
    // Fondo que se oscurece hacia el centro, como un embudo.
    vec3 color = vec3(0.012, 0.02, 0.05) * (1.0 - 0.8 * well) + lines;

    // Disco de acreción: bandas que giran más rápido cuanto más cerca (Kepler), con un lado más brillante (Doppler).
    float angle = atan(d.y, d.x);
    // Cada radio gira a su ritmo, como en un disco de verdad. Para que las bandas no se enrosquen sin fin, se mezclan
    // dos copias que arrancan de cero cada SPIN segundos, desfasadas a la mitad: siempre se ve la más fresca.
    float omega = 2.2 * pow(rr, -1.5);
    float phase = fract(uTime / ${SPIN.toFixed(1)});
    float early = sin(7.0 * (angle - omega * phase * ${SPIN.toFixed(1)}) + 3.0 * sin(rr * 5.0));
    float late = sin(7.0 * (angle - omega * fract(phase + 0.5) * ${SPIN.toFixed(1)}) + 3.0 * sin(rr * 5.0) + 2.0);
    float bands = 0.6 + 0.4 * mix(early, late, abs(2.0 * phase - 1.0));
    // El lado que viene hacia nosotros brilla más, y eso no gira.
    float doppler = 0.65 + 0.35 * sin(angle + 1.2);
    color += vec3(1.0, 0.55, 0.18) * disc * bands * doppler * 1.3;

    // Anillo de fotones justo afuera del horizonte, y el horizonte negro.
    color += vec3(1.0, 0.85, 0.6) * exp(-pow((rr - 1.2) / 0.05, 2.0)) * 1.3;
    color *= smoothstep(1.0, 1.08, rr);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const pointVertex = /* glsl */ `
  uniform vec2 uPixels;
  uniform float uSize;
  attribute float aGlow;
  varying float vGlow;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 side = projectionMatrix * modelViewMatrix * vec4(position.xy + vec2(uSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    gl_PointSize = aGlow > 0.0 ? clamp(length(pixels) * 2.0, 1.0, 48.0) : 0.0;
    gl_Position = clip;
    vGlow = aGlow;
  }
`;

const pointFragment = /* glsl */ `
  varying float vGlow;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float glow = exp(-dot(d, d) * 16.0);
    gl_FragColor = vec4(vec3(1.0, 0.7, 0.35) * glow * vGlow, 1.0);
  }
`;

/**
 * Agujero negro: la malla del espacio-tiempo se corre sin parar y se estira y retuerce al pasar cerca del agujero, que
 * queda quieto en una pantalla, con su disco de acreción y materia que cae en espiral. Todo es función del tiempo.
 */
export function blackHoleLayer(content: SceneContent): Layer | null {
  if (!content.screens?.length) return null;
  const hole = placeHole(content.screens, content.scale);
  const all = content.screens.flat();
  const margin = content.scale * 0.2;
  const [x0, x1] = [Math.min(...all.map((p) => p.x)) - margin, Math.max(...all.map((p) => p.x)) + margin];
  const [y0, y1] = [Math.min(...all.map((p) => p.y)) - margin, Math.max(...all.map((p) => p.y)) + margin];

  const uniforms = {
    uCenter: { value: new THREE.Vector2(hole.center.x, hole.center.y) },
    uHorizon: { value: hole.horizon },
    uPull: { value: hole.pull },
    uSwirl: { value: SWIRL },
    uCell: { value: CELL * content.scale },
    uFlow: { value: new THREE.Vector2(...FLOW) },
    uTime: { value: 0 },
    uPixels: { value: new THREE.Vector2(1, 1) },
    uSize: { value: hole.horizon * 0.12 },
  };
  const sheet = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
  sheet.translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
  const sheetMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: sheetVertex, fragmentShader: sheetFragment, depthTest: false, depthWrite: false, side: THREE.DoubleSide });

  const count = STREAMS * TRAIL;
  const positions = new Float32Array(count * 3);
  const glows = new Float32Array(count);
  const infall = new THREE.BufferGeometry();
  infall.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  infall.setAttribute('aGlow', new THREE.BufferAttribute(glows, 1));
  const infallMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: pointVertex,
    fragmentShader: pointFragment,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const matter = new THREE.Points(infall, infallMaterial);
  matter.frustumCulled = false;

  const root = new THREE.Group();
  const plane = new THREE.Mesh(sheet, sheetMaterial);
  plane.renderOrder = 0;
  matter.renderOrder = 1;
  root.add(plane, matter);

  return {
    object: root,
    animated: true,
    background: '#020308',
    update({ time, pixelWidth, pixelHeight }) {
      const t = Math.max(0, time);
      uniforms.uTime.value = t;
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);
      for (let stream = 0; stream < STREAMS; stream++) {
        for (let k = 0; k < TRAIL; k++) {
          const piece = infallAt(stream, t - k * 0.04);
          const index = stream * TRAIL + k;
          const distance = piece.radius * hole.horizon;
          positions[index * 3] = hole.center.x + Math.cos(piece.angle) * distance;
          positions[index * 3 + 1] = hole.center.y + Math.sin(piece.angle) * distance;
          glows[index] = piece.glow * (1 - k / TRAIL) * 0.9;
        }
      }
      infall.attributes.position!.needsUpdate = true;
      infall.attributes.aGlow!.needsUpdate = true;
    },
    dispose() {
      sheet.dispose();
      sheetMaterial.dispose();
      infall.dispose();
      infallMaterial.dispose();
    },
  };
}
