import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import { ColoredShapes, material, node, rect } from '../draw';

export interface CarModel {
  car: THREE.Object3D;
  /** Ruedas delanteras: doblan alrededor de su centro. */
  steering: THREE.Object3D[];
  /** Franjas del dibujo de las gomas: avanzan con lo que rueda el auto, dentro de su rueda. */
  treads: { bar: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; from: number; span: number; offset: number }[];
}

const TYRE = '#14151a';
const CARBON = '#1d1f25';
const mix = (from: string, to: string, amount: number) => `#${new THREE.Color(from).lerp(new THREE.Color(to), amount).getHexString()}`;

/** Espeja una lista de puntos de un lado del auto al otro, para cerrar una silueta simétrica. */
const mirrored = (side: Vec2[]): Vec2[] => [...side, ...side.slice().reverse().map((p) => ({ x: p.x, y: -p.y }))];

/**
 * Auto de Fórmula visto desde arriba, con la trompa hacia +x: alerones, pontones, cintura angosta, habitáculo con
 * halo y ruedas descubiertas. `color` es el del equipo y `accent` el de sus detalles.
 */
export function carModel(length: number, width: number, color: string, accent: string, helmet: string): CarModel {
  const car = node();
  const [L, W] = [length, width];
  const at = (x: number, y: number): Vec2 => ({ x: x * L, y: y * W });
  const box = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
  const steering: THREE.Object3D[] = [];
  const treads: CarModel['treads'] = [];
  const [shade, light] = [mix(color, '#000000', 0.32), mix(color, '#ffffff', 0.38)];

  // Lo que queda debajo de la carrocería: fondo plano, suspensiones y los dos alerones.
  const under = new ColoredShapes();
  under.polygon(mirrored([at(-0.44, 0.1), at(-0.36, 0.3), at(0.04, 0.3), at(0.14, 0.12)]), '#0c0d10');
  for (const x of [0.255, 0.31, -0.345, -0.29]) under.quad(box(x, -0.36, x + 0.018, 0.36), '#3a3d45');
  under.quad(box(-0.5, -0.4, -0.36, 0.4), CARBON);
  under.quad(box(-0.475, -0.35, -0.405, 0.35), color);
  under.quad(box(-0.455, -0.35, -0.44, 0.35), light);
  for (const side of [-1, 1]) {
    under.quad(box(-0.5, side * 0.36, -0.35, side * 0.42), accent);
    under.quad([at(0.5, 0), at(0.47, side * 0.47), at(0.4, side * 0.47), at(0.43, 0)], accent);
    under.quad([at(0.455, 0), at(0.435, side * 0.47), at(0.4, side * 0.47), at(0.43, 0)], CARBON);
    under.quad(box(0.385, side * 0.43, 0.49, side * 0.48), color);
  }
  car.add(under.mesh());

  for (const [x0, x1, front, reach] of [[-0.43, -0.2, false, 0.4], [0.19, 0.37, true, 0.39]] as const) {
    for (const side of [-1, 1]) {
      const wheel = node();
      wheel.position.set(((x0 + x1) / 2) * L, side * reach * W, 0);
      car.add(wheel);
      const [half, thick, bar] = [((x1 - x0) / 2) * L, (front ? 0.095 : 0.11) * W, 0.025 * L];
      const tyre = new ColoredShapes();
      tyre.quad([{ x: -half, y: -thick }, { x: half, y: -thick }, { x: half, y: thick }, { x: -half, y: thick }], TYRE);
      // El costado de la goma, con la franja de color del compuesto.
      tyre.quad([{ x: -half * 0.8, y: side * thick * 0.55 }, { x: half * 0.8, y: side * thick * 0.55 }, { x: half * 0.8, y: side * thick * 0.85 }, { x: -half * 0.8, y: side * thick * 0.85 }], '#e8c53a');
      wheel.add(tyre.mesh());
      for (const offset of [0, 0.5]) {
        const tread = new THREE.Mesh(rect(-bar, -thick, bar, thick), material('#474c57'));
        wheel.add(tread);
        treads.push({ bar: tread, from: -half + bar, span: 2 * (half - bar), offset });
      }
      if (front) steering.push(wheel);
    }
  }

  const body = new ColoredShapes();
  // De la cola a la trompa: cintura angosta, pontones anchos que se cierran hacia adelante y la nariz fina.
  const outline = [at(-0.42, 0.07), at(-0.34, 0.13), at(-0.26, 0.29), at(-0.02, 0.31), at(0.07, 0.24), at(0.13, 0.1), at(0.3, 0.06), at(0.47, 0.035)];
  body.polygon([at(-0.42, 0), ...mirrored(outline)], color);
  for (const side of [-1, 1]) {
    // El borde de afuera de cada pontón queda en sombra, y la toma de aire es un hueco oscuro adelante.
    body.quad([at(-0.3, side * 0.21), at(-0.03, side * 0.24), at(-0.02, side * 0.31), at(-0.26, side * 0.29)], shade);
    body.quad([at(0.0, side * 0.15), at(0.055, side * 0.14), at(0.06, side * 0.25), at(-0.01, side * 0.29)], '#0c0d10');
    body.quad(box(-0.24, side * 0.15, -0.05, side * 0.19), accent);
    body.quad(box(0.085, side * 0.17, 0.115, side * 0.25), CARBON);
  }
  // Lomo de la tapa del motor y de la nariz: una franja más clara que da el volumen.
  body.polygon(mirrored([at(-0.4, 0.02), at(-0.16, 0.055), at(-0.1, 0.02)]), light);
  body.polygon(mirrored([at(0.15, 0.03), at(0.46, 0.015)]), light);
  body.quad(box(0.33, -0.05, 0.37, 0.05), accent);
  body.polygon(mirrored([at(-0.17, 0.05), at(-0.13, 0.085), at(-0.1, 0.05)]), '#0c0d10');
  body.polygon(mirrored([at(-0.1, 0.07), at(-0.06, 0.12), at(0.09, 0.1), at(0.14, 0.05)]), '#0c0d10');
  body.circle(at(-0.005, 0), 0.105 * W, helmet, 1, 12);
  body.quad(box(0.01, -0.07, 0.03, 0.07), '#15161a');
  // Halo: dos brazos que salen de atrás del casco y se juntan adelante.
  for (const side of [-1, 1]) body.quad([at(-0.07, side * 0.125), at(-0.055, side * 0.145), at(0.115, side * 0.02), at(0.1, 0)], '#2c2f36');
  car.add(body.mesh());
  return { car, steering, treads };
}

/**
 * Sombra del auto: su silueta en franjas que no se pisan, para que la transparencia no oscurezca dos veces donde se
 * superpondrían dos piezas.
 */
export function carShadow(length: number, width: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const shapes = new ColoredShapes();
  const bands = [[-0.5, -0.43, 0.42], [-0.43, -0.2, 0.51], [-0.2, 0.19, 0.31], [0.19, 0.37, 0.49], [0.37, 0.4, 0.06], [0.4, 0.5, 0.48]] as const;
  for (const [x0, x1, half] of bands) {
    const [a, b] = [x0 * length, x1 * length];
    const h = half * width;
    shapes.quad([{ x: a, y: -h }, { x: b, y: -h }, { x: b, y: h }, { x: a, y: h }], '#000000');
  }
  return shapes.mesh();
}
