import * as THREE from 'three';
import { rotatedCorners, type RotatedRect } from '@vitral/shared/geometry';
import type { Layer } from './warpedRenderer';

export interface FramedLayer extends Layer {
  setFraming(framing: RotatedRect): void;
}

function framedQuad(texture: THREE.Texture, framing: RotatedRect, animated: boolean): FramedLayer {
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.Float32BufferAttribute(new Float32Array(12), 3);
  geometry.setAttribute('position', positions);
  // La textura se sube con flipY: v = 1 es el borde superior de la imagen.
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, depthTest: false });
  const mesh = new THREE.Mesh(geometry, material);

  const setFraming = (f: RotatedRect) => {
    rotatedCorners(f).forEach((corner, i) => positions.setXYZ(i, corner.x, corner.y, 0));
    positions.needsUpdate = true;
  };
  setFraming(framing);

  return {
    object: mesh,
    animated,
    setFraming,
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}

export function imageLayer(source: TexImageSource, framing: RotatedRect): FramedLayer {
  const texture = new THREE.Texture(source);
  texture.needsUpdate = true;
  return framedQuad(texture, framing, false);
}

export function videoLayer(video: HTMLVideoElement, framing: RotatedRect): FramedLayer {
  return framedQuad(new THREE.VideoTexture(video), framing, true);
}
