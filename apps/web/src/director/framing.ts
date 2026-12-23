import {
  analyzeLayout,
  boundingRect,
  coverRect,
  polygonArea,
  screenQuad,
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
    return homography ? [{ quad: screenQuad(homography), owner: d.number }] : [];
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
