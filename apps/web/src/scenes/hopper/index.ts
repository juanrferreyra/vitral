import * as THREE from 'three';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, type Content, type SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import type { Layer } from '../../render/warpedRenderer';
import { buildDigits, digitsWidth } from '../digits';
import { circle, ColoredShapes, material, node, polygon, rect, sceneBuilder } from '../draw';
import { seededRandom } from '../random';
import { colorFor } from '../../lib/device';
import { buildCharacter } from './character';
import { buildCourse, SHOWN_LAPS, visibility, type Lap, type Span } from './course';
import { HOP_DURATION, hopHeight, hopStartAt, playOf, REACH, targetOf, withHop, type Play } from './play';
import {
  bodyCenter,
  CANNON_AXLE,
  CANNON_LENGTH,
  coinState,
  critterAt,
  CRITTER_HEIGHT,
  lastLanding,
  scriptSounds,
  sinceFire,
  SPRING_DEPTH,
  SPRING_HALF_WIDTH,
  springCompression,
  ZIP_HEIGHT,
  type HopperScript,
} from './script';
import { buildWorld, THEMES } from './worlds';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const DUST = 6;
const SPARKS = 4;
const STAR_SPARKS = 8;
const STAR_COLOR = '#ffd60a';
/**
 * Contador de monedas en la esquina de cada pantalla: cifras (se juntan unas 4000 por hora, así que alcanza para casi un
 * día entero) y cuánto crece la de la pantalla donde se agarró una.
 */
const COUNTER_DIGITS = 5;
const COUNTER_POP = 0.35;
/**
 * Si la pestaña estuvo un rato en segundo plano, las estrellas de las vueltas de entonces ya no se cuentan: sus toques
 * pueden haberse descartado, y calcular una vuelta mira varias más atrás, que la recorrida ya puede haber descartado.
 */
const COUNTED_LAPS = 8;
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

/** Estrella de cinco puntas centrada en el origen, con la punta hacia arriba. Empieza por el centro y cierra en la
 * primera punta: `polygon` arma un abanico desde el primer punto, y así también rellena bien una forma cóncava. */
function starShape(radius: number): Vec2[] {
  const tips = Array.from({ length: 10 }, (_, k) => {
    const angle = -Math.PI / 2 + (k * Math.PI) / 5;
    const r = k % 2 ? radius * 0.45 : radius;
    return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
  });
  return [{ x: 0, y: 0 }, ...tips, tips[0]!];
}

/** Opacidad de cada material relativa a la que tenía al armarse: así un fundido no pisa las transparencias propias. */
const fadeTo = (object: THREE.Object3D, factor: number) =>
  object.traverse((child) => {
    const paint = (child as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
    if (paint) paint.opacity = (paint.userData.base as number) * factor;
  });

/** Lugar en el orden de dibujo para lo de cada vuelta: las vueltas se arman y se liberan a medida que se ven. */
const LAP_ORDER = 3_000;
const PROPS_ORDER = SHOWN_LAPS * LAP_ORDER;

/**
 * Saltarín: un personaje que corre por el piso de cada pantalla y salta a la siguiente. El guion sale de la forma
 * y posición de las pantallas, y la pose es función pura del tiempo: cada pantalla lo dibuja sin coordinarse con nadie.
 * Cada pantalla es un mundo distinto, con su cielo, montañas y clima.
 */
export function hopperLayer(content: SceneContent): Layer | null {
  // Un servidor de una versión anterior puede no mandar las pantallas.
  if (!content.screens?.length) return null;
  const course = buildCourse({ screens: content.screens, closed: content.path.closed, scale: content.scale, seed: content.seed });
  const S = course.size;
  const random = seededRandom(content.seed);
  const { root, add, slot, dispose } = sceneBuilder();

  const all = content.screens.flat();
  const travel = Math.max(...all.map((p) => p.x)) - Math.min(...all.map((p) => p.x));
  const firstTheme = Math.floor(random() * THEMES.length);
  const worlds = content.screens.map((quad, i) => {
    const [entry, exit] = course.floors[i]!;
    return buildWorld(add, root, quad, { entry, exit }, THEMES[(firstTheme + i) % THEMES.length]!, random, S, travel);
  });

  // Los toques de la sala y lo que hicieron en cada vuelta. Todas las pantallas llegan a lo mismo con la misma lista.
  const owners = content.owners ?? [];
  let taps: SceneTap[] = [];
  // Se pide varias veces por cuadro (cada vuelta a la vista, la vincha, el sonido): se recalcula solo si cambian los toques.
  const plays = new Map<number, Play>();
  const playFor = (lap: Lap): Play => {
    let play = plays.get(lap.index);
    if (!play) {
      const reaching = taps.filter((tap) => tap.at >= lap.start - REACH && tap.at < lap.start + lap.script.period);
      plays.set(lap.index, (play = playOf(lap.index, reaching, owners, course.lapAt, course.lap)));
      for (const old of plays.keys()) if (old < lap.index - SHOWN_LAPS) plays.delete(old);
    }
    return play;
  };
  /** Pose con el salto pedido encima, si en ese momento hay uno. */
  const posed = (time: number) => {
    const t = Math.max(0, time);
    const lap = course.lapAt(t);
    const start = hopStartAt(lap, playFor(lap), t - lap.start);
    return withHop(course.poseAt(t), start === null ? 0 : hopHeight(t - lap.start - start), S);
  };

  const propsRoot = node();
  slot(root, PROPS_ORDER).set([propsRoot]);
  const built = new Map<number, ReturnType<typeof buildLapProps>>();

  /** Resortes, cañones, portales, tirolesas, pinches, bichos, monedas y la meta de una vuelta. */
  function buildLapProps(lap: Lap) {
    const { script } = lap;
    const group = node();
    // Las vueltas a la vista son consecutivas y no más de SHOWN_LAPS: cada una cae en su propio tramo.
    let order = propsRoot.renderOrder + 1 + (lap.index % SHOWN_LAPS) * LAP_ORDER;
    const owned: { dispose(): void }[] = [];
    const put = <T extends THREE.Object3D>(parent: THREE.Object3D, object: T): T => {
      parent.add(object);
      object.traverse((child) => {
        child.renderOrder = order++;
        const mesh = child as THREE.Mesh;
        if (mesh.geometry) owned.push(mesh.geometry);
        if (mesh.material) {
          const paint = mesh.material as THREE.MeshBasicMaterial;
          paint.userData.base = paint.opacity;
          owned.push(paint);
        }
      });
      return object;
    };
    const visitGroup = (visit: number) => ({ holder: put(group, node()), span: lap.spans[visit]! });

    // Resortes hundidos en el piso, como una cama elástica: la tapa queda al ras y baja al comprimirse.
    const springBottom = 0.45 * S;
    const plate = 0.07 * S;
    const springs = script.springs.map(({ at, visit }) => {
      const { holder, span } = visitGroup(visit);
      holder.position.set(at.x, at.y, 0);
      put(holder, new THREE.Mesh(rect(-SPRING_HALF_WIDTH * S, springBottom, SPRING_HALF_WIDTH * S, springBottom + plate), material('#5c677d')));
      const coil = put(holder, node());
      coil.position.y = springBottom;
      const zig = [0, 1, 2, 3, 4, 5].map((k) => ({ x: (k % 2 === 0 ? -0.22 : 0.22) * S, y: -(k / 5) }));
      for (let k = 0; k < zig.length - 1; k++) {
        const a = zig[k]!;
        const b = zig[k + 1]!;
        const w = 0.03 * S;
        put(coil, new THREE.Mesh(polygon([{ x: a.x - w, y: a.y }, { x: a.x + w, y: a.y }, { x: b.x + w, y: b.y }, { x: b.x - w, y: b.y }]), material('#e5e5e5')));
      }
      const top = put(holder, new THREE.Mesh(rect(-SPRING_HALF_WIDTH * S, 0, SPRING_HALF_WIDTH * S, plate), material('#ef476f')));
      return { holder, span, coil, top };
    });

    const statics = [
      ...script.ziplines.map((zip) => {
        const zipShapes = new ColoredShapes();
        for (const top of [zip.from, zip.to]) {
          zipShapes.quad(strip({ x: top.x, y: top.y - 0.1 * S }, { x: top.x, y: top.y + ZIP_HEIGHT * S }, 0.09 * S), '#8d6e63');
          zipShapes.circle({ x: top.x, y: top.y - 0.1 * S }, 0.07 * S, '#5d4037', 1, 10);
        }
        zipShapes.quad(strip(zip.from, zip.to, 0.035 * S), '#e0e0e0');
        return { holder: put(group, zipShapes.mesh()), span: lap.spans[zip.visit]! };
      }),
      ...script.spikes.map((spike) => {
        const spikeShapes = new ColoredShapes();
        const along = { x: Math.cos(spike.angle), y: Math.sin(spike.angle) };
        const on = (u: number, up: number) => ({ x: spike.at.x + along.x * u * S + along.y * up * S, y: spike.at.y + along.y * u * S - along.x * up * S });
        spikeShapes.quad([on(-0.5, 0), on(0.5, 0), on(0.5, 0.08), on(-0.5, 0.08)], '#455a64');
        for (let k = 0; k < 4; k++) {
          const u = -0.5 + k * 0.25;
          spikeShapes.triangle(on(u, 0.06), on(u + 0.25, 0.06), on(u + 0.125, 0.42), '#cfd8dc');
          spikeShapes.triangle(on(u + 0.125, 0.06), on(u + 0.25, 0.06), on(u + 0.125, 0.42), '#90a4ae');
        }
        return { holder: put(group, spikeShapes.mesh()), span: lap.spans[spike.visit]! };
      }),
    ];

    // Portales: un óvalo parado sobre el piso, con un resplandor que late y chispas que giran.
    const portals = script.portals.flatMap((portal, i) =>
      [portal.from, portal.to].map((at, end) => {
        const { holder, span } = visitGroup(portal.visit);
        holder.position.set(at.x, at.y - 0.62 * S, 0);
        const glow = put(holder, circle(0.62 * S, end ? '#ff9f1c' : '#9b5de5', 0, 0, 0.3));
        glow.scale.set(0.7, 1.2, 1);
        put(holder, circle(0.62 * S, end ? '#ffbf69' : '#c77dff')).scale.set(0.6, 1, 1);
        put(holder, circle(0.52 * S, '#1a0b2e')).scale.set(0.58, 1, 1);
        const sparks = Array.from({ length: 3 }, () => put(holder, circle(0.05 * S, '#ffffff')));
        return { holder, span, glow, sparks, time: end ? portal.exit : portal.enter, phase: i + end * 0.5 };
      }),
    );

    // Cañones: el caño (que retrocede al disparar) sobre una rueda; humo y fogonazo en la boca.
    const cannons = script.cannons.map((cannon) => {
      const { holder, span } = visitGroup(cannon.visit);
      const axle = { x: cannon.base.x, y: cannon.base.y - CANNON_AXLE * S };
      const barrel = put(holder, node());
      barrel.position.set(axle.x, axle.y, 0);
      barrel.rotation.z = cannon.angle;
      const tube = put(barrel, node());
      put(tube, new THREE.Mesh(rect(-0.15 * S, -0.19 * S, CANNON_LENGTH * S, 0.19 * S), material('#37474f')));
      put(tube, new THREE.Mesh(rect(CANNON_LENGTH * 0.72 * S, -0.22 * S, CANNON_LENGTH * S, 0.22 * S), material('#263238')));
      put(tube, new THREE.Mesh(rect(0.1 * S, -0.2 * S, 0.2 * S, 0.2 * S), material('#ffd166')));
      put(holder, circle(0.26 * S, '#6d4c41', axle.x, axle.y));
      put(holder, circle(0.09 * S, '#3e2723', axle.x, axle.y));
      const flash = put(holder, circle(0.28 * S, '#ffd166', cannon.mouth.x, cannon.mouth.y));
      const smoke = Array.from({ length: CANNON_SMOKE }, () => put(holder, circle(0.16 * S, '#cfd8dc', cannon.mouth.x, cannon.mouth.y)));
      return { holder, span, tube, flash, smoke, cannon };
    });

    const critters = script.critters.map((critter) => {
      const { holder, span } = visitGroup(critter.visit);
      const shape = put(holder, node());
      const r = CRITTER_HEIGHT * 0.5 * S;
      put(shape, circle(r * 1.08, '#4a148c', 0, -r));
      put(shape, circle(r, '#8e44ad', 0, -r));
      put(shape, circle(r * 0.32, '#ffffff', r * 0.3, -r * 1.2));
      put(shape, circle(r * 0.15, '#1a1a2e', r * 0.38, -r * 1.2));
      put(shape, circle(r * 0.25, '#ffffff', -r * 0.15, -r * 1.25));
      put(shape, circle(r * 0.12, '#1a1a2e', -r * 0.08, -r * 1.25));
      return { holder, span, shape };
    });

    // Meta: mástil y bandera a cuadros.
    const pole = put(group, node());
    pole.position.set(script.goal.at.x, script.goal.at.y, 0);
    put(pole, new THREE.Mesh(rect(-0.03 * S, -1.5 * S, 0.03 * S, 0), material('#e5e5e5')));
    const flag = put(pole, node());
    // Espejada (scale.x negativo) crece hacia la izquierda: se cuelga del otro lado del mástil.
    flag.position.set(script.goal.facing * 0.03 * S, -1.5 * S, 0);
    const cell = 0.15 * S;
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++) put(flag, new THREE.Mesh(rect(c * cell, r * cell, (c + 1) * cell, (r + 1) * cell), material((r + c) % 2 ? '#111' : '#fff')));

    const coins = script.coins.map((coin) => {
      const { holder, span } = visitGroup(coin.visit);
      const face = put(holder, node());
      face.position.set(coin.at.x, coin.at.y, 0);
      put(face, circle(0.13 * S, '#e09f00'));
      put(face, circle(0.1 * S, '#ffd23f'));
      put(face, new THREE.Mesh(rect(-0.025 * S, -0.06 * S, 0.025 * S, 0.06 * S), material('#fff3b0')));
      const sparks = Array.from({ length: SPARKS }, () => put(holder, circle(0.04 * S, '#fff3b0')));
      return { holder, span, face, sparks, at: coin.at };
    });

    const stars = lap.stars.map((star) => {
      const holder = put(group, node());
      const glow = put(holder, new THREE.Mesh(polygon(starShape(0.42 * S)), material(STAR_COLOR, 0.25)));
      glow.position.set(star.at.x, star.at.y, 0);
      const face = put(holder, new THREE.Mesh(polygon(starShape(0.28 * S)), material(STAR_COLOR)));
      face.position.set(star.at.x, star.at.y, 0);
      const sparks = Array.from({ length: STAR_SPARKS }, () => put(holder, circle(0.06 * S, '#ffffff')));
      return { holder, glow, face, sparks, star };
    });

    /** Muestra lo que está a la vista con su fundido; devuelve el factor (0 si no se ve). */
    const show = (holder: THREE.Object3D, span: Span, t: number) => {
      const factor = visibility(span, t);
      holder.visible = factor > 0;
      if (holder.visible) fadeTo(holder, factor);
      return factor;
    };

    return {
      group,
      update(t: number) {
        const local = t - lap.start;
        springs.forEach(({ holder, span, coil, top }, i) => {
          if (!show(holder, span, t)) return;
          const sink = springCompression(script, local, i) * SPRING_DEPTH * S;
          top.position.y = sink;
          coil.scale.y = springBottom - sink - plate;
        });
        statics.forEach(({ holder, span }) => show(holder, span, t));

        portals.forEach(({ holder, span, glow, sparks, time: used, phase }) => {
          const factor = show(holder, span, t);
          if (!factor) return;
          const near = Math.max(0, 1 - Math.abs(local - used) / 0.5);
          glow.scale.set(0.7 + 0.08 * Math.sin(t * 5 + phase) + near * 0.25, 1.2 + near * 0.3, 1);
          (glow.material as THREE.MeshBasicMaterial).opacity = (0.3 + near * 0.5) * factor;
          sparks.forEach((spark, k) => {
            const angle = t * 3 + phase + (k * Math.PI * 2) / sparks.length;
            spark.position.set(Math.cos(angle) * 0.3 * S, Math.sin(angle) * 0.55 * S, 0);
          });
        });

        cannons.forEach(({ holder, span, tube, flash, smoke, cannon }, i) => {
          const factor = show(holder, span, t);
          if (!factor) return;
          const since = sinceFire(script, local, i);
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
            (puff.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - life) * factor;
          });
        });

        critters.forEach(({ holder, span, shape }, i) => {
          const critter = critterAt(script, local, i);
          const factor = visibility(span, t) * critter.opacity;
          holder.visible = factor > 0;
          if (!holder.visible) return;
          fadeTo(holder, factor);
          const bob = critter.flat < 1 ? 0 : Math.abs(Math.sin(t * 9 + i)) * 0.04 * S;
          holder.position.set(critter.position.x, critter.position.y - bob, 0);
          shape.scale.set(critter.facing * (critter.flat < 1 ? 1.5 : 1), critter.flat, 1);
        });

        if (show(pole, lap.flag, t)) flag.scale.x = script.goal.facing * (1 + 0.08 * Math.sin(t * 5));

        coins.forEach(({ holder, span, face, sparks, at }, i) => {
          const coin = coinState(script, local, i);
          const factor = show(holder, span, t);
          if (!factor) return;
          face.visible = coin.since === null;
          if (face.visible) face.scale.x = Math.max(0.15, Math.abs(Math.cos(t * 4 + i)));
          sparks.forEach((spark, k) => {
            const life = coin.since === null ? 1 : coin.since / 0.45;

            spark.visible = life < 1;
            if (!spark.visible) return;
            const angle = (k / SPARKS) * Math.PI * 2 + Math.PI / 4;
            spark.position.set(at.x + Math.cos(angle) * life * 0.4 * S, at.y + Math.sin(angle) * life * 0.4 * S - life * 0.25 * S, 0);
            (spark.material as THREE.MeshBasicMaterial).opacity = (1 - life) * factor;
          });
        });

        // Una estrella lista late con el color de la pantalla que la tocó; al agarrarla estalla en chispas de ese color.
        const play = playFor(lap);
        stars.forEach(({ holder, glow, face, sparks, star }, i) => {
          if (!show(holder, star.span, t)) return;
          const ready = play[i];
          const since = ready && local >= star.time ? local - star.time : null;
          face.visible = glow.visible = since === null;
          const armed = !!ready && t >= ready.tapped;
          if (since === null) {
            face.rotation.z = 0.25 * Math.sin(t * 2 + i);
            const paint = glow.material as THREE.MeshBasicMaterial;
            paint.color.set(armed ? colorFor(ready.device) : STAR_COLOR);
            paint.opacity = (armed ? 0.7 : 0.25) * visibility(star.span, t);
            glow.scale.setScalar(armed ? 1.35 + 0.25 * Math.sin(t * 14) : 1 + 0.12 * Math.sin(t * 6 + i));
          }
          sparks.forEach((spark, k) => {
            const life = since === null ? 1 : since / 0.6;
            spark.visible = life < 1;
            if (!spark.visible) return;
            const angle = (k / STAR_SPARKS) * Math.PI * 2;
            spark.position.set(star.at.x + Math.cos(angle) * life * 0.9 * S, star.at.y + Math.sin(angle) * life * 0.9 * S, 0);
            const paint = spark.material as THREE.MeshBasicMaterial;
            paint.color.set(k % 2 ? colorFor(ready!.device) : STAR_COLOR);
            paint.opacity = (1 - life) * visibility(star.span, t);
          });
        });
      },
      dispose() {
        propsRoot.remove(group);
        owned.forEach((d) => d.dispose());
      },
    };
  }

  const dust = Array.from({ length: DUST }, () => add(root, circle(0.09 * S, '#d8d2c4', 0, 0, 0.8)));
  const character = buildCharacter(add, root, S, posed);
  const pulley = add(root, circle(0.07 * S, '#5d4037'));

  // Todas las pantallas muestran la misma cuenta; la de la pantalla donde se agarró la moneda da un saltito.
  const counters = content.screens.map((quad) => {
    const center = { x: quad.reduce((sum, p) => sum + p.x, 0) / quad.length, y: quad.reduce((sum, p) => sum + p.y, 0) / quad.length };
    const corner = quad.reduce((best, p) => (p.x + p.y < best.x + best.y ? p : best));
    const height = 0.5 * S;
    const holder = add(root, node());
    holder.position.set(corner.x + (center.x - corner.x) * 0.14, corner.y + (center.y - corner.y) * 0.14, 0);
    const pad = 0.25 * height;
    const digitsX = 1.3 * height;
    add(holder, new THREE.Mesh(rect(-pad, -pad, digitsX + digitsWidth(COUNTER_DIGITS, height) + pad, height + pad), material('#000000', 0.35)));
    add(holder, circle(0.5 * height, '#e09f00', 0.5 * height, 0.5 * height));
    add(holder, circle(0.38 * height, '#ffd23f', 0.5 * height, 0.5 * height));
    const digits = buildDigits(add, holder, COUNTER_DIGITS, height, '#ffd23f');
    digits.group.position.x = digitsX;
    return { holder, digits };
  });
  /**
   * Cuánto crece el contador de cada pantalla por las monedas que se agarraron ahí hace poco. Con monedas seguidas se
   * queda con el mayor de los saltitos, así no vuelve de golpe a su tamaño cuando llega otra.
   */
  const bumps = (t: number) => {
    const lap = course.lapAt(t);
    const local = t - lap.start;
    const sizes = content.screens.map(() => 0);
    for (const coin of lap.script.coins) {
      const since = local - coin.time;
      if (since < 0 || since > COUNTER_POP) continue;
      // Una moneda en el aire puede quedar sobre la pantalla siguiente: se la anota la pantalla que la tiene adentro.
      const inside = content.screens.findIndex((quad) => insideQuad(quad, coin.at));
      const screen = inside >= 0 ? inside : lap.script.visits[coin.visit]!.screen;
      sizes[screen] = Math.max(sizes[screen]!, Math.sin((Math.PI * since) / COUNTER_POP));
    }
    return sizes;
  };
  let shownCoins = -1;

  const sounds = new WeakMap<HopperScript, SoundEvent[]>();
  const soundsOf = (script: HopperScript) => {
    let found = sounds.get(script);
    if (!found) sounds.set(script, (found = scriptSounds(script)));
    return found;
  };

  // Estrellas de cada pantalla desde que esta pantalla empezó a mirar. Cada una se anota apenas se agarra, porque la
  // sala después descarta el toque que la dejó lista.
  const scores = new Map<number, number>();
  const counted = new Map<number, Set<number>>();
  let firstUncounted: number | null = null;
  const scoreOf = (device: number, t: number) => {
    const current = course.lapAt(t);
    firstUncounted = Math.max(firstUncounted ?? current.index, current.index - COUNTED_LAPS);
    for (const index of counted.keys()) if (index < firstUncounted) counted.delete(index);
    for (let index = firstUncounted; index <= current.index; index++) {
      const lap = course.lap(index);
      const done = counted.get(index) ?? new Set<number>();
      counted.set(index, done);
      playFor(lap).forEach((ready, i) => {
        if (!ready || done.has(i) || lap.start + lap.stars[i]!.time > t) return;
        done.add(i);
        scores.set(ready.device, (scores.get(ready.device) ?? 0) + 1);
      });
    }
    // Al reanudar una pausa el tiempo vuelve un poco atrás: las vueltas ya contadas no se vuelven a contar.
    firstUncounted = Math.max(firstUncounted, current.index);
    return scores.get(device) ?? 0;
  };

  return {
    object: root,
    animated: true,
    background: '#0b1026',
    audio: {
      // Antes de arrancar el personaje espera quieto en t = 0: no suena nada.
      events(from, to) {
        const [start, end] = [Math.max(0, from), Math.max(0, to)];
        if (end <= start) return [];
        const found: SoundEvent[] = [];
        for (let index = course.lapAt(start).index; index <= course.lapAt(end).index; index++) {
          const lap = course.lap(index);
          const own: SoundEvent[] = playFor(lap).flatMap((ready, i) => {
            if (!ready) return [];
            const star = lap.stars[i]!;
            const takeoff = star.time - HOP_DURATION / 2;
            return [
              { kind: 'hop' as const, time: takeoff, at: course.poseAt(lap.start + takeoff).position },
              { kind: 'coin' as const, time: star.time, at: star.at },
            ];
          });
          for (const event of [...soundsOf(lap.script), ...own]) {
            const time = lap.start + event.time;
            if (time > start && time <= end) found.push({ ...event, time });
          }
        }
        return found;
      },
    },
    interaction: {
      setTaps(next) {
        if (JSON.stringify(next) === JSON.stringify(taps)) return;
        taps = next;
        plays.clear();
      },
      hint(device, time) {
        const screen = owners.indexOf(device);
        if (screen < 0) return null;
        const t = Math.max(0, time);
        const color = colorFor(device);
        const score = `⭐ ${scoreOf(device, t)}`;
        // El toque hace efecto un poco después: lo que importa es qué estrella dejaría lista entonces.
        const target = targetOf(screen, t + TAP_LEAD_MS / 1000, course.lapAt, course.lap);
        if (!target) return { text: `El Saltarín todavía no viene para tu pantalla · ${score}`, color, enabled: false };
        const ready = playFor(course.lap(target.lap))[target.star];
        if (ready && ready.tapped <= t + TAP_LEAD_MS / 1000) return { text: `¡Lista! Va a saltar a agarrar tu estrella · ${score}`, color, enabled: false };
        return { text: `Tocá y el Saltarín salta a agarrar la estrella de tu pantalla · ${score}`, color, enabled: true };
      },
    },
    update({ time }) {
      const t = Math.max(0, time);
      const pose = posed(t);
      character.update(t, pose);

      const coins = course.coinsAt(t);
      const bumped = bumps(t);
      counters.forEach(({ holder, digits }, screen) => {
        if (coins !== shownCoins) digits.set(coins);
        holder.scale.setScalar(1 + 0.3 * bumped[screen]!);
      });
      shownCoins = coins;
      pulley.visible = pose.action === 'hang';
      if (pulley.visible) pulley.position.set(pose.position.x, pose.position.y - ZIP_HEIGHT * S, 0);

      let cameraX = 0;
      for (let k = 0; k < CAMERA_SAMPLES; k++) cameraX += bodyCenter(course.poseAt(Math.max(0, t - (k * CAMERA_SECONDS) / CAMERA_SAMPLES)), S).x;
      worlds.forEach((world) => world.update(t, cameraX / CAMERA_SAMPLES));

      // Se arma lo de las vueltas que se ven y se libera lo de las que ya no.
      const shown = course.lapsShownAt(time);
      const keep = new Set(shown.map((lap) => lap.index));
      for (const [index, props] of built) {
        if (keep.has(index)) continue;
        props.dispose();
        built.delete(index);
      }
      for (const lap of shown) {
        let props = built.get(lap.index);
        if (!props) {
          props = buildLapProps(lap);
          propsRoot.add(props.group);
          built.set(lap.index, props);
        }
        props.update(time);
      }

      const current = course.lapAt(t);
      const landing = lastLanding(current.script, t - current.start);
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
    dispose() {
      built.forEach((props) => props.dispose());
      built.clear();
      dispose();
    },
  };
}
