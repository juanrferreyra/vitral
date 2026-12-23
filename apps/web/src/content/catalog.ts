export interface VideoPreset {
  id: string;
  title: string;
  /** Ancho / alto. */
  aspect: number;
}

export interface ScenePreset {
  id: string;
  title: string;
}

/** Videos generados por nosotros (sin derechos de terceros), servidos desde public/videos. */
export const VIDEOS: VideoPreset[] = [
  { id: 'mandelbrot', title: 'Fractal', aspect: 16 / 9 },
  { id: 'vida', title: 'Vida', aspect: 16 / 9 },
  { id: 'sincro', title: 'Prueba de sincronía', aspect: 16 / 9 },
];

export const SCENES: ScenePreset[] = [
  { id: 'river', title: 'Río de luz' },
  { id: 'hopper', title: 'Saltarín' },
  { id: 'grandprix', title: 'Gran Premio' },
  { id: 'fireworks', title: 'Fuegos artificiales' },
  { id: 'blackhole', title: 'Agujero negro' },
  { id: 'lightning', title: 'Rayo' },
  { id: 'names', title: 'Ola de nombres' },
  { id: 'snake', title: 'Serpiente' },
];

export function videoSrc(id: string): string {
  return `${import.meta.env.BASE_URL}videos/${id}.mp4`;
}

export function findVideo(id: string): VideoPreset | undefined {
  return VIDEOS.find((v) => v.id === id);
}
