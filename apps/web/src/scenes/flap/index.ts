import * as THREE from 'three';
import type { Content, SceneTap } from '@vitral/shared/protocol';
import { TAP_LEAD_MS } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import { colorFor } from '../../lib/device';
import type { Layer, RoomName } from '../../render/warpedRenderer';
import { sceneBuilder } from '../draw';
import { GLYPH_HEIGHT, GLYPH_WIDTH, glyphColumns } from '../names/font';
import { ledFragment, ledVertex } from '../names';
import { buildBoard, frameOf, layout, MOST, RING, tileAt, tilesFor, type Tile } from './board';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const STATUS = new THREE.Color('#ffc857');
const FRESH = new THREE.Color('#ffffff');
const FALLBACK = new THREE.Color('#c9d1ff');
const UPPER = new THREE.Color('#1d212c');
const LOWER = new THREE.Color('#12141b');
/** Cuánto del ancho y del alto de una plaquita ocupa la letra, y cuánto queda de ranura entre plaquitas. */
const INK = { across: 0.56, down: 0.66 };
const SLOT = 0.05;
/** LEDs de una plaquita y plaquitas de una pantalla, como mucho. */
const DOTS = GLYPH_WIDTH * GLYPH_HEIGHT;
const SLOTS = 2 * MOST;
/** Vértices de una plaquita: dos mitades, cada una dos triángulos. */
const CORNERS = 12;

/**
 * Tablero de aeropuerto: cada pantalla es un tablero de plaquitas que giran hasta formar el nombre de alguien de la sala
 * y lo que le pasó a su vuelo. Cada tanto cambian solas; quien toca su pantalla le cambia el estado al que tiene ahí.
 */
export function flapLayer(content: SceneContent): Layer | null {
  if (!content.screens?.length) return null;
  const screens = content.screens;
  const owners = content.owners ?? [];
  const frames = screens.map(frameOf);
  const board = buildBoard({ seed: content.seed, owners, screens: screens.length });
  const { root, add, dispose } = sceneBuilder();
  let names: RoomName[] = [];
  let taps: SceneTap[] = [];
  let tiles: Tile[][] = [];

  const plates = new THREE.BufferGeometry();
  const platePositions = new Float32Array(screens.length * SLOTS * CORNERS * 3);
  const plateColors = new Float32Array(screens.length * SLOTS * CORNERS * 3);
  plates.setAttribute('position', new THREE.BufferAttribute(platePositions, 3));
  plates.setAttribute('color', new THREE.BufferAttribute(plateColors, 3));
  const plateMesh = new THREE.Mesh(plates, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, depthTest: false, depthWrite: false }));
  plateMesh.frustumCulled = false;
  add(root, plateMesh);

  const count = screens.length * SLOTS * DOTS;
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
  const leds = new THREE.Points(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader: ledVertex, fragmentShader: ledFragment, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
  leds.frustumCulled = false;
  add(root, leds);

  /** Arma las plaquitas de cada pantalla para los nombres de ahora: lo que sobra queda sin dibujar. */
  const arrange = () => {
    const perRow = tilesFor(names);
    tiles = frames.map((frame) => layout(perRow, frame.aspect));
    platePositions.fill(0);
    frames.forEach((frame, screen) => {
      tiles[screen]!.forEach((tile, slot) => {
        const [left, right] = [tile.left + tile.width * SLOT, tile.left + tile.width * (1 - SLOT)];
        const [top, middle, bottom] = [tile.top + tile.height * SLOT, tile.top + tile.height / 2, tile.top + tile.height * (1 - SLOT)];
        const halves: [number, number, THREE.Color][] = [[top, middle - tile.height * 0.012, UPPER], [middle + tile.height * 0.012, bottom, LOWER]];
        halves.forEach(([from, to, color], half) => {
          const corners = [frame.at(left, from), frame.at(right, from), frame.at(right, to), frame.at(left, from), frame.at(right, to), frame.at(left, to)];
          corners.forEach((corner, k) => {
            const index = ((screen * SLOTS + slot) * CORNERS + half * 6 + k) * 3;
            platePositions[index] = corner.x;
            platePositions[index + 1] = corner.y;
            plateColors[index] = color.r;
            plateColors[index + 1] = color.g;
            plateColors[index + 2] = color.b;
          });
        });
      });
    });
    plates.attributes.position!.needsUpdate = true;
    plates.attributes.color!.needsUpdate = true;
  };
  arrange();

  const paint = new Map<number, THREE.Color>();
  const colorOf = (owner: number | null) => {
    if (owner === null) return FALLBACK;
    let found = paint.get(owner);
    if (!found) paint.set(owner, (found = new THREE.Color(colorFor(owner))));
    return found;
  };
  const center = (screen: number) => frames[screen]!.at(0.5, 0.5);

  return {
    object: root,
    animated: true,
    background: '#07080c',
    setNames(next) {
      // Solo los de las pantallas de la escena, como en el cartel: los demás no tienen color en el armado.
      names = owners.length ? next.filter(({ number }) => owners.includes(number)) : next;
      arrange();
    },
    update({ time, pixelWidth, pixelHeight }) {
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);
      // Lo que no se prende en este cuadro no se dibuja: sin color ni tamaño, además de sin brillo.
      glows.fill(0);
      colors.fill(0);
      sizes.fill(0);
      frames.forEach((frame, screen) => {
        const showing = board.showingAt(names, screen, time, taps);
        tiles[screen]!.forEach((tile, slot) => {
          const row = showing.rows[tile.row]!;
          const { char, phase } = tileAt(row.from, row.to, tile.tile, Math.max(0, time) - row.since);
          // La mitad del giro muestra la letra que se va y la otra mitad la que llega, aplastadas contra el eje.
          const drawn = phase < 0.5 ? char : RING[(RING.indexOf(char) + 1) % RING.length]!;
          const squash = phase > 0 ? Math.abs(Math.cos(phase * Math.PI)) : 1;
          const columns = drawn === ' ' ? null : glyphColumns(drawn);
          const tint = tile.row === 0 ? colorOf(showing.owner) : showing.rerolled !== null ? FRESH : STATUS;
          const pitch = frame.at(tile.left + (tile.width * INK.across) / (GLYPH_WIDTH - 1), tile.top).x - frame.at(tile.left, tile.top).x;
          const drop = frame.at(tile.left + (tile.width * INK.across) / (GLYPH_WIDTH - 1), tile.top).y - frame.at(tile.left, tile.top).y;
          const size = Math.sqrt(pitch * pitch + drop * drop) * 0.5;
          for (let column = 0; column < GLYPH_WIDTH; column++) {
            for (let line = 0; line < GLYPH_HEIGHT; line++) {
              const index = (screen * SLOTS + slot) * DOTS + column * GLYPH_HEIGHT + line;
              if (!columns || !((columns[column]! >> line) & 1)) continue;
              const across = tile.left + tile.width * ((1 - INK.across) / 2 + (INK.across * column) / (GLYPH_WIDTH - 1));
              const down = tile.top + tile.height * (0.5 + (line / (GLYPH_HEIGHT - 1) - 0.5) * INK.down * squash);
              const p = frame.at(across, down);
              positions[index * 3] = p.x;
              positions[index * 3 + 1] = p.y;
              colors[index * 3] = tint.r;
              colors[index * 3 + 1] = tint.g;
              colors[index * 3 + 2] = tint.b;
              sizes[index] = size;
              glows[index] = phase > 0 ? 0.6 : 1;
            }
          }
        });
      });
      for (const name of ['position', 'aColor', 'aGlow', 'aSize']) geometry.attributes[name]!.needsUpdate = true;
    },
    interaction: {
      setTaps(next) {
        taps = next;
      },
      hint(device, time) {
        const screen = owners.indexOf(device);
        if (screen < 0) return null;
        // El toque hace efecto un poco después: lo que importa es si en ese momento cambiaría algo.
        const open = board.canReroll(screen, Math.max(0, time) + TAP_LEAD_MS / 1000, taps);
        return { text: open ? 'Tocá para cambiarle el estado' : 'Girando…', color: colorFor(device), enabled: open };
      },
    },
    audio: {
      events(from, to) {
        if (to <= from) return [];
        return frames.flatMap((_, screen) =>
          board.clicksBetween(names, screen, from, to, taps).flatMap(({ time, last }): SoundEvent[] => {
            const tick: SoundEvent = { kind: 'shake', time, at: center(screen) };
            return last ? [tick, { kind: 'pluck', time, at: center(screen) }] : [tick];
          }),
        );
      },
    },
    dispose,
  };
}
