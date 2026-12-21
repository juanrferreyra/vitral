import * as THREE from 'three';
import { canvasToClipMatrix, type Mat3 } from '@vitral/shared/geometry';
import type { SceneAudio } from '../audio/cues';

export interface FrameContext {
  /** Segundos de reproducción según el reloj de la sala. */
  time: number;
  /** Tamaño del drawing buffer en píxeles físicos (para tamaños de punto en shaders). */
  pixelWidth: number;
  pixelHeight: number;
}

/** Algo que se dibuja en coordenadas del lienzo. */
export interface Layer {
  object: THREE.Object3D;
  /** Si es true, se redibuja en cada frame; si no, solo cuando algo cambia. */
  animated: boolean;
  background?: THREE.ColorRepresentation;
  update?(frame: FrameContext): void;
  /** Sonidos de la escena (ver SoundDirector). */
  audio?: SceneAudio;
  dispose(): void;
}

/**
 * Dibuja contenido definido en el lienzo (coordenadas de la foto del director) deformado para esta pantalla.
 * La homografía va dentro de la matriz de proyección: no hay render intermedio ni resampleo.
 */
export class WarpedRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private layer: Layer | null = null;
  private hasProjection = false;
  private time: () => number = () => 0;
  private beforeFrame: (() => void) | null = null;
  private size = new THREE.Vector2();

  private onContextRestored = () => {
    // iOS/Android descartan el contexto WebGL al bloquear la pantalla; Three lo reconstruye y hay que volver a subir todo.
    this.layer?.object.traverse((node) => {
      const material = (node as THREE.Mesh).material as THREE.Material | undefined;
      const map = (material as THREE.MeshBasicMaterial | undefined)?.map;
      if (map) map.needsUpdate = true;
    });
    this.render();
  };

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setClearColor('#000');
    // Las escenas pueden recortar lo que dibujan al contorno de una pantalla (planos de recorte en el lienzo).
    this.renderer.localClippingEnabled = true;
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  setHomography(screenToCanvas: Mat3): boolean {
    const clip = canvasToClipMatrix(screenToCanvas);
    if (!clip) return false;
    // Matrix4.set recibe los valores en orden row-major, igual que los devuelve canvasToClipMatrix.
    this.camera.projectionMatrix.set(...(clip as Parameters<THREE.Matrix4['set']>));
    this.camera.projectionMatrixInverse.identity();
    this.hasProjection = true;
    this.render();
    return true;
  }

  /** Reloj de la reproducción (segundos) y un gancho que corre antes de cada frame animado. */
  setClock(time: () => number, beforeFrame: (() => void) | null = null): void {
    this.time = time;
    this.beforeFrame = beforeFrame;
  }

  setLayer(layer: Layer | null): void {
    if (this.layer) {
      this.scene.remove(this.layer.object);
      this.layer.dispose();
    }
    this.layer = layer;
    this.renderer.setClearColor(layer?.background ?? '#000');
    if (layer) {
      // La proyección es singular en z: el frustum que calcula Three no sirve para descartar objetos.
      layer.object.traverse((node) => (node.frustumCulled = false));
      this.scene.add(layer.object);
    }
    this.renderer.setAnimationLoop(layer?.animated ? () => this.frame() : null);
    this.render();
  }

  resize(width: number, height: number, dpr: number): void {
    this.renderer.setPixelRatio(Math.min(dpr, 3));
    this.renderer.setSize(width, height, false);
    this.render();
  }

  render(): void {
    if (!this.hasProjection) return;
    this.renderer.getDrawingBufferSize(this.size);
    this.layer?.update?.({ time: this.time(), pixelWidth: this.size.x, pixelHeight: this.size.y });
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.renderer.setAnimationLoop(null);
    this.setLayer(null);
    this.renderer.dispose();
    // dispose() no suelta el contexto: tras varias recalibraciones, Chrome Android llega al tope de contextos WebGL.
    this.renderer.forceContextLoss();
  }

  private frame(): void {
    this.beforeFrame?.();
    this.render();
  }
}
