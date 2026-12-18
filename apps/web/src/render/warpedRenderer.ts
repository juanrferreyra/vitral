import * as THREE from 'three';
import { canvasToClipMatrix, type Mat3, type Rect } from '@vitral/shared/geometry';

/**
 * Dibuja contenido definido en el lienzo (coordenadas de la foto del director) deformado para esta pantalla.
 * La homografía va dentro de la matriz de proyección: no hay render intermedio ni resampleo.
 */
export class WarpedRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private content: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null;

  private onContextRestored = () => {
    // iOS/Android descartan el contexto WebGL al bloquear la pantalla; Three lo reconstruye y hay que volver a subir todo.
    if (this.content?.material.map) this.content.material.map.needsUpdate = true;
    this.render();
  };

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setClearColor('#000');
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  setHomography(screenToCanvas: Mat3): boolean {
    const clip = canvasToClipMatrix(screenToCanvas);
    if (!clip) return false;
    // Matrix4.set recibe los valores en orden row-major, igual que los devuelve canvasToClipMatrix.
    this.camera.projectionMatrix.set(...(clip as Parameters<THREE.Matrix4['set']>));
    this.camera.projectionMatrixInverse.identity();
    return true;
  }

  /** Coloca una imagen en el rectángulo `frame` del lienzo (y hacia abajo, como la foto). */
  setImage(source: TexImageSource, frame: Rect): void {
    this.clearContent();
    const { x, y, width, height } = frame;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([x, y, 0, x + width, y, 0, x + width, y + height, 0, x, y + height, 0], 3),
    );
    // La textura se sube con flipY: v = 1 es el borde superior de la imagen.
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);

    const texture = new THREE.Texture(source);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    texture.needsUpdate = true;

    const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, depthTest: false });
    this.content = new THREE.Mesh(geometry, material);
    // La proyección es singular en z: el frustum que calcula Three no sirve para descartar objetos.
    this.content.frustumCulled = false;
    this.scene.add(this.content);
  }

  resize(width: number, height: number, dpr: number): void {
    this.renderer.setPixelRatio(Math.min(dpr, 3));
    this.renderer.setSize(width, height, false);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.clearContent();
    this.renderer.dispose();
    // dispose() no suelta el contexto: tras varias recalibraciones, Chrome Android llega al tope de contextos WebGL.
    this.renderer.forceContextLoss();
  }

  private clearContent(): void {
    if (!this.content) return;
    this.scene.remove(this.content);
    this.content.geometry.dispose();
    this.content.material.map?.dispose();
    this.content.material.dispose();
    this.content = null;
  }
}
