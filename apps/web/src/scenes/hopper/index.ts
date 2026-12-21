import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import type { Content } from '@vitral/shared/protocol';
import { periodicEvents } from '../../audio/cues';
import type { Layer } from '../../render/warpedRenderer';
import { circle, ColoredShapes, material, node, polygon, rect, sceneBuilder } from '../draw';
import { seededRandom } from '../random';
import { buildCharacter } from './character';
import {
  bodyCenter,
  buildScript,
  CANNON_AXLE,
  CANNON_LENGTH,
  coinState,
  critterAt,
  CRITTER_HEIGHT,
  goalFacing,
  lastLanding,
  loopTime,
  poseAt,
  scriptSounds,
  sinceFire,
  SPRING_DEPTH,
  SPRING_HALF_WIDTH,
  springCompression,
  ZIP_HEIGHT,
} from './script';
import { buildWorld, THEMES } from './worlds';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const DUST = 6;
const SPARKS = 4;
const CANNON_SMOKE = 5;
/** Muestras para la cámara de las capas del fondo: sigue al personaje con algo de retraso, sin saltos. */
const CAMERA_SAMPLES = 6;
const CAMERA_SECONDS = 1.2;

/** Tira de `a` a `b` con este ancho. */
function strip(a: Vec2, b: Vec2, width: number): Vec2[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const [nx, ny] = [(-(b.y - a.y) / length) * (width / 2), ((b.x - a.x) / length) * (width / 2)];
  return [{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }];
}

const setOpacity = (object: THREE.Object3D, opacity: number) =>
  object.traverse((child) => {
    const paint = (child as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
    if (paint) paint.opacity = opacity;
  });

/**
 * Saltarín: un personaje que corre por el piso de cada pantalla y salta a la siguiente. El guion sale de la forma
 * y posición de las pantallas, y la pose es función pura del tiempo: cada pantalla lo dibuja sin coordinarse con nadie.
 * Cada pantalla es un mundo distinto, con su cielo, montañas y clima.
 */
export function hopperLayer(content: SceneContent): Layer | null {
  // Un servidor de una versión anterior puede no mandar las pantallas.
  if (!content.screens?.length) return null;
  const script = buildScript({ screens: content.screens, closed: content.path.closed, scale: content.scale, seed: content.seed });
  const S = script.size;
  const random = seededRandom(content.seed);
  const { root, add, dispose } = sceneBuilder();

  const all = content.screens.flat();
  const travel = Math.max(...all.map((p) => p.x)) - Math.min(...all.map((p) => p.x));
  const firstTheme = Math.floor(random() * THEMES.length);
  const worlds = content.screens.map((quad, i) =>
    buildWorld(add, root, quad, script.platforms[i]!, THEMES[(firstTheme + i) % THEMES.length]!, random, S, travel),
  );

  // Resortes hundidos en el piso, como una cama elástica: la tapa queda al ras y baja al comprimirse.
  const springBottom = 0.45 * S;
  const plate = 0.07 * S;
  const springs = script.springs.map((at) => {
    const group = add(root, node());
    group.position.set(at.x, at.y, 0);
    add(group, new THREE.Mesh(rect(-SPRING_HALF_WIDTH * S, springBottom, SPRING_HALF_WIDTH * S, springBottom + plate), material('#5c677d')));
    const coil = add(group, node());
    coil.position.y = springBottom;
    const zig = [0, 1, 2, 3, 4, 5].map((k) => ({ x: (k % 2 === 0 ? -0.22 : 0.22) * S, y: -(k / 5) }));
    for (let k = 0; k < zig.length - 1; k++) {
      const a = zig[k]!;
      const b = zig[k + 1]!;
      const w = 0.03 * S;
      add(coil, new THREE.Mesh(polygon([{ x: a.x - w, y: a.y }, { x: a.x + w, y: a.y }, { x: b.x + w, y: b.y }, { x: b.x - w, y: b.y }]), material('#e5e5e5')));
    }
    const top = add(group, new THREE.Mesh(rect(-SPRING_HALF_WIDTH * S, 0, SPRING_HALF_WIDTH * S, plate), material('#ef476f')));
    return { coil, top };
  });

  for (const zip of script.ziplines) {
    const zipShapes = new ColoredShapes();
    for (const top of [zip.from, zip.to]) {
      zipShapes.quad(strip({ x: top.x, y: top.y - 0.1 * S }, { x: top.x, y: top.y + ZIP_HEIGHT * S }, 0.09 * S), '#8d6e63');
      zipShapes.circle({ x: top.x, y: top.y - 0.1 * S }, 0.07 * S, '#5d4037', 1, 10);
    }
    zipShapes.quad(strip(zip.from, zip.to, 0.035 * S), '#e0e0e0');
    add(root, zipShapes.mesh());
  }

  for (const spike of script.spikes) {
    const spikeShapes = new ColoredShapes();
    const along = { x: Math.cos(spike.angle), y: Math.sin(spike.angle) };
    const on = (u: number, up: number) => ({ x: spike.at.x + along.x * u * S + along.y * up * S, y: spike.at.y + along.y * u * S - along.x * up * S });
    spikeShapes.quad([on(-0.5, 0), on(0.5, 0), on(0.5, 0.08), on(-0.5, 0.08)], '#455a64');
    for (let k = 0; k < 4; k++) {
      const u = -0.5 + k * 0.25;
      spikeShapes.triangle(on(u, 0.06), on(u + 0.25, 0.06), on(u + 0.125, 0.42), '#cfd8dc');
      spikeShapes.triangle(on(u + 0.125, 0.06), on(u + 0.25, 0.06), on(u + 0.125, 0.42), '#90a4ae');
    }
    add(root, spikeShapes.mesh());
  }

  // Portales: un óvalo parado sobre el piso, con un resplandor que late y chispas que giran.
  const portals = script.portals.flatMap((portal, i) =>
    [portal.from, portal.to].map((at, end) => {
      const group = add(root, node());
      group.position.set(at.x, at.y - 0.62 * S, 0);
      const glow = add(group, circle(0.62 * S, end ? '#ff9f1c' : '#9b5de5', 0, 0, 0.3));
      glow.scale.set(0.7, 1.2, 1);
      add(group, circle(0.62 * S, end ? '#ffbf69' : '#c77dff')).scale.set(0.6, 1, 1);
      add(group, circle(0.52 * S, '#1a0b2e')).scale.set(0.58, 1, 1);
      const sparks = Array.from({ length: 3 }, () => add(group, circle(0.05 * S, '#ffffff')));
      return { glow, sparks, time: end ? portal.exit : portal.enter, phase: i + end * 0.5 };
    }),
  );

  // Cañones: el caño (que retrocede al disparar) sobre una rueda; humo y fogonazo en la boca.
  const cannons = script.cannons.map((cannon) => {
    const axle = { x: cannon.base.x, y: cannon.base.y - CANNON_AXLE * S };
    const barrel = add(root, node());
    barrel.position.set(axle.x, axle.y, 0);
    barrel.rotation.z = cannon.angle;
    const tube = add(barrel, node());
    add(tube, new THREE.Mesh(rect(-0.15 * S, -0.19 * S, CANNON_LENGTH * S, 0.19 * S), material('#37474f')));
    add(tube, new THREE.Mesh(rect(CANNON_LENGTH * 0.72 * S, -0.22 * S, CANNON_LENGTH * S, 0.22 * S), material('#263238')));
    add(tube, new THREE.Mesh(rect(0.1 * S, -0.2 * S, 0.2 * S, 0.2 * S), material('#ffd166')));
    add(root, circle(0.26 * S, '#6d4c41', axle.x, axle.y));
    add(root, circle(0.09 * S, '#3e2723', axle.x, axle.y));
    const flash = add(root, circle(0.28 * S, '#ffd166', cannon.mouth.x, cannon.mouth.y));
    const smoke = Array.from({ length: CANNON_SMOKE }, () => add(root, circle(0.16 * S, '#cfd8dc', cannon.mouth.x, cannon.mouth.y)));
    return { tube, flash, smoke, cannon };
  });

  const critters = script.critters.map(() => {
    const group = add(root, node());
    const shape = add(group, node());
    const r = CRITTER_HEIGHT * 0.5 * S;
    add(shape, circle(r * 1.08, '#4a148c', 0, -r));
    add(shape, circle(r, '#8e44ad', 0, -r));
    add(shape, circle(r * 0.32, '#ffffff', r * 0.3, -r * 1.2));
    add(shape, circle(r * 0.15, '#1a1a2e', r * 0.38, -r * 1.2));
    add(shape, circle(r * 0.25, '#ffffff', -r * 0.15, -r * 1.25));
    add(shape, circle(r * 0.12, '#1a1a2e', -r * 0.08, -r * 1.25));
    return { group, shape };
  });

  // Meta: mástil y bandera a cuadros (solo en caminos abiertos).
  let flag: THREE.Object3D | null = null;
  const flagFacing = goalFacing(script);
  if (script.goal) {
    const pole = add(root, node());
    pole.position.set(script.goal.x, script.goal.y, 0);
    add(pole, new THREE.Mesh(rect(-0.03 * S, -1.5 * S, 0.03 * S, 0), material('#e5e5e5')));
    flag = add(pole, node());
    // Espejada (scale.x negativo) crece hacia la izquierda: se cuelga del otro lado del mástil.
    flag.position.set(flagFacing * 0.03 * S, -1.5 * S, 0);
    const cell = 0.15 * S;
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++) add(flag, new THREE.Mesh(rect(c * cell, r * cell, (c + 1) * cell, (r + 1) * cell), material((r + c) % 2 ? '#111' : '#fff')));
  }

  const coins = script.coins.map((coin) => {
    const group = add(root, node());
    group.position.set(coin.at.x, coin.at.y, 0);
    const face = add(group, node());
    add(face, circle(0.13 * S, '#e09f00'));
    add(face, circle(0.1 * S, '#ffd23f'));
    add(face, new THREE.Mesh(rect(-0.025 * S, -0.06 * S, 0.025 * S, 0.06 * S), material('#fff3b0')));
    const sparks = Array.from({ length: SPARKS }, () => add(root, circle(0.04 * S, '#fff3b0')));
    return { group, face, sparks, at: coin.at };
  });

  const dust = Array.from({ length: DUST }, () => add(root, circle(0.09 * S, '#d8d2c4', 0, 0, 0.8)));
  const character = buildCharacter(add, root, script);
  const pulley = add(root, circle(0.07 * S, '#5d4037'));

  const sounds = scriptSounds(script);

  return {
    object: root,
    animated: true,
    background: '#0b1026',
    // Antes de arrancar el personaje espera quieto en t = 0: no suena nada.
    audio: { events: (from, to) => periodicEvents(sounds, script.period, Math.max(0, from), Math.max(0, to)) },
    update({ time }) {
      const t = Math.max(0, time);
      const pose = poseAt(script, t);
      character.update(t, pose);
      pulley.visible = pose.action === 'hang';
      if (pulley.visible) pulley.position.set(pose.position.x, pose.position.y - ZIP_HEIGHT * S, 0);

      let cameraX = 0;
      for (let k = 0; k < CAMERA_SAMPLES; k++) cameraX += bodyCenter(poseAt(script, Math.max(0, t - (k * CAMERA_SECONDS) / CAMERA_SAMPLES)), S).x;
      worlds.forEach((world) => world.update(t, cameraX / CAMERA_SAMPLES));

      springs.forEach(({ coil, top }, i) => {
        const sink = springCompression(script, t, i) * SPRING_DEPTH * S;
        top.position.y = sink;
        coil.scale.y = springBottom - sink - plate;
      });

      const now = loopTime(script, t);
      portals.forEach(({ glow, sparks, time: used, phase }) => {
        // Distancia dando la vuelta: si el portal es lo último del recorrido, el brillo sigue al empezar la vuelta.
        const apart = Math.abs(now - used);
        const near = Math.max(0, 1 - Math.min(apart, script.period - apart) / 0.5);
        glow.scale.set(0.7 + 0.08 * Math.sin(t * 5 + phase) + near * 0.25, 1.2 + near * 0.3, 1);
        (glow.material as THREE.MeshBasicMaterial).opacity = 0.3 + near * 0.5;
        sparks.forEach((spark, k) => {
          const angle = t * 3 + phase + (k * Math.PI * 2) / sparks.length;
          spark.position.set(Math.cos(angle) * 0.3 * S, Math.sin(angle) * 0.55 * S, 0);
        });
      });

      cannons.forEach(({ tube, flash, smoke, cannon }, i) => {
        const since = sinceFire(script, t, i);
        tube.position.x = -Math.max(0, 1 - since / 0.3) * 0.18 * S;
        flash.visible = since < 0.09;
        const direction = { x: Math.cos(cannon.angle), y: Math.sin(cannon.angle) };
        smoke.forEach((puff, k) => {
          const life = (since - k * 0.04) / 0.9;
          puff.visible = life >= 0 && life < 1;
          if (!puff.visible) return;
          const spread = (k - (CANNON_SMOKE - 1) / 2) * 0.25 * S * life;
          puff.position.set(cannon.mouth.x + direction.x * life * 0.6 * S - direction.y * spread, cannon.mouth.y + direction.y * life * 0.6 * S + direction.x * spread - life * 0.3 * S, 0);
          puff.scale.setScalar(0.6 + life * 1.6);
          (puff.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - life);
        });
      });

      critters.forEach(({ group, shape }, i) => {
        const critter = critterAt(script, t, i);
        group.visible = critter.opacity > 0;
        if (!group.visible) return;
        const bob = critter.flat < 1 ? 0 : Math.abs(Math.sin(t * 9 + i)) * 0.04 * S;
        group.position.set(critter.position.x, critter.position.y - bob, 0);
        shape.scale.set(critter.facing * (critter.flat < 1 ? 1.5 : 1), critter.flat, 1);
        setOpacity(shape, critter.opacity);
      });

      coins.forEach(({ group, face, sparks, at }, i) => {
        const coin = coinState(script, t, i);
        group.visible = coin.opacity > 0;
        if (group.visible) {
          face.scale.x = Math.max(0.15, Math.abs(Math.cos(t * 4 + i)));
          setOpacity(face, coin.opacity);
        }
        sparks.forEach((spark, k) => {
          const life = coin.since === null ? 1 : coin.since / 0.45;
          spark.visible = life < 1;
          if (!spark.visible) return;
          const angle = (k / SPARKS) * Math.PI * 2 + Math.PI / 4;
          spark.position.set(at.x + Math.cos(angle) * life * 0.4 * S, at.y + Math.sin(angle) * life * 0.4 * S - life * 0.25 * S, 0);
          (spark.material as THREE.MeshBasicMaterial).opacity = 1 - life;
        });
      });

      if (flag) flag.scale.x = flagFacing * (1 + 0.08 * Math.sin(t * 5));

      const landing = lastLanding(script, t);
      dust.forEach((puff, k) => {
        const life = landing ? landing.since / 0.45 : 1;
        puff.visible = life < 1;
        if (!landing || life >= 1) return;
        const side = k % 2 ? 1 : -1;
        const spread = 0.2 + (k >> 1) * 0.18;
        puff.position.set(landing.at.x + side * spread * S * (0.4 + life * 1.6), landing.at.y - (0.05 + life * 0.15 * (1 + (k >> 1))) * S, 0);
        puff.scale.setScalar(0.6 + life * 1.2);
        (puff.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - life);
      });
    },
    dispose,
  };
}
