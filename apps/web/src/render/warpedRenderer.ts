import * as THREE from 'three';
import { canvasToClipMatrix, screenQuad, type Mat3, type RotatedRect, type Vec2 } from '@vitral/shared/geometry';
import type { SceneTap } from '@vitral/shared/protocol';
import type { SceneAudio } from '../audio/cues';

export interface FrameContext {
  /** Segundos de reproducción según el reloj de la sala. */
  time: number;
  /** Tamaño del drawing buffer en píxeles físicos (para tamaños de punto en shaders). */
  pixelWidth: number;
  pixelHeight: number;
}

/** Lo que se le muestra al dueño de una pantalla para que la toque. */
export interface TapHint {
  text: string;
  color: string;
  /** Si ahora un toque hace algo. */
  enabled: boolean;
}

/** Un dedo apoyado en esta pantalla, en las escenas en que se mantiene apretado. Los puntos van en el lienzo. */
export interface Press {
  from: Vec2;
  to: Vec2;
  /** Posición de la reproducción (s) en que se apoyó. */
  since: number;
  /** Cuánto se mantuvo, una vez que se soltó: el toque tarda en volver de la sala y mientras tanto se sigue mostrando. */
  hold?: number;
}

/** Lo que pueden hacer los dueños de las pantallas tocándolas durante una escena, sin romper la sincronía. */
export interface SceneInteraction {
  /** Toques de la sala en el orden en que llegaron: la escena se recalcula con ellos igual en todas las pantallas. */
  setTaps(taps: SceneTap[]): void;
  /** Qué mostrarle al dueño de la pantalla `device` en el segundo `time` de la reproducción, o null si nada. */
  hint(device: number, time: number): TapHint | null;
  /**
   * Si la escena lo tiene, el toque se mantiene apretado: se manda al soltar, con su gesto, y mientras tanto solo esta
   * pantalla lo muestra, con lo que se le pasa acá (null al cancelarse).
   */
  press?(press: Press | null): void;
  /**
   * Si la escena no acepta toques en todos lados: dice si en `from` (ya llevado a la escena) se puede empezar uno.
   * Donde no, el toque ni empieza: no se muestra ni se manda a la sala.
   */
  accepts?(from: Vec2): boolean;
  /** Si la escena usa dónde se tocó: entonces los toques simples también llevan el punto. */
  aims?: boolean;
  /**
   * Para las escenas que se encuadran: lleva un punto del lienzo a la escena sin el encuadre de ahora. El toque viaja
   * así, para que un encuadre posterior no lo mueva ni dependa de cuándo le llegó a cada pantalla.
   */
  toScene?(seen: Vec2): Vec2;
}

/** Nombre con el que se sumó a la sala cada pantalla, por su número. */
export interface RoomName {
  number: number;
  name: string;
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
  interaction?: SceneInteraction;
  /** Para las escenas que muestran los nombres de la sala: se llama al armarla y cada vez que cambian. */
  setNames?(names: RoomName[]): void;
  /**
   * Qué parte del lienzo ve esta pantalla (sus cuatro esquinas), para las escenas que arman solo lo que se ve. Se llama
   * al armarla, si ya se sabe, y cada vez que cambia.
   */
  setView?(view: Vec2[]): void;
  /** Para lo que el director encuadra: se llama al armarlo, si ya hay encuadre, y cada vez que cambia. */
  setFraming?(framing: RotatedRect): void;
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
  private view: Vec2[] | null = null;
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
    this.view = screenQuad(screenToCanvas);
    this.layer?.setView?.(this.view);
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
      if (this.view) layer.setView?.(this.view);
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
