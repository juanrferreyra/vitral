/** Una medición ping/pong: hora local al mandar (t0), al recibir (t1) y hora del servidor al responder. */
export interface ClockSample {
  t0: number;
  t1: number;
  server: number;
}

export interface ClockEstimate {
  /** Sumar a la hora local para obtener la del servidor. */
  offset: number;
  /** RTT de la mejor muestra, en ms: cota del error de `offset` (±rtt/2). */
  rtt: number;
}

/**
 * Estilo NTP: se asume que el servidor respondió a mitad del viaje. Las muestras con menor RTT son las
 * más confiables (menos cola en el WiFi), así que se usan solo esas y se toma la mediana.
 */
export function estimateOffset(samples: ClockSample[]): ClockEstimate | null {
  const valid = samples.filter((s) => s.t1 >= s.t0);
  if (valid.length === 0) return null;
  const byRtt = [...valid].sort((a, b) => a.t1 - a.t0 - (b.t1 - b.t0));
  const best = byRtt.slice(0, Math.max(1, Math.ceil(byRtt.length * 0.4)));
  const offsets = best.map((s) => s.server - (s.t0 + s.t1) / 2).sort((a, b) => a - b);
  const mid = offsets.length >> 1;
  const offset = offsets.length % 2 ? offsets[mid]! : (offsets[mid - 1]! + offsets[mid]!) / 2;
  return { offset, rtt: best[0]!.t1 - best[0]!.t0 };
}
