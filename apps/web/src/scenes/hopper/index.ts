import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import type { Content } from '@vitral/shared/protocol';
import type { Layer } from '../../render/warpedRenderer';
import { seededRandom } from '../random';
import { SPRING_DEPTH, SPRING_HALF_WIDTH, buildScript, goalFacing, lastLanding, poseAt, springCompression } from './script';

type SceneContent = Extract<Content, { kind: 'scene' }>;

const DUST = 6;
const STARS = 260;

function material(color: THREE.ColorRepresentation, opacity = 1) {
  // El lienzo tiene la y hacia abajo y la homografía puede espejar: el sentido de los triángulos no es confiable.
  // Todo transparente: Three dibuja los opacos antes que los transparentes, y así el orden lo decide solo renderOrder.
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
}

function polygon(points: Vec2[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap((p) => [p.x, p.y, 0]), 3));
  const index: number[] = [];
  for (let i = 1; i < points.length - 1; i++) index.push(0, i, i + 1);
  geometry.setIndex(index);
  return geometry;
}

/** Rectángulo de `a` a `b` con espesor hacia +y del lienzo (o sea, "hacia abajo"). */
function slab(a: Vec2, b: Vec2, thickness: number): THREE.BufferGeometry {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  let n = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
  if (n.y < 0) n = { x: -n.x, y: -n.y };
  return polygon([a, b, { x: b.x + n.x * thickness, y: b.y + n.y * thickness }, { x: a.x + n.x * thickness, y: a.y + n.y * thickness }]);
}

/**
 * Contenedor sin efecto en el orden de dibujo. Three ordena primero por el renderOrder del THREE.Group más cercano:
 * con grupos, lo de adentro de cada uno se dibujaría en bloque y el renderOrder global no mandaría.
 */
const node = () => new THREE.Object3D();

function circle(radius: number, color: THREE.ColorRepresentation, x = 0, y = 0, opacity = 1): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 28), material(color, opacity));
  mesh.position.set(x, y, 0);
  return mesh;
}

/**
 * Saltarín: un personaje que corre por el piso de cada pantalla y salta a la siguiente. El guion sale de la forma
 * y posición de las pantallas, y la pose es función pura del tiempo: cada pantalla lo dibuja sin coordinarse con nadie.
 */
export function hopperLayer(content: SceneContent): Layer | null {
  // Un servidor de una versión anterior puede no mandar las pantallas.
  if (!content.screens?.length) return null;
  const script = buildScript({ screens: content.screens, closed: content.path.closed, scale: content.scale });
  const S = script.size;
  const random = seededRandom(content.seed);
  const root = node();
  const disposables: { dispose(): void }[] = [];
  // Con depthTest apagado, lo que se agrega después se dibuja encima (ver `node`).
  let order = 0;
  const add = <T extends THREE.Object3D>(parent: THREE.Object3D, object: T): T => {
    parent.add(object);
    object.traverse((node) => {
      node.renderOrder = order++;
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) disposables.push(mesh.geometry);
      if (mesh.material) disposables.push(mesh.material as THREE.Material);
    });
    return object;
  };

  // Cielo: estrellas repartidas sobre todo el recorrido (las que caen entre pantallas simplemente no se ven).
  const all = content.screens.flat();
  const min = { x: Math.min(...all.map((p) => p.x)) - 0.1, y: Math.min(...all.map((p) => p.y)) - 0.1 };
  const max = { x: Math.max(...all.map((p) => p.x)) + 0.1, y: Math.max(...all.map((p) => p.y)) + 0.1 };
  const stars = new Float32Array(STARS * 3);
  for (let i = 0; i < STARS; i++) stars.set([min.x + random() * (max.x - min.x), min.y + random() * (max.y - min.y), 0], i * 3);
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(stars, 3));
  add(root, new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: '#c9d4ff', size: 2.5, sizeAttenuation: false, transparent: true, opacity: 0.7, depthTest: false })));

  // Pisos: uno por pantalla, cada uno de un color.
  script.platforms.forEach((platform, i) => {
    const hue = (0.33 + i * 0.13 + random() * 0.05) % 1;
    const [a, b] = platform.entry.x <= platform.exit.x ? [platform.entry, platform.exit] : [platform.exit, platform.entry];
    add(root, new THREE.Mesh(slab(a, b, S * 0.56), material(new THREE.Color().setHSL(hue, 0.45, 0.32))));
    add(root, new THREE.Mesh(slab(a, b, S * 0.1), material(new THREE.Color().setHSL(hue, 0.7, 0.6))));
  });

  // Resortes hundidos en el piso, como una cama elástica: la tapa queda al ras y baja al comprimirse.
  const springBottom = 0.45 * S;
  const plate = 0.07 * S;
  const springs = script.springs.map((at) => {
    const group = add(root, node());
    group.position.set(at.x, at.y, 0);
    add(group, new THREE.Mesh(polygon([{ x: -SPRING_HALF_WIDTH * S, y: springBottom }, { x: SPRING_HALF_WIDTH * S, y: springBottom }, { x: SPRING_HALF_WIDTH * S, y: springBottom + plate }, { x: -SPRING_HALF_WIDTH * S, y: springBottom + plate }]), material('#5c677d')));
    const coil = add(group, node());
    const zig = [0, 1, 2, 3, 4, 5].map((k) => ({ x: (k % 2 === 0 ? -0.22 : 0.22) * S, y: -(k / 5) }));
    for (let k = 0; k < zig.length - 1; k++) {
      const a = zig[k]!;
      const b = zig[k + 1]!;
      const w = 0.03 * S;
      add(coil, new THREE.Mesh(polygon([{ x: a.x - w, y: a.y }, { x: a.x + w, y: a.y }, { x: b.x + w, y: b.y }, { x: b.x - w, y: b.y }]), material('#e5e5e5')));
    }
    const top = add(group, new THREE.Mesh(polygon([{ x: -SPRING_HALF_WIDTH * S, y: 0 }, { x: SPRING_HALF_WIDTH * S, y: 0 }, { x: SPRING_HALF_WIDTH * S, y: plate }, { x: -SPRING_HALF_WIDTH * S, y: plate }]), material('#ef476f')));
    return { coil, top };
  });

  // Meta: mástil y bandera a cuadros (solo en caminos abiertos).
  let flag: THREE.Object3D | null = null;
  const flagFacing = goalFacing(script);
  if (script.goal) {
    const pole = add(root, node());
    pole.position.set(script.goal.x, script.goal.y, 0);
    add(pole, new THREE.Mesh(polygon([{ x: -0.03 * S, y: 0 }, { x: 0.03 * S, y: 0 }, { x: 0.03 * S, y: -1.5 * S }, { x: -0.03 * S, y: -1.5 * S }]), material('#e5e5e5')));
    flag = add(pole, node());
    // Espejada (scale.x negativo) crece hacia la izquierda: se cuelga del otro lado del mástil.
    flag.position.set(flagFacing * 0.03 * S, -1.5 * S, 0);
    const cell = 0.15 * S;
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++)
        add(flag, new THREE.Mesh(polygon([{ x: c * cell, y: r * cell }, { x: (c + 1) * cell, y: r * cell }, { x: (c + 1) * cell, y: (r + 1) * cell }, { x: c * cell, y: (r + 1) * cell }]), material((r + c) % 2 ? '#111' : '#fff')));
  }

  const dust = Array.from({ length: DUST }, () => add(root, circle(0.09 * S, '#d8d2c4', 0, 0, 0.8)));

  // Personaje: el grupo de afuera rota alrededor del centro del cuerpo; el de adentro se aplasta desde los pies.
  const body = add(root, node());
  const feetPivot = add(body, node());
  feetPivot.position.set(0, 0.5 * S, 0);
  const feet = [add(feetPivot, circle(0.12 * S, '#ef476f')), add(feetPivot, circle(0.12 * S, '#ef476f'))];
  feet.forEach((f) => f.scale.set(1.3, 0.75, 1));
  add(feetPivot, circle(0.42 * S, '#2b1d0e', 0, -0.5 * S));
  add(feetPivot, circle(0.38 * S, '#ffd166', 0, -0.5 * S));
  add(feetPivot, circle(0.07 * S, '#06d6a0', -0.06 * S, -0.94 * S)).scale.set(1.6, 0.8, 1);
  add(feetPivot, circle(0.06 * S, '#ff8fab', 0.3 * S, -0.42 * S, 0.7));
  const eyes = add(feetPivot, node());
  eyes.position.set(0, -0.6 * S, 0);
  for (const x of [0.07, 0.25]) {
    add(eyes, circle(0.1 * S, '#fff', x * S, 0));
    add(eyes, circle(0.05 * S, '#1a1a2e', (x + 0.03) * S, 0));
  }

  return {
    object: root,
    animated: true,
    background: '#0b1026',
    update({ time }) {
      const t = Math.max(0, time);
      const pose = poseAt(script, t);

      // Centro del cuerpo = pies + medio cuerpo hacia "arriba" de la inclinación; la voltereta gira sobre ese centro.
      body.position.set(pose.position.x + Math.sin(pose.tilt) * 0.5 * S, pose.position.y - Math.cos(pose.tilt) * 0.5 * S, 0);
      body.rotation.z = pose.tilt + pose.spin;
      feetPivot.scale.set(pose.facing / Math.sqrt(pose.squash), pose.squash, 1);
      feet.forEach((foot, k) => {
        const phase = pose.stride + k * Math.PI;
        if (pose.airborne) foot.position.set((k ? 0.14 : -0.1) * S, -0.12 * S, 0);
        else foot.position.set(Math.sin(phase) * 0.16 * S, -0.06 * S - Math.max(0, Math.cos(phase)) * 0.08 * S, 0);
      });
      eyes.scale.y = t % 3.3 < 0.12 ? 0.15 : 1;

      springs.forEach(({ coil, top }, i) => {
        const sink = springCompression(script, t, i) * SPRING_DEPTH * S;
        top.position.y = sink;
        coil.position.y = springBottom;
        coil.scale.y = springBottom - sink - plate;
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
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
}
