import { MARKERS_PER_DEVICE, type MarkerPlacement } from '@vitral/shared/protocol';
import { AR } from './vendor/js-aruco2/aruco.js';

export const DICTIONARY = 'ARUCO_MIP_36h12';
/** Celdas por lado del marcador, incluido el borde negro (6×6 bits + borde). */
const CELLS = 8;
/** Zona blanca alrededor de cada marcador, en celdas. */
const QUIET_CELLS = 1.2;
/** Marco de color del borde de la pantalla (feedback de calibración), en celdas. */
export const FRAME_CELLS = 0.45;

const dictionary = new AR.Dictionary(DICTIONARY);

/** Matriz CELLS×CELLS: `true` = celda negra. Mismo orden de filas que lee el detector. */
export function markerCells(id: number): boolean[][] {
  const code = dictionary.codeList[id];
  if (!code) throw new Error(`Marcador ${id} fuera del diccionario`);
  const bits = CELLS - 2;
  return Array.from({ length: CELLS }, (_, row) =>
    Array.from({ length: CELLS }, (_, col) => {
      if (row === 0 || col === 0 || row === CELLS - 1 || col === CELLS - 1) return true;
      return code[(row - 1) * bits + (col - 1)] !== '1';
    }),
  );
}

export function markerIdsFor(screenNumber: number): number[] {
  return Array.from({ length: MARKERS_PER_DEVICE }, (_, i) => screenNumber * MARKERS_PER_DEVICE + i);
}

/** Grilla de marcadores según la forma de la pantalla: 1×2 vertical, 2×1 horizontal, 2×2 casi cuadrada. */
function gridFor(width: number, height: number): { columns: number; rows: number } {
  const aspect = width / height;
  if (aspect < 1 / 1.4) return { columns: 1, rows: 2 };
  if (aspect > 1.4) return { columns: 2, rows: 1 };
  return { columns: 2, rows: 2 };
}

/**
 * Posición de los marcadores de una pantalla, en coordenadas normalizadas del viewport.
 * La pantalla misma calcula su patrón y se lo informa al director, que así sabe qué puntos buscar.
 */
export function patternLayout(screenNumber: number, width: number, height: number): MarkerPlacement[] {
  const { columns, rows } = gridFor(width, height);
  const edge = (QUIET_CELLS + FRAME_CELLS) / CELLS;
  const gap = QUIET_CELLS / CELLS;
  // A píxel entero, igual que el borde exterior que dibuja `drawPattern`: si no, el director busca el marcador hasta medio
  // píxel corrido de donde está.
  const size = Math.floor(
    Math.min(width / (columns + 2 * edge + (columns - 1) * gap), height / (rows + 2 * edge + (rows - 1) * gap)),
  );
  const gridWidth = columns * size + (columns - 1) * gap * size;
  const gridHeight = rows * size + (rows - 1) * gap * size;
  const left = (width - gridWidth) / 2;
  const top = (height - gridHeight) / 2;
  const ids = markerIdsFor(screenNumber);

  const placements: MarkerPlacement[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const x = Math.round(left + col * size * (1 + gap));
      const y = Math.round(top + row * size * (1 + gap));
      placements.push({
        id: ids[placements.length]!,
        corners: [
          { x: x / width, y: y / height },
          { x: (x + size) / width, y: y / height },
          { x: (x + size) / width, y: (y + size) / height },
          { x: x / width, y: (y + size) / height },
        ],
      });
    }
  }
  return placements;
}

/** Ancho del marco de feedback en píxeles CSS para un patrón dado. */
export function frameThickness(layout: MarkerPlacement[], width: number): number {
  const first = layout[0];
  if (!first) return 0;
  const size = (first.corners[1]!.x - first.corners[0]!.x) * width;
  return (size / CELLS) * FRAME_CELLS;
}

/** Valor de la celda del patrón en un punto normalizado del viewport (para dibujar y para fotos sintéticas). */
export function isBlackAt(layout: MarkerPlacement[], s: number, t: number): boolean {
  for (const marker of layout) {
    const [topLeft, , bottomRight] = marker.corners;
    const u = (s - topLeft!.x) / (bottomRight!.x - topLeft!.x);
    const v = (t - topLeft!.y) / (bottomRight!.y - topLeft!.y);
    if (u >= 0 && u < 1 && v >= 0 && v < 1) {
      return markerCells(marker.id)[Math.floor(v * CELLS)]![Math.floor(u * CELLS)]!;
    }
  }
  return false;
}

export function drawPattern(
  ctx: CanvasRenderingContext2D,
  layout: MarkerPlacement[],
  width: number,
  height: number,
  frameColor: string,
): void {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  const frame = frameThickness(layout, width);
  ctx.strokeStyle = frameColor;
  ctx.lineWidth = frame;
  ctx.strokeRect(frame / 2, frame / 2, width - frame, height - frame);

  ctx.fillStyle = '#000';
  for (const marker of layout) {
    const [topLeft, , bottomRight] = marker.corners;
    const x0 = topLeft!.x * width;
    const y0 = topLeft!.y * height;
    const cell = ((bottomRight!.x - topLeft!.x) * width) / CELLS;
    // Bordes de celda redondeados a píxel entero: sin líneas finas entre celdas ni sangrado sobre las blancas.
    const edgeX = (col: number) => Math.round(x0 + col * cell);
    const edgeY = (row: number) => Math.round(y0 + row * cell);
    markerCells(marker.id).forEach((cells, row) =>
      cells.forEach((black, col) => {
        if (black) ctx.fillRect(edgeX(col), edgeY(row), edgeX(col + 1) - edgeX(col), edgeY(row + 1) - edgeY(row));
      }),
    );
  }
}
