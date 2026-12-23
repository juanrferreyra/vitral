import * as THREE from 'three';
import type { Content } from '@vitral/shared/protocol';
import { colorFor } from '../../lib/device';
import type { Layer } from '../../render/warpedRenderer';
import { sceneBuilder } from '../draw';
import { messageColumnAt, messageOf, panelsFor, ROWS, WAVE, waveAt, type MessageColumn } from './ticker';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const HEART = '#ff4d6d';
const OFF = new THREE.Color('#2c3150');

const vertex = /* glsl */ `
  uniform vec2 uPixels;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aGlow;
  varying vec3 vColor;
  varying float vGlow;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 side = projectionMatrix * modelViewMatrix * vec4(position.xy + vec2(aSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    gl_PointSize = clamp(length(pixels) * (1.0 + aGlow), 1.0, 96.0);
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
    float r2 = dot(d, d);
    // Un LED prendido tiene el centro casi blanco y un halo de su color; uno apagado es un puntito opaco.
    float led = smoothstep(0.25, 0.16, r2 * (1.0 + vGlow) * (1.0 + vGlow));
    float halo = exp(-r2 * 14.0) * vGlow;
    vec3 color = mix(vColor, vec3(1.0), 0.35 * vGlow) * led + vColor * halo * 0.6;
    gl_FragColor = vec4(color, 1.0);
  }
`;

/**
 * Ola de nombres: un cartel de LEDs que corre por todas las pantallas de derecha a izquierda, con los nombres de la sala
 * cada uno en el color de su pantalla. Las letras suben y bajan con una ola. Todo sale del reloj y de los nombres.
 */
export function namesLayer(content: SceneContent): Layer | null {
  if (!content.screens?.length) return null;
  const panels = panelsFor(content.screens);
  const owners = content.owners ?? [];
  const { root, add, dispose } = sceneBuilder();
  let message: MessageColumn[] = messageOf([]);

  const count = panels.reduce((sum, panel) => sum + panel.columns * ROWS, 0);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const glows = new Float32Array(count);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aGlow', new THREE.BufferAttribute(glows, 1));
  const uniforms = { uPixels: { value: new THREE.Vector2(1, 1) } };
  panels.reduce((start, panel) => {
    sizes.fill(panel.pitch * 0.5, start, start + panel.columns * ROWS);
    return start + panel.columns * ROWS;
  }, 0);
  const leds = new THREE.Points(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
  leds.frustumCulled = false;
  add(root, leds);

  const paint = new Map<number | null, THREE.Color>();
  const colorOf = (owner: number | null) => {
    let found = paint.get(owner);
    if (!found) paint.set(owner, (found = new THREE.Color(owner === null ? HEART : colorFor(owner))));
    return found;
  };

  return {
    object: root,
    animated: true,
    background: '#030409',
    setNames(names) {
      // Solo los de las pantallas de la escena: los que miran o se sumaron después no tienen color en el armado.
      const onScreen = names.filter(({ number }) => owners.includes(number));
      message = messageOf(owners.length ? onScreen : names);
    },
    update({ time, pixelWidth, pixelHeight }) {
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);
      let index = 0;
      for (const panel of panels) {
        for (let column = 0; column < panel.columns; column++) {
          const shown = messageColumnAt(message, panel.offset + column, time);
          const lift = waveAt(panel.offset + column, time) * WAVE;
          const tint = colorOf(shown.owner);
          for (let row = 0; row < ROWS; row++) {
            // La letra ocupa las filas del medio; la columna entera sube y baja con la ola, como una bandera.
            const letterRow = row - 1;
            const lit = letterRow >= 0 && letterRow < ROWS - 2 && (shown.bits >> letterRow) & 1;
            const p = panel.at(column, row - lift);
            positions[index * 3] = p.x;
            positions[index * 3 + 1] = p.y;
            const color = lit ? tint : OFF;
            colors[index * 3] = color.r;
            colors[index * 3 + 1] = color.g;
            colors[index * 3 + 2] = color.b;
            glows[index] = lit ? 1 : 0;
            index++;
          }
        }
      }
      for (const name of ['position', 'aColor', 'aGlow']) geometry.attributes[name]!.needsUpdate = true;
    },
    dispose,
  };
}
