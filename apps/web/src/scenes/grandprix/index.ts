import * as THREE from 'three';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import type { Content, SceneTap } from '@vitral/shared/protocol';
import type { SoundEvent } from '../../audio/cues';
import type { Layer } from '../../render/warpedRenderer';
import { circle, ColoredShapes, material, node, polygon, rect, sceneBuilder } from '../draw';
import { seededRandom } from '../random';
import { buildEnvironment, SUN } from './environment';
import { buildRace, carAt, CARS, fastestLapAt, leaderLaps, MAX_BOOSTS, plausibleBoosts, standings, type Incident, type Race } from './race';
import { trackAt } from './track';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const CAR_COLORS = ['#ff3b47', '#2f8cff', '#ffd23f', '#22d68a', '#b86bff'];
const HELMETS = ['#ffffff', '#ffd23f', '#1b1d22', '#ffffff', '#ffd23f'];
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
const SMOKE_PUFFS = 6;
const SMOKE_SECONDS = 0.9;
const SKID_SECONDS = 0.6;
const SKID_OPACITY = 0.55;
const SHADOW_OPACITY = 0.28;
/** Lo que se suma al orden de dibujo de lo que va por arriba del puente, para quedar encima del tablero. */
const OVER_BRIDGE = 1_000_000;
const CONTACT_SPARKS = 8;
const SPARK_SECONDS = 0.45;
const BOOST_FLAME = '#7cf4ff';

interface CarModel {
  car: THREE.Object3D;
  /** Ruedas delanteras: doblan alrededor de su centro. */
  steering: THREE.Object3D[];
  /** Franjas del dibujo de las gomas: avanzan con lo que rueda el auto, dentro de su rueda. */
  treads: { bar: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; from: number; span: number; offset: number }[];
}

/** Auto de Fórmula visto desde arriba, con la trompa hacia +x. */
function carModel(length: number, width: number, color: string, helmet: string): CarModel {
  const car = node();
  const L = length;
  const W = width;
  const steering: THREE.Object3D[] = [];
  const treads: CarModel['treads'] = [];
  const part = (geometry: THREE.BufferGeometry, paint: string, opacity = 1) => car.add(new THREE.Mesh(geometry, material(paint, opacity)));
  for (const [x0, x1, front] of [[-0.42, -0.2, false], [0.2, 0.36, true]] as const) {
    for (const side of [-1, 1]) {
      const wheel = node();
      wheel.position.set(((x0 + x1) / 2) * L, side * 0.4 * W, 0);
      car.add(wheel);
      const [half, thick, bar] = [((x1 - x0) / 2) * L, 0.1 * W, 0.025 * L];
      wheel.add(new THREE.Mesh(rect(-half, -thick, half, thick), material('#15161a')));
      for (const offset of [0, 0.5]) {
        const tread = new THREE.Mesh(rect(-bar, -thick, bar, thick), material('#454a54'));
        wheel.add(tread);
        treads.push({ bar: tread, from: -half + bar, span: 2 * (half - bar), offset });
      }
      if (front) steering.push(wheel);
    }
  }
  part(rect(-0.5 * L, -0.42 * W, -0.38 * L, 0.42 * W), '#1b1d22');
  part(
    polygon([
      { x: -0.4 * L, y: 0 },
      { x: -0.4 * L, y: -0.2 * W },
      { x: -0.12 * L, y: -0.32 * W },
      { x: 0.12 * L, y: -0.2 * W },
      { x: 0.46 * L, y: -0.07 * W },
      { x: 0.46 * L, y: 0.07 * W },
      { x: 0.12 * L, y: 0.2 * W },
      { x: -0.12 * L, y: 0.32 * W },
      { x: -0.4 * L, y: 0.2 * W },
    ]),
    color,
  );
  part(rect(0.4 * L, -0.45 * W, 0.5 * L, 0.45 * W), color);
  part(rect(0.16 * L, -0.05 * W, 0.4 * L, 0.05 * W), '#ffffff', 0.85);
  car.add(circle(0.13 * W, helmet, -0.04 * L, 0));
  return { car, steering, treads };
}

/**
 * Sombra del auto: su silueta en franjas que no se pisan, para que la transparencia no oscurezca dos veces donde se
 * superpondrían dos piezas.
 */
function carShadow(length: number, width: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const shapes = new ColoredShapes();
  const bands = [[-0.5, -0.42, 0.42], [-0.42, -0.2, 0.5], [-0.2, 0.2, 0.32], [0.2, 0.36, 0.5], [0.36, 0.4, 0.1], [0.4, 0.5, 0.45]] as const;
  for (const [x0, x1, half] of bands) {
    const [a, b] = [x0 * length, x1 * length];
    const h = half * width;
    shapes.quad([{ x: a, y: -h }, { x: b, y: -h }, { x: b, y: h }, { x: a, y: h }], '#000000');
  }
  return shapes.mesh();
}

/**
 * Gran Premio: autos que corren por un circuito que pasa por todas las pantallas. La carrera se simula entera al
 * cargar la escena, igual en cada pantalla; después cada una solo la reproduce según el reloj de la sala.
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
    asphalt.quad([offset(a, -track.halfWidth), offset(b, -track.halfWidth), offset(b, track.halfWidth), offset(a, track.halfWidth)], '#3a3e46');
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
  const besideStart = (side: number) => (size: number) => offset(start, side * (track.halfWidth + kerb + 2.3 * size));
  const along = { x: -start.ny, y: start.nx };
  const panelFits = (center: Vec2, size: number) => {
    for (const u of [-5.4, -2.7, 0, 2.7, 5.4]) {
      for (const v of [-2, 0, 2]) {
        const corner = { x: center.x + along.x * u * size + start.nx * v * size, y: center.y + along.y * u * size + start.ny * v * size };
        for (let i = 0; i < track.count; i++) {
          if (Math.hypot(track.x[i]! - corner.x, track.y[i]! - corner.y) < track.halfWidth + kerb + 0.2 * size) return false;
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
      const steps = 10;
      const length = Math.min(SKID_SECONDS, incident.end - incident.start);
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
    const { car, steering, treads } = carModel(race.carLength, race.carWidth, CAR_COLORS[i]!, HELMETS[i]!);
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
    const parts: THREE.Object3D[] = [shadows[i]!];
    car.traverse((part) => parts.push(part));
    return { car, materials, opacities: materials.map((m) => m.opacity), brake, flame, steering, treads, parts, baseOrders: parts.map((part) => part.renderOrder) };
  });

  const puffBorn = (incident: Incident, puff: number) =>
    incident.start + (puff * (incident.kind === 'spin' ? incident.end - incident.start : SKID_SECONDS)) / SMOKE_PUFFS;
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
        const mesh = circle(r.carWidth * 0.14, k % 2 ? '#ffd23f' : '#fff6d5');
        mesh.visible = false;
        return { mesh, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed };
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
  // las gomas donde alguien se equivoca; cada auto, al entrar a una pantalla.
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
      ...r.incidents.map((incident): SoundEvent => ({ kind: 'skid', time: incident.start, at: carAt(r, incident.car, incident.start).position })),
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
  const raceFor = (cycleIndex: number): Race => {
    const from = cycleIndex * cycle;
    const own = taps.filter((tap) => tap.at >= from && tap.at < from + cycle).map((tap) => ({ car: tap.device % CARS, time: tap.at - from }));
    // Cada carrera se simula entera desde la largada, y en un celular eso tarda: un toque que no cambia los turbos
    // (antes de la largada, encima de otro, de más) no la vuelve a simular.
    const boosts = plausibleBoosts(own, plainRace.lightsOut);
    if (!boosts.length) return plainRace;
    const key = JSON.stringify(boosts);
    const known = tapped.get(cycleIndex);
    if (known?.key === key) return known.race;
    const built = buildRace(content.path, content.scale, content.seed, { taps: own, until: cycle }) ?? plainRace;
    tapped.set(cycleIndex, { key, race: built });
    for (const old of tapped.keys()) if (old < cycleIndex - 1) tapped.delete(old);
    return built;
  };
  const at = (time: number) => {
    const cycleIndex = Math.floor(time / cycle);
    return { r: raceFor(cycleIndex), t: time - cycleIndex * cycle };
  };
  const boostingAt = (r: Race, car: number, t: number) => r.boosts.some((boost) => boost.car === car && t >= boost.start && t < boost.end);

  // Lo que depende de cómo salió la carrera se rearma cuando un turbo la cambia, en su lugar del orden de dibujo.
  let skids: ReturnType<typeof skidsFor> = [];
  let smoke: THREE.Mesh[] = [];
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
    smoke = r.incidents.flatMap(() => Array.from({ length: SMOKE_PUFFS }, () => circle(r.carWidth, '#d9dadc', 0, 0, 0)));
    contacts = contactsFor(r);
    effectSlot.set([...smoke, ...contacts.flatMap(({ sparks }) => sparks.map(({ mesh }) => mesh))]);
    r.incidents.forEach((incident, k) => {
      for (let puff = 0; puff < SMOKE_PUFFS; puff++) {
        if (onBridge(carAt(r, incident.car, puffBorn(incident, puff)).distance)) smoke[k * SMOKE_PUFFS + puff]!.renderOrder += OVER_BRIDGE;
      }
    });
    contacts.forEach(({ sparks, lifted }) => lifted && sparks.forEach(({ mesh }) => (mesh.renderOrder += OVER_BRIDGE)));
  };
  decorate(plainRace);

  return {
    object: root,
    animated: true,
    background: '#123a20',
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
      movers(time) {
        const { r, t } = at(time);
        return Array.from({ length: CARS }, (_, i) => ({
          id: `car${i}`,
          kind: 'car' as const,
          at: t > r.lightsOut && t < r.finish[i]! ? carAt(r, i, t).position : null,
          pitch: 0.94 + i * 0.03,
        }));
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

      cars.forEach(({ car, materials, opacities, brake, flame, steering, treads, parts, baseOrders }, i) => {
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

      race.incidents.forEach((incident, k) => {
        for (let puff = 0; puff < SMOKE_PUFFS; puff++) {
          // Al irse largo humea la frenada; en un trompo, todo el giro.
          const born = puffBorn(incident, puff);
          const age = t - born;
          const cloud = smoke[k * SMOKE_PUFFS + puff]!;
          cloud.visible = age >= 0 && age < SMOKE_SECONDS;
          if (!cloud.visible) continue;
          const at = carAt(race, incident.car, born).position;
          cloud.position.set(at.x, at.y, 0);
          cloud.scale.setScalar(0.45 + age * 0.9);
          (cloud.material as THREE.MeshBasicMaterial).opacity = 0.4 * (1 - age / SMOKE_SECONDS) * fade;
        }
      });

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
      environment.update(t, sinceWin >= 0 ? fade : 0);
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
