import * as THREE from 'three';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import type { Content, SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import { colorFor } from '../../lib/device';
import type { Layer, Press } from '../../render/warpedRenderer';
import { DRAG_FROM, frequencyOf, LONGEST_NOTE, notesOf, partsFor, PARTS, PEEK, presence, singing, VOWELS, type Note } from './score';

type SceneContent = Extract<Content, { kind: 'scene' }>;

/**
 * Las notas se mandan a sonar con esta anticipación (s), con su hora exacta: disparadas cuadro a cuadro caerían hasta
 * un cuadro tarde, y entre teléfonos eso se oye como un músico atrasado.
 */
export const SOUND_LEAD = 0.3;
/** Lo más que se puede adelantar o atrasar el sonido de una pantalla a mano (s), y dónde se guarda en el teléfono. */
export const MAX_TRIM = 0.2;
const TRIM_KEY = 'vitral-band-trim';
/** Cuánto sigue a la vista la regla del ajuste después de soltar (ms). */
const RULER_LINGER = 1800;
/** Nota base de las recetas de sonido (Hz): la afinación de cada nota la multiplica. */
const BASE = 220;

const LOOKS = [
  { curtain: '#3b1d2c', suit: '#20242e', skin: '#e8b48c', hair: '#1b1b1f' },
  { curtain: '#1f2f4a', suit: '#6b2f2a', skin: '#c98d62', hair: '#4a2c17' },
  { curtain: '#2c4035', suit: '#2a4f8a', skin: '#f1c9a4', hair: '#b5651d' },
  { curtain: '#4a2540', suit: '#b3243f', skin: '#e3a57f', hair: '#2a1810' },
  { curtain: '#3d3320', suit: '#3f5a3a', skin: '#d9a078', hair: '#6b6b70' },
  { curtain: '#22323a', suit: '#d98b1f', skin: '#a8714b', hair: '#111114' },
  { curtain: '#3a2230', suit: '#7a4fd0', skin: '#edc19c', hair: '#3b2a20' },
  { curtain: '#1e3a3a', suit: '#1fa37a', skin: '#b98060', hair: '#d9d2c5' },
];
/** Con qué suena cada parte: las cuatro voces cantan, y cada acompañante tiene su golpe. */
const SOUNDS = ['sing', 'sing', 'sing', 'sing', 'pluck', 'clap', 'drum', 'shake'] as const;
const CLIP_VERTEX = /* glsl */ `
  uniform mat4 uToStage;
  varying vec2 vInStage;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vInStage = (uToStage * world).xy;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;
const CLIP_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uWide;
  varying vec2 vInStage;
  void main() {
    if (vInStage.x < 0.0 || vInStage.x > uWide || vInStage.y < 0.0 || vInStage.y > 1.0) discard;
    gl_FragColor = vec4(uColor, uOpacity);
    #include <colorspace_fragment>
  }
`;
/** Forma de la boca en cada vocal: ancho y alto, como fracción de la cara. */
const MOUTHS: Record<(typeof VOWELS)[number], [number, number]> = { a: [0.5, 0.42], e: [0.55, 0.24], i: [0.6, 0.14], o: [0.3, 0.36], u: [0.22, 0.26] };

// Con el almacenamiento bloqueado (navegación privada) leerlo o escribirlo tira un error: el ajuste queda solo en memoria.
const storedTrim = () => {
  try {
    const stored = Number(globalThis.localStorage?.getItem(TRIM_KEY));
    return Number.isFinite(stored) ? Math.max(-MAX_TRIM, Math.min(MAX_TRIM, stored)) : 0;
  } catch {
    return 0;
  }
};
const storeTrim = (trim: number) => {
  try {
    globalThis.localStorage?.setItem(TRIM_KEY, String(trim));
  } catch {
    // Sin dónde guardarlo, vale hasta que se recargue la página.
  }
};

/**
 * La Banda: en cada pantalla, un músico con su micrófono, que solo se asoma cuando le toca. Cada teléfono hace sonar
 * nada más que lo suyo, y entre todos arman la pieza. Lo que canta cada uno sale de la partitura, del reloj y de los toques.
 */
export function bandLayer(content: SceneContent): Layer {
  const screens = content.screens ?? [];
  const owners = content.owners?.length === screens.length ? content.owners! : [];
  let taps: SceneTap[] = [];
  let trim = storedTrim();
  let press: Press | null = null;
  let rulerUntil = 0;
  let lastAdjusted = -1;
  /** Hasta qué momento de la partitura ya se pidieron las notas, y con qué `to` fue: al cambiar el ajuste se sigue desde ahí. */
  let asked: { upTo: number; at: number } | null = null;

  const circle = new THREE.CircleGeometry(1, 40);
  const square = new THREE.PlaneGeometry(1, 1);
  // Cada pantalla recorta lo suyo: el músico escondido queda fuera de su marco y no puede asomar en la pantalla de al lado.
  const paints: THREE.ShaderMaterial[] = [];
  let frame = { toStage: new THREE.Matrix4(), wide: 1 };
  const paint = (color: string, opacity = 1) => {
    const material = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity }, uToStage: { value: frame.toStage }, uWide: { value: frame.wide } },
      vertexShader: CLIP_VERTEX,
      fragmentShader: CLIP_FRAGMENT,
      side: THREE.DoubleSide,
      // Todas en la misma lista de dibujo: si no, lo translúcido se pinta al final y tapa al músico.
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    paints.push(material);
    return material;
  };
  let order = 0;
  const shape = (geometry: THREE.BufferGeometry, into: THREE.Object3D, color: string, x: number, y: number, width: number, height: number) => {
    const mesh = new THREE.Mesh(geometry, paint(color));
    mesh.position.set(x, y, 0);
    mesh.scale.set(width, height, 1);
    mesh.renderOrder = order++;
    mesh.frustumCulled = false;
    into.add(mesh);
    return mesh;
  };
  const disc = (into: THREE.Object3D, color: string, x: number, y: number, rx: number, ry = rx) => shape(circle, into, color, x, y, rx, ry);
  const box = (into: THREE.Object3D, color: string, x: number, y: number, width: number, height: number) => shape(square, into, color, x + width / 2, y + height / 2, width, height);

  const group = new THREE.Group();
  const stages = screens.map((quad, index) => {
    const parts = partsFor(index, screens.length);
    const look = LOOKS[parts[0]! % LOOKS.length]!;
    // Coordenadas propias de la pantalla: x de 0 al ancho, y de 0 (arriba) a 1 (abajo), sin deformar aunque no sea cuadrada.
    const [corner, right, , down] = quad as [Vec2, Vec2, Vec2, Vec2];
    const across = { x: right.x - corner.x, y: right.y - corner.y };
    const along = { x: down.x - corner.x, y: down.y - corner.y };
    const wide = Math.hypot(across.x, across.y) / Math.max(Math.hypot(along.x, along.y), 1e-9);
    const stage = new THREE.Group();
    stage.matrixAutoUpdate = false;
    stage.matrix.set(across.x / wide, along.x, 0, corner.x, across.y / wide, along.y, 0, corner.y, 0, 0, 1, 0, 0, 0, 0, 1);
    frame = { toStage: stage.matrix.clone().invert(), wide };
    group.add(stage);
    const middle = wide / 2;

    box(stage, look.curtain, 0, 0, wide, 1);
    for (let fold = 0; fold < 7; fold++) box(stage, '#0b0b10', (wide * (fold + 0.5)) / 7, 0, wide / 40, 1);
    const spot = disc(stage, '#fff3c4', middle, 0.5, 0.46, 0.5);
    const glow = paint('#fff3c4', 0.1);
    spot.material = glow;

    const musician = new THREE.Group();
    stage.add(musician);
    const soprano = parts[0] === 3;
    if (soprano) disc(musician, look.hair, middle, 0.5, 0.25, 0.27);
    disc(musician, look.suit, middle, 1.02, 0.34, 0.3);
    box(musician, look.skin, middle - 0.05, 0.64, 0.1, 0.12);
    const head = new THREE.Group();
    head.position.set(middle, 0.5, 0);
    musician.add(head);
    disc(head, look.skin, 0, 0, 0.17, 0.19);
    disc(head, look.skin, -0.17, 0.01, 0.03, 0.045);
    disc(head, look.skin, 0.17, 0.01, 0.03, 0.045);
    const eyes = [-1, 1].map((side) => {
      const eye = new THREE.Group();
      eye.position.set(side * 0.065, -0.04, 0);
      head.add(eye);
      disc(eye, '#ffffff', 0, 0, 0.034, 0.04);
      disc(eye, '#1b1b1f', 0.004 * side, 0.006, 0.016);
      return eye;
    });
    const brows = [-1, 1].map((side) => box(head, look.hair, side * 0.065 - 0.04, -0.105, 0.08, 0.018));
    const mouth = disc(head, '#3a1016', 0, 0.09, 0.05, 0.02);
    const tongue = disc(head, '#d2546a', 0, 0.105, 0.03, 0.012);
    // Cada uno con lo suyo: bombín y bigote, barba, jopo y moño, rodete, boina, vincha.
    if (parts[0] === 0) {
      box(head, look.hair, -0.2, -0.15, 0.4, 0.03);
      disc(head, look.hair, 0, -0.16, 0.14, 0.12);
      disc(head, look.hair, -0.045, 0.045, 0.05, 0.02);
      disc(head, look.hair, 0.045, 0.045, 0.05, 0.02);
    } else if (parts[0] === 1) {
      disc(head, look.hair, 0, -0.13, 0.17, 0.08);
      disc(head, look.hair, -0.12, 0.09, 0.05, 0.09);
      disc(head, look.hair, 0.12, 0.09, 0.05, 0.09);
      disc(head, look.hair, 0, 0.17, 0.11, 0.045);
    } else if (parts[0] === 2) {
      disc(head, look.hair, 0.03, -0.16, 0.16, 0.08);
      disc(head, look.hair, 0.09, -0.2, 0.08, 0.06);
      disc(musician, '#c8102e', middle - 0.05, 0.78, 0.05, 0.035);
      disc(musician, '#c8102e', middle + 0.05, 0.78, 0.05, 0.035);
    } else if (soprano) {
      disc(head, look.hair, 0, -0.14, 0.17, 0.08);
      disc(head, look.hair, 0, -0.24, 0.08);
      disc(head, '#f2c230', -0.18, 0.07, 0.018);
      disc(head, '#f2c230', 0.18, 0.07, 0.018);
    } else if (parts[0] === 4) {
      disc(head, look.hair, 0.02, -0.16, 0.19, 0.07);
      disc(head, look.hair, 0.02, -0.23, 0.02);
    } else {
      disc(head, look.hair, 0, -0.13, 0.17, 0.08);
      box(head, '#e63946', -0.17, -0.12, 0.34, 0.035);
    }

    box(stage, '#15161a', middle + 0.085, 0.72, 0.012, 0.3);
    disc(stage, '#8d939c', middle + 0.091, 0.7, 0.034, 0.042);
    disc(stage, '#c9ced6', middle + 0.083, 0.69, 0.012, 0.016);

    // La regla del ajuste de tiempo: solo se ve mientras se arrastra de costado.
    const ruler = new THREE.Group();
    ruler.visible = false;
    stage.add(ruler);
    box(ruler, '#ffffff', 0.1 * wide, 0.06, 0.8 * wide, 0.008);
    box(ruler, '#ffffff', middle - 0.003, 0.045, 0.006, 0.038);
    const marker = disc(ruler, colorFor(owners[index] ?? index), middle, 0.064, 0.022);

    const center = { x: quad.reduce((sum, p) => sum + p.x, 0) / quad.length, y: quad.reduce((sum, p) => sum + p.y, 0) / quad.length };
    return { parts, musician, head, eyes, brows, mouth, tongue, ruler, marker, middle, wide, center, quad, glow, blink: index * 1.7 };
  });

  /** Lo que canta una pantalla y empieza en (from, to]: todas sus partes, con los fuera de libreto de su dueño. */
  const notesFor = (index: number, from: number, to: number): Note[] =>
    stages[index]!.parts.flatMap((part) => notesOf(part, from, to, taps, owners[index] === undefined ? [] : [owners[index]!], content.scale));

  /** Cuánto corre el arrastre en curso el ajuste de tiempo, o null si el gesto no es un arrastre de costado. */
  const dragged = (gesture: Press): { stage: number; trim: number } | null => {
    const index = stages.findIndex(({ quad }) => insideQuad(quad, gesture.from));
    if (index < 0) return null;
    const { quad } = stages[index]!;
    const across = { x: quad[1]!.x - quad[0]!.x, y: quad[1]!.y - quad[0]!.y };
    const length = Math.hypot(across.x, across.y);
    const moved = ((gesture.to.x - gesture.from.x) * across.x + (gesture.to.y - gesture.from.y) * across.y) / Math.max(length * length, 1e-12);
    if (Math.hypot(gesture.to.x - gesture.from.x, gesture.to.y - gesture.from.y) < DRAG_FROM * content.scale) return null;
    return { stage: index, trim: Math.max(-MAX_TRIM, Math.min(MAX_TRIM, trim + moved * MAX_TRIM)) };
  };
  const trimNow = () => (press && dragged(press)?.trim) ?? trim;

  return {
    object: group,
    animated: true,
    background: '#0b0b10',
    update({ time }) {
      const adjusting = press ? dragged(press) : null;
      stages.forEach((stage, index) => {
        const notes = notesFor(index, time - LONGEST_NOTE - 1, time + PEEK);
        const up = presence(notes, time);
        const voice = singing(notes, time);
        // Sube pasándose un poco y vuelve, como quien llega apurado al micrófono.
        const pop = up + 0.12 * Math.sin(Math.PI * up) * (up < 1 ? 1 : 0);
        stage.musician.visible = up > 0.01;
        stage.musician.position.y = (1 - pop) * 0.95;
        const lean = 1 + 0.07 * (voice?.open ?? 0);
        stage.musician.scale.set(lean, lean, 1);
        stage.musician.position.x = stage.middle * (1 - lean);
        stage.head.rotation.z = voice ? 0.07 * Math.sin((voice.note.midi + voice.note.start * 7) * 2.3) : 0;
        const [wide, tall] = MOUTHS[VOWELS[voice?.note.vowel ?? 0]!];
        const open = voice?.open ?? 0;
        stage.mouth.scale.set(0.17 * (0.28 + (wide - 0.28) * open), 0.19 * (0.05 + tall * open), 1);
        stage.tongue.visible = open > 0.5 && tall > 0.3;
        const sinceBlink = (time + stage.blink) % 3.1;
        const lids = voice ? 1.15 : sinceBlink < 0.12 ? 0.1 : 1;
        stage.eyes.forEach((eye) => eye.scale.set(1, lids, 1));
        stage.brows.forEach((brow) => (brow.position.y = -0.105 + 0.009 - 0.03 * open));
        stage.glow.uniforms.uOpacity!.value = 0.06 + 0.16 * up;
        stage.ruler.visible = adjusting?.stage === index || (performance.now() < rulerUntil && index === lastAdjusted);
        stage.marker.position.x = stage.middle + (trimNow() / MAX_TRIM) * 0.4 * stage.wide;
      });
    },
    audio: {
      // Cada nota suena en la pantalla de su músico, pedida con anticipación y con el ajuste de tiempo de este teléfono.
      events: (from, to) => {
        // Si el ajuste cambió entre un cuadro y el siguiente, la ventana se corre: sin esto se repetirían o saltearían notas.
        const since = asked && asked.at === from ? asked.upTo : from + SOUND_LEAD - trim;
        const upTo = Math.max(since, to + SOUND_LEAD - trim);
        asked = { upTo, at: to };
        return stages.flatMap((stage, index) =>
          notesFor(index, since, upTo).map(
            (note): SoundEvent => ({
              kind: SOUNDS[note.part] ?? 'sing',
              time: note.start + trim,
              at: stage.center,
              pitch: frequencyOf(note.midi) / BASE,
              length: note.length,
              tone: note.vowel,
            }),
          ),
        );
      },
    },
    interaction: {
      setTaps(next) {
        taps = next;
      },
      press(next) {
        const finished = next && next.hold !== undefined ? dragged(next) : null;
        if (finished) {
          trim = finished.trim;
          lastAdjusted = finished.stage;
          rulerUntil = performance.now() + RULER_LINGER;
          storeTrim(trim);
        }
        press = next && next.hold === undefined ? next : null;
      },
      hint(device) {
        const index = owners.indexOf(device);
        if (index < 0) return null;
        const names = stages[index]!.parts.map((part) => NAMES[PARTS[part]!]).join(' y ');
        const sings = stages[index]!.parts.some((part) => part < 4);
        return { text: `Sos ${names}. ${sings ? 'Tocá en un silencio para colarte; arrastrá' : 'Arrastrá'} de costado para ajustar el tiempo`, color: colorFor(device), enabled: true };
      },
    },
    dispose() {
      circle.dispose();
      square.dispose();
      for (const material of paints) material.dispose();
    },
  };

}

const NAMES: Record<(typeof PARTS)[number], string> = { bass: 'el bajo', baritone: 'el barítono', tenor: 'el tenor', soprano: 'la soprano', pluck: 'el contrabajo', clap: 'las palmas', drum: 'el bombo', shaker: 'las maracas' };
