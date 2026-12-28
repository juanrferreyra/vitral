import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, type Content, type SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import { colorFor } from '../../lib/device';
import type { Layer, Press } from '../../render/warpedRenderer';
import { sceneBuilder } from '../draw';
import { groundItems, groundMesh } from './ground';
import { buildRoute, GOLD, HOLD_FOR_MUSHROOM, LONGEST, MUSHROOM, PENDING, SHED } from './route';

type SceneContent = Extract<Content, { kind: 'scene' }>;

/** Paso con que se recorre hacia atrás el camino de la cabeza, y separación entre escamas (relativa a la escala). */
const STEP = 0.02;
const BEAD = 0.016;
/** Radios de la cabeza y de la punta de la cola, y de las frutas (relativos a la escala). */
const HEAD = 0.05;
const TAIL = 0.014;
const FRUIT = 0.04;
/** Lo más largo que puede ser el cuerpo, en escamas: dos veces, por la piel que deja al mudar. Más las frutas con sus detalles, dos ojos con su pupila y la lengua. */
const MOST_BEADS = Math.ceil(LONGEST / BEAD) + 2;
const TREAT_DOTS = 6;
const CAPACITY = 2 * MOST_BEADS + (PENDING + 4) * TREAT_DOTS + 2 * 2 + 3;
/** Cuánto le dura el brillo de una fruta dorada y el sacudón de un hongo (s). */
const SHINE = 2.5;
const SHUDDER = 0.9;
/** Cuánto se sigue viendo lo que se puso después de soltar, hasta que llega de la sala (ms de reloj: en pausa también se va). */
const PREVIEW = 900;
const POP = 0.3;
/** Por debajo de esto ya no se la dibuja: hundida del todo, los puntos quedarían de un píxel. */
const GONE = 0.05;

const vertex = /* glsl */ `
  uniform vec2 uPixels;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aShade;
  varying vec3 vColor;
  varying float vShade;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 side = projectionMatrix * modelViewMatrix * vec4(position.xy + vec2(aSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    gl_PointSize = aSize > 0.0 ? clamp(length(pixels) * 2.0, 1.0, 256.0) : 0.0;
    gl_Position = clip;
    vColor = aColor;
    vShade = aShade;
  }
`;

const fragment = /* glsl */ `
  varying vec3 vColor;
  varying float vShade;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d) * 2.0;
    if (r > 1.0) discard;
    // Esfera con luz de arriba a la izquierda; los puntos planos (ojos, lengua) no se sombrean.
    float light = 1.0 - 0.55 * smoothstep(0.2, 1.0, r) + 0.35 * exp(-dot(d + vec2(0.18, -0.18), d + vec2(0.18, -0.18)) * 40.0);
    vec3 color = vColor * mix(1.0, light, vShade);
    gl_FragColor = vec4(color, smoothstep(1.0, 0.85, r));
  }
`;

const lerpColor = (a: THREE.Color, b: THREE.Color, k: number, into: THREE.Color) => into.copy(a).lerp(b, k);

/**
 * Serpiente: recorre las pantallas comiendo frutas y crece con cada una; donde no hay pantalla se la deja de ver, como
 * si se sumergiera. Tocar tu pantalla le pone una fruta ahí, y dobla para ir a buscarla; manteniendo apretado se le
 * pone un hongo, que la achica. Cuando no da más de larga, muda la piel. Todo sale de la semilla, el reloj y los toques.
 */
export function snakeLayer(content: SceneContent): Layer | null {
  if (!content.screens?.length) return null;
  const owners = content.owners ?? [];
  const scale = content.scale;
  const route = buildRoute({ screens: content.screens, seed: content.seed, owners, scale }, content.path.closed);
  const { root, add, dispose } = sceneBuilder();
  let taps: SceneTap[] = [];
  let press: Press | null = null;
  let released = 0;
  const ground = add(root, groundMesh(groundItems(content.screens, content.seed, scale)));

  const positions = new Float32Array(CAPACITY * 3);
  const colors = new Float32Array(CAPACITY * 3);
  const sizes = new Float32Array(CAPACITY);
  const shades = new Float32Array(CAPACITY);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aShade', new THREE.BufferAttribute(shades, 1));
  const uniforms = { uPixels: { value: new THREE.Vector2(1, 1) } };
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment, transparent: true, depthTest: false, depthWrite: false }));
  points.frustumCulled = false;
  add(root, points);

  const tone = (hex: string) => new THREE.Color(hex);
  const palette = {
    white: tone('#ffffff'),
    pupil: tone('#10140f'),
    tongue: tone('#e8344e'),
    leaf: tone('#43a047'),
    apple: tone('#e53935'),
    orange: tone('#fb8c00'),
    grape: tone('#8e44ad'),
    banana: tone('#fdd835'),
    rind: tone('#2e7d32'),
    melon: tone('#ef5350'),
    berry: tone('#3f6fd8'),
    gold: tone('#ffd54a'),
    cap: tone('#d32f2f'),
    stem: tone('#f3e6c8'),
    shed: tone('#cfc8b4'),
    sick: tone('#9c6ad6'),
  };
  /** Con cada muda cambia de piel: panza, raya y cabeza. */
  const skins = [
    ['#9be15d', '#2f8f3a', '#58c04a'],
    ['#ffcf6b', '#d9722b', '#f0a13c'],
    ['#7fd6e8', '#2a7fb5', '#49a9d6'],
    ['#f4a3c0', '#b8407a', '#e0669a'],
  ].map((skin) => skin.map(tone) as [THREE.Color, THREE.Color, THREE.Color]);
  const scratch = new THREE.Color();
  const tinted = new THREE.Color();

  let used = 0;
  const dot = (at: Vec2, radius: number, color: THREE.Color, shade = 1) => {
    if (used >= CAPACITY || radius <= 0) return;
    positions[used * 3] = at.x;
    positions[used * 3 + 1] = at.y;
    colors[used * 3] = color.r;
    colors[used * 3 + 1] = color.g;
    colors[used * 3 + 2] = color.b;
    sizes[used] = radius;
    shades[used] = shade;
    used++;
  };

  /** Una fruta, la dorada o un hongo: discos de colores, que es todo lo que sabe dibujar esta capa. */
  const treat = (at: Vec2, radius: number, kind: number, time: number) => {
    const around = (dx: number, dy: number) => ({ x: at.x + dx * radius, y: at.y + dy * radius });
    if (kind === MUSHROOM) {
      dot(around(0, 0.55), radius * 0.5, palette.stem);
      dot(around(0, -0.15), radius, palette.cap);
      for (const [dx, dy] of [[-0.4, -0.3], [0.35, -0.45], [0.05, 0.15]] as const) dot(around(dx, dy), radius * 0.2, palette.white, 0);
    } else if (kind === GOLD) {
      const pulse = 1 + 0.12 * Math.sin(time * 7);
      dot(at, radius * 1.15 * pulse, palette.gold);
      dot(around(-0.3, -0.35), radius * 0.28, palette.white, 0);
      dot(around(0.45, 0.3), radius * 0.14, palette.white, 0);
    } else if (kind === 0) {
      dot(at, radius, palette.apple);
      dot(around(0.45, -0.95), radius * 0.4, palette.leaf);
    } else if (kind === 1) {
      dot(at, radius, palette.orange);
      dot(around(0, -0.9), radius * 0.22, palette.leaf);
    } else if (kind === 2) {
      for (const [dx, dy] of [[-0.5, -0.35], [0.5, -0.35], [0, -0.1], [-0.25, 0.4], [0.25, 0.4]] as const) dot(around(dx, dy), radius * 0.5, palette.grape);
      dot(around(0.1, -0.95), radius * 0.25, palette.leaf);
    } else if (kind === 3) {
      for (const [dx, dy] of [[-0.8, -0.35], [-0.4, 0.15], [0.1, 0.35], [0.6, 0.2], [0.95, -0.2]] as const) dot(around(dx, dy), radius * 0.42, palette.banana);
    } else if (kind === 4) {
      dot(at, radius * 1.1, palette.rind);
      dot(at, radius * 0.8, palette.melon);
      for (const [dx, dy] of [[-0.3, -0.1], [0.25, 0.2], [0.1, -0.35]] as const) dot(around(dx, dy), radius * 0.1, palette.pupil, 0);
    } else {
      dot(at, radius * 0.9, palette.berry);
      dot(around(0, -0.55), radius * 0.3, palette.pupil, 0);
    }
  };

  /** Escamas a distancias iguales sobre el recorrido de la cabeza, de la cola a la cabeza para que la cabeza quede arriba. */
  const beadsOf = (trail: { at: Vec2; time: number }[], length: number) => {
    const beads: { at: Vec2; time: number; s: number }[] = [];
    const spacing = BEAD * scale;
    let s = 0;
    let next = 0;
    for (let i = 1; i < trail.length && next <= length; i++) {
      const [a, b] = [trail[i - 1]!, trail[i]!];
      const piece = Math.hypot(b.at.x - a.at.x, b.at.y - a.at.y);
      while (next <= Math.min(length, s + piece)) {
        const k = piece > 0 ? (next - s) / piece : 0;
        beads.push({ at: { x: a.at.x + (b.at.x - a.at.x) * k, y: a.at.y + (b.at.y - a.at.y) * k }, time: a.time + (b.time - a.time) * k, s: next });
        next += spacing;
      }
      s += piece;
    }
    return beads.reverse();
  };

  return {
    object: root,
    animated: true,
    background: '#1d160d',
    interaction: {
      aims: true,
      setTaps(next) {
        taps = next;
      },
      press(next) {
        if (next?.hold !== undefined && press?.hold === undefined) released = performance.now();
        press = next;
      },
      hint(device, time) {
        if (!owners.includes(device)) return null;
        // El toque hace efecto un poco después: lo que importa es si en ese momento pondría una fruta.
        if (!route.canPlace(device, Math.max(0, time) + TAP_LEAD_MS / 1000, taps)) return { text: 'Ahora no puede con otra fruta…', color: colorFor(device), enabled: false };
        return { text: 'Tocá para ponerle una fruta; mantené apretado para un hongo', color: colorFor(device), enabled: true };
      },
    },
    audio: {
      events(from, to) {
        const bites = route.eatenBetween(from, to, taps).map((fruit): SoundEvent => ({ kind: fruit.kind === MUSHROOM ? 'bump' : fruit.kind === GOLD ? 'coin' : 'chomp', time: fruit.eatenAt, at: fruit.at }));
        const molt = route.lastMolt(to, taps);
        return molt !== null && molt > from && molt <= to ? [...bites, { kind: 'wave', time: molt, at: route.head(molt, taps) }] : bites;
      },
    },
    update({ time, pixelWidth, pixelHeight }) {
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);
      ground.material.uniforms.uTime!.value = time;
      const t = Math.max(0, time);
      used = 0;
      // Al hundirse y al volver a salir se achica todo junto, frutas incluidas: las del turno que cierra ya no cuentan.
      const presence = route.presenceAt(t, taps);
      const shown = presence < GONE ? 0 : presence * presence * (3 - 2 * presence);

      for (const fruit of route.fruitsAt(t, taps)) {
        const age = (t - fruit.since) / POP;
        const pop = age >= 1 ? 1 : Math.max(0, Math.sin(age * Math.PI * 0.75) / Math.sin(Math.PI * 0.75));
        treat(fruit.at, FRUIT * scale * pop * shown, fruit.kind, t);
      }
      // Lo que se está por poner: crece mientras se mantiene apretado y, pasado el umbral, ya es un hongo.
      if (press) {
        const held = press.hold ?? t - press.since;
        if (held >= 0 && (press.hold === undefined || performance.now() - released < PREVIEW)) {
          const mushroom = held >= HOLD_FOR_MUSHROOM;
          const growing = mushroom ? 1 : 0.35 + 0.65 * (held / HOLD_FOR_MUSHROOM);
          if (mushroom) treat(press.from, FRUIT * scale * shown, MUSHROOM, t);
          else dot(press.from, FRUIT * scale * growing * shown * 0.8, palette.white, 0);
        }
      }

      // La piel que dejó al mudar: el cuerpo como estaba en ese momento, pálido, que se va afinando hasta desaparecer.
      const molted = route.lastMolt(t, taps);
      if (molted !== null) {
        const left = 1 - (t - molted) / SHED;
        const skin = beadsOf(route.bodyAt(molted, taps, STEP), route.lengthAt(molted, taps) * scale);
        const end = Math.max(skin[0]?.s ?? 0, 1e-9);
        for (const bead of skin) dot(bead.at, (TAIL + (HEAD * 0.85 - TAIL) * Math.sqrt(1 - bead.s / end)) * scale * shown * left, palette.shed, 0.5);
      }

      const recent = route.eatenBetween(t - SHINE, t, taps);
      const shine = Math.max(0, ...recent.filter((fruit) => fruit.kind === GOLD).map((fruit) => 1 - (t - fruit.eatenAt) / SHINE));
      const shudder = Math.max(0, ...recent.filter((fruit) => fruit.kind === MUSHROOM).map((fruit) => 1 - (t - fruit.eatenAt) / SHUDDER));
      const [belly, stripeColor, headColor] = skins[route.moltsAt(t, taps) % skins.length]!;
      const length = route.lengthAt(t, taps) * scale * shown;
      const beads = beadsOf(route.bodyAt(t, taps, STEP), length);
      // La cola se afina hasta la última escama que haya: recién salida todavía no tiene el cuerpo entero.
      const reach = Math.max(beads[0]?.s ?? 0, 1e-9);
      beads.forEach((bead, i) => {
        const along = bead.s / reach;
        // Con un hongo se le hincha y deshincha el cuerpo de a tramos, como un escalofrío.
        const shiver = 1 + 0.35 * shudder * Math.sin(bead.s / scale * 40 - t * 30);
        const radius = (TAIL + (HEAD * 0.85 - TAIL) * Math.sqrt(1 - along)) * scale * shown * shiver;
        // Las rayas siguen al cuerpo: dependen de cuándo pasó la cabeza por ahí, no de dónde está la escama ahora.
        const stripe = 0.5 + 0.5 * Math.sin(bead.time * 9);
        const isHead = i === beads.length - 1;
        const base = isHead ? headColor : lerpColor(belly, stripeColor, stripe, scratch);
        // El brillo de la dorada le corre por el cuerpo; el hongo la pone violeta un momento.
        const glint = shine * (0.35 + 0.35 * Math.sin(bead.s / scale * 25 - t * 12));
        tinted.copy(base).lerp(palette.gold, Math.max(0, glint)).lerp(palette.sick, 0.6 * shudder);
        dot(bead.at, isHead ? HEAD * scale * shown : radius, tinted);
      });

      // Ojos y lengua, mirando hacia donde va.
      const head = beads.at(-1);
      const neck = beads.at(-4) ?? beads.at(0);
      if (head && neck && head !== neck) {
        const [dx, dy] = [head.at.x - neck.at.x, head.at.y - neck.at.y];
        const norm = Math.hypot(dx, dy) || 1;
        const [fx, fy] = [dx / norm, dy / norm];
        const r = HEAD * scale * shown;
        const flick = (t % 1.6) / 1.6;
        if (flick < 0.18) {
          const out = Math.sin((flick / 0.18) * Math.PI);
          for (let k = 1; k <= 3; k++) dot({ x: head.at.x + fx * r * (1 + 0.35 * k * out), y: head.at.y + fy * r * (1 + 0.35 * k * out) }, r * 0.12, palette.tongue, 0);
        }
        for (const side of [-1, 1]) {
          const eye = { x: head.at.x + fx * r * 0.35 - fy * r * 0.5 * side, y: head.at.y + fy * r * 0.35 + fx * r * 0.5 * side };
          dot(eye, r * 0.34, palette.white, 0);
          dot({ x: eye.x + fx * r * 0.12, y: eye.y + fy * r * 0.12 }, r * 0.17, palette.pupil, 0);
        }
      }

      geometry.setDrawRange(0, used);
      for (const name of ['position', 'aColor', 'aSize', 'aShade']) geometry.attributes[name]!.needsUpdate = true;
    },
    dispose,
  };
}
