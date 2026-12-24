import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';

export function material(color: THREE.ColorRepresentation, opacity = 1): THREE.MeshBasicMaterial {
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

export function polygon(points: Vec2[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap((p) => [p.x, p.y, 0]), 3));
  const index: number[] = [];
  for (let i = 1; i < points.length - 1; i++) index.push(0, i, i + 1);
  geometry.setIndex(index);
  return geometry;
}

export function rect(x0: number, y0: number, x1: number, y1: number): THREE.BufferGeometry {
  return polygon([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
}

/**
 * Contenedor sin efecto en el orden de dibujo. Three ordena primero por el renderOrder del THREE.Group más cercano:
 * con grupos, lo de adentro de cada uno se dibujaría en bloque y el renderOrder global no mandaría.
 */
export const node = () => new THREE.Object3D();

export function circle(radius: number, color: THREE.ColorRepresentation, x = 0, y = 0, opacity = 1): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 28), material(color, opacity));
  mesh.position.set(x, y, 0);
  return mesh;
}

/**
 * Raíz de una escena con un `add` que numera el orden de dibujo: con depthTest apagado, lo que se agrega después se
 * dibuja encima. Junta geometrías y materiales para liberarlos juntos.
 */
export function sceneBuilder() {
  const root = node();
  const disposables: { dispose(): void }[] = [];
  let order = 0;
  const add = <T extends THREE.Object3D>(parent: THREE.Object3D, object: T): T => {
    parent.add(object);
    object.traverse((child) => {
      child.renderOrder = order++;
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) disposables.push(mesh.geometry);
      if (mesh.material) disposables.push(mesh.material as THREE.Material);
    });
    return object;
  };
  /**
   * Un lugar reservado en el orden de dibujo para cosas que se rearman: lo que se pone ahí después se dibuja en ese
   * turno, no encima de todo lo agregado antes. Al rearmar se liberan las geometrías y materiales anteriores.
   */
  const slot = (parent: THREE.Object3D, size = 10_000) => {
    const first = order;
    order += size;
    let placed: THREE.Object3D[] = [];
    let owned: { dispose(): void }[] = [];
    const clear = () => {
      placed.forEach((object) => parent.remove(object));
      owned.forEach((d) => d.dispose());
      [placed, owned] = [[], []];
    };
    const set = (objects: THREE.Object3D[]) => {
      clear();
      let next = first;
      for (const object of objects) {
        parent.add(object);
        placed.push(object);
        object.traverse((child) => {
          child.renderOrder = next++;
          const mesh = child as THREE.Mesh;
          if (mesh.geometry) owned.push(mesh.geometry);
          if (mesh.material) owned.push(mesh.material as THREE.Material);
        });
      }
    };
    disposables.push({ dispose: clear });
    return { set };
  };
  return { root, add, slot, dispose: () => disposables.forEach((d) => d.dispose()) };
}

/** Muchas figuras de colores en una sola malla: la GPU las dibuja de una vez. */
export class ColoredShapes {
  private positions: number[] = [];
  private colors: number[] = [];
  private color = new THREE.Color();

  private vertex(p: Vec2, color: THREE.ColorRepresentation): void {
    this.color.set(color);
    this.positions.push(p.x, p.y, 0);
    this.colors.push(this.color.r, this.color.g, this.color.b);
  }

  triangle(a: Vec2, b: Vec2, c: Vec2, color: THREE.ColorRepresentation, colorB = color, colorC = color): void {
    this.vertex(a, color);
    this.vertex(b, colorB);
    this.vertex(c, colorC);
  }

  /** Siempre 6 vértices por cuadrilátero: se puede revelar de a uno con setDrawRange. */
  quad(corners: Vec2[], color: THREE.ColorRepresentation): void {
    const [a, b, c, d] = corners as [Vec2, Vec2, Vec2, Vec2];
    this.triangle(a, b, c, color);
    this.triangle(a, c, d, color);
  }

  /** Polígono convexo. */
  polygon(points: Vec2[], color: THREE.ColorRepresentation): void {
    for (let i = 1; i < points.length - 1; i++) this.triangle(points[0]!, points[i]!, points[i + 1]!, color);
  }

  circle(center: Vec2, radius: number, color: THREE.ColorRepresentation, scaleY = 1, segments = 20): void {
    const at = (k: number) => ({ x: center.x + Math.cos((k / segments) * 2 * Math.PI) * radius, y: center.y + Math.sin((k / segments) * 2 * Math.PI) * radius * scaleY });
    for (let k = 0; k < segments; k++) this.triangle(center, at(k), at(k + 1), color);
  }

  /** Rectángulo con degradé vertical. */
  gradient(x0: number, y0: number, x1: number, y1: number, top: THREE.ColorRepresentation, bottom: THREE.ColorRepresentation): void {
    const [a, b, c, d] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    this.triangle(a, b, c, top, top, bottom);
    this.triangle(a, c, d, top, bottom, bottom);
  }

  mesh(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    const paint = material('#ffffff');
    paint.vertexColors = true;
    // Sin esto Three dibuja primero las caras de atrás y después las de adelante, y dentro de la malla las figuras no
    // se taparían en el orden en que se agregaron sino según para qué lado gira cada triángulo.
    paint.forceSinglePass = true;
    return new THREE.Mesh(geometry, paint);
  }
}
