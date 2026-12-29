import * as THREE from 'three';
import type { Content } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import { colorFor } from '../../lib/device';
import type { Layer, RoomName } from '../../render/warpedRenderer';
import { sceneBuilder } from '../draw';
import { cheersFrom, heatAt, leaderAt, liftOf, messageColumnAt, messageOf, panelsFor, ROWS, sinceCheer, STYLES, WAVE, type Cheer, type MessageColumn, type Style } from './ticker';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const HEART = '#ff4d6d';
const OFF = new THREE.Color('#2c3150');
const GOLD = new THREE.Color('#ffd24a');
const WHITE = new THREE.Color('#ffffff');
/** Cuánto dura el destello y el salto de un nombre al que acaban de alentar (s). */
const FLASH = 0.7;
/** Veces por segundo que cambian las chispas alrededor de un nombre alentado. */
const TWINKLE = 9;
/** Letras del nombre de quien va ganando que entran en la pastilla de ayuda. */
const LONGEST_NAME = 14;

/** Un número entre 0 y 1 que parece al azar, igual en todas las pantallas. */
function sparkle(column: number, row: number, tick: number): number {
  let h = (Math.imul(column, 374761393) + Math.imul(row, 668265263) + Math.imul(tick, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** El LED del cartel: lo usan también otras escenas que escriben con lucecitas. */
export const ledVertex = /* glsl */ `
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

export const ledFragment = /* glsl */ `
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
 * cada uno en el color de su pantalla y con su manera de moverse. Tocar un nombre cuando pasa lo alienta: salta, destella
 * y se llena de chispas, y el más alentado lleva la corona. Todo sale del reloj, de los nombres y de los toques.
 */
export function namesLayer(content: SceneContent): Layer | null {
  if (!content.screens?.length) return null;
  const panels = panelsFor(content.screens);
  const owners = content.owners ?? [];
  const { root, add, dispose } = sceneBuilder();
  let shown: RoomName[] = [];
  let plain: MessageColumn[] = messageOf([]);
  let message = plain;
  let crowned: number | null = null;
  let cheers: Cheer[] = [];
  let taps: Parameters<typeof cheersFrom>[0] = [];
  const styles = new Map<number, Style>();
  const refresh = () => {
    plain = messageOf(shown);
    message = messageOf(shown, crowned);
    cheers = cheersFrom(taps, plain, panels);
  };
  const scratch = new THREE.Color();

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
  const leds = new THREE.Points(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader: ledVertex, fragmentShader: ledFragment, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
  leds.frustumCulled = false;
  add(root, leds);

  const paint = new Map<number | null, THREE.Color>();
  const colorOf = (owner: number | null) => {
    let found = paint.get(owner);
    if (!found) paint.set(owner, (found = new THREE.Color(owner === null ? HEART : colorFor(owner))));
    return found;
  };
  const baseSizes = Float32Array.from(sizes);

  return {
    object: root,
    animated: true,
    background: '#030409',
    setNames(names) {
      // Solo los de las pantallas de la escena: los que miran o se sumaron después no tienen color en el armado.
      shown = owners.length ? names.filter(({ number }) => owners.includes(number)) : names;
      styles.clear();
      [...shown].sort((a, b) => a.number - b.number).forEach(({ number }, k) => styles.set(number, STYLES[k % STYLES.length]!));
      refresh();
    },
    update({ time, pixelWidth, pixelHeight }) {
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);
      const leader = leaderAt(cheers, time);
      if (leader !== crowned) {
        crowned = leader;
        message = messageOf(shown, crowned);
      }
      const moods = new Map<number, { heat: number; flash: number; style: Style }>();
      for (const { number } of shown) {
        const since = sinceCheer(cheers, number, time);
        moods.set(number, { heat: heatAt(cheers, number, time), flash: since === null ? 0 : Math.max(0, 1 - since / FLASH), style: styles.get(number) ?? 'wave' });
      }
      const tick = Math.floor(Math.max(0, time) * TWINKLE);
      let index = 0;
      for (const panel of panels) {
        for (let column = 0; column < panel.columns; column++) {
          const across = panel.offset + column;
          const led = messageColumnAt(message, across, time);
          const mood = led.fan === null ? undefined : moods.get(led.fan);
          const [heat, flash, style] = [mood?.heat ?? 0, mood?.flash ?? 0, mood?.style ?? 'wave'];
          const lift = liftOf(style, across, led.letter, time, heat, flash) * WAVE;
          const tint = colorOf(led.owner);
          const fanTint = colorOf(led.fan);
          for (let row = 0; row < ROWS; row++) {
            // La letra ocupa las filas del medio; la columna entera sube y baja, como una bandera.
            const letterRow = row - 1;
            const lit = letterRow >= 0 && letterRow < ROWS - 2 && (led.bits >> letterRow) & 1;
            const p = panel.at(column, row - lift);
            positions[index * 3] = p.x;
            positions[index * 3 + 1] = p.y;
            let glow = 0;
            if (lit) {
              scratch.copy(led.crown ? GOLD : tint);
              if (style === 'rainbow' && led.owner !== null) scratch.offsetHSL(0.12 * Math.sin(across / 9 - Math.max(0, time) * 2.4), 0, 0);
              if (style === 'pulse' && led.owner !== null) scratch.multiplyScalar(0.7 + 0.3 * Math.sin(Math.max(0, time) * 5 - led.letter * 0.8));
              if (led.owner !== null && led.owner === crowned) scratch.lerp(GOLD, 0.3 + 0.3 * Math.sin(across / 2 - Math.max(0, time) * 6));
              scratch.lerp(WHITE, 0.7 * flash);
              glow = Math.min(2, 1 + 0.5 * heat + 0.5 * flash);
            } else if (heat > 0 && sparkle(across, row, tick) < 0.14 * heat) {
              scratch.copy(fanTint).multiplyScalar(0.85);
              glow = 0.6;
            } else scratch.copy(OFF);
            colors[index * 3] = scratch.r;
            colors[index * 3 + 1] = scratch.g;
            colors[index * 3 + 2] = scratch.b;
            glows[index] = glow;
            sizes[index] = baseSizes[index]! * (lit ? 1 + 0.3 * flash : 1);
            index++;
          }
        }
      }
      for (const name of ['position', 'aColor', 'aGlow', 'aSize']) geometry.attributes[name]!.needsUpdate = true;
    },
    interaction: {
      aims: true,
      setTaps(next) {
        taps = next;
        cheers = cheersFrom(taps, plain, panels);
      },
      hint(device, time) {
        if (!owners.includes(device) || !shown.length) return null;
        const winning = leaderAt(cheers, time);
        const name = shown.find(({ number }) => number === winning)?.name.trim();
        // La pastilla va en un renglón: con un nombre largo no entraría en un teléfono.
        const short = name && name.length > LONGEST_NAME ? `${name.slice(0, LONGEST_NAME - 1)}…` : name;
        return { text: short ? `Va ganando ${short} · tocá para alentar` : 'Tocá un nombre para alentarlo', color: colorFor(device), enabled: true };
      },
    },
    audio: {
      events(from, to) {
        if (to <= from) return [];
        return cheers
          .filter(({ time }) => time > from && time <= to)
          .flatMap((cheer): SoundEvent[] => {
            const clap: SoundEvent = { kind: 'clap', time: cheer.time, at: cheer.at };
            const earlier = cheers.filter((other) => other.time < cheer.time);
            const first = cheers.find((other) => other.time === cheer.time) === cheer;
            const [before, after] = [leaderAt(earlier, cheer.time), leaderAt(cheers, cheer.time)];
            // Cuando la corona cambia de dueño suena una campana: una sola, aunque varios hayan alentado a la vez.
            return first && after !== null && after !== before ? [clap, { kind: 'bell', time: cheer.time, at: cheer.at }] : [clap];
          });
      },
    },
    dispose,
  };
}
