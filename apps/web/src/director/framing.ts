import {
  analyzeLayout,
  multiply,
  boundingRect,
  coverRect,
  polygonArea,
  screenQuad,
  type Mat3,
  type RotatedRect,
  type Vec2,
} from '@vitral/shared/geometry';
import { screenHomography, type Content, type RoomState } from '@vitral/shared/protocol';
import { findScene } from '../content/catalog';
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

/**
 * Mueve lo que ve una pantalla siguiendo los dedos: los puntos de la escena que estaban bajo cada dedo siguen bajo ese
 * dedo. Con un dedo (a = b) solo se corre; con dos, además se agranda y gira. Los dedos van en píxeles de la pantalla.
 */
export function dragView(view: Mat3, size: { width: number; height: number }, prevA: Vec2, prevB: Vec2, curA: Vec2, curB: Vec2): Mat3 {
  const prev = { x: prevB.x - prevA.x, y: prevB.y - prevA.y };
  const cur = { x: curB.x - curA.x, y: curB.y - curA.y };
  const spread = cur.x * cur.x + cur.y * cur.y;
  // Lleva los dedos de ahora a donde estaban: el cociente de los dos vectores, como números complejos.
  const [re, im] = spread > 1e-9 && prev.x * prev.x + prev.y * prev.y > 1e-9 ? [(prev.x * cur.x + prev.y * cur.y) / spread, (prev.y * cur.x - prev.x * cur.y) / spread] : [1, 0];
  const back: Mat3 = [re, -im, prevA.x - (re * curA.x - im * curA.y), im, re, prevA.y - (im * curA.x + re * curA.y), 0, 0, 1];
  const toPixels: Mat3 = [size.width, 0, 0, 0, size.height, 0, 0, 0, 1];
  const fromPixels: Mat3 = [1 / size.width, 0, 0, 0, 1 / size.height, 0, 0, 0, 1];
  return multiply(view, multiply(fromPixels, multiply(back, toPixels)));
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
