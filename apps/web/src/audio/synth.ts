import type { Cue, SoundKind } from './cues';

/**
 * Sonidos sintetizados con Web Audio: sin archivos que descargar. Los navegadores solo dejan arrancar el audio dentro
 * de un toque, así que `unlockAudio` se llama desde "Estoy listo" y desde cualquier toque en la pantalla.
 */
let context: AudioContext | null = null;
let output: AudioNode | null = null;
let noise: AudioBuffer | null = null;

export function unlockAudio(): void {
  if (!globalThis.AudioContext) return;
  if (!context) {
    // En iPhone, sin esto el botón de silencio apaga todo Web Audio.
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    context = new AudioContext();
    const compressor = context.createDynamicsCompressor();
    const master = context.createGain();
    master.gain.value = 0.8;
    master.connect(compressor).connect(context.destination);
    output = master;
    noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  // iOS deja el contexto en 'interrupted' después de una llamada o de pasar a segundo plano.
  if (context.state !== 'running' && context.state !== 'closed') void context.resume().catch(() => undefined);
}

/** Dos notas suaves al tocar "Estoy listo": confirman que el sonido quedó habilitado en este dispositivo. */
export function chime(): void {
  const ctx = context;
  if (!ctx || !output) return;
  const destination = output;
  void ctx
    .resume()
    .then(() => new Voice(ctx, destination, noise!).notes('sine', ctx.currentTime + 0.02, [NOTE(12), NOTE(19)], 0.12, 0.4, 0.15))
    .catch(() => undefined);
}

export function playCues(cues: Cue[]): void {
  if (!context || !output || context.state !== 'running') return;
  for (const cue of cues) {
    const when = context.currentTime + Math.max(0, cue.delay);
    const panner = context.createStereoPanner();
    panner.pan.value = cue.pan;
    panner.connect(output);
    RECIPES[cue.kind](new Voice(context, panner, noise!), when, cue.pitch ?? 1);
    // Ningún sonido pasa de 3,2 s: después se suelta el paneo para que no queden nodos colgados.
    setTimeout(() => panner.disconnect(), (when - context.currentTime + 4) * 1000);
  }
}

/** Ayudas para armar un sonido: cada nodo se conecta al paneo de la pantalla y se suelta solo al terminar. */
class Voice {
  constructor(
    readonly ctx: AudioContext,
    private destination: AudioNode,
    private noise: AudioBuffer,
  ) {}

  /** Ganancia con envolvente: sube en `attack`, baja exponencialmente hasta `end`. */
  envelope(when: number, peak: number, attack: number, end: number): GainNode {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(peak, when + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + end);
    gain.connect(this.destination);
    return gain;
  }

  tone(type: OscillatorType, when: number, duration: number, frequencies: [number, number][], into: AudioNode): OscillatorNode {
    const oscillator = this.ctx.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequencies[0]![1], when);
    for (const [at, frequency] of frequencies.slice(1)) oscillator.frequency.exponentialRampToValueAtTime(frequency, when + at);
    oscillator.connect(into);
    oscillator.start(when);
    oscillator.stop(when + duration);
    return oscillator;
  }

  hiss(when: number, duration: number, filter: BiquadFilterType, sweep: [number, number][], q: number, into: AudioNode): void {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const band = this.ctx.createBiquadFilter();
    band.type = filter;
    band.Q.value = q;
    band.frequency.setValueAtTime(sweep[0]![1], when);
    for (const [at, frequency] of sweep.slice(1)) band.frequency.exponentialRampToValueAtTime(frequency, when + at);
    source.connect(band).connect(into);
    source.start(when, Math.random() * 0.5);
    source.stop(when + duration);
  }

  notes(type: OscillatorType, when: number, frequencies: number[], step: number, hold: number, peak: number): void {
    frequencies.forEach((frequency, i) => {
      const start = when + i * step;
      const last = i === frequencies.length - 1;
      const length = last ? hold : step * 1.6;
      this.tone(type, start, length, [[0, frequency]], this.envelope(start, peak, 0.01, length));
    });
  }
}

const NOTE = (semitones: number) => 440 * 2 ** (semitones / 12);

const RECIPES: Record<SoundKind, (voice: Voice, when: number, pitch: number) => void> = {
  /** Cometa: un barrido de aire que se acerca, un golpe grave al pasar y un brillo que se apaga. */
  comet(v, when) {
    v.hiss(when, 2, 'bandpass', [[0, 250], [0.55, 2600], [1.8, 500]], 1.4, v.envelope(when, 0.55, 0.5, 1.9));
    v.tone('sine', when + 0.35, 2, [[0, 75], [1.6, 32]], v.envelope(when + 0.35, 0.8, 0.02, 2));
    for (const [i, semitones] of [19, 24, 28, 31].entries()) {
      const start = when + 0.3 + i * 0.07;
      v.tone('sine', start, 2.6, [[0, NOTE(semitones) * (1 + (i - 1.5) * 0.002)]], v.envelope(start, 0.05, 0.25, 2.6));
    }
  },
  hop(v, when) {
    v.tone('triangle', when, 0.18, [[0, 320], [0.12, 720]], v.envelope(when, 0.22, 0.01, 0.16));
  },
  longJump(v, when) {
    v.tone('triangle', when, 0.32, [[0, 260], [0.26, 940]], v.envelope(when, 0.22, 0.01, 0.3));
    v.hiss(when, 0.4, 'bandpass', [[0, 600], [0.35, 1800]], 1, v.envelope(when, 0.12, 0.08, 0.38));
  },
  /** Cama elástica: un "boing" que sube y vibra cada vez menos. */
  spring(v, when) {
    const gain = v.envelope(when, 0.35, 0.01, 0.8);
    const boing = v.tone('sine', when, 0.85, [[0, 170], [0.5, 430]], gain);
    const wobble = v.ctx.createOscillator();
    const depth = v.ctx.createGain();
    wobble.frequency.value = 16;
    depth.gain.setValueAtTime(60, when);
    depth.gain.exponentialRampToValueAtTime(1, when + 0.8);
    wobble.connect(depth).connect(boing.frequency);
    wobble.start(when);
    wobble.stop(when + 0.85);
  },
  land(v, when) {
    v.tone('sine', when, 0.22, [[0, 150], [0.18, 45]], v.envelope(when, 0.55, 0.005, 0.2));
    v.hiss(when, 0.1, 'lowpass', [[0, 500]], 0.7, v.envelope(when, 0.25, 0.003, 0.09));
  },
  goal(v, when) {
    v.notes('triangle', when, [NOTE(3), NOTE(7), NOTE(10), NOTE(15)], 0.1, 0.5, 0.18);
  },
  /** Gomas que chirrían: un silbido agudo y áspero que tiembla y se apaga. */
  skid(v, when) {
    v.hiss(when, 0.7, 'bandpass', [[0, 2400], [0.3, 3100], [0.65, 1900]], 9, v.envelope(when, 0.4, 0.02, 0.65));
    v.tone('sawtooth', when, 0.6, [[0, 1150], [0.25, 1350], [0.55, 900]], v.envelope(when, 0.025, 0.02, 0.55));
  },
  /** Moneda: dos notas agudas y brillantes, la segunda más larga. */
  coin(v, when) {
    v.tone('square', when, 0.07, [[0, NOTE(35)]], v.envelope(when, 0.07, 0.003, 0.07));
    v.tone('square', when + 0.07, 0.35, [[0, NOTE(40)]], v.envelope(when + 0.07, 0.07, 0.003, 0.35));
  },
  /** Cañonazo: un golpe grave con estampido de aire. */
  cannon(v, when) {
    v.tone('sine', when, 0.5, [[0, 110], [0.4, 35]], v.envelope(when, 0.9, 0.004, 0.45));
    v.hiss(when, 0.6, 'lowpass', [[0, 2200], [0.5, 300]], 0.8, v.envelope(when, 0.5, 0.004, 0.55));
  },
  /** Portal: un remolino que sube de tono con un brillo encima. */
  portal(v, when) {
    v.tone('sine', when, 0.55, [[0, 220], [0.5, 880]], v.envelope(when, 0.22, 0.05, 0.5));
    v.hiss(when, 0.55, 'bandpass', [[0, 500], [0.5, 4000]], 4, v.envelope(when, 0.15, 0.1, 0.5));
    v.notes('sine', when + 0.1, [NOTE(24), NOTE(31), NOTE(36)], 0.06, 0.3, 0.05);
  },
  /** Tirolesa: la roldana que zumba sobre el cable y va tomando velocidad. */
  zip(v, when) {
    v.hiss(when, 1.2, 'bandpass', [[0, 900], [1.1, 2600]], 6, v.envelope(when, 0.2, 0.1, 1.15));
    v.tone('sawtooth', when, 1.1, [[0, 180], [1, 420]], v.envelope(when, 0.03, 0.1, 1.05));
  },
  /** Pisotón: un "plop" blando hacia abajo. */
  stomp(v, when) {
    v.tone('square', when, 0.16, [[0, 520], [0.14, 130]], v.envelope(when, 0.12, 0.004, 0.15));
    v.tone('sine', when, 0.2, [[0, 160], [0.18, 60]], v.envelope(when, 0.5, 0.004, 0.18));
  },
  /** Cohete que sale: un silbido que sube mientras se aleja. */
  launch(v, when) {
    v.tone('sine', when, 1.2, [[0, 700], [1.1, 2400]], v.envelope(when, 0.07, 0.05, 1.15));
    v.hiss(when, 1.1, 'bandpass', [[0, 1500], [1, 5000]], 3, v.envelope(when, 0.12, 0.03, 1.05));
  },
  /** Explosión de un fuego artificial: un estruendo grave que retumba y un chisporroteo que se apaga. */
  boom(v, when) {
    v.tone('sine', when, 1.2, [[0, 85], [1, 30]], v.envelope(when, 1, 0.005, 1.15));
    v.hiss(when, 1.4, 'lowpass', [[0, 3000], [1.2, 250]], 0.7, v.envelope(when, 0.8, 0.005, 1.35));
    for (let k = 0; k < 8; k++) {
      const start = when + 0.25 + k * 0.11;
      v.hiss(start, 0.04, 'highpass', [[0, 4000]], 1, v.envelope(start, 0.12, 0.002, 0.035));
    }
  },
  /** Ola de color en el río: un acorde suave que sube, con un soplido de agua. */
  wave(v, when) {
    for (const [k, note] of [0, 4, 7].entries()) v.tone('sine', when + k * 0.06, 1.2, [[0, NOTE(note - 12)], [0.8, NOTE(note)]], v.envelope(when + k * 0.06, 0.18, 0.15, 1.0));
    v.hiss(when, 1.4, 'bandpass', [[0, 500], [1.2, 1800]], 1.5, v.envelope(when, 0.25, 0.3, 1.1));
  },
  /** Mordisco de la serpiente: un "ñam" corto, dos golpecitos que bajan. */
  chomp(v, when) {
    v.tone('triangle', when, 0.09, [[0, 520], [0.09, 300]], v.envelope(when, 0.5, 0.004, 0.08));
    v.tone('triangle', when + 0.11, 0.12, [[0, 420], [0.12, 220]], v.envelope(when + 0.11, 0.45, 0.004, 0.11));
    v.hiss(when, 0.05, 'bandpass', [[0, 1800]], 2, v.envelope(when, 0.2, 0.002, 0.045));
  },
  /** Chasquido del rayo: un crujido eléctrico agudo y cortito. */
  zap(v, when) {
    for (let k = 0; k < 5; k++) {
      const start = when + k * 0.025;
      v.hiss(start, 0.05, 'highpass', [[0, 2500 + 1500 * k]], 1, v.envelope(start, 0.35 - k * 0.05, 0.001, 0.045));
    }
  },
  /** Trueno: un estallido y un retumbar grave que se apaga despacio. */
  thunder(v, when) {
    v.hiss(when, 0.3, 'lowpass', [[0, 2400], [0.3, 600]], 0.8, v.envelope(when, 0.7, 0.003, 0.28));
    v.hiss(when + 0.05, 2.6, 'lowpass', [[0, 420], [2.6, 90]], 1.2, v.envelope(when + 0.05, 0.9, 0.12, 2.4));
    v.tone('sine', when, 2.2, [[0, 55], [2.2, 32]], v.envelope(when, 0.5, 0.08, 2.0));
  },
  light(v, when) {
    v.tone('sine', when, 0.25, [[0, 660]], v.envelope(when, 0.3, 0.005, 0.22));
  },
  go(v, when) {
    v.tone('sine', when, 0.6, [[0, 1320]], v.envelope(when, 0.35, 0.005, 0.55));
  },
  /**
   * Auto que pasa: un V6 a unas 11.000 rpm (explosiones a ~600 Hz) con su chillido agudo y el silbido del turbo. El
   * efecto Doppler le da el "nyeeeoww": agudo mientras se acerca y una caída brusca de tono al pasar.
   */
  car(v, when, pitch) {
    const base = 600 * pitch;
    const doppler = (k: number): [number, number][] => [[0, base * k * 1.12], [0.22, base * k * 1.08], [0.42, base * k * 0.84], [1.1, base * k * 0.78]];
    const body = v.ctx.createBiquadFilter();
    body.type = 'lowpass';
    body.Q.value = 2;
    body.frequency.setValueAtTime(5200, when);
    body.frequency.exponentialRampToValueAtTime(2200, when + 1.1);
    body.connect(v.envelope(when, 0.13, 0.26, 1.15));
    // Vibración del motor: un temblor rápido de la afinación, así no suena a oscilador quieto.
    const shake = v.ctx.createOscillator();
    const depth = v.ctx.createGain();
    shake.frequency.value = 31;
    depth.gain.value = 14;
    shake.connect(depth);
    shake.start(when);
    shake.stop(when + 1.2);
    for (const [type, k, detune] of [['sawtooth', 1, 0], ['sawtooth', 1, 9], ['square', 0.5, -4]] as const) {
      const engine = v.tone(type, when, 1.2, doppler(k), body);
      engine.detune.value = detune;
      depth.connect(engine.detune);
    }
    v.tone('sine', when, 1.2, doppler(3.02), v.envelope(when, 0.025, 0.26, 1.1));
    v.hiss(when, 1.1, 'bandpass', [[0, 1800], [0.42, 1300], [1.05, 900]], 1.2, v.envelope(when, 0.06, 0.26, 1.05));
  },
  /** Toque entre dos autos: un golpe seco de chapa con un tintineo metálico. */
  bump(v, when) {
    v.tone('sine', when, 0.2, [[0, 140], [0.15, 60]], v.envelope(when, 0.6, 0.003, 0.18));
    v.hiss(when, 0.15, 'highpass', [[0, 2500]], 0.7, v.envelope(when, 0.35, 0.002, 0.12));
    for (const frequency of [1170, 1730, 2610]) v.tone('sine', when, 0.4, [[0, frequency]], v.envelope(when, 0.05, 0.003, 0.35));
  },
  /** Llegada: fanfarria y un público que festeja. */
  finish(v, when) {
    v.notes('triangle', when, [NOTE(-2), NOTE(2), NOTE(5), NOTE(10)], 0.12, 0.7, 0.2);
    v.hiss(when, 1.8, 'bandpass', [[0, 1100], [1.7, 900]], 0.8, v.envelope(when, 0.2, 0.25, 1.8));
  },
};
