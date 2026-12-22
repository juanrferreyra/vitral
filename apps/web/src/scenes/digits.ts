import * as THREE from 'three';
import { material, node, rect } from './draw';

/** Segmentos encendidos de cada dígito, en el orden: arriba, arriba derecha, abajo derecha, abajo, abajo izquierda, arriba izquierda, medio. */
const SEGMENTS = ['1111110', '0110000', '1101101', '1111001', '0110011', '1011011', '1011111', '1110000', '1111111', '1111011'];

/** Segmentos de un dígito encendidos para `digit` (0-9). */
export function litSegments(digit: number): boolean[] {
  return [...SEGMENTS[digit]!].map((on) => on === '1');
}

/** Cifras que se muestran de `value` con `width` lugares, alineadas a la izquierda y sin pasarse del máximo. */
export function shownDigits(value: number, width: number): (number | null)[] {
  const capped = Math.min(Math.max(0, Math.floor(value)), 10 ** width - 1);
  const text = String(capped).padEnd(width, ' ');
  return [...text].map((char) => (char === ' ' ? null : Number(char)));
}

/** Ancho que ocupa un número de `width` cifras y alto `height`. */
export function digitsWidth(width: number, height: number): number {
  const step = height * 0.55 + height * 0.13 * 1.4;
  return width * step - height * 0.13 * 1.4;
}

/**
 * Número de siete segmentos de `width` cifras y alto `height`, con la esquina de arriba a la izquierda en el origen
 * (y hacia abajo, como el lienzo). `add` le da a cada parte su lugar en el orden de dibujo.
 */
export function buildDigits(add: <T extends THREE.Object3D>(parent: THREE.Object3D, object: T) => T, parent: THREE.Object3D, width: number, height: number, color: string) {
  const group = add(parent, node());
  const w = height * 0.55;
  const t = height * 0.13;
  const half = height / 2;
  const places = Array.from({ length: width }, (_, k) => {
    const x = k * (w + t * 1.4);
    const bars: [number, number, number, number][] = [
      [x + t, 0, x + w - t, t],
      [x + w - t, t, x + w, half],
      [x + w - t, half, x + w, height - t],
      [x + t, height - t, x + w - t, height],
      [x, half, x + t, height - t],
      [x, t, x + t, half],
      [x + t, half - t / 2, x + w - t, half + t / 2],
    ];
    return bars.map(([x0, y0, x1, y1]) => add(group, new THREE.Mesh(rect(x0, y0, x1, y1), material(color))));
  });
  return {
    group,
    set(value: number) {
      shownDigits(value, width).forEach((digit, k) => {
        const lit = digit === null ? null : litSegments(digit);
        places[k]!.forEach((bar, segment) => (bar.visible = !!lit?.[segment]));
      });
    },
  };
}
