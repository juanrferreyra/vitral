export const TEST_IMAGE_ASPECT = 1.6;
const WIDTH = 2048;
const HEIGHT = WIDTH / TEST_IMAGE_ASPECT;

/**
 * Imagen de prueba que se dibuja igual en todos los dispositivos (no viaja por la red).
 * Tiene líneas que cruzan todo el lienzo: si la calibración es buena, se ven continuas de una pantalla a otra.
 */
let cached: HTMLCanvasElement | null = null;

export function testImage(): HTMLCanvasElement {
  cached ??= drawTestImage();
  return cached;
}

function drawTestImage(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d')!;

  const sky = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  ['#ff5d73', '#ffc93c', '#2eb67d', '#36c5f0', '#7c5cff', '#e45cff'].forEach((color, i, all) =>
    sky.addColorStop(i / (all.length - 1), color),
  );
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  for (let x = 0; x <= WIDTH; x += 64) {
    ctx.lineWidth = x % 256 === 0 ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, HEIGHT);
    ctx.stroke();
  }
  for (let y = 0; y <= HEIGHT; y += 64) {
    ctx.lineWidth = y % 256 === 0 ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(WIDTH, y);
    ctx.stroke();
  }

  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  for (let r = HEIGHT * 0.48; r > 20; r -= 48) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.lineWidth = 18;
    ctx.strokeStyle = Math.round(r / 48) % 2 ? 'rgba(11,13,18,0.55)' : 'rgba(255,255,255,0.75)';
    ctx.stroke();
  }

  ctx.lineWidth = 14;
  ctx.strokeStyle = '#0b0d12';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(WIDTH, HEIGHT);
  ctx.moveTo(WIDTH, 0);
  ctx.lineTo(0, HEIGHT);
  ctx.stroke();

  ctx.font = `900 ${HEIGHT * 0.2}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 16;
  ctx.strokeStyle = '#0b0d12';
  ctx.strokeText('VITRAL', cx, cy);
  ctx.fillStyle = '#fff';
  ctx.fillText('VITRAL', cx, cy);

  return canvas;
}
