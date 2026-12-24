import * as THREE from 'three';
import type { Vec2 } from '@vitral/shared/geometry';
import { MAX_TAPS_PER_DEVICE, TAP_INTERVAL_MS, TAP_LEAD_MS, type Content, type SceneTap } from '@vitral/shared/protocol';
import { colorFor } from '../../lib/device';
import type { Layer, Press } from '../../render/warpedRenderer';
import { fly, launchOf, lookOf, PLANET_LIFE, PLANET_SIZE, planetSize, PULL, slopeAt, startFlight, STEP, TRAIL_MARKS, type Flight, type Planet, type Sky } from './planets';
import {
  autoWells,
  cameraFor,
  deepestOf,
  dentOf,
  depthAt,
  DISC_EDGE,
  discFrame,
  enclosingCircle,
  GROW,
  HOLD_FULL,
  HOLE,
  infallAt,
  infallSeen,
  isLaunch,
  lifetimeOf,
  massAt,
  NO_ZOOM,
  placeHole,
  SETTLE_CAP,
  SETTLE_KNEE,
  settledDepth,
  STREAMS,
  stretchAt,
  TAP_MASS,
  tapMass,
  tapWell,
  toSheet,
  touchedOn,
  toWall,
  unzoomed,
  viewBounds,
  zoomFor,
  type Circle,
  type Dent,
  type Ground,
  type Well,
} from './well';

type SceneContent = Extract<Content, { kind: 'scene' }>;

/** Lado de cada cuadro de la malla (relativo a la escala) y hacia dónde se corre (cuadros por segundo). */
const CELL = 0.16;
const FLOW = [0.11, 0.07] as const;
/**
 * Cuadros de la malla a lo ancho de lo que ve la pantalla, y tope de vértices. Cada pantalla arma la malla solo sobre
 * lo que puede ver, así que quedan a pocos píxeles: entre vértice y vértice la placa traza rectas, y con vértices tan
 * juntos se ven curvas.
 */
const MESH_SEGMENTS = 160;
/** Por debajo de este encuadre la malla se afina, hasta `FINEST_SEGMENTS`; hasta ahí alcanza con la de siempre. */
const FINE_BELOW = 0.4;
const FINEST_SEGMENTS = 320;
const MAX_VERTICES = 150_000;
/**
 * La malla se arma para un círculo algo más grande que el de la pantalla y solo se rearma cuando lo que se ve ya no
 * entra en él: así no se rearma a cada rato mientras el teléfono gira o se corre un poco.
 */
const VIEW_ROOM = 1.2;
/**
 * Mientras el director arrastra el encuadre, la malla se arma con mucho más margen (y menos detalle) para no rearmarla
 * a cada rato; cuando el encuadre se queda quieto este tiempo (ms), se rearma con todo el detalle.
 */
const DRAG_ROOM = 2.5;
export const SETTLE_MS = 300;
/**
 * Cuántos pozos puede dibujar el shader a la vez: el agujero, uno por pantalla y los que dejan los toques, que si son
 * más quedan afuera los más viejos. Son dos vec4 por pozo, y WebGL2 asegura 256 para todo el shader de vértices.
 */
const MAX_DENTS = 64;
/** Radio de la esfera de una masa tocada, por unidad de masa y relativo al tamaño de una pantalla. */
const SPHERE = 0.08;
/** Radio de un planeta por unidad de tamaño: más grande que una masa del mismo tamaño, para que se lo siga con la vista. */
const PLANET_SPHERE = 0.2;
/** Si el toque no vuelve de la sala en este tiempo (s), lo rechazó: la esfera que se estaba mostrando se va. */
const PRESS_TIMEOUT = 3;
/**
 * Masas tocadas que cuentan a la vez por pantalla, las más nuevas: así una sola persona no llena los pozos que puede
 * dibujar el shader y las masas de las pantallas siempre tienen lugar.
 */
const TAPS_PER_SCREEN = 6;
/** Planetas que vuelan a la vez por pantalla (los más nuevos) y en total, que entran en el lote de esferas. */
const PLANETS_PER_SCREEN = 4;
const MAX_PLANETS = 48;
/** Pasos de física que se simulan por cuadro como mucho: una pantalla que entra tarde se pone al día de a poco. */
export const CATCH_UP = 6000;
/** Y tiempo (ms) que se le dedica por cuadro: en un teléfono lento se pone al día en más cuadros, sin trabarse. */
const FRAME_BUDGET_MS = 6;
/** Si la reproducción vuelve atrás más que esto (s), los vuelos se rehacen; los saltitos del reloj no cuentan. */
const REWIND = 1;
/** Lo más que puede vivir una masa tocada. */
const LONGEST_TAP = lifetimeOf(TAP_MASS.most);
/** Hasta dónde (en pantallas típicas, sobre la malla) puede alejarse un planeta de las pantallas antes de escapar. */
const ESCAPE_ROOM = 4;
/** Lo que tarda en desaparecer un planeta tragado, con un destello, o uno que se apaga de viejo (s). */
const SWALLOW_TIME = 0.6;
export const FADE_TIME = 1;
/** Hoyito que hace un planeta en la malla, por unidad de tamaño (solo se ve: no atrae a nadie). */
const DIMPLE = { depth: 0.25, core: 0.4, reach: 1.3 };
/** La estela de un planeta: cuánto tarda en apagarse (s), su ancho en radios del planeta y cuánto brilla recién hecha. */
const TRAIL_TIME = 8;
const TRAIL_WIDTH = 0.07;
const TRAIL_GLOW = 0.5;
/** Puntos de la flecha que marca hacia dónde sale el planeta mientras se mantiene apretado. */
const ARROW_DOTS = 10;
/**
 * Onda que larga cada masa al aparecer: velocidad y largo (relativos al tamaño de una pantalla en la malla), alto
 * (relativo a la hondura), cuánto tarda en levantarse y cuánto dura.
 */
const RIPPLE_SPEED = 0.9;
const RIPPLE_LENGTH = 0.35;
const RIPPLE_HEIGHT = 0.12;
const RIPPLE_RISE = 0.4;
const RIPPLE_LIFE = 4;
/** Estela de cada pedazo de materia que cae. */
const TRAIL = 6;
/** Cada cuánto se renueva el dibujo del disco (ver el shader). */
const SPIN = 8;
/** Brillo de las líneas de la malla que quedan tapadas. */
const HIDDEN_GLOW = 0.3;
/** Cuánto tapa la pared de un pozo, entre línea y línea, lo que quedó caído detrás. */
const OVER_VEIL = 0.45;
/** Cuántos radios se adelanta una esfera respecto de su apoyo al medir qué parte de la malla le queda delante. */
const SPHERE_LIFT = 1.5;
/** Por debajo de esta opacidad una esfera o el disco no cuentan como algo que la malla pueda tapar. */
const SOLID = 0.04;
/** Fondo, detrás de la malla. */
const SKY = '#020308';

const sheetVertex = /* glsl */ `
  // Por pozo: centro, hondura y ancho del fondo; y alcance, edad, alto de la onda y tamaño de una pantalla en la malla.
  uniform vec4 uDents[${MAX_DENTS}];
  uniform vec4 uExtents[${MAX_DENTS}];
  uniform int uCount;
  uniform vec2 uEye;
  uniform float uDistance;
  uniform float uCos;
  uniform float uSin;
  uniform float uBase;
  uniform float uDeepest;
  varying vec2 vRest;
  varying float vDepth;
  varying vec2 vSlope;
  varying vec2 vWall;
  varying vec2 vGap;
  uniform float uCell;

  // La misma cuenta que toWall, para la malla sin hundir.
  vec2 flatWall(vec2 p) {
    float k = uDistance / (uDistance + p.y * uSin);
    return uEye + (vec2(p.x, uBase - p.y * uCos) - uEye) * k;
  }

  void main() {
    vec2 p = position.xy;
    float depth = 0.0;
    vec2 slope = vec2(0.0);
    for (int i = 0; i < ${MAX_DENTS}; i++) {
      if (i >= uCount) break;
      vec4 dent = uDents[i];
      vec4 extent = uExtents[i];
      vec2 d = p - dent.xy;
      float r2 = dot(d, d);
      float reach2 = extent.x * extent.x;
      if (r2 >= reach2) continue;
      // La misma cuenta que depthOf, y su derivada para sombrear las laderas.
      float fade = 1.0 - r2 / reach2;
      float root = sqrt(r2 + dent.w * dent.w);
      depth += dent.z * dent.w * fade * fade / root;
      float dr2 = dent.z * dent.w * (-2.0 * fade / (reach2 * root) - fade * fade / (2.0 * root * root * root));
      slope += 2.0 * dr2 * d;
      // La onda que larga al aparecer: un anillo que se levanta, se aleja y se apaga sin pasar del alcance del pozo.
      float age = extent.y;
      if (age < ${RIPPLE_LIFE.toFixed(1)}) {
        float front = (sqrt(r2) - ${RIPPLE_SPEED.toFixed(2)} * extent.w * age) / (${RIPPLE_LENGTH.toFixed(2)} * extent.w);
        float life = min(age / ${RIPPLE_RISE.toFixed(2)}, 1.0) * (1.0 - age / ${RIPPLE_LIFE.toFixed(1)});
        depth += extent.z * sin(front * 6.2832) * exp(-front * front) * life * fade * fade;
      }
    }
    // La misma cuenta que settledDepth: muchas masas apiladas no hunden la malla más de lo que ella alcanza.
    float knee = ${SETTLE_KNEE.toFixed(2)} * uDeepest;
    if (depth > knee) {
      float room = ${SETTLE_CAP.toFixed(2)} * uDeepest - knee;
      float over = 1.0 + (depth - knee) / room;
      depth = knee + room * (1.0 - 1.0 / over);
      slope /= over * over;
    }
    vRest = p;
    vDepth = depth;
    vSlope = slope;
    // La misma cuenta que toWall.
    vec3 q = vec3(p.x, uBase - p.y * uCos + depth * uSin, -p.y * uSin - depth * uCos);
    float k = uDistance / (uDistance - q.z);
    vec2 wall = uEye + (q.xy - uEye) * k;
    vWall = wall;
    // Cuánto se ve de ancho y de alto un cuadro de la malla sin hundir en este lugar: lo que decide si las líneas se distinguen.
    vGap = vec2(distance(flatWall(p + vec2(uCell, 0.0)), flatWall(p)), distance(flatWall(p + vec2(0.0, uCell)), flatWall(p)));
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(wall, 0.0, 1.0);
    // La proyección de la pantalla no tiene profundidad: se usa la distancia al ojo, así lo de adelante tapa lo de atrás.
    clip.z = clamp(-q.z / (uDistance - q.z), -0.99, 0.99) * clip.w;
    gl_Position = clip;
  }
`;

const sheetFragment = /* glsl */ `
  uniform float uCell;
  uniform vec2 uFlow;
  uniform float uTime;
  uniform float uDeep;
  varying vec2 vRest;
  varying float vDepth;
  varying vec2 vSlope;
  varying vec2 vWall;
  varying vec2 vGap;

  float gridLine(vec2 g) {
    vec2 f = abs(fract(g - 0.5) - 0.5) / max(fwidth(g), vec2(1e-5));
    return 1.0 - min(min(f.x, f.y), 1.0);
  }

  void main() {
    vec2 g = vRest / uCell + uFlow * uTime;
    // Las líneas se apagan donde se aprietan tanto que ya no se distinguen.
    float crowd = clamp(1.0 - length(fwidth(g)) * 1.5, 0.0, 1.0);
    // Lo mismo para la malla sin hundir en este lugar: a lo lejos, donde la malla lisa ya se perdió en la bruma, un
    // pozo se pierde con ella. Si no, la ladera que mira a la cámara, menos apretada, se vería flotando sobre la nada.
    float pixel = max(max(length(dFdx(vWall)), length(dFdy(vWall))), 1e-7);
    float haze = clamp(1.0 - 1.5 * pixel * length(1.0 / max(vGap, vec2(1e-7))), 0.0, 1.0);
    crowd = min(crowd, haze);
    // El color y la sombra del pozo se van recién donde la malla ya casi no se ve.
    float gone = smoothstep(0.0, 0.3, haze);
    float deep = clamp(vDepth / uDeep, 0.0, 1.0) * gone;
    // Luz desde la cámara: las laderas que la miran brillan y las de enfrente quedan en sombra.
    vec3 normal = normalize(vec3(vSlope, 1.0));
    float light = mix(0.98, clamp(dot(normal, normalize(vec3(0.0, -0.7, 0.7))) * 1.4, 0.0, 1.0), gone);
    vec3 lines = mix(vec3(0.16, 0.42, 0.95), vec3(0.75, 0.45, 1.0), deep) * gridLine(g) * crowd * (0.35 + 0.9 * light + 0.6 * deep);
    vec3 color = vec3(0.012, 0.02, 0.05) * (1.0 - 0.8 * deep) + vec3(0.03, 0.05, 0.12) * light * (1.0 - deep) + lines;
    #ifdef HIDDEN
      // Lo que queda detrás de otra parte de la malla, como si fuera apenas transparente: solo líneas tenues.
      gl_FragColor = vec4(lines * ${HIDDEN_GLOW.toFixed(2)}, 1.0);
    #elif defined(OVER)
      // La pared del pozo que queda delante de algo caído adentro: sus líneas pasan por encima y lo velan un poco.
      gl_FragColor = vec4(lines, ${OVER_VEIL.toFixed(2)});
    #else
      gl_FragColor = vec4(color, 1.0);
    #endif
  }
`;

const holeVertex = /* glsl */ `
  uniform vec2 uSeen;
  uniform float uHorizon;
  uniform vec4 uFlatten;
  uniform float uNear;
  varying vec2 vLocal;
  varying vec2 vRound;
  void main() {
    // vLocal: sobre el plano del disco, en radios de horizonte; vRound: tal como se ve, para la esfera.
    vec2 offset = position.xy;
    vLocal = mat2(uFlatten.xy, uFlatten.zw) * offset;
    vRound = offset / uHorizon;
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(uSeen + offset, 0.0, 1.0);
    // La misma profundidad que usa la malla, para que después se sepa qué parte de ella queda delante.
    clip.z = uNear * clip.w;
    gl_Position = clip;
  }
`;

const holeFragment = /* glsl */ `
  uniform float uTime;
  varying vec2 vLocal;
  varying vec2 vRound;

  void main() {
    // El disco está acostado sobre la malla y se ve achatado; el horizonte es una esfera y se ve redondo.
    vec2 d = vLocal;
    float rr = length(d);
    float disc = smoothstep(1.5, 1.9, rr) * (1.0 - smoothstep(3.0, ${DISC_EDGE.toFixed(2)}, rr));
    // Bandas que giran más rápido cuanto más cerca (Kepler), con un lado más brillante (Doppler).
    float angle = atan(d.y, d.x);
    // Cada radio gira a su ritmo, como en un disco de verdad. Para que las bandas no se enrosquen sin fin, se mezclan
    // dos copias que arrancan de cero cada SPIN segundos, desfasadas a la mitad: siempre se ve la más fresca.
    float omega = 2.2 * pow(max(rr, 1.0), -1.5);
    float phase = fract(uTime / ${SPIN.toFixed(1)});
    float early = sin(7.0 * (angle - omega * phase * ${SPIN.toFixed(1)}) + 3.0 * sin(rr * 5.0));
    float late = sin(7.0 * (angle - omega * fract(phase + 0.5) * ${SPIN.toFixed(1)}) + 3.0 * sin(rr * 5.0) + 2.0);
    float bands = 0.6 + 0.4 * mix(early, late, abs(2.0 * phase - 1.0));
    float doppler = 0.65 + 0.35 * sin(angle + 1.2);
    float glow = disc * bands * doppler * 1.3;

    float r = length(vRound);
    float sphere = 1.0 - smoothstep(0.96, 1.04, r);
    // La mitad del fondo del disco queda tapada por la esfera; la de adelante pasa por delante.
    float hidden = vLocal.y > 0.0 ? sphere : 0.0;
    float ring = exp(-pow((r - 1.12) / 0.05, 2.0)) * 1.3;
    vec3 color = vec3(1.0, 0.55, 0.18) * glow * (1.0 - hidden) + vec3(1.0, 0.85, 0.6) * ring * (1.0 - sphere);
    float alpha = clamp(max(sphere, max(glow, ring)), 0.0, 1.0);
    if (alpha < ${SOLID.toFixed(2)}) discard;
    // Solo lo que tapa de verdad anota su profundidad: bajo el brillo tenue la malla ya se ve, y volver a dibujarle las
    // líneas encima las dejaría más fuertes que al lado.
    gl_FragDepth = alpha > 0.5 ? gl_FragCoord.z : 0.0;
    // Colores premultiplicados: la esfera tapa la malla y el brillo se le suma.
    gl_FragColor = vec4(color, alpha);
  }
`;

const pointVertex = /* glsl */ `
  uniform vec2 uPixels;
  uniform float uSize;
  attribute float aGlow;
  varying float vGlow;
  void main() {
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 side = projectionMatrix * modelViewMatrix * vec4(position.xy + vec2(uSize, 0.0), 0.0, 1.0);
    vec2 pixels = (side.xy / side.w - clip.xy / clip.w) * 0.5 * uPixels;
    gl_PointSize = aGlow > 0.0 ? clamp(length(pixels) * 2.0, 1.0, 48.0) : 0.0;
    gl_Position = clip;
    vGlow = aGlow;
  }
`;

const pointFragment = /* glsl */ `
  varying float vGlow;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float glow = exp(-dot(d, d) * 16.0);
    gl_FragColor = vec4(vec3(1.0, 0.7, 0.35) * glow * vGlow, 1.0);
  }
`;

const trailVertex = /* glsl */ `
  // De qué lado de la estela cae el vértice (-1 o 1) y su color, ya apagado por lo vieja que es esa parte.
  attribute float aEdge;
  attribute vec4 aInk;
  varying float vEdge;
  varying vec4 vInk;
  void main() {
    vEdge = aEdge;
    vInk = aInk;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const trailFragment = /* glsl */ `
  varying float vEdge;
  varying vec4 vInk;
  void main() {
    float soft = 1.0 - smoothstep(0.15, 1.0, abs(vEdge));
    gl_FragColor = vec4(vInk.rgb * vInk.a * soft, 1.0);
  }
`;

const sphereVertex = /* glsl */ `
  attribute vec2 aCorner;
  // Centro y radio de la esfera; color y radio del anillo que marca hasta dónde puede crecer (0 si no hay).
  attribute vec3 aSphere;
  attribute vec4 aPaint;
  // Segundo color y dibujo de un planeta: la parte entera dice cuál (0, liso) y la fracción, cuánto está inclinado.
  attribute vec4 aLook;
  attribute float aNear;
  varying vec2 vLocal;
  varying float vRadius;
  varying vec3 vColor;
  varying float vRing;
  varying vec4 vLook;
  void main() {
    float extent = max(aSphere.z, aPaint.w) * 1.15;
    vLocal = aCorner * extent;
    vRadius = aSphere.z;
    vColor = aPaint.rgb;
    vRing = aPaint.w;
    vLook = aLook;
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(aSphere.xy + vLocal, 0.0, 1.0);
    clip.z = aNear * clip.w;
    gl_Position = clip;
  }
`;

const sphereFragment = /* glsl */ `
  varying vec2 vLocal;
  varying float vRadius;
  varying vec3 vColor;
  varying float vRing;
  varying vec4 vLook;
  void main() {
    float r = length(vLocal);
    float edge = fwidth(r);
    vec4 color = vec4(0.0);
    if (vRing > 0.0) {
      float ring = (1.0 - smoothstep(edge, 2.0 * edge, abs(r - vRing))) * 0.55;
      color = vec4(vColor * ring, ring);
    }
    if (vRadius > 0.0 && r < vRadius) {
      // Una esfera iluminada desde arriba a la izquierda (en el lienzo, y crece hacia abajo).
      vec2 facing = vLocal / vRadius;
      vec3 normal = vec3(facing, sqrt(max(1.0 - dot(facing, facing), 0.0)));
      vec3 light = normalize(vec3(-0.45, -0.6, 0.66));
      float lit = max(dot(normal, light), 0.0);
      float shine = pow(max(dot(reflect(-light, normal), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);
      vec3 paint = vColor;
      float pattern = floor(vLook.w);
      if (pattern > 0.5) {
        // La superficie, inclinada: de arriba abajo del planeta y a lo ancho, estirado hacia los bordes como en una bola.
        float tilt = (fract(vLook.w) - 0.5) * 1.6;
        vec2 turned = vec2(facing.x * cos(tilt) - facing.y * sin(tilt), facing.x * sin(tilt) + facing.y * cos(tilt));
        float across = asin(clamp(turned.x / max(sqrt(max(1.0 - turned.y * turned.y, 0.0)), 1e-3), -1.0, 1.0));
        float marks;
        if (pattern < 1.5) marks = smoothstep(-0.25, 0.25, sin(turned.y * 9.0 + sin(turned.y * 23.0) * 0.6));
        else if (pattern < 2.5) marks = smoothstep(0.35, 0.6, sin(across * 3.1 + 1.0) * sin(turned.y * 4.3 + across) * 0.5 + 0.5);
        else marks = smoothstep(-0.2, 0.2, sin(turned.y * 6.0 + sin(across * 2.5) * 1.6));
        paint = mix(vColor, vLook.rgb, marks);
      }
      vec3 body = paint * (0.16 + 0.84 * lit) + vec3(shine * 0.6);
      float alpha = 1.0 - smoothstep(vRadius - edge, vRadius, r);
      color = vec4(body * alpha, alpha) + color * (1.0 - alpha);
    }
    if (color.a < ${SOLID.toFixed(2)}) discard;
    gl_FragColor = color;
  }
`;

/**
 * Agujero negro: la malla del espacio-tiempo, un piso que se pierde en el horizonte, se hunde donde hay masa, como en el
 * dibujo de la gravedad que deforma el espacio. Cada pantalla tiene a ratos una masa de su tamaño que se evapora, y en
 * la más grande hay un agujero negro que no se va nunca, con su disco de acreción y materia que cae en espiral. Las
 * líneas de la malla se corren sin parar, pero los pozos quedan quietos. Manteniendo apretada la pantalla se suma una
 * masa, más grande cuanto más se mantiene, que también se evapora; deslizando antes de mantener se lanza un planeta que
 * rueda por la malla. Todo es función del tiempo, la semilla y los toques.
 */
export function blackHoleLayer(content: SceneContent): Layer | null {
  if (!content.screens?.length) return null;
  const { screens, scale, seed } = content;
  const camera = cameraFor(screens);
  const hole = placeHole(screens, scale, camera);
  const all = screens.flat();
  const middle = { x: all.reduce((sum, p) => sum + p.x, 0) / all.length, y: all.reduce((sum, p) => sum + p.y, 0) / all.length };
  const unit = scale * stretchAt(camera, middle);
  const deepest = deepestOf(screens, scale, camera, hole);
  const owners = content.owners ?? [];
  const autoAt = autoWells(screens, scale, seed, hole.screen, camera);
  const holeDent = dentOf(hole.well, 0)!;
  /**
   * La malla al momento de un toque, hundida solo por el agujero y las masas que aparecen solas: salen de la semilla y
   * del tiempo, así que todas las pantallas ubican el toque en el mismo punto. Las masas de otros toques no cuentan:
   * dependerían unas de otras hacia atrás, y quien entra tarde a la sala ya no tiene los toques viejos.
   */
  const groundAt = (time: number): Ground => {
    const dents = [holeDent, ...autoAt(time).flatMap((well) => dentOf(well, time) ?? [])];
    return { depthAt: (p) => settledDepth(depthAt(dents, p), deepest), most: deepest };
  };
  let taps: SceneTap[] = [];
  let tapped: { device: number; well: Well }[] = [];
  let press: Press | null = null;
  let launched: { key: string; planet: Planet; skin: Skin }[] = [];
  const flights = new Map<string, Flight>();
  let seenTaps = new Set<string>();
  let zoom = NO_ZOOM;
  let view: Vec2[] | null = null;
  let pressColor = new THREE.Color('#ffffff');

  /**
   * Pozos que se ven en `t`: el agujero, los de las pantallas y, de cada pantalla, sus toques más nuevos; si aun así no
   * entran todos, quedan afuera los más viejos. Los planetas ruedan exactamente sobre esto.
   */
  const aliveAt = (t: number) => {
    const perScreen = new Map<number, number>();
    const fromTaps: typeof tapped = [];
    // `tapped` va por orden de nacimiento: de atrás para adelante, alcanza con mirar hasta la masa más larga posible.
    for (let i = tapped.length - 1; i >= 0 && tapped[i]!.well.born + LONGEST_TAP > t; i--) {
      const entry = tapped[i]!;
      if (!(t >= entry.well.born && t < entry.well.born + entry.well.life)) continue;
      const count = perScreen.get(entry.device) ?? 0;
      perScreen.set(entry.device, count + 1);
      if (count < TAPS_PER_SCREEN) fromTaps.push(entry);
    }
    const alive = [hole.well, ...autoAt(t), ...fromTaps.map(({ well }) => well)]
      .map((well) => ({ well, dent: dentOf(well, t) }))
      .filter((entry): entry is { well: Well; dent: Dent } => entry.dent !== null)
      .slice(0, MAX_DENTS);
    return { fromTaps, alive };
  };
  const sheetCorners = all.map((p) => toSheet(camera, p, 0)).filter((p): p is Vec2 => p !== null);
  const room = ESCAPE_ROOM * unit;
  const sky: Sky = {
    dentsAt: (t) => aliveAt(t).alive.map(({ dent }) => dent),
    deepest,
    bounds: {
      left: Math.min(...sheetCorners.map((p) => p.x)) - room,
      right: Math.max(...sheetCorners.map((p) => p.x)) + room,
      near: Math.min(...sheetCorners.map((p) => p.y)) - room,
      far: Math.max(...sheetCorners.map((p) => p.y)) + room,
    },
    pull: PULL * scale,
  };
  /**
   * Cuánto mide en el lienzo, visto en `seen`, un largo de la malla igual a una pantalla típica: un planeta es del
   * mismo tamaño en toda la malla, así que se ve más chico cuanto más cerca del horizonte anda.
   */
  const seenSize = (seen: Vec2) => (toSheet(camera, seen, 0) ? unit / stretchAt(camera, seen) : 0);
  /** Lo mismo para un punto de la malla: se mide donde está sobre la malla lisa, así no cambia de tamaño al hundirse. */
  const sizeOn = (p: Vec2) => seenSize(toWall(camera, p, 0));
  /** Planetas en vuelo en `t`: de cada pantalla los más nuevos, sin mirar la física, así es igual en todas. */
  const flyingAt = (t: number) => {
    const perScreen = new Map<number, number>();
    return launched
      .filter(({ planet }) => t >= planet.born && t < planet.born + PLANET_LIFE + FADE_TIME)
      .reverse()
      .filter(({ planet }) => {
        const count = perScreen.get(planet.device) ?? 0;
        perScreen.set(planet.device, count + 1);
        return count < PLANETS_PER_SCREEN;
      })
      .slice(0, MAX_PLANETS);
  };
  // El disco se dibuja en un cuadrado que tiene que alcanzar para la elipse que se ve, torcida por la perspectiva; se
  // mide hundido de más, porque las masas que pasan cerca lo hunden y lo agrandan.
  const sunk = discFrame(camera, hole.well.center, 3 * HOLE.depth * hole.well.unit, hole.horizon);
  const discSide = 2.2 * DISC_EDGE * Math.max(Math.hypot(sunk.across.x, sunk.away.x), Math.hypot(sunk.across.y, sunk.away.y));

  const uniforms = {
    uDents: { value: Array.from({ length: MAX_DENTS }, () => new THREE.Vector4()) },
    uExtents: { value: Array.from({ length: MAX_DENTS }, () => new THREE.Vector4()) },
    uCount: { value: 0 },
    uEye: { value: new THREE.Vector2(camera.eye.x, camera.eye.y) },
    uDistance: { value: camera.distance },
    uCos: { value: camera.cos },
    uSin: { value: camera.sin },
    uBase: { value: camera.base },
    uDeepest: { value: deepest },
    uCell: { value: CELL * unit },
    uFlow: { value: new THREE.Vector2(...FLOW) },
    uTime: { value: 0 },
    uDeep: { value: unit * 0.6 },
    uSeen: { value: new THREE.Vector2() },
    uHorizon: { value: hole.horizon },
    uNear: { value: 0 },
    uFlatten: { value: new THREE.Vector4(1, 0, 0, 1) },
    uPixels: { value: new THREE.Vector2(1, 1) },
    uSize: { value: hole.horizon * 0.12 },
  };
  // Hasta que se sepa qué ve esta pantalla, no hay malla.
  let sheet = new THREE.BufferGeometry();
  let built: Circle | null = null;
  const sheetMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: sheetVertex, fragmentShader: sheetFragment, side: THREE.DoubleSide });
  // Segunda pasada: solo donde la malla queda detrás de lo ya dibujado, sumando sus líneas, tenues.
  const hiddenMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: sheetVertex,
    fragmentShader: sheetFragment,
    defines: { HIDDEN: 1 },
    side: THREE.DoubleSide,
    forceSinglePass: true,
    transparent: true,
    depthFunc: THREE.GreaterDepth,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    // Corrida apenas hacia el ojo, para que la misma malla ya dibujada nunca pase por tapada.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });

  // Última pasada: donde la malla queda delante del disco o de una esfera, sus líneas se dibujan encima.
  const overMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: sheetVertex,
    fragmentShader: sheetFragment,
    defines: { OVER: 1 },
    side: THREE.DoubleSide,
    // De los dos lados en una sola pasada: si no, Three recorre todos los vértices dos veces.
    forceSinglePass: true,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    depthFunc: THREE.LessDepth,
    depthWrite: false,
    // Corrida apenas hacia el fondo, para que la malla nunca quede delante de sí misma.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 4,
  });

  const disc = new THREE.PlaneGeometry(discSide, discSide);
  const discMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: holeVertex,
    fragmentShader: holeFragment,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    // Se dibuja siempre, pero anota su profundidad: con eso la última pasada sabe qué pared de la malla le queda delante.
    depthFunc: THREE.AlwaysDepth,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  const count = STREAMS * TRAIL;
  const positions = new Float32Array(count * 3);
  const glows = new Float32Array(count);
  const infall = new THREE.BufferGeometry();
  infall.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  infall.setAttribute('aGlow', new THREE.BufferAttribute(glows, 1));
  const infallMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: pointVertex,
    fragmentShader: pointFragment,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const matter = new THREE.Points(infall, infallMaterial);
  matter.frustumCulled = false;

  // Las esferas de las masas tocadas y de los planetas, y la que crece bajo el dedo (con su flecha) mientras se mantiene.
  const SPHERES = MAX_DENTS + MAX_PLANETS + ARROW_DOTS + 1;
  const spheres = new THREE.BufferGeometry();
  const corners = new Float32Array(SPHERES * 8);
  const sphereAt = new Float32Array(SPHERES * 12);
  const paints = new Float32Array(SPHERES * 16);
  const looks = new Float32Array(SPHERES * 16);
  const nears = new Float32Array(SPHERES * 4);
  const indices: number[] = [];
  for (let i = 0; i < SPHERES; i++) {
    corners.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
    indices.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  }
  spheres.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPHERES * 12), 3));
  spheres.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
  spheres.setAttribute('aSphere', new THREE.BufferAttribute(sphereAt, 3));
  spheres.setAttribute('aPaint', new THREE.BufferAttribute(paints, 4));
  spheres.setAttribute('aLook', new THREE.BufferAttribute(looks, 4));
  spheres.setAttribute('aNear', new THREE.BufferAttribute(nears, 1));
  spheres.setIndex(indices);
  const sphereMaterial = new THREE.ShaderMaterial({
    vertexShader: sphereVertex,
    fragmentShader: sphereFragment,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    // Se dibuja siempre, pero anota su profundidad: con eso la última pasada sabe qué pared de la malla le queda delante.
    depthFunc: THREE.AlwaysDepth,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
  const balls = new THREE.Mesh(spheres, sphereMaterial);

  // Las estelas: una cinta por planeta, acostada sobre la malla, que se apaga hacia atrás.
  const RIBBON = TRAIL_MARKS + 1;
  const trails = new THREE.BufferGeometry();
  const trailAt = new Float32Array(MAX_PLANETS * RIBBON * 6);
  const trailInk = new Float32Array(MAX_PLANETS * RIBBON * 8);
  const trailEdge = new Float32Array(MAX_PLANETS * RIBBON * 2);
  const trailIndex: number[] = [];
  for (let slot = 0; slot < MAX_PLANETS; slot++) {
    for (let k = 0; k < RIBBON; k++) {
      const v = (slot * RIBBON + k) * 2;
      trailEdge.set([-1, 1], v);
      if (k + 1 < RIBBON) trailIndex.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }
  trails.setAttribute('position', new THREE.BufferAttribute(trailAt, 3));
  trails.setAttribute('aInk', new THREE.BufferAttribute(trailInk, 4));
  trails.setAttribute('aEdge', new THREE.BufferAttribute(trailEdge, 1));
  trails.setIndex(trailIndex);
  const trailMaterial = new THREE.ShaderMaterial({
    vertexShader: trailVertex,
    fragmentShader: trailFragment,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const wakeSeen = new Float32Array(RIBBON * 3);
  const wakeWide = new Float32Array(RIBBON);
  /** Dónde se dibujó en este cuadro el centro de la esfera de cada planeta que se ve. */
  const wakeHeads = new Map<Flight, Vec2>();
  /** Si un punto de la malla queda delante del ojo: uno que pasó por detrás no se puede llevar al lienzo. */
  const inFront = (p: Vec2, depth: number) => camera.distance + p.y * camera.sin + depth * camera.cos > 0.05 * camera.distance;
  const wakes = new THREE.Mesh(trails, trailMaterial);
  wakes.frustumCulled = false;
  const paintOf = new Map<number, THREE.Color>();
  const colorOfDevice = (device: number) => {
    let found = paintOf.get(device);
    if (!found) paintOf.set(device, (found = new THREE.Color(colorFor(device))));
    return found;
  };
  type Skin = { base: THREE.Color; accent: THREE.Color; mark: number };
  const skinOf = (from: Vec2): Skin => {
    const look = lookOf(from);
    return { base: new THREE.Color(look.base), accent: new THREE.Color(look.accent), mark: look.pattern + look.tilt + 0.5 / 1024 };
  };
  let drawn = 0;
  /**
   * Profundidad, en la misma medida que usa la malla, de algo apoyado en `p` hundido `depth` y corrido `lift` hacia el
   * ojo (en largos del lienzo ahí): una esfera se adelanta su radio, así su propio apoyo no la tapa.
   */
  const nearOf = (p: Vec2, depth: number, lift: number): number => {
    const back = p.y * camera.sin + depth * camera.cos;
    const away = back - (lift * (camera.distance + back)) / camera.distance;
    return Math.min(Math.max(away / (camera.distance + away), -0.99), 0.99);
  };
  /** Lo que se dibuja bajo el dedo va siempre a la vista. */
  const IN_FRONT = -0.99;
  const drawSphere = (center: { x: number; y: number }, radius: number, color: THREE.Color, ring: number, skin?: Skin, near = IN_FRONT) => {
    if (drawn >= SPHERES) return;
    for (let k = 0; k < 4; k++) {
      nears[drawn * 4 + k] = near;
      sphereAt.set([center.x, center.y, radius], (drawn * 4 + k) * 3);
      paints.set([color.r, color.g, color.b, ring], (drawn * 4 + k) * 4);
      looks.set(skin ? [skin.accent.r, skin.accent.g, skin.accent.b, skin.mark] : [0, 0, 0, 0], (drawn * 4 + k) * 4);
    }
    drawn++;
  };

  const root = new THREE.Group();
  const plane = new THREE.Mesh(sheet, sheetMaterial);
  const hidden = new THREE.Mesh(sheet, hiddenMaterial);
  const throat = new THREE.Mesh(disc, discMaterial);
  const over = new THREE.Mesh(sheet, overMaterial);
  over.renderOrder = 6;
  plane.renderOrder = 0;
  hidden.renderOrder = 1;
  throat.renderOrder = 2;
  matter.renderOrder = 3;
  wakes.renderOrder = 4;
  balls.renderOrder = 5;
  root.add(plane, hidden, throat, matter, balls, wakes, over);

  /** Arma la malla para lo que ve la pantalla, llevado a la escena sin el encuadre. */
  function fitView(view: Vec2[], dragging = false): void {
    const seen = enclosingCircle(view.map((p) => unzoomed(zoom, p)));
    // Si lo que se ve entra en el círculo armado, alcanza; se rearma si se sale o si sobra tanto que se pierde detalle.
    const inside = built && Math.hypot(seen.center.x - built.center.x, seen.center.y - built.center.y) + seen.radius <= built.radius;
    if (inside && (dragging || seen.radius * VIEW_ROOM * VIEW_ROOM > built!.radius)) return;
    built = { center: seen.center, radius: seen.radius * (dragging ? DRAG_ROOM : VIEW_ROOM) };
    buildSheet(built, dragging);
  }
  let settle: ReturnType<typeof setTimeout> | undefined;

  function buildSheet(circle: Circle, dragging: boolean): void {
    const bounds = viewBounds(camera, circle, deepest);
    let next = new THREE.BufferGeometry();
    if (bounds) {
      const [width, height] = [bounds.right - bounds.left, bounds.near - bounds.far];
      // Con el encuadre muy achicado los pozos se ven chicos y hacen falta más vértices para que no salgan a los
      // saltos. Mientras se arrastra no: ahí la malla se rearma seguido y tiene que ser liviana.
      const finer = dragging ? 1 : Math.min(Math.max(FINE_BELOW / zoom.scale, 1), FINEST_SEGMENTS / MESH_SEGMENTS);
      const segments = MESH_SEGMENTS * finer;
      const step = Math.max((2 * circle.radius) / segments, Math.sqrt((width * height) / MAX_VERTICES));
      next = new THREE.PlaneGeometry(width, height, Math.max(1, Math.ceil(width / step)), Math.max(1, Math.ceil(height / step)));
      next.translate((bounds.left + bounds.right) / 2, (bounds.far + bounds.near) / 2, 0);
      // Los vértices quedan parejos en el lienzo, pero lo que se guarda es el punto de la malla que se ve ahí.
      const vertices = next.attributes.position!;
      for (let i = 0; i < vertices.count; i++) {
        const rest = toSheet(camera, { x: vertices.getX(i), y: vertices.getY(i) }, 0)!;
        vertices.setXY(i, rest.x, rest.y);
      }
    }
    sheet.dispose();
    sheet = next;
    plane.geometry = sheet;
    hidden.geometry = sheet;
    over.geometry = sheet;
  }

  return {
    object: root,
    animated: true,
    background: SKY,
    interaction: {
      setTaps(next) {
        taps = next;
        tapped = next
          // No se puede comprobar que cayó en la pantalla de quien tocó: el punto viene sin el encuadre que tenía al tocar.
          .filter((tap) => owners.includes(tap.device))
          .map((tap) => ({ device: tap.device, well: tapWell(tap, scale, camera, unit, groundAt(tap.at)) }))
          .filter((entry): entry is { device: number; well: Well } => entry.well !== null)
          .sort((a, b) => a.well.born - b.well.born);
        // Un toque nuevo anterior a lo ya simulado cambia la malla de ese momento: los vuelos se rehacen desde el principio.
        const keys = new Set(next.map((tap) => `${tap.device}:${tap.at}`));
        const reached = Math.max(-Infinity, ...[...flights.entries()].map(([key, flight]) => (launched.find((entry) => entry.key === key)?.planet.born ?? 0) + flight.step * STEP));
        if (next.some((tap) => !seenTaps.has(`${tap.device}:${tap.at}`) && tap.at <= reached)) flights.clear();
        seenTaps = keys;
        launched = next
          .filter((tap) => owners.includes(tap.device))
          .flatMap((tap) => {
            const planet = launchOf(tap, scale, camera, groundAt(tap.at));
            return planet ? [{ key: `${tap.device}:${tap.at}`, planet, skin: skinOf(tap.gesture!.from) }] : [];
          });
        for (const key of flights.keys()) if (!keys.has(key)) flights.delete(key);
      },
      hint(device, time) {
        if (!owners.includes(device)) return null;
        pressColor = colorOfDevice(device);
        // La sala rechaza dos toques muy seguidos de la misma pantalla: que la pastilla no invite a uno que no va a entrar.
        const own = taps.filter((tap) => tap.device === device);
        const last = own.at(-1);
        const soon = Math.max(0, time) + TAP_LEAD_MS / 1000;
        if (last && soon - last.at < TAP_INTERVAL_MS / 1000) return { text: 'Soltando la masa…', color: colorFor(device), enabled: false };
        // La sala tampoco acepta más de MAX_TAPS_PER_DEVICE toques de una pantalla dentro de lo que guarda.
        if (own.length >= MAX_TAPS_PER_DEVICE) return { text: 'Esperá a que se evaporen algunas masas', color: colorFor(device), enabled: false };
        return { text: 'Mantené apretado para sumar una masa, o deslizá y mantené para lanzar un planeta', color: colorFor(device), enabled: true };
      },
      press(next) {
        press = next;
      },
      // Por encima del horizonte no hay malla donde apoyar una masa ni de donde lanzar un planeta.
      accepts: (from) => toSheet(camera, from, 0) !== null,
      toScene(seen) {
        return unzoomed(zoom, seen);
      },
    },
    setFraming(framing) {
      zoom = zoomFor(screens, framing);
      root.scale.set(zoom.scale, zoom.scale, 1);
      root.position.set(zoom.offset.x, zoom.offset.y, 0);
      if (!view) return;
      fitView(view, true);
      clearTimeout(settle);
      settle = setTimeout(() => view && fitView(view), SETTLE_MS);
    },
    setView(next) {
      view = next;
      fitView(next);
    },
    update({ time, pixelWidth, pixelHeight }) {
      const t = Math.max(0, time);
      uniforms.uTime.value = t;
      uniforms.uPixels.value.set(pixelWidth, pixelHeight);

      const { fromTaps, alive } = aliveAt(t);
      alive.forEach(({ well, dent }, i) => {
        uniforms.uDents.value[i]!.set(dent.center.x, dent.center.y, dent.depth, dent.core);
        // El agujero ya estaba antes de empezar: no larga onda.
        const ripple = well.life === Infinity ? 0 : well.profile.depth * well.mass * well.unit * RIPPLE_HEIGHT;
        uniforms.uExtents.value[i]!.set(dent.reach, t - well.born, ripple, well.unit);
      });

      // Cada planeta sigue su vuelo hasta ahora; uno que todavía no se puso al día no se muestra.
      let budget = CATCH_UP;
      const started = performance.now();
      const wakesNow: { planet: Planet; skin: Skin; flight: Flight }[] = [];
      const planets = flyingAt(t).flatMap(({ key, planet, skin }) => {
        let flight = flights.get(key);
        if (!flight || planet.born + flight.step * STEP > t + REWIND) flights.set(key, (flight = startFlight(planet, sky)));
        const before = flight.step;
        fly(planet, sky, flight, t, budget);
        budget = performance.now() - started > FRAME_BUDGET_MS ? 0 : budget - (flight.step - before);
        const behind = !flight.end && planet.born + (flight.step + 2) * STEP <= t && flight.step * STEP < PLANET_LIFE;
        if (behind) return [];
        wakesNow.push({ planet, skin, flight });
        if (!inFront(flight.end?.at ?? flight.at, 0)) return [];
        const since = flight.end ? t - (planet.born + flight.end.step * STEP) : 0;
        const vanish = flight.end?.kind === 'escaped' ? 0 : flight.end?.kind === 'swallowed' ? SWALLOW_TIME : FADE_TIME;
        if (flight.end && since >= vanish) return [];
        const left = flight.end ? 1 - since / vanish : 1;
        return [{ planet, skin, flight, at: flight.end?.at ?? flight.at, left, swallowed: flight.end?.kind === 'swallowed' }];
      });
      // Los hoyitos de los planetas solo se ven: van después de los pozos que los atraen, si queda lugar.
      const dimples = planets.slice(0, MAX_DENTS - alive.length).map(({ planet, at, left }) => {
        const size = planet.size * unit * left;
        return { center: at, depth: DIMPLE.depth * size, core: DIMPLE.core * size, reach: DIMPLE.reach * size };
      });
      dimples.forEach((dent, k) => {
        uniforms.uDents.value[alive.length + k]!.set(dent.center.x, dent.center.y, dent.depth, dent.core);
        uniforms.uExtents.value[alive.length + k]!.set(dent.reach, RIPPLE_LIFE, 0, 1);
      });
      uniforms.uCount.value = alive.length + dimples.length;

      // El disco va caído al fondo del embudo, como las masas, y el fondo se mueve cuando pasan cerca otras.
      const dents = [...alive.map(({ dent }) => dent), ...dimples];
      const bottom = settledDepth(depthAt(dents, hole.well.center), deepest);
      const frame = discFrame(camera, hole.well.center, bottom, hole.horizon);
      const { across, away, seen } = frame;
      const det = across.x * away.y - away.x * across.y;
      // Inversa de la matriz de columnas (across, away), en el orden de columnas de mat2.
      uniforms.uFlatten.value.set(away.y / det, -across.y / det, -away.x / det, across.x / det);
      uniforms.uSeen.value.set(seen.x, seen.y);
      // El disco entero cuenta como si estuviera en su borde del fondo: la pared de adelante del embudo le pasa por delante.
      uniforms.uNear.value = nearOf(hole.well.center, bottom, -DISC_EDGE * hole.horizon);
      for (let stream = 0; stream < STREAMS; stream++) {
        for (let k = 0; k < TRAIL; k++) {
          const piece = infallAt(stream, t - k * 0.04);
          const index = stream * TRAIL + k;
          const { at, hidden } = infallSeen(frame, piece, hole.horizon);
          positions[index * 3] = at.x;
          positions[index * 3 + 1] = at.y;
          glows[index] = hidden ? 0 : piece.glow * (1 - k / TRAIL) * 0.9;
        }
      }
      infall.attributes.position!.needsUpdate = true;
      infall.attributes.aGlow!.needsUpdate = true;

      drawn = 0;
      wakeHeads.clear();
      const shown = new Set(alive.map(({ well }) => well));
      fromTaps
        .filter(({ well }) => shown.has(well))
        .map(({ device, well }) => {
          // Mientras se hunde ya tiene todo su tamaño (es la misma que se vio crecer bajo el dedo); después se evapora.
          const mass = t - well.born < GROW ? well.mass : massAt(well, t);
          // Aparece en el punto de la malla que se tocó y cae con ella a medida que se hunde.
          const seen = toWall(camera, well.center, settledDepth(depthAt(dents, well.center), deepest));
          const [sunk, radius] = [settledDepth(depthAt(dents, well.center), deepest), SPHERE * mass * sizeOn(well.center)];
          return { color: colorOfDevice(device), skin: undefined as Skin | undefined, radius, ring: 0, seen, near: nearOf(well.center, sunk, SPHERE_LIFT * radius) };
        })
        .concat(
          planets.map(({ planet, skin, flight, at, left, swallowed }) => {
            const seen = toWall(camera, at, slopeAt(dents, at, deepest).depth);
            const radius = PLANET_SPHERE * planet.size * sizeOn(at);
            wakeHeads.set(flight, { x: seen.x, y: seen.y - radius * left * 0.8 });
            // Al tragárselo se achica y larga un anillo que se abre.
            return { color: skin.base, skin: skin as Skin | undefined, radius: radius * left, ring: swallowed ? radius * (1 + 2.5 * (1 - left)) : 0, seen, near: nearOf(at, slopeAt(dents, at, deepest).depth, SPHERE_LIFT * radius * left) };
          }),
        )
        // Las de más lejos primero, así las de adelante las tapan.
        .sort((a, b) => a.seen.y - b.seen.y)
        .forEach(({ color, skin, radius, ring, seen, near }) => drawSphere({ x: seen.x, y: seen.y - radius * 0.8 }, radius, color, ring, skin, near));
      if (press && press.hold !== undefined) {
        const { from, hold } = press;
        const landed = taps.some((tap) => tap.gesture && tap.gesture.from.x === from.x && tap.gesture.from.y === from.y && tap.gesture.hold === hold && t >= tap.at);
        if (landed || time > press.since + hold + PRESS_TIMEOUT) press = null;
      }
      if (press) {
        const held = press.hold ?? Math.max(0, time - press.since);
        const growing = press.hold === undefined && held < HOLD_FULL;
        const { from, to } = press;
        // Se muestra donde va a aparecer: sobre la malla en el punto tocado, hundida lo que ya esté ahí.
        const under = touchedOn(camera, press.from, groundAt(t));
        const at = under ? toWall(camera, under, settledDepth(depthAt(dents, under), deepest)) : press.from;
        if (isLaunch({ from, to, hold: held }, scale)) {
          // Un planeta: la esfera crece donde se apoyó el dedo y una flecha de puntos marca hacia dónde va a salir.
          const radius = PLANET_SPHERE * planetSize(held) * seenSize(from);
          const skin = skinOf(from);
          for (let k = 1; k <= ARROW_DOTS; k++) {
            const u = k / ARROW_DOTS;
            drawSphere({ x: at.x + (to.x - from.x) * u, y: at.y + (to.y - from.y) * u }, PLANET_SPHERE * seenSize(from) * (k === ARROW_DOTS ? 0.2 : 0.1), pressColor, 0);
          }
          drawSphere({ x: at.x, y: at.y - radius * 0.8 }, radius, skin.base, growing ? PLANET_SPHERE * PLANET_SIZE.most * seenSize(from) : 0, skin);
        } else {
          const radius = SPHERE * tapMass(held) * seenSize(from);
          drawSphere({ x: at.x, y: at.y - radius * 0.8 }, radius, pressColor, growing ? SPHERE * TAP_MASS.most * seenSize(from) : 0);
        }
      }
      // Cada parte de la estela se apaga con el tiempo que pasó desde que el planeta estuvo ahí.
      trailInk.fill(0);
      wakesNow.forEach(({ planet, skin, flight }, slot) => {
        // La estela queda a la altura que tenía la malla cuando pasó el planeta, sin su hoyito: así no se mueve con la
        // malla. La punta también, una vez que el planeta ya no se ve.
        const head = flight.end ? { ...flight.end.at, step: flight.end.step, depth: flight.end.depth } : { ...flight.at, step: flight.step, depth: flight.depth };
        // Cuando al planeta se le acaba el tiempo, la estela se va con él en vez de cortarse.
        const closing = Math.min(Math.max((planet.born + PLANET_LIFE + FADE_TIME - t) / FADE_TIME, 0), 1);
        // De la punta hacia atrás, hasta donde se apagó o pasó por detrás del ojo, donde ya no se puede dibujar.
        let count = 0;
        for (let k = flight.trail.length; k >= 0 && count < RIBBON; k--) {
          const mark = k === flight.trail.length ? head : flight.trail[k]!;
          if (k < flight.trail.length && mark.step >= head.step) continue;
          const age = t - (planet.born + mark.step * STEP);
          if (age >= TRAIL_TIME || !inFront(mark, mark.depth)) break;
          // La punta sale del centro de la esfera, que va apoyada en su hoyito: a la altura de la malla quedaba suelta.
          const seen = (mark === head && wakeHeads.get(flight)) || toWall(camera, mark, mark.depth);
          wakeSeen[count * 3] = seen.x;
          wakeSeen[count * 3 + 1] = seen.y;
          wakeSeen[count * 3 + 2] = TRAIL_GLOW * closing * Math.max(1 - Math.max(age, 0) / TRAIL_TIME, 0);
          // El ancho se mide como el de la esfera, sobre la malla lisa: en lo hondo de un pozo, que se ve más abajo y
          // por eso más cerca, la estela salía más ancha que el planeta.
          wakeWide[count] = TRAIL_WIDTH * planet.size * sizeOn(mark);
          count++;
        }
        for (let k = 0; k < RIBBON; k++) {
          const v = (slot * RIBBON + k) * 2;
          // Lo que sobra de la cinta se junta en la cola, sin color.
          const own = Math.min(k, count - 1);
          if (own < 0) {
            trailAt.fill(0, v * 3, v * 3 + 6);
            continue;
          }
          const [x, y] = [wakeSeen[own * 3]!, wakeSeen[own * 3 + 1]!];
          const [before, after] = [Math.max(own - 1, 0), Math.min(own + 1, count - 1)];
          const [dx, dy] = [wakeSeen[after * 3]! - wakeSeen[before * 3]!, wakeSeen[after * 3 + 1]! - wakeSeen[before * 3 + 1]!];
          const long = Math.sqrt(dx * dx + dy * dy) || 1;
          const half = k < count ? wakeWide[own]! : 0;
          const [nx, ny] = [(-dy / long) * half, (dx / long) * half];
          trailAt[v * 3] = x - nx;
          trailAt[v * 3 + 1] = y - ny;
          trailAt[v * 3 + 3] = x + nx;
          trailAt[v * 3 + 4] = y + ny;
          if (k >= count) continue;
          const glow = wakeSeen[own * 3 + 2]!;
          for (const side of [0, 4]) {
            trailInk[v * 4 + side] = skin.base.r;
            trailInk[v * 4 + side + 1] = skin.base.g;
            trailInk[v * 4 + side + 2] = skin.base.b;
            trailInk[v * 4 + side + 3] = glow;
          }
        }
      });
      trails.setDrawRange(0, wakesNow.length * TRAIL_MARKS * 6);
      trails.attributes.position!.needsUpdate = true;
      trails.attributes.aInk!.needsUpdate = true;
      sphereAt.fill(0, drawn * 12);
      paints.fill(0, drawn * 16);
      looks.fill(0, drawn * 16);
      spheres.attributes.aLook!.needsUpdate = true;
      spheres.attributes.aNear!.needsUpdate = true;
      spheres.attributes.aSphere!.needsUpdate = true;
      spheres.attributes.aPaint!.needsUpdate = true;
    },
    dispose() {
      clearTimeout(settle);
      spheres.dispose();
      trails.dispose();
      trailMaterial.dispose();
      sphereMaterial.dispose();
      sheet.dispose();
      sheetMaterial.dispose();
      hiddenMaterial.dispose();
      overMaterial.dispose();
      disc.dispose();
      discMaterial.dispose();
      infall.dispose();
      infallMaterial.dispose();
    },
  };
}
