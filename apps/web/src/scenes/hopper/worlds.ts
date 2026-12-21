import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import { ColoredShapes, node } from '../draw';
import type { Platform } from './script';

type Props = 'pines' | 'snowPines' | 'cacti' | 'palms' | 'rocks';
type Particles = 'stars' | 'snow' | 'leaves' | 'embers' | 'dust' | 'clouds';

interface Theme {
  sky: [string, string];
  /** Sol o luna: posición dentro de la pantalla (0 a 1) y radio en altos de pantalla. */
  orb: { color: string; glow: string; x: number; y: number; radius: number } | null;
  /** Cordones de montañas, del más lejano al más cercano: altura de las cumbres (fracción desde arriba). */
  ridges: { color: string; top: number; jagged: boolean; cap?: string }[];
  props: Props;
  propColors: [string, string];
  particles: Particles;
  particleColor: string;
  ground: { top: string; body: string; detail: string };
}

/** Cada pantalla es un mundo distinto: el personaje los recorre uno tras otro. */
export const THEMES: Theme[] = [
  {
    sky: ['#070b24', '#28336e'],
    orb: { color: '#f4f1de', glow: '#c9d4ff', x: 0.78, y: 0.22, radius: 0.09 },
    ridges: [{ color: '#2d3270', top: 0.42, jagged: true }, { color: '#1b1e48', top: 0.6, jagged: false }],
    props: 'rocks',
    propColors: ['#141633', '#22264f'],
    particles: 'stars',
    particleColor: '#e3e9ff',
    ground: { top: '#8f9bd0', body: '#2e3260', detail: '#3f4580' },
  },
  {
    sky: ['#4b2a7a', '#ff9a62'],
    orb: { color: '#ffd27a', glow: '#ffb35c', x: 0.3, y: 0.55, radius: 0.16 },
    ridges: [{ color: '#a2457a', top: 0.5, jagged: false }, { color: '#6e2a5e', top: 0.64, jagged: false }],
    props: 'palms',
    propColors: ['#3b1d3f', '#4d2550'],
    particles: 'clouds',
    particleColor: '#ffc7a8',
    ground: { top: '#f2a65a', body: '#7a3b4f', detail: '#91485f' },
  },
  {
    sky: ['#4fb0ff', '#d7f1ff'],
    orb: { color: '#fff6c2', glow: '#ffffff', x: 0.84, y: 0.2, radius: 0.07 },
    ridges: [{ color: '#86c993', top: 0.46, jagged: false }, { color: '#56a56a', top: 0.6, jagged: false }],
    props: 'pines',
    propColors: ['#2e6b44', '#3d8456'],
    particles: 'leaves',
    particleColor: '#f2b84b',
    ground: { top: '#79d45e', body: '#7a4e2d', detail: '#5f3b20' },
  },
  {
    sky: ['#7fa7dc', '#eef6ff'],
    orb: { color: '#ffffff', glow: '#ffffff', x: 0.2, y: 0.22, radius: 0.06 },
    ridges: [{ color: '#b9cce6', top: 0.4, jagged: true, cap: '#ffffff' }, { color: '#8eaad0', top: 0.58, jagged: true, cap: '#eef4fb' }],
    props: 'snowPines',
    propColors: ['#3f6a8a', '#ffffff'],
    particles: 'snow',
    particleColor: '#ffffff',
    ground: { top: '#ffffff', body: '#a9cbe8', detail: '#c8dff2' },
  },
  {
    sky: ['#ffb347', '#fff0c4'],
    orb: { color: '#fff7d6', glow: '#ffe08a', x: 0.7, y: 0.3, radius: 0.12 },
    ridges: [{ color: '#f0c070', top: 0.55, jagged: false }, { color: '#d9984a', top: 0.67, jagged: false }],
    props: 'cacti',
    propColors: ['#3f8f5a', '#4fa86b'],
    particles: 'dust',
    particleColor: '#f5d9a0',
    ground: { top: '#f6d38b', body: '#c08646', detail: '#a9733a' },
  },
  {
    sky: ['#1a0a12', '#6b1d1d'],
    orb: null,
    ridges: [{ color: '#3a1a1f', top: 0.36, jagged: true, cap: '#ff5a1f' }, { color: '#24101a', top: 0.56, jagged: true }],
    props: 'rocks',
    propColors: ['#1a0d10', '#2a1518'],
    particles: 'embers',
    particleColor: '#ff8a3d',
    ground: { top: '#ff6a3d', body: '#2b2224', detail: '#ff5a1f' },
  },
];

/** Cuánto se corre cada capa cuando el personaje avanza: lo lejano casi no se mueve. */
const PARALLAX = { orb: 0.02, ridges: [0.05, 0.1], props: 0.18 };
const PARTICLES = 36;

export interface World {
  update(time: number, cameraX: number): void;
}

/** Planos de recorte del contorno convexo, un poco agrandado para que no quede una rendija en el borde. */
function clippingPlanes(quad: Vec2[], margin: number): THREE.Plane[] {
  const center = { x: quad.reduce((s, p) => s + p.x, 0) / quad.length, y: quad.reduce((s, p) => s + p.y, 0) / quad.length };
  return quad.map((a, i) => {
    const b = quad[(i + 1) % quad.length]!;
    let normal = new THREE.Vector3(-(b.y - a.y), b.x - a.x, 0).normalize();
    if (normal.x * (center.x - a.x) + normal.y * (center.y - a.y) < 0) normal = normal.negate();
    return new THREE.Plane(normal, -(normal.x * a.x + normal.y * a.y) + margin);
  });
}

/** Perfil de montañas: suma de ondas con fases al azar (y picos en punta si es `jagged`). */
function ridgeLine(random: () => number, x0: number, x1: number, base: number, amplitude: number, jagged: boolean): Vec2[] {
  const waves = [0, 1, 2].map((k) => ({ frequency: (2 + k * 2.3 + random()) / (x1 - x0), phase: random() * Math.PI * 2, weight: 1 / (k + 1) }));
  const steps = 48;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const x = x0 + ((x1 - x0) * i) / steps;
    let wave = 0;
    for (const { frequency, phase, weight } of waves) {
      const s = Math.sin(x * frequency * Math.PI * 2 + phase);
      wave += (jagged ? 1 - 2 * Math.abs(s) : s) * weight;
    }
    return { x, y: base - wave * amplitude };
  });
}

/**
 * Fondo de una pantalla: cielo, sol o luna, montañas, vegetación, partículas y la isla del piso, recortado a su
 * contorno. Las capas se corren con el personaje a distinta velocidad (paralaje); lo fijo va en pocas mallas.
 */
export function buildWorld(
  add: <T extends THREE.Object3D>(parent: THREE.Object3D, object: T) => T,
  parent: THREE.Object3D,
  quad: Vec2[],
  platform: Platform,
  theme: Theme,
  random: () => number,
  size: number,
  travel: number,
): World {
  const root = add(parent, node());
  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [w, h] = [x1 - x0, y1 - y0];
  const centerX = (x0 + x1) / 2;
  // Las capas que se corren tienen que cubrir la pantalla vaya donde vaya el personaje.
  const reach = (k: number) => k * travel + 0.1 * w;
  const layer = () => add(root, node());

  const sky = new ColoredShapes();
  sky.gradient(x0 - 0.1 * w, y0 - 0.1 * h, x1 + 0.1 * w, y1 + 0.1 * h, theme.sky[0], theme.sky[1]);
  add(root, sky.mesh());

  const orbLayer = layer();
  if (theme.orb) {
    const orb = new ColoredShapes();
    const center = { x: x0 + w * theme.orb.x, y: y0 + h * theme.orb.y };
    orb.circle(center, theme.orb.radius * h * 1.6, theme.orb.glow);
    add(orbLayer, orb.mesh()).material.opacity = 0.18;
    const disc = new ColoredShapes();
    disc.circle(center, theme.orb.radius * h, theme.orb.color, 1, 32);
    add(orbLayer, disc.mesh());
  }

  const cloudLayer = layer();
  const clouds: { mesh: THREE.Object3D; x: number; speed: number }[] = [];
  if (theme.particles === 'clouds') {
    for (let k = 0; k < 4; k++) {
      const puff = new ColoredShapes();
      const r = h * (0.05 + random() * 0.03);
      for (const [dx, dy, scale] of [[0, 0, 1], [1.1, 0.15, 0.8], [-1.05, 0.2, 0.75], [0.4, -0.45, 0.8]] as const) puff.circle({ x: dx * r, y: dy * r }, r * scale, theme.particleColor);
      const mesh = add(cloudLayer, puff.mesh());
      mesh.material.opacity = 0.75;
      mesh.position.y = y0 + h * (0.12 + random() * 0.3);
      clouds.push({ mesh, x: random(), speed: 0.015 + random() * 0.02 });
    }
  }

  const ridgeLayers = theme.ridges.map((ridge, k) => {
    const group = layer();
    const shapes = new ColoredShapes();
    const spread = reach(PARALLAX.ridges[k] ?? 0.1);
    const line = ridgeLine(random, x0 - spread, x1 + spread, y0 + h * (ridge.top + 0.1), h * 0.1, ridge.jagged);
    for (let i = 0; i < line.length - 1; i++) {
      const [a, b] = [line[i]!, line[i + 1]!];
      shapes.quad([a, b, { x: b.x, y: y1 + h }, { x: a.x, y: y1 + h }], ridge.color);
      // Nieve (o lava) en las cumbres: una franja angosta pegada al perfil, solo en lo más alto.
      const peak = y0 + h * (ridge.top + 0.06);
      if (ridge.cap && (a.y < peak || b.y < peak)) {
        const depth = h * 0.035;
        shapes.quad([a, b, { x: b.x, y: b.y + depth }, { x: a.x, y: a.y + depth }], ridge.cap);
      }
    }
    add(group, shapes.mesh());
    return group;
  });

  const propLayer = layer();
  const props = new ColoredShapes();
  const propSpread = reach(PARALLAX.props);
  const [dark, light] = theme.propColors;
  for (let x = x0 - propSpread + random() * w * 0.1; x < x1 + propSpread; x += w * (0.09 + random() * 0.12)) {
    const base = { x, y: y0 + h * (0.8 + random() * 0.12) };
    const tall = h * (0.14 + random() * 0.12);
    drawProp(props, theme.props, base, tall, dark, light, random);
  }
  add(propLayer, props.mesh());

  // Partículas: posición inicial y deriva al azar; cada cuadro se recalculan como función del tiempo.
  const positions = new Float32Array(PARTICLES * 3);
  const seeds = Array.from({ length: PARTICLES }, () => ({ x: random(), y: random(), speed: 0.5 + random(), phase: random() * Math.PI * 2 }));
  const particleGeometry = new THREE.BufferGeometry();
  particleGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const sizes: Record<Particles, number> = { stars: 2, snow: 3, leaves: 3.5, embers: 2.5, dust: 2, clouds: 0 };
  const particles = add(
    root,
    new THREE.Points(particleGeometry, new THREE.PointsMaterial({ color: theme.particleColor, size: sizes[theme.particles], sizeAttenuation: false, transparent: true, opacity: 0.85, depthTest: false })),
  );
  particles.visible = theme.particles !== 'clouds';

  // La isla del piso: baja hasta más allá del borde de la pantalla, con una franja de pasto (o nieve, o arena).
  const ground = new ColoredShapes();
  const [a, b] = platform.entry.x <= platform.exit.x ? [platform.entry, platform.exit] : [platform.exit, platform.entry];
  const bottom = (p: Vec2) => ({ x: p.x, y: y1 + h });
  ground.quad([a, b, bottom(b), bottom(a)], theme.ground.body);
  for (let k = 0; k < 9; k++) {
    const u = random();
    const at = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u + size * (0.4 + random() * 1.6) };
    ground.circle(at, size * (0.06 + random() * 0.08), theme.ground.detail, 0.7, 10);
  }
  const lip = size * 0.14;
  ground.quad([a, b, { x: b.x, y: b.y + lip }, { x: a.x, y: a.y + lip }], theme.ground.top);
  const bumps = Math.max(3, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / (size * 0.3)));
  for (let k = 0; k < bumps; k++) {
    const at = { x: a.x + ((b.x - a.x) * (k + 0.5)) / bumps, y: a.y + ((b.y - a.y) * (k + 0.5)) / bumps + lip };
    ground.circle(at, (size * 0.3) / 2, theme.ground.top, 0.6, 12);
  }
  add(root, ground.mesh());

  const planes = clippingPlanes(quad, size * 0.05);
  root.traverse((child) => {
    const paint = (child as THREE.Mesh).material as THREE.Material | undefined;
    if (paint) paint.clippingPlanes = planes;
  });

  return {
    update(time, cameraX) {
      const shift = (k: number) => -(cameraX - centerX) * k;
      orbLayer.position.x = shift(PARALLAX.orb);
      ridgeLayers.forEach((group, k) => (group.position.x = shift(PARALLAX.ridges[k] ?? 0.1)));
      propLayer.position.x = shift(PARALLAX.props);
      for (const cloud of clouds) {
        const span = w * 1.6;
        cloud.mesh.position.x = x0 - 0.3 * w + ((((cloud.x + cloud.speed * time) * span) % span) + span) % span;
      }
      if (!particles.visible) return;
      seeds.forEach((seed, i) => {
        const [px, py] = particleAt(theme.particles, seed, time);
        positions[i * 3] = x0 + (((px % 1) + 1) % 1) * w;
        positions[i * 3 + 1] = y0 + (((py % 1) + 1) % 1) * h;
      });
      particleGeometry.attributes.position!.needsUpdate = true;
      if (theme.particles === 'stars') particles.material.opacity = 0.7 + 0.25 * Math.sin(time * 2.1);
    },
  };
}

/** Dónde está cada partícula (0 a 1 dentro de la pantalla, se repite) según el tipo de clima. */
function particleAt(kind: Particles, seed: { x: number; y: number; speed: number; phase: number }, time: number): [number, number] {
  switch (kind) {
    case 'snow':
      return [seed.x + Math.sin(time * 0.8 + seed.phase) * 0.03, seed.y + time * 0.09 * seed.speed];
    case 'leaves':
      return [seed.x + time * 0.04 * seed.speed + Math.sin(time * 1.6 + seed.phase) * 0.04, seed.y + time * 0.06 * seed.speed];
    case 'embers':
      return [seed.x + Math.sin(time * 1.3 + seed.phase) * 0.02, seed.y - time * 0.08 * seed.speed];
    case 'dust':
      return [seed.x + time * 0.12 * seed.speed, seed.y + Math.sin(time * 2 + seed.phase) * 0.02];
    default:
      return [seed.x, seed.y];
  }
}

function drawProp(shapes: ColoredShapes, kind: Props, base: Vec2, tall: number, dark: string, light: string, random: () => number): void {
  const at = (dx: number, dy: number) => ({ x: base.x + dx * tall, y: base.y - dy * tall });
  switch (kind) {
    case 'pines':
    case 'snowPines':
      shapes.quad([at(-0.05, 0), at(0.05, 0), at(0.05, 0.2), at(-0.05, 0.2)], '#4a3020');
      for (let k = 0; k < 3; k++) {
        const y = 0.15 + k * 0.27;
        const half = 0.32 - k * 0.07;
        shapes.triangle(at(-half, y), at(half, y), at(0, y + 0.42), k % 2 ? light : dark);
        if (kind === 'snowPines') shapes.triangle(at(-half * 0.35, y + 0.27), at(half * 0.35, y + 0.27), at(0, y + 0.42), '#ffffff');
      }
      return;
    case 'cacti': {
      const arm = random() < 0.5 ? 1 : -1;
      shapes.quad([at(-0.07, 0), at(0.07, 0), at(0.07, 0.85), at(-0.07, 0.85)], dark);
      shapes.circle(at(0, 0.85), tall * 0.07, dark, 1, 10);
      shapes.quad([at(0, 0.38), at(arm * 0.25, 0.38), at(arm * 0.25, 0.5), at(0, 0.5)], dark);
      shapes.quad([at(arm * 0.18, 0.38), at(arm * 0.3, 0.38), at(arm * 0.3, 0.65), at(arm * 0.18, 0.65)], light);
      shapes.circle(at(arm * 0.24, 0.65), tall * 0.06, light, 1, 10);
      return;
    }
    case 'palms': {
      const lean = (random() - 0.5) * 0.3;
      shapes.quad([at(-0.04, 0), at(0.04, 0), at(lean + 0.03, 0.9), at(lean - 0.03, 0.9)], dark);
      for (let k = 0; k < 5; k++) {
        const angle = Math.PI * (0.1 + (k / 4) * 0.8);
        const tip = at(lean + Math.cos(angle) * 0.4, 0.9 + Math.sin(angle) * 0.12 - 0.12);
        shapes.triangle(at(lean, 0.95), at(lean, 0.85), tip, k % 2 ? light : dark);
      }
      return;
    }
    case 'rocks':
      shapes.polygon([at(-0.3, 0), at(0.3, 0), at(0.22, 0.22), at(0.02, 0.32), at(-0.2, 0.2)], random() < 0.5 ? dark : light);
      return;
  }
}
