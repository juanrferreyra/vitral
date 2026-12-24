import * as THREE from 'three';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import type { Content, SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent, SoundLoop } from '../../audio/cues';
import type { Layer } from '../../render/warpedRenderer';
import { circle, ColoredShapes, material, node, polygon, rect, sceneBuilder } from '../draw';
import { carModel, carShadow } from './car';
import { seededRandom } from '../random';
import { buildEnvironment, GRASS, SUN } from './environment';
import { buildRace, carAt, CARS, fastestLapAt, leaderLaps, MAX_BOOSTS, plausibleBoosts, RUNOFF, standings, type Race } from './race';
import { trackAt } from './track';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const CAR_COLORS = ['#ff3b47', '#2f8cff', '#ffd23f', '#22d68a', '#b86bff'];
const HELMETS = ['#ffffff', '#ffd23f', '#1b1d22', '#ffffff', '#ffd23f'];
const ACCENTS = ['#f2f4f7', '#ff8a2a', '#1b1d22', '#f2f4f7', '#22e0d0'];
const CAR_NAMES = ['rojo', 'azul', 'amarillo', 'verde', 'violeta'];
/** Lo que se suma a la primera carrera para que entre una con turbos y trompos de más antes de la siguiente. */
export const CYCLE_MARGIN = 4;
const CONFETTI = 90;
const CONFETTI_COLORS = ['#ff3b47', '#ffd23f', '#2f8cff', '#22d68a', '#ffffff', '#ff8fab'];
const LAMP_ON = new THREE.Color('#ff2433');
const LAMP_OFF = new THREE.Color('#3a0d12');
const DOT_ON = new THREE.Color('#f2f4f7');
const DOT_OFF = new THREE.Color('#2a2d33');
const FASTEST_LAP = '#b84dff';
/** Humo de gomas y polvo: cada auto deja una estela de nubes, una cada SMOKE_EVERY segundos, mientras derrapa. */
const SMOKE_PUFFS = 9;
const SMOKE_EVERY = 0.07;
const SMOKE_SECONDS = 0.6;
const SMOKE_FROM = 0.4;
const TYRE_SMOKE = new THREE.Color('#dcdde0');
const DUST = new THREE.Color('#c9b27c');
const ASPHALT = '#42454c';
const RUBBER = '#33363c';
/** Marchas: a qué fracción de la velocidad máxima se pasa a la siguiente. Entre cambio y cambio suben las vueltas. */
const GEARS = [0, 0.22, 0.36, 0.5, 0.63, 0.75, 0.86, 0.97, 1.4];
/** Lo que dura el festejo de la tribuna después de la llegada, y cuánto la entusiasma un cambio de puestos. */
const CHEER_SECONDS = 5;

/** Semilla de cada carrera: la primera es la de la sala y las siguientes salen de ella, así ninguna se repite. */
export const raceSeed = (seed: number, cycleIndex: number) => (cycleIndex <= 0 ? seed : (seed ^ Math.imul(cycleIndex, 0x9e3779b1)) >>> 0);

/** Vueltas del motor (0 a 1) según la velocidad: suben dentro de cada marcha y caen al pasar a la siguiente. */
export function revsAt(speed: number, topSpeed: number): number {
  const u = Math.max(0, speed / topSpeed);
  let gear = 0;
  while (gear < GEARS.length - 2 && u >= GEARS[gear + 1]!) gear++;
  const low = gear === 0 ? 0.2 : 0.55;
  return Math.min(1, low + ((1 - low) * (u - GEARS[gear]!)) / (GEARS[gear + 1]! - GEARS[gear]!));
}
const SKID_SECONDS = 0.6;
const SKID_OPACITY = 0.55;
const SHADOW_OPACITY = 0.28;
/** Lo que se suma al orden de dibujo de lo que va por arriba del puente, para quedar encima del tablero. */
const OVER_BRIDGE = 1_000_000;
const CONTACT_SPARKS = 16;
const SPARK_SECONDS = 0.45;
const BOOST_FLAME = '#7cf4ff';

/**
 * Gran Premio: autos que corren por un circuito que pasa por todas las pantallas. Cada carrera se simula entera antes
 * de largar, igual en cada pantalla, y es distinta de la anterior; después cada una solo la reproduce según el reloj
 * de la sala.
 */
export function grandPrixLayer(content: SceneContent): Layer | null {
  const plainRace = buildRace(content.path, content.scale, content.seed, { extend: CYCLE_MARGIN });
  if (!plainRace) return null;
  // Todas las vueltas duran lo mismo aunque los turbos cambien la carrera: así cada pantalla sabe cuándo empieza cada
  // una sin simular las anteriores, y quien se suma tarde ve lo mismo que el resto.
  const cycle = plainRace.period;
  // La carrera que se está mostrando. Lo que no depende de los turbos (pista, grilla, semáforo) se arma con la primera.
  let race = plainRace;
  const { track } = race;
  const S = content.scale;
  const onScreen = (p: Vec2) => (content.screens ?? []).some((quad) => insideQuad(quad, p));
  const random = seededRandom(content.seed ^ 0x9e3779b9);
  const { root, add, slot: reserve, dispose } = sceneBuilder();

  const samples = Array.from({ length: track.count + 1 }, (_, i) => trackAt(track, i * track.step));
  const offset = (p: { x: number; y: number; nx: number; ny: number }, lateral: number): Vec2 => ({ x: p.x + p.nx * lateral, y: p.y + p.ny * lateral });

  const asphalt = new ColoredShapes();
  for (let i = 0; i < track.count; i++) {
    const [a, b] = [samples[i]!, samples[i + 1]!];
    asphalt.quad([offset(a, -track.halfWidth), offset(b, -track.halfWidth), offset(b, track.halfWidth), offset(a, track.halfWidth)], ASPHALT);
  }
  // Por donde pasan todos queda la goma: una franja más oscura sobre la trazada, que se funde hacia los costados.
  const rubber = 0.42 * track.halfWidth;
  const within = (lateral: number) => Math.max(-track.halfWidth, Math.min(track.halfWidth, lateral));
  for (let i = 0; i < track.count; i++) {
    const [a, b] = [samples[i]!, samples[i + 1]!];
    const [la, lb] = [race.line[i]!, race.line[(i + 1) % track.count]!];
    for (const side of [-1, 1]) {
      const [a0, b0, a1, b1] = [offset(a, within(la)), offset(b, within(lb)), offset(a, within(la + side * rubber)), offset(b, within(lb + side * rubber))];
      asphalt.triangle(a0, b0, b1, RUBBER, RUBBER, ASPHALT);
      asphalt.triangle(a0, b1, a1, RUBBER, ASPHALT, ASPHALT);
    }
  }
  // Parches de asfalto más nuevo o más gastado, y la línea blanca de cada borde.
  for (let k = 0; k < Math.round(track.length / (0.5 * S)); k++) {
    const from = Math.floor(random() * track.count);
    const [l0, tone] = [(random() * 1.3 - 1) * track.halfWidth, random() < 0.5 ? '#3c3f46' : '#484b52'];
    for (let i = from; i < from + 4 + Math.floor(random() * 10); i++) {
      const [a, b] = [samples[i % track.count]!, samples[(i % track.count) + 1]!];
      asphalt.quad([offset(a, l0), offset(b, l0), offset(b, l0 + 0.7 * track.halfWidth), offset(a, l0 + 0.7 * track.halfWidth)], tone);
    }
  }
  for (let i = 0; i < track.count; i++) {
    const [a, b] = [samples[i]!, samples[i + 1]!];
    for (const side of [-1, 1]) {
      const [l0, l1] = [side * (track.halfWidth - 0.007 * S), side * (track.halfWidth - 0.002 * S)];
      asphalt.quad([offset(a, l0), offset(b, l0), offset(b, l1), offset(a, l1)], '#e4e6ea');
    }
  }
  add(root, asphalt.mesh());

  const kerb = track.kerbWidth;
  const kerbs = new ColoredShapes();
  // Cantidad par: así el último piano y el primero no quedan del mismo color en la costura del circuito.
  const stripes = 2 * Math.max(4, Math.round(track.length / (0.07 * S)));
  const perStripe = track.count / stripes;
  for (let k = 0; k < stripes; k++) {
    const [a, b] = [samples[Math.round(k * perStripe)]!, samples[Math.round((k + 1) * perStripe)]!];
    for (const side of [-1, 1]) {
      const edge = track.halfWidth * side;
      const outer = (track.halfWidth + kerb) * side;
      kerbs.quad([offset(a, edge), offset(b, edge), offset(b, outer), offset(a, outer)], k % 2 ? '#f2f4f7' : '#e0303a');
    }
  }
  add(root, kerbs.mesh());

  const startAt = (s: number) => trackAt(track, s);
  const checker = new ColoredShapes();
  const cells = Math.max(4, Math.round((2 * track.halfWidth) / (0.022 * S)));
  const cell = (2 * track.halfWidth) / cells;
  for (let row = 0; row < 2; row++) {
    const [a, b] = [startAt(race.startS + (row - 1) * cell), startAt(race.startS + row * cell)];
    for (let c = 0; c < cells; c++) {
      const [l0, l1] = [-track.halfWidth + c * cell, -track.halfWidth + (c + 1) * cell];
      checker.quad([offset(a, l0), offset(a, l1), offset(b, l1), offset(b, l0)], (row + c) % 2 ? '#111111' : '#ffffff');
    }
  }
  for (const slot of race.grid) {
    const [a, b] = [startAt(slot.s + race.carLength * 0.55), startAt(slot.s + race.carLength * 0.55 + 0.006 * S)];
    const [l0, l1] = [slot.lateral - race.carWidth * 0.8, slot.lateral + race.carWidth * 0.8];
    checker.quad([offset(a, l0), offset(a, l1), offset(b, l1), offset(b, l0)], '#e6e8eb');
    // Los costados del cajón de largada, hacia atrás.
    const back = startAt(slot.s + race.carLength * 0.25);
    for (const l of [l0, l1 - 0.004 * S]) checker.quad([offset(back, l), offset(back, l + 0.004 * S), offset(a, l + 0.004 * S), offset(a, l)], '#e6e8eb');
  }
  add(root, checker.mesh());

  // Semáforo y contador de vueltas. Lugares posibles, en orden: junto a la largada del lado de adentro (el que tiene
  // otro tramo de pista cerca), en el medio del circuito (el óvalo de una sola pantalla) y junto a la largada del lado
  // de afuera, que puede quedar fuera de toda pantalla. En cada uno se achica hasta que entre sin pisar la pista.
  const start = startAt(race.startS);
  const startIndex = Math.round(race.startS / track.step);
  const nearestOtherStretch = (side: number) => {
    const probe = offset(start, side * track.halfWidth * 2);
    let nearest = Infinity;
    for (let i = 0; i < track.count; i++) {
      const apart = Math.abs(i - startIndex);
      if (Math.min(apart, track.count - apart) < track.count / 8) continue;
      nearest = Math.min(nearest, Math.hypot(track.x[i]! - probe.x, track.y[i]! - probe.y));
    }
    return nearest;
  };
  const inner = nearestOtherStretch(-1) < nearestOtherStretch(1) ? -1 : 1;
  const centroid = { x: track.x.reduce((sum, v) => sum + v, 0) / track.count, y: track.y.reduce((sum, v) => sum + v, 0) / track.count };
  // Más allá de la escapatoria: un auto que hace un trompo no puede terminar encima del tablero.
  const reachable = track.halfWidth + kerb + RUNOFF * S + race.carLength / 2;
  const besideStart = (side: number) => (size: number) => offset(start, side * (reachable + 2.3 * size));
  const along = { x: -start.ny, y: start.nx };
  const panelFits = (center: Vec2, size: number) => {
    for (const u of [-5.4, -2.7, 0, 2.7, 5.4]) {
      for (const v of [-2, 0, 2]) {
        const corner = { x: center.x + along.x * u * size + start.nx * v * size, y: center.y + along.y * u * size + start.ny * v * size };
        for (let i = 0; i < track.count; i++) {
          if (Math.hypot(track.x[i]! - corner.x, track.y[i]! - corner.y) < reachable + 0.2 * size) return false;
        }
      }
    }
    return true;
  };
  const sizes = [1, 0.85, 0.7, 0.6].map((k) => k * 0.022 * S);
  const spots = [besideStart(inner), () => centroid, besideStart(-inner)];
  const candidates = spots.flatMap((spot) => sizes.map((size) => ({ center: spot(size), size }))).filter(({ center, size }) => panelFits(center, size));
  // En orden de recorrido del contorno: el entorno lo usa como cuadrilátero para esquivarlo.
  const panelCorners = (center: Vec2, size: number) =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({ x: center.x + (along.x * 5.4 * u! + start.nx * 2 * v!) * size, y: center.y + (along.y * 5.4 * u! + start.ny * 2 * v!) * size }));
  const wholeOnScreen = (center: Vec2, size: number) =>
    (content.screens ?? []).some((quad) => panelCorners(center, size).every((corner) => insideQuad(quad, corner)));
  // Mejor donde se ve entero: el centro del circuito puede caer en el hueco entre pantallas.
  const placement = candidates.find(({ center, size }) => wholeOnScreen(center, size)) ??
    candidates.find(({ center }) => onScreen(center)) ??
    candidates[0] ?? { center: besideStart(-inner)(sizes.at(-1)!), size: sizes.at(-1)! };
  const lamp = placement.size;
  const panel = add(root, node());
  panel.position.set(placement.center.x, placement.center.y, 0);
  panel.rotation.z = Math.atan2(start.nx, -start.ny);
  add(panel, new THREE.Mesh(rect(-5.4 * lamp, -2 * lamp, 5.4 * lamp, 2 * lamp), material('#15161a')));
  const lightsCenter = (race.lightsOn.length - 1) / 2;
  const lamps = race.lightsOn.map((_, k) => add(panel, circle(0.8 * lamp, LAMP_OFF, (k - lightsCenter) * 2 * lamp, -0.85 * lamp)));
  const dotStep = Math.min(1.1, 6.4 / race.laps) * lamp;
  const lapDots = Array.from({ length: race.laps }, (_, k) => add(panel, circle(Math.min(0.35 * lamp, dotStep * 0.36), DOT_OFF, -1.6 * lamp + (k - (race.laps - 1) / 2) * dotStep, 1.1 * lamp)));
  // Después de la largada, el semáforo pasa a ser la tabla de posiciones: un círculo del color de cada auto, en orden.
  const chips = Array.from({ length: CARS }, (_, car) => {
    const chip = add(panel, node());
    add(chip, circle(0.8 * lamp, CAR_COLORS[car]!));
    add(chip, circle(0.3 * lamp, HELMETS[car]!));
    chip.visible = false;
    return chip;
  });
  const slotX = (rank: number) => (rank - lightsCenter) * 2 * lamp;
  const rankAt = (t: number) => {
    const rank = new Array<number>(CARS);
    standings(race, t).forEach((car, position) => (rank[car] = position));
    return rank;
  };
  const flag = add(panel, node());
  flag.position.set(2.4 * lamp, 0.45 * lamp, 0);
  const flagCell = 0.5 * lamp;
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 4; c++) add(flag, new THREE.Mesh(rect(c * flagCell, r * flagCell, (c + 1) * flagCell, (r + 1) * flagCell), material((r + c) % 2 ? '#111111' : '#ffffff')));
  // Después de la bandera, para que no la tape cuando quien tiene la vuelta más rápida va último.
  const fastestMark = add(panel, circle(0.28 * lamp, FASTEST_LAP, 0, 0.35 * lamp));
  fastestMark.visible = false;

  const environment = buildEnvironment(add, root, {
    track,
    scale: S,
    screens: content.screens ?? [],
    start,
    panel: panelCorners(placement.center, placement.size),
    teamColors: CAR_COLORS,
    random,
  });

  // Huellas de goma donde alguien frenó de más: aparecen de a poco y quedan hasta que la carrera vuelve a empezar.
  const wheels = race.carWidth * 0.38;
  const mark = race.carWidth * 0.09;
  const beside = (pose: { position: Vec2; heading: number }, lateral: number): Vec2 => ({
    x: pose.position.x - Math.sin(pose.heading) * lateral,
    y: pose.position.y + Math.cos(pose.heading) * lateral,
  });
  const bridge = track.bridge;
  const onBridge = (distance: number) => {
    if (!bridge) return false;
    const s = distance - track.length * Math.floor(distance / track.length);
    return s > bridge.from - race.carLength && s < bridge.to + race.carLength;
  };
  const skidSlot = reserve(root);
  const skidsFor = (r: Race) =>
    r.incidents.map((incident) => {
      const strips = new ColoredShapes();
      // En un trompo las gomas marcan todo lo que desliza: como el auto gira, las huellas salen en rulos.
      const spin = incident.kind === 'spin';
      const length = spin ? (incident.settled ?? incident.end) - incident.start : Math.min(SKID_SECONDS, incident.end - incident.start);
      const steps = spin ? Math.max(10, Math.ceil(length / 0.03)) : 10;
      for (let k = 0; k < steps; k++) {
        const [a, b] = [carAt(r, incident.car, incident.start + (k * length) / steps), carAt(r, incident.car, incident.start + ((k + 1) * length) / steps)];
        for (const wheel of [-wheels, wheels]) {
          strips.quad([beside(a, wheel - mark), beside(b, wheel - mark), beside(b, wheel + mark), beside(a, wheel + mark)], '#15161a');
        }
      }
      const mesh = strips.mesh();
      return { incident, mesh, skidMaterial: mesh.material as THREE.MeshBasicMaterial, steps, length, lifted: onBridge(carAt(r, incident.car, incident.start + length / 2).distance) };
    });

  const winnerRing = add(root, new THREE.Mesh(new THREE.RingGeometry(race.carLength * 0.62, race.carLength * 0.75, 40), material('#ffd23f', 0)));
  const ringOrder = winnerRing.renderOrder;
  // La sombra gira con la silueta del auto, pero cae siempre hacia el mismo lado: el del sol.
  const sun = { x: SUN.x * 0.13 * race.carLength, y: SUN.y * 0.13 * race.carLength };
  const shadows = Array.from({ length: CARS }, () => add(root, carShadow(race.carLength, race.carWidth)));
  const cars = Array.from({ length: CARS }, (_, i) => {
    const { car, steering, treads } = carModel(race.carLength, race.carWidth, CAR_COLORS[i]!, ACCENTS[i]!, HELMETS[i]!);
    add(root, car);
    // El dibujo de las gomas tiene su propia opacidad (se borronea con la velocidad): queda fuera del desvanecido común.
    const ownOpacity = new Set<THREE.Material>(treads.map(({ bar }) => bar.material));
    const materials: THREE.MeshBasicMaterial[] = [];
    car.traverse((part) => {
      const paint = (part as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
      if (paint && !ownOpacity.has(paint)) materials.push(paint);
    });
    const brake = add(car, new THREE.Mesh(rect(-0.6 * race.carLength, -0.16 * race.carWidth, -0.5 * race.carLength, 0.16 * race.carWidth), material('#ff2a2a')));
    const flame = add(car, new THREE.Mesh(polygon([{ x: -0.52 * race.carLength, y: -0.12 * race.carWidth }, { x: -0.88 * race.carLength, y: 0 }, { x: -0.52 * race.carLength, y: 0.12 * race.carWidth }]), material(BOOST_FLAME)));
    flame.visible = false;
    // Chispas del fondo plano contra el asfalto, a fondo en las rectas.
    const scrapes = [0, 1, 2].map((k) => add(car, circle(race.carWidth * 0.07, k % 2 ? '#ffd23f' : '#fff3c4', (-0.52 - 0.13 * k) * race.carLength, 0)));
    const parts: THREE.Object3D[] = [shadows[i]!];
    car.traverse((part) => parts.push(part));
    return { car, materials, opacities: materials.map((m) => m.opacity), brake, flame, scrapes, steering, treads, parts, baseOrders: parts.map((part) => part.renderOrder) };
  });

  // Humo y polvo: no se guarda nada entre cuadros; cada nube sabe cuándo nació y se pregunta cómo iba el auto entonces.
  const puffs = Array.from({ length: CARS }, () => Array.from({ length: SMOKE_PUFFS }, () => add(root, circle(race.carWidth * 0.8, TYRE_SMOKE, 0, 0, 0))));
  const puffOrder = puffs.map((own) => own.map((puff) => puff.renderOrder));
  const effectSlot = reserve(root);
  // Las chispas salen de un sorteo propio de cada roce: así son iguales en todas las pantallas, aunque cada una haya
  // rearmado la carrera una cantidad distinta de veces.
  const contactsFor = (r: Race) =>
    r.incidents.flatMap((incident) => {
      if (incident.other === undefined) return [];
      const [a, b] = [carAt(r, incident.car, incident.start).position, carAt(r, incident.other, incident.start).position];
      const at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const scatter = seededRandom((content.seed ^ Math.round(incident.start * 60) * 7919) + incident.car);
      const lifted = onBridge(carAt(r, incident.car, incident.start).distance);
      const sparks = Array.from({ length: CONTACT_SPARKS }, (_, k) => {
        const angle = (k / CONTACT_SPARKS) * Math.PI * 2 + scatter() * 0.6;
        const speed = (0.6 + scatter() * 0.8) * r.carLength * 2.2;
        // Una de cada cuatro no es chispa sino un pedazo de carrocería, más grande y más lento.
        const debris = k % 4 === 3;
        const mesh = circle(r.carWidth * (debris ? 0.2 : 0.12), debris ? (k % 8 === 3 ? CAR_COLORS[incident.car]! : '#1d1f25') : k % 2 ? '#ffd23f' : '#fff6d5');
        mesh.visible = false;
        return { mesh, vx: Math.cos(angle) * speed * (debris ? 0.6 : 1), vy: Math.sin(angle) * speed * (debris ? 0.6 : 1) };
      });
      return [{ time: incident.start, at, sparks, lifted }];
    });

  // Puente del 8: se agrega después de los autos, el humo y las chispas, así tapa lo que pasa por abajo; lo de arriba se sube
  // por encima del tablero en cada cuadro.
  if (bridge) {
    const deck = new ColoredShapes();
    const deckShadow = new ColoredShapes();
    const steps = Math.max(4, Math.ceil((bridge.to - bridge.from) / track.step));
    const width = track.halfWidth + kerb;
    const rail = 0.012 * S;
    const drop = { x: SUN.x * 0.05 * S, y: SUN.y * 0.05 * S };
    const lowered = (p: Vec2) => ({ x: p.x + drop.x, y: p.y + drop.y });
    for (let k = 0; k < steps; k++) {
      const [a, b] = [trackAt(track, bridge.from + ((bridge.to - bridge.from) * k) / steps), trackAt(track, bridge.from + ((bridge.to - bridge.from) * (k + 1)) / steps)];
      const band = (l0: number, l1: number) => [offset(a, l0), offset(b, l0), offset(b, l1), offset(a, l1)];
      deckShadow.quad(band(-width, width).map(lowered), '#000000');
      deck.quad(band(-width, width), '#4b505b');
      deck.quad(band(-width, rail - width), '#d5d9e0');
      deck.quad(band(width - rail, width), '#d5d9e0');
    }
    // Juntas de dilatación en las cabeceras: marcan dónde empieza el puente.
    for (const [at, toward] of [[bridge.from, 1], [bridge.to, -1]] as const) {
      const [a, b] = [trackAt(track, at), trackAt(track, at + toward * rail * 1.5)];
      deck.quad([offset(a, -width), offset(b, -width), offset(b, width), offset(a, width)], '#2b2e35');
    }
    add(root, deckShadow.mesh()).material.opacity = 0.3;
    add(root, deck.mesh());
  }

  const confettiPositions = new Float32Array(CONFETTI * 3);
  const confettiColors = new Float32Array(CONFETTI * 3);
  const confettiMotion = Array.from({ length: CONFETTI }, (_, i) => {
    const angle = random() * Math.PI * 2;
    const speed = (0.25 + random() * 0.6) * S;
    new THREE.Color(CONFETTI_COLORS[i % CONFETTI_COLORS.length]!).toArray(confettiColors, i * 3);
    return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, wobble: random() * Math.PI * 2 };
  });
  const confettiGeometry = new THREE.BufferGeometry();
  confettiGeometry.setAttribute('position', new THREE.BufferAttribute(confettiPositions, 3));
  confettiGeometry.setAttribute('color', new THREE.BufferAttribute(confettiColors, 3));
  const confettiMaterial = new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, vertexColors: true, transparent: true, depthTest: false, depthWrite: false });
  const confetti = add(root, new THREE.Points(confettiGeometry, confettiMaterial));

  // Las luces suenan donde está el semáforo (o en la grilla, si quedó fuera de las pantallas), la llegada en la meta y
  // las gomas donde alguien se equivoca; el motor de cada auto, mientras está en la pantalla.
  const lightsAt = onScreen(placement.center) ? placement.center : start;
  const winnerOf = (r: Race) => {
    const car = r.podium[0];
    return { winner: car, winnerTime: car === undefined ? Infinity : r.finish[car]! };
  };
  const soundCache = new WeakMap<Race, SoundEvent[]>();
  const soundsFor = (r: Race): SoundEvent[] => {
    const known = soundCache.get(r);
    if (known) return known;
    const { winnerTime } = winnerOf(r);
    const events: SoundEvent[] = [
      ...r.lightsOn.map((time): SoundEvent => ({ kind: 'light', time, at: lightsAt })),
      { kind: 'go', time: r.lightsOut, at: lightsAt },
      ...(Number.isFinite(winnerTime) ? [{ kind: 'finish' as const, time: winnerTime, at: start }] : []),
      // Un trompo chilla más largo y más grave que una frenada pasada.
      ...r.incidents.map((incident): SoundEvent => ({ kind: 'skid', time: incident.start, at: carAt(r, incident.car, incident.start).position, pitch: incident.kind === 'spin' ? 0.8 : 1.15 })),
      ...r.incidents.flatMap((incident): SoundEvent[] => {
        if (incident.other === undefined) return [];
        const [a, b] = [carAt(r, incident.car, incident.start).position, carAt(r, incident.other, incident.start).position];
        return [{ kind: 'bump', time: incident.start, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }];
      }),
    ];
    soundCache.set(r, events);
    return events;
  };

  // Los toques de la sala, y la carrera de cada vuelta con los turbos que pidieron en ella. Todas las pantallas
  // simulan lo mismo con la misma lista; como un toque hace efecto un poco en el futuro, casi siempre llega antes.
  let taps: SceneTap[] = [];
  const tapped = new Map<number, { key: string; race: Race }>();
  // La carrera de cada vuelta sin turbos: otra semilla, así que otra grilla, otros pilotos y otros errores, pero la
  // misma duración que la primera para que todas las pantallas sepan cuándo larga cada una.
  const bases = new Map<number, Race>([[0, plainRace]]);
  const baseFor = (cycleIndex: number): Race => {
    const index = Math.max(0, cycleIndex);
    const known = bases.get(index);
    if (known) return known;
    const built = buildRace(content.path, content.scale, raceSeed(content.seed, index), { until: cycle }) ?? plainRace;
    bases.set(index, built);
    for (const old of bases.keys()) if (old !== 0 && Math.abs(old - index) > 1) bases.delete(old);
    return built;
  };
  const raceFor = (cycleIndex: number): Race => {
    const from = cycleIndex * cycle;
    const base = baseFor(cycleIndex);
    const own = taps.filter((tap) => tap.at >= from && tap.at < from + cycle).map((tap) => ({ car: tap.device % CARS, time: tap.at - from }));
    // Cada carrera se simula entera desde la largada, y en un celular eso tarda: un toque que no cambia los turbos
    // (antes de la largada, encima de otro, de más) no la vuelve a simular.
    const boosts = plausibleBoosts(own, base.lightsOut);
    if (!boosts.length) return base;
    const key = JSON.stringify(boosts);
    const known = tapped.get(cycleIndex);
    if (known?.key === key) return known.race;
    const built = buildRace(content.path, content.scale, raceSeed(content.seed, cycleIndex), { taps: own, until: cycle }) ?? base;
    tapped.set(cycleIndex, { key, race: built });
    for (const old of tapped.keys()) if (old < cycleIndex - 1) tapped.delete(old);
    return built;
  };
  const at = (time: number) => {
    const cycleIndex = Math.floor(time / cycle);
    return { r: raceFor(cycleIndex), t: time - cycleIndex * cycle };
  };
  /** Cuánto se entusiasma la tribuna, de 0 a 1: murmura antes de largar, grita en cada cambio de puestos y estalla en la llegada. */
  const excitementAt = (r: Race, t: number) => {
    if (t < r.lightsOut) return 0.2;
    const sinceWin = t - winnerOf(r).winnerTime;
    if (sinceWin >= 0) return Math.max(0.35, 1 - 0.65 * (sinceWin / CHEER_SECONDS));
    const [now, before] = [standings(r, t), standings(r, t - 1.2)];
    return now.some((car, position) => before[position] !== car) ? 0.75 : 0.4;
  };
  const boostingAt = (r: Race, car: number, t: number) => r.boosts.some((boost) => boost.car === car && t >= boost.start && t < boost.end);

  // Lo que depende de cómo salió la carrera se rearma cuando un turbo la cambia, en su lugar del orden de dibujo.
  let skids: ReturnType<typeof skidsFor> = [];
  let contacts: ReturnType<typeof contactsFor> = [];
  let { winner, winnerTime } = winnerOf(race);
  let decorated: Race | null = null;
  const decorate = (r: Race) => {
    decorated = r;
    race = r;
    ({ winner, winnerTime } = winnerOf(r));
    skids = skidsFor(r);
    skidSlot.set(skids.map(({ mesh }) => mesh));
    skids.forEach(({ mesh, lifted }) => lifted && (mesh.renderOrder += OVER_BRIDGE));
    contacts = contactsFor(r);
    effectSlot.set(contacts.flatMap(({ sparks }) => sparks.map(({ mesh }) => mesh)));
    contacts.forEach(({ sparks, lifted }) => lifted && sparks.forEach(({ mesh }) => (mesh.renderOrder += OVER_BRIDGE)));
  };
  decorate(plainRace);

  return {
    object: root,
    animated: true,
    background: GRASS,
    audio: {
      events(from, to) {
        const found: SoundEvent[] = [];
        for (let k = Math.floor(from / cycle); k * cycle <= to; k++) {
          for (const event of soundsFor(raceFor(k))) {
            const time = k * cycle + event.time;
            if (time > from && time <= to) found.push({ ...event, time });
          }
        }
        return found;
      },
      loops(time) {
        const { r, t } = at(time);
        const fade = Math.max(0, Math.min(1, t / 0.4, (r.period - t) / 0.7));
        const engines = Array.from({ length: CARS }, (_, i): SoundLoop => {
          const pose = carAt(r, i, t);
          const waiting = t < r.lightsOut;
          // En la grilla aceleran en vacío, cada uno a su ritmo; en carrera las vueltas siguen a la velocidad y las marchas.
          const blip = Math.max(0, Math.sin(t * (4 + 0.5 * i) + i * 1.7));
          return {
            id: `car${i}`,
            kind: 'engine',
            at: pose.position,
            level: 0.85 * fade * (t >= r.finish[i]! ? 0.7 : 1),
            rate: waiting ? 0.12 + 0.6 * blip * blip * (t >= r.lightsOn[0]! ? 1 : 0.35) : pose.slide >= 1 ? 0.25 : revsAt(pose.speed, r.topSpeed),
            load: waiting ? 0.6 : pose.braking || pose.slide >= 1 ? 0.12 : 1,
            squeal: waiting ? 0 : Math.max(0, Math.min(1, (pose.slide - 0.35) / 0.5)),
            pitch: 0.92 + i * 0.04,
          };
        });
        return environment.stand ? [...engines, { id: 'crowd', kind: 'crowd', at: environment.stand, level: fade * excitementAt(r, t) }] : engines;
      },
    },
    interaction: {
      setTaps(next) {
        taps = next;
      },
      hint(device, time) {
        const car = device % CARS;
        const { r, t } = at(Math.max(0, time));
        const [name, color] = [CAR_NAMES[car]!, CAR_COLORS[car]!];
        const used = r.boosts.filter((boost) => boost.car === car && boost.start <= t);
        const left = MAX_BOOSTS - used.length;
        if (used.some((boost) => t < boost.end)) return { text: `¡Turbo al ${name}!`, color, enabled: false };
        if (t < r.lightsOut) return { text: `Sos el auto ${name}: tocá la pantalla para darle turbo`, color, enabled: false };
        if (t >= r.finish[car]!) return { text: `El ${name} llegó ${r.podium.indexOf(car) + 1}°`, color, enabled: false };
        if (left <= 0) return { text: `El ${name} ya usó sus turbos`, color, enabled: false };
        return { text: `Tocá: turbo al ${name} (${left})`, color, enabled: true };
      },
    },
    update({ time }) {
      const current = at(time);
      if (current.r !== decorated) decorate(current.r);
      const { t } = current;
      // Aparecen en la grilla al empezar y se desvanecen al final, antes de volver a empezar.
      const fade = Math.max(0, Math.min(1, t / 0.4, (race.period - t) / 0.7));

      // La carrera que viene se simula mientras esta se apaga: un tirón ahí no se nota.
      if (t > cycle - 1.5) baseFor(Math.floor(time / cycle) + 1);
      let passing = 0;
      cars.forEach(({ car, materials, opacities, brake, flame, scrapes, steering, treads, parts, baseOrders }, i) => {
        const pose = carAt(race, i, t);
        const lift = onBridge(pose.distance) ? OVER_BRIDGE : 0;
        parts.forEach((part, k) => (part.renderOrder = baseOrders[k]! + lift));
        car.position.set(pose.position.x, pose.position.y, 0);
        car.rotation.z = pose.heading;
        const shadow = shadows[i]!;
        shadow.position.set(pose.position.x + sun.x, pose.position.y + sun.y, 0);
        shadow.rotation.z = pose.heading;
        shadow.material.opacity = SHADOW_OPACITY * fade;
        materials.forEach((m, k) => (m.opacity = opacities[k]! * fade));
        brake.visible = pose.braking && fade > 0.5;
        flame.visible = boostingAt(race, i, t) && fade > 0.5;
        flame.scale.x = 1 + 0.25 * Math.sin(t * 40 + i);
        scrapes.forEach((scrape, k) => {
          scrape.visible = fade > 0.5 && pose.speed > 0.93 * race.topSpeed && Math.sin(t * 43 + i * 5 + k * 2.1) > 0.35;
          scrape.position.y = Math.sin(t * 61 + k * 1.7) * 0.12 * race.carWidth;
        });
        if (environment.stand && Math.hypot(pose.position.x - environment.stand.x, pose.position.y - environment.stand.y) < 0.35 * S) passing = 1;
        puffs[i]!.forEach((puff, k) => {
          const born = (Math.floor(t / SMOKE_EVERY) - k) * SMOKE_EVERY;
          const age = t - born;
          const then = born > 0 && age < SMOKE_SECONDS ? carAt(race, i, born) : null;
          puff.visible = !!then && then.slide > SMOKE_FROM;
          if (!then || !puff.visible) return;
          // Sale de las ruedas de atrás y se queda donde nació, agrandándose; afuera del asfalto es polvo.
          puff.position.set(then.position.x - Math.cos(then.heading) * 0.3 * race.carLength, then.position.y - Math.sin(then.heading) * 0.3 * race.carLength, 0);
          puff.scale.setScalar(0.5 + age * 2.4);
          puff.renderOrder = puffOrder[i]![k]! + (onBridge(then.distance) ? OVER_BRIDGE : 0);
          const paint = puff.material as THREE.MeshBasicMaterial;
          paint.color.copy(Math.abs(then.lateral) > track.halfWidth + 0.5 * kerb ? DUST : TYRE_SMOKE);
          paint.opacity = 0.42 * Math.min(1, (then.slide - SMOKE_FROM) / 0.3) * (1 - age / SMOKE_SECONDS) * fade;
        });
        steering.forEach((wheel) => (wheel.rotation.z = pose.steer));
        // Rápido, el dibujo giraría más de lo que muestra un cuadro y parecería ir para atrás: se borronea, como en la tele.
        const rolling = Math.max(0, Math.min(1, 1 - (pose.speed - 0.05 * S) / (0.13 * S)));
        for (const { bar, from, span, offset } of treads) {
          bar.visible = rolling > 0 && fade > 0;
          if (!bar.visible) continue;
          const turned = pose.distance / span + offset;
          bar.position.x = from + (turned - Math.floor(turned)) * span;
          bar.material.opacity = rolling * fade;
        }
      });

      for (const { incident, mesh, skidMaterial, steps, length } of skids) {
        skidMaterial.opacity = SKID_OPACITY * fade;
        const drawn = Math.max(0, Math.min(steps, Math.ceil(((t - incident.start) / length) * steps)));
        mesh.visible = drawn > 0;
        mesh.geometry.setDrawRange(0, drawn * 12);
      }

      for (const { time: hit, at, sparks } of contacts) {
        const age = t - hit;
        const flying = age >= 0 && age < SPARK_SECONDS;
        for (const spark of sparks) {
          spark.mesh.visible = flying;
          if (!flying) continue;
          const travel = (1 - Math.exp(-age * 5)) / 5;
          spark.mesh.position.set(at.x + spark.vx * travel, at.y + spark.vy * travel, 0);
          (spark.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - age / SPARK_SECONDS) * fade;
        }
      }

      const racing = t >= race.lightsOut + 0.8;
      lamps.forEach((light, k) => {
        const on = t >= race.lightsOn[k]! && t < race.lightsOut;
        (light.material as THREE.MeshBasicMaterial).color.copy(on ? LAMP_ON : LAMP_OFF);
        light.visible = !racing;
      });
      // Cada círculo se desliza a su puesto nuevo promediando dónde estuvo en los últimos instantes; el que acaba de
      // ganar un puesto se agranda un momento.
      const ranks = [0, 0.1, 0.2, 0.3].map((back) => rankAt(Math.max(0, t - back)));
      const before = rankAt(Math.max(0, t - 0.7));
      chips.forEach((chip, car) => {
        chip.visible = racing;
        chip.position.set(ranks.reduce((sum, rank) => sum + slotX(rank[car]!), 0) / ranks.length, -0.85 * lamp, 0);
        chip.scale.setScalar(ranks[0]![car]! < before[car]! ? 1.25 : 1);
      });
      const fastest = fastestLapAt(race, t);
      fastestMark.visible = racing && fastest !== null;
      if (fastest !== null) fastestMark.position.x = chips[fastest]!.position.x;
      const laps = leaderLaps(race, t);
      const lastLap = laps >= race.laps - 1 && t > race.lightsOut;
      lapDots.forEach((dot, k) => {
        const done = k < laps;
        const blink = lastLap && k === race.laps - 1 && t < winnerTime && Math.floor(t * 3) % 2 === 0;
        (dot.material as THREE.MeshBasicMaterial).color.copy(done || blink ? DOT_ON : DOT_OFF);
      });
      flag.visible = lastLap;
      flag.scale.set(1 + 0.12 * Math.sin(t * 9), 1, 1);
      flag.rotation.z = 0.08 * Math.sin(t * 5);

      const sinceWin = t - winnerTime;
      environment.update(t, sinceWin >= 0 && sinceWin < CHEER_SECONDS ? fade : 0, passing);
      const ringMaterial = winnerRing.material as THREE.MeshBasicMaterial;
      if (winner !== undefined && sinceWin >= 0) {
        const pose = carAt(race, winner, t);
        winnerRing.position.set(pose.position.x, pose.position.y, 0);
        winnerRing.renderOrder = ringOrder + (onBridge(pose.distance) ? OVER_BRIDGE : 0);
        winnerRing.scale.setScalar(1 + 0.12 * Math.sin(sinceWin * 8));
        ringMaterial.opacity = 0.9 * fade;
      } else ringMaterial.opacity = 0;

      confetti.visible = sinceWin >= 0 && sinceWin < 3.5;
      if (confetti.visible) {
        const spread = (1 - Math.exp(-sinceWin * 1.6)) / 1.6;
        confettiMotion.forEach((m, i) => {
          confettiPositions[i * 3] = start.x + m.vx * spread + Math.sin(sinceWin * 6 + m.wobble) * 0.01 * S;
          confettiPositions[i * 3 + 1] = start.y + m.vy * spread + Math.cos(sinceWin * 5 + m.wobble) * 0.01 * S;
        });
        confettiGeometry.attributes.position!.needsUpdate = true;
        confettiMaterial.opacity = Math.min(1, (3.5 - sinceWin) / 1.2);
      }
    },
    dispose,
  };
}
