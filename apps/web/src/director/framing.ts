import {
  analyzeLayout,
  invert,
  multiply,
  boundingRect,
  coverRect,
  insideQuad,
  polygonArea,
  screenQuad,
  type Mat3,
  type RotatedRect,
  type Vec2,
} from '@vitral/shared/geometry';
import { screenHomography, type ClientMessage, type Content, type RoomState } from '@vitral/shared/protocol';
import { findScene, findVideo } from '../content/catalog';
import { TEST_IMAGE_ASPECT } from '../render/testImage';
import { plainFraming } from '../scenes/blackhole/well';

const MIN_SIZE = 0.01;

function center(f: RotatedRect): Vec2 {
  return { x: f.x + f.width / 2, y: f.y + f.height / 2 };
}

function withCenter(c: Vec2, width: number, height: number, rotation: number): RotatedRect {
  return { x: c.x - width / 2, y: c.y - height / 2, width, height, rotation };
}

/**
 * Pellizco con dos dedos: escala, rotación y traslación a la vez, de modo que los puntos del contenido
 * que estaban bajo cada dedo sigan bajo ese dedo. Con un dedo (a = b) queda en traslación pura. Con `upright` no gira:
 * escala alrededor del punto medio de los dedos y lo sigue.
 */
export function pinch(f: RotatedRect, prevA: Vec2, prevB: Vec2, curA: Vec2, curB: Vec2, upright = false): RotatedRect {
  const prev = { x: prevB.x - prevA.x, y: prevB.y - prevA.y };
  const cur = { x: curB.x - curA.x, y: curB.y - curA.y };
  const prevLength = Math.hypot(prev.x, prev.y);
  const twoFingers = prevLength > 1e-9;
  const s = twoFingers ? Math.max(Math.hypot(cur.x, cur.y) / prevLength, MIN_SIZE / Math.min(f.width, f.height)) : 1;
  const turn = twoFingers && !upright ? Math.atan2(cur.y, cur.x) - Math.atan2(prev.y, prev.x) : 0;
  const midPrev = { x: (prevA.x + prevB.x) / 2, y: (prevA.y + prevB.y) / 2 };
  const midCur = { x: (curA.x + curB.x) / 2, y: (curA.y + curB.y) / 2 };
  const c = center(f);
  const dx = c.x - midPrev.x;
  const dy = c.y - midPrev.y;
  const cos = Math.cos(turn) * s;
  const sin = Math.sin(turn) * s;
  return withCenter({ x: midCur.x + dx * cos - dy * sin, y: midCur.y + dx * sin + dy * cos }, f.width * s, f.height * s, f.rotation + turn);
}

/** Zoom (rueda del mouse) alrededor de un punto fijo. */
export function zoomAround(f: RotatedRect, anchor: Vec2, factor: number): RotatedRect {
  const b = { x: anchor.x + 1, y: anchor.y };
  return pinch(f, anchor, b, anchor, { x: anchor.x + factor, y: anchor.y });
}

/** Rotación (Shift + rueda) alrededor de un punto fijo. */
export function rotateAround(f: RotatedRect, anchor: Vec2, angle: number): RotatedRect {
  return pinch(f, anchor, { x: anchor.x + 1, y: anchor.y }, anchor, { x: anchor.x + Math.cos(angle), y: anchor.y + Math.sin(angle) });
}

/** Pantallas calibradas: su contorno en el lienzo y el número del dispositivo que la muestra. */
export function calibratedScreens(room: RoomState): { quad: Vec2[]; owner: number }[] {
  return room.devices.flatMap((d) => {
    const homography = screenHomography(d);
    // Quien todavía mira la escena entera no ocupa un lugar: no es una pantalla más del juego.
    return homography && d.calibration?.status !== 'overview' ? [{ quad: screenQuad(homography), owner: d.number }] : [];
  });
}

/** Contornos de las pantallas calibradas (con lo que giraron después), en coordenadas del lienzo. */
export function calibratedQuads(room: RoomState): Vec2[][] {
  return calibratedScreens(room).map((screen) => screen.quad);
}

/** Encuadre inicial: el contenido cubre todas las pantallas, sin rotar. */
export function coverScreens(quads: Vec2[][], aspect: number): RotatedRect {
  return { ...coverRect(boundingRect(quads.flat()), aspect), rotation: 0 };
}

/** Encuadre con que arranca un contenido: las escenas se ven tal cual o como pidan, las imágenes cubren todas las pantallas. */
export function startFraming(content: Content, quads: Vec2[][], aspect: number): RotatedRect {
  if (content.kind !== 'scene') return coverScreens(quads, aspect);
  return findScene(content.id)?.startFraming?.(quads) ?? plainFraming(quads);
}

/** Proporción (ancho sobre alto) de un contenido que se encuadra: los videos traen la suya; el resto, la de la imagen de prueba. */
export function contentAspect(content: Content): number {
  return content.kind === 'video' ? (findVideo(content.id)?.aspect ?? 16 / 9) : TEST_IMAGE_ASPECT;
}

/** Las escenas reciben el camino ya calculado: así todas las pantallas recorren exactamente el mismo. */
export function sceneContent(id: string, quads: Vec2[][], seed: number, owners: number[] = []): Extract<Content, { kind: 'scene' }> {
  const layout = analyzeLayout(quads);
  const scale = Math.sqrt(quads.reduce((s, q) => s + polygonArea(q), 0) / quads.length);
  return {
    kind: 'scene',
    id,
    seed,
    path: layout.path,
    scale,
    screens: layout.order.map((i) => quads[i]!),
    owners: owners.length === quads.length ? layout.order.map((i) => owners[i]!) : [],
  };
}

/** Cuánto aire se deja alrededor de las pantallas en la vista de la escena entera, como fracción de lo que ocupan. */
const OVERVIEW_MARGIN = 0.08;

/**
 * Homografía con la que una pantalla ve la escena entera: todas las pantallas ubicadas, con un poco de aire, sin
 * deformar. `aspect` es el ancho sobre el alto de esa pantalla. Sin ninguna ubicada, muestra el cuadrado unidad.
 */
export function overviewHomography(quads: Vec2[][], aspect: number): Mat3 {
  const around = quads.length ? boundingRect(quads.flat()) : { x: 0, y: 0, width: 1, height: 1 };
  const margin = OVERVIEW_MARGIN * Math.max(around.width, around.height, MIN_SIZE);
  const padded = { x: around.x - margin, y: around.y - margin, width: around.width + 2 * margin, height: around.height + 2 * margin };
  const seen = coverRect(padded, aspect);
  return [seen.width, 0, seen.x, 0, seen.height, seen.y, 0, 0, 1];
}

/** El movimiento de dos dedos como transformación de la pantalla, en píxeles: lleva `fromA` a `toA` y `fromB` a `toB`, sin deformar. */
function fingerMove(fromA: Vec2, fromB: Vec2, toA: Vec2, toB: Vec2): Mat3 {
  const from = { x: fromB.x - fromA.x, y: fromB.y - fromA.y };
  const to = { x: toB.x - toA.x, y: toB.y - toA.y };
  const spread = from.x * from.x + from.y * from.y;
  // El cociente de los dos vectores, como números complejos: cuánto se agrandó y giró. Con un solo dedo, nada.
  const [re, im] = spread > 1e-9 && to.x * to.x + to.y * to.y > 1e-9 ? [(to.x * from.x + to.y * from.y) / spread, (to.y * from.x - to.x * from.y) / spread] : [1, 0];
  return [re, -im, toA.x - (re * fromA.x - im * fromA.y), im, re, toA.y - (im * fromA.x + re * fromA.y), 0, 0, 1];
}

const pixels = (size: { width: number; height: number }): [to: Mat3, from: Mat3] => [
  [size.width, 0, 0, 0, size.height, 0, 0, 0, 1],
  [1 / size.width, 0, 0, 0, 1 / size.height, 0, 0, 0, 1],
];

/**
 * Mueve lo que ve una pantalla siguiendo los dedos: los puntos de la escena que estaban bajo cada dedo siguen bajo ese
 * dedo. Con un dedo (a = b) solo se corre; con dos, además se agranda y gira. Los dedos van en píxeles de la pantalla.
 */
export function dragView(view: Mat3, size: { width: number; height: number }, prevA: Vec2, prevB: Vec2, curA: Vec2, curB: Vec2): Mat3 {
  const [toPixels, fromPixels] = pixels(size);
  return multiply(view, multiply(fromPixels, multiply(fingerMove(curA, curB, prevA, prevB), toPixels)));
}

/**
 * Mueve el lugar de una pantalla (`place`) dibujado en un mapa: el recuadro sigue a los dedos, al revés que en
 * `dragView`, donde lo que se mueve es la escena. `view` es lo que muestra el mapa; los dedos van en píxeles.
 */
export function dragPlace(place: Mat3, view: Mat3, size: { width: number; height: number }, prevA: Vec2, prevB: Vec2, curA: Vec2, curB: Vec2): Mat3 {
  const back = invert(view);
  if (!back) return place;
  const [toPixels, fromPixels] = pixels(size);
  const moved = multiply(multiply(view, fromPixels), multiply(fingerMove(prevA, prevB, curA, curB), multiply(toPixels, back)));
  return multiply(moved, place);
}

/** Lado de una pantalla, en el lienzo, cuando no hay ninguna otra con la que comparar. */
const LONE_SIZE = 0.3;

/**
 * Lugar con el que arranca quien se ubica a mano: del tamaño típico de las demás pantallas (la mediana de sus
 * superficies), con la proporción de la suya (`aspect`, ancho sobre alto), en el medio de todas.
 */
export function startPlace(quads: Vec2[][], aspect: number): Mat3 {
  const areas = quads.map(polygonArea).sort((a, b) => a - b);
  const area = areas.length ? areas[Math.floor(areas.length / 2)]! : LONE_SIZE * LONE_SIZE;
  const around = quads.length ? boundingRect(quads.flat()) : { x: 0, y: 0, width: 1, height: 1 };
  const [width, height] = [Math.sqrt(area * aspect), Math.sqrt(area / aspect)];
  return [width, 0, around.x + around.width / 2 - width / 2, 0, height, around.y + around.height / 2 - height / 2, 0, 0, 1];
}

/**
 * La pantalla que hay bajo un punto del lienzo. Si hay varias encimadas, la más chica: es la que cuesta más agarrar.
 * La que ya está agarrada (`held`) gana siempre que el punto caiga adentro: una recién ubicada puede quedar encima de otra igual.
 */
export function screenAt<T extends { quad: Vec2[] }>(screens: T[], point: Vec2, held?: T): T | undefined {
  if (held && insideQuad(held.quad, point)) return held;
  return screens.filter((screen) => insideQuad(screen.quad, point)).sort((a, b) => polygonArea(a.quad) - polygonArea(b.quad))[0];
}

/**
 * Mueve el lugar de una pantalla con los dedos ya pasados al lienzo: lo que tenía bajo cada dedo sigue bajo ese dedo.
 * Es `dragPlace` para un mapa que no deforma, como la foto de quien dirige.
 */
export function movePlace(place: Mat3, prevA: Vec2, prevB: Vec2, curA: Vec2, curB: Vec2): Mat3 {
  return multiply(fingerMove(prevA, prevB, curA, curB), place);
}

/** Con qué escena arranca una función sin foto: una que luce en una sola pantalla y responde al primer toque. */
export const SOLO_SCENE = 'fireworks';

/** El lugar de una pantalla que está sola: todo el ancho del lienzo, con su propia proporción (`aspect`, ancho sobre alto). */
export function soloPlace(aspect: number): Mat3 {
  return [1, 0, 0, 0, 1 / aspect, 0, 0, 0, 1];
}

/**
 * Los mensajes con que una pantalla arranca la función sin foto: toma la dirección y pasa directo a mostrar, sin
 * ubicar a nadie. Su propio lugar lo pide después, con `soloFit`.
 */
export function soloStart(viewport: { width: number; height: number }, owner: number, seed: number): ClientMessage[] {
  const quads = [screenQuad(soloPlace(viewport.width / viewport.height))];
  const content = sceneContent(SOLO_SCENE, quads, seed, [owner]);
  return [
    { type: 'claimDirector' },
    { type: 'calibration', photo: { width: viewport.width, height: viewport.height }, devices: {}, framing: startFraming(content, quads, contentAspect(content)), content },
    { type: 'play' },
  ];
}

/**
 * Los mensajes con que una pantalla que está sola ocupa todo el lienzo y rearma lo que se muestra a su medida. Sirve al
 * arrancar sin foto y cada vez que su tamaño cambia (pantalla completa, girar el teléfono), que le hace perder el lugar.
 */
export function soloFit(content: Content | undefined, aspect: number, owner: number): ClientMessage[] {
  const place = soloPlace(aspect);
  const quads = [screenQuad(place)];
  const next = content?.kind === 'scene' ? sceneContent(content.id, quads, content.seed, [owner]) : content;
  // Si lo que se muestra ya está armado para este lugar (recién arrancó), no se lo reinicia.
  const rebuilt = next && (next.kind !== 'scene' || JSON.stringify(next) !== JSON.stringify(content));
  return [
    { type: 'place', status: 'manual', homography: [...place] },
    ...(rebuilt ? [{ type: 'setContent', content: next, framing: startFraming(next, quads, contentAspect(next)), resume: true } satisfies ClientMessage] : []),
  ];
}

/** Si la función arrancó sin foto: ninguna pantalla quedó ubicada por la cámara, así que quien dirige no tiene qué mirar por ella. */
export function photoless(room: RoomState): boolean {
  return room.phase === 'showing' && !room.devices.some((d) => d.calibration?.homography && ['ok', 'partial', 'doubtful'].includes(d.calibration.status));
}

/**
 * Si conviene rearmar una escena: cuántas pantallas ubicadas no están en el juego, y si alguna de las que juegan
 * cambió de lugar desde que se armó. La escena se arma con la lista de pantallas, así que no se entera sola.
 */
export function staleScene(content: Content | undefined, room: RoomState): { outside: number; moved: boolean } {
  if (content?.kind !== 'scene' || !content.screens || !content.owners?.length) return { outside: 0, moved: false };
  const now = calibratedScreens(room);
  const middle = (quad: Vec2[]) => ({ x: quad.reduce((sum, p) => sum + p.x, 0) / quad.length, y: quad.reduce((sum, p) => sum + p.y, 0) / quad.length });
  const moved = content.owners.some((owner, index) => {
    const current = now.find((screen) => screen.owner === owner);
    // Si ya no tiene lugar (se fue, o volvió a mirar la escena entera), la escena quedó con una pantalla de más.
    if (!current) return true;
    const [before, after] = [middle(content.screens![index]!), middle(current.quad)];
    return Math.hypot(after.x - before.x, after.y - before.y) > 0.1 * content.scale;
  });
  return { outside: now.filter((screen) => !content.owners!.includes(screen.owner)).length, moved };
}
