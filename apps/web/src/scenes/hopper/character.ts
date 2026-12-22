import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import { circle, material, node } from '../draw';
import { bodyCenter, type Pose } from './script';

const BODY = '#ffd166';
const OUTLINE = '#2b1d0e';
const SHOES = '#ef476f';
const BANDANA = '#e63946';
/** Puntos de la vincha y cuánto tiempo atrás mira cada uno (s): sigue el camino que hizo el cuello. */
const TAIL_POINTS = 6;
const TAIL_LAG = 0.03;

type Add = <T extends THREE.Object3D>(parent: THREE.Object3D, object: T) => T;

/** Punto del personaje dado en su propio dibujo (x hacia adelante, desde los pies) llevado al lienzo según la pose. */
function attach(pose: Pose, size: number, local: Vec2): Vec2 {
  const center = bodyCenter(pose, size);
  const x = local.x * pose.facing / Math.sqrt(pose.squash);
  const y = 0.5 * size + local.y * pose.squash;
  const angle = pose.tilt + pose.spin;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { x: center.x + (x * cos - y * sin) * pose.scale, y: center.y + (x * sin + y * cos) * pose.scale };
}

/** Dónde van las manos (en el dibujo del personaje) según lo que esté haciendo. */
function handsFor(pose: Pose, time: number, size: number): [Vec2, Vec2] {
  const S = size;
  switch (pose.action) {
    case 'run': {
      const swing = Math.sin(pose.stride);
      return [
        { x: -swing * 0.3 * S, y: -0.26 * S },
        { x: swing * 0.3 * S, y: -0.26 * S },
      ];
    }
    case 'air':
      return [
        { x: -0.5 * S, y: -0.68 * S },
        { x: 0.48 * S, y: -0.72 * S },
      ];
    case 'hang':
      return [
        { x: -0.04 * S, y: -1.42 * S },
        { x: 0.1 * S, y: -1.42 * S },
      ];
    case 'cheer': {
      const wave = Math.sin(time * 22) * 0.06 * S;
      return [
        { x: -0.5 * S + wave, y: -0.8 * S },
        { x: 0.5 * S - wave, y: -0.8 * S },
      ];
    }
    case 'crouch':
      return [
        { x: -0.34 * S, y: -0.22 * S },
        { x: 0.3 * S, y: -0.22 * S },
      ];
    case 'land':
      return [
        { x: -0.48 * S, y: -0.28 * S },
        { x: 0.48 * S, y: -0.28 * S },
      ];
  }
}

export interface Character {
  update(time: number, pose: Pose): void;
}

/** El personaje: cuerpo redondo con hojita, zapatillas, manos sueltas, vincha al viento y caras según la acción. */
/** `poseAt` da la pose en cualquier momento de la reproducción: la vincha sigue por donde pasó el nudo. */
export function buildCharacter(add: Add, parent: THREE.Object3D, size: number, poseAt: (time: number) => Pose): Character {
  const S = size;

  // Las puntas de la vincha se dibujan atrás de todo el cuerpo: una tira que se afina hacia la punta.
  const tailPositions = new Float32Array(TAIL_POINTS * 2 * 3);
  const tailGeometry = new THREE.BufferGeometry();
  tailGeometry.setAttribute('position', new THREE.BufferAttribute(tailPositions, 3));
  const tailIndex: number[] = [];
  for (let k = 0; k < TAIL_POINTS - 1; k++) tailIndex.push(2 * k, 2 * k + 1, 2 * k + 2, 2 * k + 1, 2 * k + 3, 2 * k + 2);
  tailGeometry.setIndex(tailIndex);
  const tails = add(parent, new THREE.Mesh(tailGeometry, material(BANDANA)));

  // El grupo de afuera rota alrededor del centro del cuerpo; el de adentro se aplasta desde los pies.
  const body = add(parent, node());
  const feetPivot = add(body, node());
  feetPivot.position.set(0, 0.5 * S, 0);
  const hand = () => {
    const group = add(feetPivot, node());
    add(group, circle(0.1 * S, OUTLINE));
    add(group, circle(0.075 * S, BODY));
    return group;
  };
  const backHand = hand();
  const feet = [add(feetPivot, circle(0.12 * S, SHOES)), add(feetPivot, circle(0.12 * S, SHOES))];
  feet.forEach((f) => f.scale.set(1.3, 0.75, 1));
  add(feetPivot, circle(0.42 * S, OUTLINE, 0, -0.5 * S));
  add(feetPivot, circle(0.38 * S, BODY, 0, -0.5 * S));
  add(feetPivot, circle(0.07 * S, '#06d6a0', -0.06 * S, -0.94 * S)).scale.set(1.6, 0.8, 1);
  add(feetPivot, circle(0.06 * S, '#ff8fab', 0.3 * S, -0.42 * S, 0.7));
  // La vincha cruza la frente, entre la hojita y los ojos.
  add(feetPivot, new THREE.Mesh(new THREE.PlaneGeometry(0.66 * S, 0.09 * S), material(BANDANA))).position.set(0, -0.77 * S, 0);
  const eyes = add(feetPivot, node());
  eyes.position.set(0, -0.6 * S, 0);
  const pupils: THREE.Object3D[] = [];
  for (const x of [0.07, 0.25]) {
    add(eyes, circle(0.1 * S, '#fff', x * S, 0));
    pupils.push(add(eyes, circle(0.05 * S, '#1a1a2e', (x + 0.03) * S, 0)));
  }
  // Caras: sonrisa al correr, boca de "¡oh!" en el aire y sonrisa grande al festejar.
  const mouth = (geometry: THREE.BufferGeometry, color: string) => {
    const mesh = add(feetPivot, new THREE.Mesh(geometry, material(color)));
    mesh.position.set(0.17 * S, -0.36 * S, 0);
    return mesh;
  };
  const smile = mouth(new THREE.CircleGeometry(0.07 * S, 14, 0, Math.PI), OUTLINE);
  const wow = mouth(new THREE.CircleGeometry(0.055 * S, 14), '#7a1f33');
  const grin = mouth(new THREE.CircleGeometry(0.11 * S, 16, 0, Math.PI), '#7a1f33');
  const frontHand = hand();

  const knot: Vec2 = { x: -0.34 * S, y: -0.77 * S };

  return {
    update(time, pose) {
      const center = bodyCenter(pose, S);
      body.position.set(center.x, center.y, 0);
      body.rotation.z = pose.tilt + pose.spin;
      body.scale.setScalar(pose.scale);
      body.visible = pose.scale > 0.01;
      feetPivot.scale.set(pose.facing / Math.sqrt(pose.squash), pose.squash, 1);
      feet.forEach((foot, k) => {
        const phase = pose.stride + k * Math.PI;
        if (pose.action === 'hang') foot.position.set((k ? 0.12 : -0.04) * S, 0.02 * S + Math.sin(time * 9 + k) * 0.03 * S, 0);
        else if (pose.airborne) foot.position.set((k ? 0.14 : -0.1) * S, -0.12 * S, 0);
        else foot.position.set(Math.sin(phase) * 0.16 * S, -0.06 * S - Math.max(0, Math.cos(phase)) * 0.08 * S, 0);
      });
      const [back, front] = handsFor(pose, time, S);
      backHand.position.set(back.x, back.y, 0);
      frontHand.position.set(front.x, front.y, 0);

      eyes.scale.y = time % 3.3 < 0.12 ? 0.15 : 1;
      const lookUp = pose.airborne && pose.action !== 'hang' ? -0.025 * S : 0;
      pupils.forEach((pupil, k) => pupil.position.set(((k ? 0.25 : 0.07) + 0.03) * S, lookUp, 0));
      smile.visible = pose.action === 'run' || pose.action === 'crouch' || pose.action === 'land';
      wow.visible = pose.action === 'air' || pose.action === 'hang';
      grin.visible = pose.action === 'cheer';

      // Cada punto de la vincha está donde estuvo el nudo un rato antes, más un poco de caída y de flameo.
      tails.visible = pose.scale > 0.3;
      if (!tails.visible) return;
      const points: Vec2[] = [];
      for (let k = 0; k < TAIL_POINTS; k++) {
        const past = k === 0 ? pose : poseAt(Math.max(0, time - k * TAIL_LAG));
        const anchor = attach(past.scale > 0.3 ? past : pose, S, knot);
        const flutter = Math.sin(time * 14 - k * 1.1) * 0.025 * S * k;
        let point = { x: anchor.x - pose.facing * 0.035 * S * k, y: anchor.y + 0.03 * S * k + flutter };
        // Después de un portal el nudo "estuvo" lejos: la vincha no se estira hasta allá.
        const previous = points[k - 1];
        if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) > 0.4 * S) {
          point = { x: previous.x - pose.facing * 0.08 * S, y: previous.y + 0.04 * S + flutter * 0.3 };
        }
        points.push(point);
      }
      points.forEach((point, k) => {
        const [a, b] = [points[Math.max(0, k - 1)]!, points[Math.min(TAIL_POINTS - 1, k + 1)]!];
        const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const half = (0.045 - (0.025 * k) / (TAIL_POINTS - 1)) * S * pose.scale;
        const [nx, ny] = [(-(b.y - a.y) / length) * half, ((b.x - a.x) / length) * half];
        tailPositions.set([point.x + nx, point.y + ny, 0, point.x - nx, point.y - ny, 0], k * 6);
      });
      tailGeometry.attributes.position!.needsUpdate = true;
    },
  };
}
