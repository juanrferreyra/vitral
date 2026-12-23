import { describe, expect, it } from 'vitest';
import { fitHomography, invert, project, type Vec2 } from '@vitral/shared/geometry';
import { graySampler, refineInPhoto, refineMarker } from './refine';
import type { DetectedMarker } from './detect';

const SIZE = 120;
const UNIT: Vec2[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

/** Foto RGBA con antialiasing (16×16 muestras por píxel) de un marcador: borde negro de una celda, adentro blanco con una celda negra pegada al borde. */
function photoOf(corners: Vec2[], cover: (x: number, y: number) => boolean = () => false, noise = 0): Uint8ClampedArray {
  let seed = 12345;
  const grain = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5) * 2 * noise;
  const toMarker = invert(fitHomography(UNIT.map((from, i) => ({ from, to: corners[i]! })))!)!;
  const isBlack = (x: number, y: number) => {
    const { x: u, y: v } = project(toMarker, { x, y });
    if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return false;
    const [col, row] = [Math.floor(u * 8), Math.floor(v * 8)];
    return row === 0 || col === 0 || row === 7 || col === 7 || (row === 1 && col === 3);
  };
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let dark = 0;
      for (let sy = 0; sy < 16; sy++) for (let sx = 0; sx < 16; sx++) {
        const [px, py] = [x + (sx + 0.5) / 16, y + (sy + 0.5) / 16];
        if (!cover(px, py) && isBlack(px, py)) dark++;
      }
      const value = 235 - (dark / 256) * 215 + grain();
      data.set([value, value, value, 255], (y * SIZE + x) * 4);
    }
  }
  return data;
}

/** Desenfoque de caja de `radius` píxeles, como una cámara fuera de foco. */
function blurred(photo: Uint8ClampedArray, radius: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(photo.length);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let [sum, count] = [0, 0];
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
        const [sx, sy] = [x + dx, y + dy];
        if (sx < 0 || sy < 0 || sx >= SIZE || sy >= SIZE) continue;
        sum += photo[(sy * SIZE + sx) * 4]!;
        count++;
      }
      out.set([sum / count, sum / count, sum / count, 255], (y * SIZE + x) * 4);
    }
  }
  return out;
}

const inward = (corners: Vec2[], by: number): DetectedMarker => ({ id: 0, corners: corners.map((corner, i) => ({ x: corner.x - (i === 1 || i === 2 ? by : 0), y: corner.y - (i >= 2 ? by : 0) })) });
const roughly = (corners: Vec2[]): DetectedMarker => ({ id: 0, corners: corners.map((corner, i) => ({ x: corner.x + [0.7, -0.6, 0.5, -0.8][i]!, y: corner.y + [-0.6, 0.8, 0.6, -0.5][i]! })) });
const worstOffset = (marker: DetectedMarker, truth: Vec2[]) => Math.max(...marker.corners.map((corner, i) => Math.hypot(corner.x - truth[i]!.x, corner.y - truth[i]!.y)));

describe('refinamiento subpíxel por contorno', () => {
  const square = [{ x: 20.37, y: 22.81 }, { x: 84.62, y: 22.81 }, { x: 84.62, y: 87.06 }, { x: 20.37, y: 87.06 }];
  const inPerspective = [{ x: 18.3, y: 30.6 }, { x: 92.7, y: 17.2 }, { x: 101.4, y: 96.1 }, { x: 25.9, y: 88.4 }];

  it('lleva las esquinas de un marcador derecho a su lugar exacto desde una detección corrida', () => {
    const refined = refineMarker(roughly(square), graySampler(photoOf(square), SIZE, SIZE));

    expect(worstOffset(refined, square)).toBeLessThan(0.05);
  });

  it('también con el marcador girado y en perspectiva, sin correr las esquinas hacia adentro', () => {
    const refined = refineMarker(roughly(inPerspective), graySampler(photoOf(inPerspective), SIZE, SIZE));

    expect(worstOffset(refined, inPerspective)).toBeLessThan(0.06);
  });

  it('un reflejo redondo que tapa un pedazo de un lado, corrido hacia una punta, no tuerce la recta', () => {
    const glare = (x: number, y: number) => Math.hypot(x - 36, y - 24) < 7;
    const refined = refineMarker(roughly(square), graySampler(photoOf(square, glare), SIZE, SIZE));

    expect(worstOffset(refined, square)).toBeLessThan(0.2);
  });

  it('un reflejo de borde recto sobre un lado arma otra recta: sea mayoría o no, no se sabe cuál es el borde y la detección queda como vino', () => {
    const covering = (from: number, to: number) => (x: number, y: number) => x > from && x < to && y > 20 && y < 25.5;
    const detection = roughly(square);

    expect(refineMarker(detection, graySampler(photoOf(square, covering(26, 66)), SIZE, SIZE))).toEqual(detection);
    expect(refineMarker(detection, graySampler(photoOf(square, covering(26, 45)), SIZE, SIZE))).toEqual(detection);
  });

  it('si a un lado no se le ve el borde (el marcador cortado por el borde de la foto), con ruido de cámara, la detección queda como vino', () => {
    const photo = photoOf(square, undefined, 14);
    const left = 26;
    const cutOnTheLeft = new Uint8ClampedArray((SIZE - left) * SIZE * 4);
    for (let y = 0; y < SIZE; y++) cutOnTheLeft.set(photo.subarray((y * SIZE + left) * 4, (y + 1) * SIZE * 4), y * (SIZE - left) * 4);
    const detection = roughly(square);

    expect(refineMarker(detection, graySampler(cutOnTheLeft, SIZE - left, SIZE, left, 0))).toEqual(detection);
  });

  it('si se ve menos de la mitad de un lado no le alcanza para confiar, aunque lo que se ve esté bien, y la detección queda como vino', () => {
    const washedMostOfTheTop = (x: number, y: number) => x > 42 && Math.abs(y - square[0]!.y) < 9.5;
    const detection = roughly(square);

    expect(refineMarker(detection, graySampler(photoOf(square, washedMostOfTheTop), SIZE, SIZE))).toEqual(detection);
  });

  it('sin bordes en la foto deja la detección como vino', () => {
    const blank = graySampler(new Uint8ClampedArray(SIZE * SIZE * 4).fill(235), SIZE, SIZE);

    expect(refineMarker(roughly(square), blank)).toEqual(roughly(square));
  });

  it('con un marcador chico y la detección corrida hacia adentro casi una celda, encuentra el borde de afuera y no el de adentro', () => {
    const small = [{ x: 40.3, y: 38.7 }, { x: 80.4, y: 38.7 }, { x: 80.4, y: 78.8 }, { x: 40.3, y: 78.8 }];
    const detection = inward(small, 3.6);
    const refined = refineMarker(detection, graySampler(photoOf(small), SIZE, SIZE));
    const almostACell = inward(small, 4.1);

    expect(worstOffset(detection, small)).toBeGreaterThan(5);
    expect(worstOffset(refined, small)).toBeLessThan(0.1);
    expect(worstOffset(refineMarker(almostACell, graySampler(photoOf(small), SIZE, SIZE)), small)).toBeLessThan(0.1);
  });

  it('con ruido de cámara y la detección corrida varios píxeles, el borde no queda arrastrado hacia la detección', () => {
    const big = [{ x: 12.4, y: 12.2 }, { x: 108.6, y: 12.2 }, { x: 108.6, y: 108.3 }, { x: 12.4, y: 108.3 }];
    const detection = inward(big, 3);
    const refined = refineMarker(detection, graySampler(photoOf(big, undefined, 14), SIZE, SIZE));

    expect(worstOffset(refined, big)).toBeLessThan(0.25);
  });

  it('si el contorno de la foto queda lejos de la detección, no le cree y deja la detección', () => {
    const center = { x: 52.5, y: 54.9 };
    const turned = square.map((corner) => {
      const [dx, dy] = [corner.x - center.x, corner.y - center.y];
      const [c, s] = [Math.cos(0.4), Math.sin(0.4)];
      return { x: center.x + dx * c - dy * s, y: center.y + dx * s + dy * c };
    });
    const detection = { id: 0, corners: square };

    expect(refineMarker(detection, graySampler(photoOf(turned), SIZE, SIZE))).toEqual(detection);
  });

  it('con la foto muy desenfocada encuentra igual la esquina, y leyendo solo el recorte da lo mismo que con la foto entera', () => {
    const outOfFocus = blurred(photoOf(inPerspective, undefined, 4), 3);
    const read = (left: number, top: number, width: number, height: number) => {
      const crop = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) crop.set(outOfFocus.subarray(((y + top) * SIZE + left) * 4, ((y + top) * SIZE + left + width) * 4), y * width * 4);
      return crop;
    };
    const withWholePhoto = refineMarker(roughly(inPerspective), graySampler(outOfFocus, SIZE, SIZE));

    expect(worstOffset(withWholePhoto, inPerspective)).toBeLessThan(0.6);
    expect(refineInPhoto([roughly(inPerspective)], read, SIZE, SIZE)).toEqual([withWholePhoto]);
  });

  it('detectado en la foto achicada, se refina leyendo de la foto completa solo el recorte de cada marcador', () => {
    const photo = photoOf(inPerspective);
    const reads: number[][] = [];
    const read = (left: number, top: number, width: number, height: number) => {
      reads.push([left, top, width, height]);
      const crop = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) crop.set(photo.subarray(((y + top) * SIZE + left) * 4, ((y + top) * SIZE + left + width) * 4), y * width * 4);
      return crop;
    };
    const scale = 0.4;
    const fromSmallPhoto = { id: 0, corners: inPerspective.map((corner, i) => ({ x: Math.round(corner.x * scale + [0.3, -0.4, 0.2, -0.3][i]!) / scale, y: Math.round(corner.y * scale) / scale })) };

    const [refined] = refineInPhoto([fromSmallPhoto], read, SIZE, SIZE);

    expect(worstOffset(fromSmallPhoto, inPerspective)).toBeGreaterThan(1);
    expect(worstOffset(refined!, inPerspective)).toBeLessThan(0.06);
    expect(reads).toHaveLength(1);
    expect(reads[0]![2]! * reads[0]![3]!).toBeLessThan(SIZE * SIZE);
  });

  it('lee bien un recorte de la foto ubicado donde corresponde', () => {
    const photo = photoOf(square);
    const [left, top, width, height] = [10, 12, 90, 88];
    const crop = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) crop.set(photo.subarray(((y + top) * SIZE + left) * 4, ((y + top) * SIZE + left + width) * 4), y * width * 4);

    expect(refineMarker(roughly(square), graySampler(crop, width, height, left, top))).toEqual(refineMarker(roughly(square), graySampler(photo, SIZE, SIZE)));
  });
});
