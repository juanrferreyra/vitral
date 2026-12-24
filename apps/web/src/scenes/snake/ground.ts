import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import { seededRandom } from '../random';

/** Lo que hay en el suelo, en el orden en que se pinta: lo de después tapa a lo de antes. */
const KINDS = ['patch', 'stone', 'grass', 'flower'] as const;
export type GroundKind = (typeof KINDS)[number];

export interface GroundItem {
  kind: GroundKind;
  at: Vec2;
  /** Medio lado del cuadrado en que se dibuja, en unidades del lienzo. */
  size: number;
  /** Giro, en radianes: el pasto y las flores van siempre derechos. */
  turn: number;
  /** De 0 a 1: decide el tono y la forma de cada uno. */
  tone: number;
}

/** Cuántos de cada cosa por pantalla, y entre qué tamaños (relativos a la escala). */
const PER_SCREEN: Record<GroundKind, { count: number; smallest: number; largest: number }> = {
  patch: { count: 16, smallest: 0.1, largest: 0.3 },
  stone: { count: 6, smallest: 0.018, largest: 0.045 },
  grass: { count: 11, smallest: 0.045, largest: 0.08 },
  flower: { count: 3, smallest: 0.016, largest: 0.024 },
};
/** Cuánto se pasa del borde de cada pantalla, para que el suelo no se corte justo en el marco. */
const OVERHANG = 0.04;

/**
 * Suelo de la serpiente: manchas de tierra y musgo, piedras, matas de pasto y alguna flor, repartidas en cada pantalla.
 * Sale solo de la semilla y de las pantallas, así todas dibujan el mismo suelo.
 */
export function groundItems(screens: Vec2[][], seed: number, scale: number): GroundItem[] {
  const random = seededRandom((Math.imul(seed ^ 0x3c6ef372, 0x9e3779b1) + 0x7f4a7c15) >>> 0);
  return KINDS.flatMap((kind) =>
    screens.flatMap((quad) =>
      Array.from({ length: PER_SCREEN[kind].count }, (): GroundItem => {
        const [u, v] = [random() * (1 + 2 * OVERHANG) - OVERHANG, random() * (1 + 2 * OVERHANG) - OVERHANG];
        const top = { x: quad[0]!.x + (quad[1]!.x - quad[0]!.x) * u, y: quad[0]!.y + (quad[1]!.y - quad[0]!.y) * u };
        const bottom = { x: quad[3]!.x + (quad[2]!.x - quad[3]!.x) * u, y: quad[3]!.y + (quad[2]!.y - quad[3]!.y) * u };
        const { smallest, largest } = PER_SCREEN[kind];
        return {
          kind,
          at: { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v },
          size: (smallest + (largest - smallest) * random()) * scale,
          turn: kind === 'grass' || kind === 'flower' ? 0 : random() * Math.PI * 2,
          tone: random(),
        };
      }),
    ),
  );
}

const vertex = /* glsl */ `
  attribute vec2 aCorner;
  attribute float aKind;
  attribute float aTone;
  varying vec2 vCorner;
  varying float vKind;
  varying float vTone;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vCorner = aCorner;
    vKind = aKind;
    vTone = aTone;
  }
`;

const fragment = /* glsl */ `
  uniform float uTime;
  varying vec2 vCorner;
  varying float vKind;
  varying float vTone;
  float inside(float edge, float soft, float x) {
    return 1.0 - smoothstep(edge - soft, edge, x);
  }
  void main() {
    vec2 p = vCorner;
    float r = length(p);
    vec3 color;
    float alpha;
    if (vKind < 0.5) {
      // Mancha: tierra más oscura, más clara o con musgo.
      color = vTone < 0.4 ? vec3(0.085, 0.06, 0.035) : vTone < 0.75 ? vec3(0.25, 0.185, 0.1) : vec3(0.12, 0.19, 0.085);
      alpha = 0.5 * inside(1.0, 0.8, r);
    } else if (vKind < 1.5) {
      // Piedra: un óvalo con luz de arriba a la izquierda y su sombra corrida.
      vec2 q = p * vec2(1.0, 1.2 + 0.5 * vTone);
      float body = inside(0.8, 0.06, length(q));
      float shadow = inside(0.95, 0.25, length(q - vec2(0.12, 0.16)));
      float light = 0.7 + 0.5 * inside(0.9, 0.9, length(q + vec2(0.25, 0.3)));
      vec3 grey = mix(vec3(0.36, 0.34, 0.31), vec3(0.5, 0.47, 0.42), vTone) * light;
      color = mix(vec3(0.04, 0.03, 0.02), grey, body);
      alpha = max(body, shadow * 0.45);
    } else if (vKind < 2.5) {
      // Mata de pasto: cinco hojas que salen del mismo pie y se mecen apenas.
      float up = (1.0 - p.y) * 0.5;
      float sway = 0.1 * sin(uTime * 1.3 + vTone * 6.2832);
      alpha = 0.0;
      for (int i = 0; i < 5; i++) {
        float lean = (float(i) - 2.0) * 0.2 + (fract(vTone * 7.0 + float(i) * 0.37) - 0.5) * 0.16;
        float tall = 0.6 + 0.4 * fract(vTone * 13.0 + float(i) * 0.61);
        float middle = lean * up + (lean * 0.7 + sway) * up * up;
        float wide = 0.085 * max(0.0, 1.0 - up / tall) + 0.004;
        alpha = max(alpha, up < tall ? inside(wide, wide * 0.5, abs(p.x - middle)) : 0.0);
      }
      color = mix(vec3(0.13, 0.27, 0.085), vec3(0.25, 0.44, 0.14), up) * (0.85 + 0.3 * vTone);
    } else {
      // Flor: cinco pétalos y el centro.
      float petals = 0.6 + 0.3 * cos(5.0 * atan(p.y, p.x));
      vec3 tint = vTone < 0.5 ? vec3(0.9, 0.87, 0.8) : vec3(0.92, 0.75, 0.28);
      color = mix(tint, vec3(0.8, 0.5, 0.1), inside(0.26, 0.06, r));
      alpha = inside(petals, 0.12, r);
    }
    gl_FragColor = vec4(color, alpha);
  }
`;

/** Un cuadrado por cosa, en una sola malla: se pintan en el orden de la lista. `uTime` mueve el pasto. */
export function groundMesh(items: GroundItem[]): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  const positions: number[] = [];
  const corner: number[] = [];
  const kinds: number[] = [];
  const tones: number[] = [];
  const index: number[] = [];
  items.forEach((item, k) => {
    const [cos, sin] = [Math.cos(item.turn), Math.sin(item.turn)];
    for (const [x, y] of corners) {
      positions.push(item.at.x + (x * cos - y * sin) * item.size, item.at.y + (x * sin + y * cos) * item.size, 0);
      corner.push(x, y);
      kinds.push(KINDS.indexOf(item.kind));
      tones.push(item.tone);
    }
    index.push(4 * k, 4 * k + 1, 4 * k + 2, 4 * k, 4 * k + 2, 4 * k + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 2));
  geometry.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  geometry.setAttribute('aTone', new THREE.Float32BufferAttribute(tones, 1));
  geometry.setIndex(index);
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
