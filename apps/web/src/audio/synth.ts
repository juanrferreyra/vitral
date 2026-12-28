import type { Cue, LoopState, SoundKind } from './cues';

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

/** Demora de salida que informa el navegador (s); en los que no la informan, cero. */
let measured = { delay: 0, at: -Infinity };
/** Se mira una vez por segundo: la estimación del navegador se mueve, y leerla en cada nota la volvería un temblor. */
function outputDelay(ctx: AudioContext): number {
  if (ctx.currentTime - measured.at >= 1 || ctx.currentTime < measured.at) {
    measured = { delay: Math.min(0.25, Math.max(0, (ctx.outputLatency || 0) + (ctx.baseLatency || 0))), at: ctx.currentTime };
  }
  return measured.delay;
}

export function playCues(cues: Cue[]): void {
  if (!context || !output || context.state !== 'running') return;
  for (const cue of cues) {
    // Lo pedido con anticipación sale antes por lo que tarda este teléfono en llevarlo al parlante: así cae a tiempo.
    const when = context.currentTime + Math.max(0, cue.delay - Math.min(cue.delay, outputDelay(context)));
    const panner = context.createStereoPanner();
    panner.pan.value = cue.pan;
    panner.connect(output);
    RECIPES[cue.kind](new Voice(context, panner, noise!), when, cue.pitch ?? 1, cue);
    // Ningún sonido pasa de LONGEST segundos: después se suelta el paneo para que no queden nodos colgados.
    setTimeout(() => panner.disconnect(), (when - context.currentTime + LONGEST) * 1000);
  }
}

/** Un sonido continuo en marcha: se le dice en cada cuadro cómo tiene que sonar, y se apaga solo si dejan de avisarle. */
interface Loop {
  update(state: LoopState, now: number): void;
  stop(now: number): void;
}

const running = new Map<string, Loop>();
/** Cuánto tarda en seguir un cambio (s): sin esto, cada cuadro sería un escalón que se oye como un chasquido. */
const GLIDE = 0.05;
/** Si no llega un cuadro nuevo en este tiempo (pestaña oculta, dibujo trabado), el sonido se va apagando solo. */
const WATCHDOG = 0.4;

/** Sonidos continuos de este cuadro (ver SoundDirector.loops): arranca los nuevos, ajusta los que siguen y apaga el resto. */
export function playLoops(states: LoopState[]): void {
  const usable = context && output && noise && context.state === 'running';
  if (!usable && !running.size) return;
  const now = context!.currentTime;
  const heard = new Set<string>();
  for (const state of usable ? states : []) {
    if (!(state.level > 0.001) && !running.has(state.id)) continue;
    heard.add(state.id);
    let loop = running.get(state.id);
    if (!loop) running.set(state.id, (loop = LOOPS[state.kind](context!, output!, noise!, now)));
    loop.update(state, now);
  }
  for (const [id, loop] of running) {
    if (heard.has(id)) continue;
    loop.stop(now);
    running.delete(id);
  }
}

/** Armazón común: una salida con paneo que sube y baja sin chasquidos, y las fuentes que se apagan con ella. */
function loopBase(ctx: AudioContext, destination: AudioNode) {
  const out = ctx.createGain();
  const panner = ctx.createStereoPanner();
  out.gain.value = 0;
  out.connect(panner).connect(destination);
  const sources: AudioScheduledSourceNode[] = [];
  return {
    out,
    start<T extends AudioScheduledSourceNode>(source: T, now: number): T {
      source.start(now);
      sources.push(source);
      return source;
    },
    level(value: number, pan: number, now: number) {
      out.gain.cancelScheduledValues(now);
      out.gain.setTargetAtTime(value, now, GLIDE);
      out.gain.setTargetAtTime(0, now + WATCHDOG, 0.1);
      panner.pan.setTargetAtTime(pan, now, GLIDE);
    },
    stop(now: number) {
      out.gain.cancelScheduledValues(now);
      out.gain.setTargetAtTime(0, now, GLIDE);
      for (const source of sources) source.stop(now + 0.5);
      setTimeout(() => panner.disconnect(), 700);
    },
  };
}

function noiseSource(ctx: AudioContext, buffer: AudioBuffer): AudioBufferSourceNode {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  return source;
}

/** Armónicos de un motor: fuerte abajo, con un realce más arriba que le da el timbre metálico del escape. */
const EXHAUST = [0, 1, 0.72, 0.5, 0.34, 0.3, 0.42, 0.2, 0.16, 0.22, 0.1, 0.08, 0.12, 0.05, 0.04, 0.05];
let exhaust: PeriodicWave | null = null;

const LOOPS: Record<LoopState['kind'], (ctx: AudioContext, destination: AudioNode, noise: AudioBuffer, now: number) => Loop> = {
  /**
   * Motor de carrera: las explosiones (de unos 150 Hz regulando a 520 al corte) con sus armónicos, una voz a la mitad
   * que le da la aspereza de un motor de verdad, un filtro que se abre al acelerar y se cierra al levantar, el soplido
   * del escape y, cuando derrapa, el chillido de las gomas.
   */
  engine(ctx, destination, noise, now) {
    const base = loopBase(ctx, destination);
    exhaust ??= ctx.createPeriodicWave(new Float32Array(EXHAUST.length), Float32Array.from(EXHAUST));
    const body = ctx.createBiquadFilter();
    body.type = 'lowpass';
    body.Q.value = 1.4;
    const drive = ctx.createGain();
    drive.connect(body).connect(base.out);
    const firing = base.start(ctx.createOscillator(), now);
    firing.setPeriodicWave(exhaust);
    firing.connect(drive);
    const rough = base.start(ctx.createOscillator(), now);
    const roughLevel = ctx.createGain();
    rough.type = 'sawtooth';
    roughLevel.gain.value = 0.35;
    rough.connect(roughLevel).connect(drive);
    // Un temblor de la afinación: sin él suena a órgano, no a motor.
    const shake = base.start(ctx.createOscillator(), now);
    const depth = ctx.createGain();
    shake.frequency.value = 27 + Math.random() * 9;
    depth.gain.value = 11;
    shake.connect(depth);
    depth.connect(firing.detune);
    depth.connect(rough.detune);
    const blow = ctx.createBiquadFilter();
    const blowLevel = ctx.createGain();
    blow.type = 'bandpass';
    blow.Q.value = 0.7;
    blowLevel.gain.value = 0;
    base.start(noiseSource(ctx, noise), now).connect(blow).connect(blowLevel).connect(base.out);
    const tyres = ctx.createBiquadFilter();
    const tyresLevel = ctx.createGain();
    tyres.type = 'bandpass';
    tyres.Q.value = 14;
    tyres.frequency.value = 2500 + Math.random() * 500;
    tyresLevel.gain.value = 0;
    base.start(noiseSource(ctx, noise), now).connect(tyres).connect(tyresLevel).connect(base.out);
    let started = false;
    return {
      update(state, at) {
        const frequency = (150 + 370 * state.rate) * state.pitch;
        const set = (param: AudioParam, value: number, glide = GLIDE) => (started ? param.setTargetAtTime(value, at, glide) : param.setValueAtTime(value, at));
        set(firing.frequency, frequency, 0.03);
        set(rough.frequency, frequency / 2, 0.03);
        set(body.frequency, 500 + (900 + 4200 * state.rate) * (0.25 + 0.75 * state.load), 0.08);
        set(drive.gain, 0.045 + 0.075 * state.load, 0.08);
        set(blow.frequency, 900 + 2600 * state.rate);
        set(blowLevel.gain, 0.02 + 0.07 * state.rate * state.load);
        set(tyresLevel.gain, 0.22 * state.squeal, 0.04);
        base.level(state.level, state.pan, at);
        started = true;
      },
      stop: base.stop,
    };
  },
  /** Tribuna: un murmullo de mucha gente que se hace más fuerte y más agudo cuando se entusiasma. */
  crowd(ctx, destination, noise, now) {
    const base = loopBase(ctx, destination);
    const voices = ctx.createBiquadFilter();
    const swell = ctx.createGain();
    voices.type = 'bandpass';
    voices.Q.value = 0.6;
    base.start(noiseSource(ctx, noise), now).connect(voices).connect(swell).connect(base.out);
    // El murmullo sube y baja solo, despacio y sin ritmo fijo.
    for (const [rate, amount] of [[0.37, 0.25], [0.83, 0.15]] as const) {
      const wave = base.start(ctx.createOscillator(), now);
      const by = ctx.createGain();
      wave.frequency.value = rate;
      by.gain.value = amount;
      wave.connect(by).connect(swell.gain);
    }
    return {
      update(state, at) {
        voices.frequency.setTargetAtTime(650 + 900 * state.level, at, 0.3);
        base.level(0.03 + 0.2 * state.level * state.level, state.pan, at);
      },
      stop: base.stop,
    };
  },
  /**
   * Fondo del Río de Luz: un acorde sin tercera (fundamental, quinta, octava y novena) que no dice si es alegre o
   * triste, con cada nota doblada apenas desafinada para que respire, un grave por debajo y aire por arriba. Al
   * cambiar de acorde se desliza despacio en vez de saltar.
   */
  drone(ctx, destination, noise, now) {
    const base = loopBase(ctx, destination);
    const tone = ctx.createBiquadFilter();
    const air = ctx.createBiquadFilter();
    const breath = ctx.createGain();
    tone.type = 'lowpass';
    tone.frequency.value = 500;
    tone.Q.value = 0.8;
    air.type = 'bandpass';
    air.Q.value = 1.6;
    breath.gain.value = 0.05;
    tone.connect(base.out);
    base.start(noiseSource(ctx, noise), now).connect(air).connect(breath).connect(base.out);
    const voices = ([[0.5, 0, 'sine', 0.5], [1, -5, 'triangle', 0.3], [1, 6, 'sawtooth', 0.05], [1.5, 4, 'sine', 0.22], [2, -7, 'triangle', 0.14], [2.25, 3, 'sine', 0.1]] as const).map(
      ([ratio, cents, type, level]) => {
        const voice = base.start(ctx.createOscillator(), now);
        const gain = ctx.createGain();
        voice.type = type;
        voice.detune.value = cents;
        gain.gain.value = level;
        voice.connect(gain).connect(tone);
        return { voice, ratio };
      },
    );
    // Dos vaivenes lentos y desparejos mueven el filtro y el aire: nunca suena dos veces igual.
    for (const [rate, amount, target] of [[0.071, 160, tone.frequency], [0.113, 0.03, breath.gain], [0.047, 300, air.frequency]] as const) {
      const sway = base.start(ctx.createOscillator(), now);
      const by = ctx.createGain();
      sway.frequency.value = rate;
      by.gain.value = amount;
      sway.connect(by).connect(target);
    }
    let started = false;
    return {
      update(state, at) {
        const root = DRONE_ROOT * state.pitch;
        // La primera vez arranca afinado; después cada cambio de acorde tarda un par de segundos en llegar.
        for (const { voice, ratio } of voices) started ? voice.frequency.setTargetAtTime(root * ratio, at, 1.2) : voice.frequency.setValueAtTime(root * ratio, at);
        started = true;
        tone.frequency.setTargetAtTime(420 + 900 * state.load, at, 0.8);
        air.frequency.setTargetAtTime(root * 8, at, 1.2);
        base.level(0.16 * state.level, state.pan, at);
      },
      stop: base.stop,
    };
  },
  /** La luz que se junta bajo el dedo: un tono que sube y se abre mientras se mantiene apretado, con un soplido si se arrastra. */
  charge(ctx, destination, noise, now) {
    const base = loopBase(ctx, destination);
    const sweep = ctx.createBiquadFilter();
    const wind = ctx.createGain();
    const hum = ctx.createGain();
    sweep.type = 'bandpass';
    sweep.Q.value = 2.5;
    wind.gain.value = 0;
    hum.gain.value = 0;
    base.start(noiseSource(ctx, noise), now).connect(sweep).connect(wind).connect(base.out);
    const voices = [1, 1.5, 2.01].map((ratio) => {
      const voice = base.start(ctx.createOscillator(), now);
      voice.type = 'sine';
      voice.connect(hum);
      return { voice, ratio };
    });
    hum.connect(base.out);
    let started = false;
    return {
      update(state, at) {
        for (const { voice, ratio } of voices) {
          const frequency = 110 * 2 ** (1.5 * state.rate) * ratio * state.pitch;
          started ? voice.frequency.setTargetAtTime(frequency, at, GLIDE) : voice.frequency.setValueAtTime(frequency, at);
        }
        started = true;
        hum.gain.setTargetAtTime(0.03 + 0.06 * state.rate, at, GLIDE);
        sweep.frequency.setTargetAtTime(500 + 2600 * state.load, at, GLIDE);
        wind.gain.setTargetAtTime(0.25 * state.load, at, GLIDE);
        base.level(state.level, state.pan, at);
      },
      stop: base.stop,
    };
  },
};

/** Fundamental del fondo del río en el acorde más grave (Hz): un La. */
const DRONE_ROOT = 55;
/** Nota base de los toques del río (Hz): la afinación de cada uno la multiplica. */
const RIVER_NOTE = 220;

/** Lo más que dura un sonido (s): el trueno, que retumba un rato largo. */
const LONGEST = 8;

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

  /** Ganancia que pasa por los puntos dados (segundos desde `when`, volumen), en línea recta entre uno y otro. */
  shaped(when: number, points: [number, number][]): GainNode {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(points[0]![1], when + points[0]![0]);
    for (const [at, level] of points.slice(1)) gain.gain.linearRampToValueAtTime(level, when + at);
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

/** Formantes de cada vocal (Hz), en el orden a, e, i, o, u: lo que hace que una nota suene a boca y no a bocina. */
const FORMANTS = [
  [800, 1150, 2900],
  [400, 2000, 2600],
  [300, 2300, 3000],
  [450, 800, 2830],
  [325, 700, 2700],
];

const RECIPES: Record<SoundKind, (voice: Voice, when: number, pitch: number, cue: Cue) => void> = {
  /**
   * Una nota cantada: las cuerdas vocales son una onda áspera con vibrato que entra un momento después del ataque, y la
   * boca, tres resonancias según la vocal. En las notas agudas la primera resonancia sube con la nota, como hacen las sopranos.
   */
  sing(v, when, pitch, cue) {
    const note = RIVER_NOTE * pitch;
    const length = cue.length ?? 0.3;
    const formants = FORMANTS[cue.tone ?? 0] ?? FORMANTS[0]!;
    const out = v.shaped(when, [[0, 0], [0.025, 0.5], [Math.max(0.03, length - 0.05), 0.42], [length + 0.04, 0]]);
    const cords = [v.tone('sawtooth', when, length + 0.05, [[0, note * 0.985], [0.05, note]], v.ctx.createGain()), v.tone('triangle', when, length + 0.05, [[0, note * 1.004]], v.ctx.createGain())];
    const wobble = v.tone('sine', when, length + 0.05, [[0, 5.6]], v.ctx.createGain());
    const depth = v.shaped(when, [[0, 0], [0.16, 0], [0.32, note * 0.012]]);
    depth.disconnect();
    wobble.connect(depth);
    for (const cord of cords) depth.connect(cord.frequency);
    formants.forEach((formant, k) => {
      const mouth = v.ctx.createBiquadFilter();
      const level = v.ctx.createGain();
      mouth.type = 'bandpass';
      mouth.frequency.value = k === 0 ? Math.max(formant, note * 1.05) : formant;
      mouth.Q.value = k === 0 ? 5 : 9;
      level.gain.value = [1, 0.55, 0.22][k]!;
      for (const cord of cords) cord.connect(mouth);
      mouth.connect(level).connect(out);
    });
  },
  /** Contrabajo pulsado: un golpe de cuerda que se apaga rápido. */
  pluck(v, when, pitch) {
    const note = RIVER_NOTE * pitch;
    v.tone('triangle', when, 0.5, [[0, note * 1.02], [0.04, note]], v.envelope(when, 0.6, 0.006, 0.5));
    v.tone('sine', when, 0.6, [[0, note / 2]], v.envelope(when, 0.4, 0.01, 0.6));
    v.hiss(when, 0.03, 'bandpass', [[0, 1400]], 1.5, v.envelope(when, 0.12, 0.002, 0.03));
  },
  /** Palmas: dos golpes de aire casi juntos. */
  clap(v, when) {
    for (const [late, level] of [[0, 0.3], [0.012, 0.4]] as const) v.hiss(when + late, 0.12, 'bandpass', [[0, 1500]], 1.3, v.envelope(when + late, level, 0.002, 0.11));
  },
  /** Bombo: un grave que cae en picada, con el golpe del parche. */
  drum(v, when) {
    v.tone('sine', when, 0.32, [[0, 150], [0.09, 52], [0.3, 44]], v.envelope(when, 0.9, 0.003, 0.3));
    v.hiss(when, 0.03, 'lowpass', [[0, 900]], 0.7, v.envelope(when, 0.25, 0.002, 0.03));
  },
  /** Maracas: un soplo corto y agudo. */
  shake(v, when) {
    v.hiss(when, 0.07, 'highpass', [[0, 5200]], 0.8, v.envelope(when, 0.16, 0.004, 0.06));
  },
  /** Cometa: aire que se acerca, un grave que pasa por debajo y un acorde de cristal que queda flotando, afinado a su nota. */
  comet(v, when, pitch) {
    const note = RIVER_NOTE * pitch;
    v.hiss(when, 2.6, 'bandpass', [[0, 220], [0.7, 2200], [2.4, 380]], 1.6, v.shaped(when, [[0, 0], [0.6, 0.4], [2.6, 0]]));
    v.tone('sine', when + 0.35, 2.4, [[0, note / 2], [2.2, note / 4]], v.envelope(when + 0.35, 0.6, 0.05, 2.3));
    for (const [i, ratio] of [2, 3, 4, 6].entries()) {
      const start = when + 0.4 + i * 0.09;
      v.tone('sine', start, 3.4, [[0, note * ratio * (1 + (i - 1.5) * 0.003)]], v.envelope(start, 0.045, 0.3, 3.4));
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
  /** Gomas que chirrían: dos chillidos ásperos, uno más agudo que el otro, que tiemblan y bajan mientras el auto se frena. */
  skid(v, when, pitch) {
    const length = 0.9 / pitch;
    for (const [frequency, level] of [[2300, 0.3], [3050, 0.2]] as const) {
      v.hiss(when, length, 'bandpass', [[0, frequency * pitch], [0.25 * length, frequency * pitch * 1.12], [length, frequency * pitch * 0.72]], 16, v.shaped(when, [[0, 0], [0.04, level], [0.6 * length, level * 0.7], [length, 0]]));
    }
    v.hiss(when, length, 'bandpass', [[0, 900], [length, 500]], 0.8, v.shaped(when, [[0, 0], [0.05, 0.09], [length, 0]]));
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
  /** Cohete que sale: el golpe sordo del mortero y el soplido de la carcasa que sube. */
  launch(v, when) {
    v.tone('sine', when, 0.25, [[0, 120], [0.2, 45]], v.envelope(when, 0.8, 0.004, 0.22));
    v.hiss(when, 0.18, 'lowpass', [[0, 900], [0.15, 200]], 0.7, v.envelope(when, 0.35, 0.003, 0.16));
    v.hiss(when + 0.05, 1.1, 'bandpass', [[0, 700], [1, 2600]], 1.2, v.shaped(when + 0.05, [[0, 0], [0.15, 0.13], [0.7, 0.07], [1.1, 0]]));
  },
  /**
   * Explosión de un fuego artificial: un chasquido seco, el estruendo que se va poniendo grave y su eco contra los
   * edificios. Todo ruido, sin notas: una nota que baja suena a láser, no a pólvora.
   */
  boom(v, when, pitch) {
    v.hiss(when, 0.12, 'highpass', [[0, 1200]], 0.7, v.envelope(when, 0.9, 0.001, 0.1));
    v.hiss(when, 1.6, 'lowpass', [[0, 1800 * pitch], [0.25, 420 * pitch], [1.5, 110 * pitch]], 0.9, v.envelope(when, 1, 0.003, 1.5));
    v.tone('sine', when, 0.6, [[0, 70 * pitch], [0.5, 38 * pitch]], v.envelope(when, 0.8, 0.004, 0.55));
    for (const [delay, level] of [[0.31, 0.5], [0.58, 0.32], [0.93, 0.18]] as const) {
      v.hiss(when + delay, 0.9, 'lowpass', [[0, 500 * pitch], [0.8, 120 * pitch]], 0.8, v.envelope(when + delay, level, 0.02, 0.85));
    }
  },
  /** Chisporroteo de las chispas que crepitan: muchos chasquidos cortitos, cada vez más espaciados. */
  crackle(v, when) {
    for (let k = 0; k < 28; k++) {
      const start = when + Math.random() ** 1.3 * 1.3;
      v.hiss(start, 0.02, 'highpass', [[0, 3000 + Math.random() * 3000]], 1, v.envelope(start, 0.07 + 0.13 * Math.random(), 0.001, 0.018));
    }
  },
  /** Ola del río: la nota y su quinta entran despacio, como un coro lejano, con un soplido que se abre. */
  wave(v, when, pitch) {
    const note = RIVER_NOTE * pitch;
    for (const [ratio, level] of [[1, 0.16], [1.003, 0.12], [1.5, 0.09], [2, 0.05]] as const) v.tone('sine', when, 3.2, [[0, note * ratio]], v.shaped(when, [[0, 0], [0.5, level], [3.2, 0]]));
    v.hiss(when, 2.4, 'bandpass', [[0, 400], [1.6, 1700]], 1.4, v.shaped(when, [[0, 0], [0.6, 0.12], [2.4, 0]]));
  },
  /** Anillo: una campana, con sus parciales que no son múltiplos justos y se apagan cada uno a su tiempo. */
  bell(v, when, pitch) {
    const note = RIVER_NOTE * pitch;
    for (const [ratio, level, length] of [[1, 0.2, 4], [2.76, 0.1, 2.6], [5.4, 0.06, 1.5], [8.93, 0.03, 0.8]] as const) v.tone('sine', when, length, [[0, note * ratio]], v.envelope(when, level, 0.004, length));
    v.tone('sine', when, 4, [[0, note * 1.004]], v.envelope(when, 0.1, 0.02, 4));
  },
  /** Cardumen: un arpa que sube por la escala desde la nota, cada cuerda un poco más suave. */
  shoal(v, when, pitch) {
    const note = RIVER_NOTE * pitch;
    for (const [i, semitones] of [0, 3, 7, 10, 12, 15, 19].entries()) {
      const start = when + i * 0.075;
      const string = note * 2 ** (semitones / 12);
      v.tone('triangle', start, 1.6, [[0, string]], v.envelope(start, 0.14 - i * 0.012, 0.004, 1.6));
      v.tone('sine', start, 0.5, [[0, string * 2]], v.envelope(start, 0.04, 0.003, 0.5));
    }
  },
  /** Remolino: un cuenco frotado, dos notas casi iguales que baten y un tono que se enrosca hacia abajo y vuelve. */
  swirl(v, when, pitch) {
    const note = RIVER_NOTE * pitch;
    for (const [ratio, level] of [[1, 0.17], [1.007, 0.15], [2.71, 0.04]] as const) {
      v.tone('sine', when, 3.6, [[0, note * ratio], [1.3, note * ratio * 0.94], [2.6, note * ratio]], v.shaped(when, [[0, 0], [0.25, level], [3.6, 0]]));
    }
    v.hiss(when, 3, 'bandpass', [[0, 900], [1.3, 300], [2.6, 1100]], 4, v.shaped(when, [[0, 0], [0.4, 0.1], [3, 0]]));
  },
  /** Destello: un chispazo de vidrio que sale disparado hacia arriba y deja un brillo. */
  glint(v, when, pitch) {
    const note = RIVER_NOTE * pitch;
    v.tone('sine', when, 0.5, [[0, note * 2], [0.35, note * 8]], v.envelope(when, 0.14, 0.005, 0.5));
    v.hiss(when, 0.6, 'highpass', [[0, 3000], [0.5, 7000]], 0.7, v.envelope(when, 0.1, 0.01, 0.6));
    for (const [i, ratio] of [4, 6, 8].entries()) v.tone('sine', when + 0.25 + i * 0.05, 2, [[0, note * ratio]], v.envelope(when + 0.25 + i * 0.05, 0.035, 0.02, 2));
  },
  /** Estallido de un toque largo: un golpe grave que empuja el aire y un acorde abierto que queda sonando. */
  burst(v, when, pitch) {
    const note = RIVER_NOTE * pitch;
    v.tone('sine', when, 1.6, [[0, 90], [1.2, 32]], v.envelope(when, 0.7, 0.01, 1.6));
    v.hiss(when, 1.8, 'lowpass', [[0, 2400], [1.5, 180]], 0.7, v.envelope(when, 0.35, 0.01, 1.8));
    for (const [ratio, level] of [[0.5, 0.14], [0.75, 0.1], [1, 0.12], [1.5, 0.08], [2.25, 0.04]] as const) v.tone('sine', when, 4.5, [[0, note * ratio]], v.shaped(when, [[0, 0], [0.08, level], [4.5, 0]]));
  },
  /** Corriente de un arrastre: una ráfaga que barre y una nota que se desliza una octava con ella. */
  current(v, when, pitch) {
    const note = RIVER_NOTE * pitch;
    v.hiss(when, 2.2, 'bandpass', [[0, 300], [1.1, 2600], [2.2, 700]], 2.2, v.shaped(when, [[0, 0], [0.35, 0.4], [2.2, 0]]));
    v.tone('sine', when, 2.2, [[0, note / 2], [1.4, note]], v.shaped(when, [[0, 0], [0.3, 0.14], [2.2, 0]]));
    v.tone('triangle', when, 2.2, [[0, note * 0.75], [1.4, note * 1.5]], v.shaped(when, [[0, 0], [0.4, 0.06], [2.2, 0]]));
  },
  /** Mordisco de la serpiente: un "ñam" corto, dos golpecitos que bajan. */
  chomp(v, when) {
    v.tone('triangle', when, 0.09, [[0, 520], [0.09, 300]], v.envelope(when, 0.5, 0.004, 0.08));
    v.tone('triangle', when + 0.11, 0.12, [[0, 420], [0.12, 220]], v.envelope(when + 0.11, 0.45, 0.004, 0.11));
    v.hiss(when, 0.05, 'bandpass', [[0, 1800]], 2, v.envelope(when, 0.2, 0.002, 0.045));
  },
  /** Rayo que cae cerca: un chasquido seco y el aire que se rasga. */
  zap(v, when) {
    v.hiss(when, 0.05, 'highpass', [[0, 3500]], 0.7, v.envelope(when, 0.5, 0.001, 0.04));
    const tear: [number, number][] = [[0, 0.3]];
    for (let k = 1; k <= 7; k++) tear.push([k * 0.03, k === 7 ? 0 : 0.3 * Math.random() * (1 - k / 7)]);
    v.hiss(when + 0.02, 0.24, 'bandpass', [[0, 2600], [0.2, 900]], 0.8, v.shaped(when + 0.02, tear));
  },
  /**
   * Trueno: el estallido y después el retumbar, que no baja parejo sino en oleadas cada vez más flojas (el sonido de
   * cada tramo del rayo llega a destiempo). Cada trueno sale distinto.
   */
  thunder(v, when, pitch) {
    v.hiss(when, 0.25, 'lowpass', [[0, 3200], [0.22, 500]], 0.7, v.envelope(when, 0.8, 0.002, 0.22));
    const peals: [number, number][] = [[0, 0], [0.08, 0.9]];
    let [at, level] = [0.08, 0.9];
    while (at < 4.2) {
      at += 0.25 + Math.random() * 0.45;
      level *= 0.62 + Math.random() * 0.3;
      peals.push([at - 0.12, level * 0.45], [at, level]);
    }
    peals.push([at + 1.2, 0]);
    v.hiss(when, at + 1.3, 'lowpass', [[0, 260 * pitch], [1, 170 * pitch], [at + 1.2, 70 * pitch]], 0.6, v.shaped(when, peals));
    v.tone('sine', when, 2.5, [[0, 48 * pitch], [2.4, 30 * pitch]], v.shaped(when, [[0, 0], [0.1, 0.45], [0.9, 0.2], [2.4, 0]]));
  },
  /** Trueno lejano, de un relámpago entre nubes: solo el retumbar, apagado y sin estallido. */
  rumble(v, when, pitch) {
    const peals: [number, number][] = [[0, 0], [0.5, 0.9]];
    let [at, level] = [0.5, 0.9];
    while (at < 3.4) {
      at += 0.3 + Math.random() * 0.5;
      level *= 0.6 + Math.random() * 0.3;
      peals.push([at - 0.15, level * 0.5], [at, level]);
    }
    peals.push([at + 1.2, 0]);
    v.hiss(when, at + 1.3, 'lowpass', [[0, 170 * pitch], [at + 1.2, 70 * pitch]], 0.6, v.shaped(when, peals));
  },
  /** Lluvia: un tramo de ruido de agua que entra y sale de a poco, para encadenarlo con el siguiente sin que se note. */
  rain(v, when) {
    v.hiss(when, 2.7, 'highpass', [[0, 1800]], 0.5, v.shaped(when, [[0, 0], [0.7, 0.05], [2, 0.05], [2.7, 0]]));
    v.hiss(when, 2.7, 'bandpass', [[0, 700]], 0.6, v.shaped(when, [[0, 0], [0.7, 0.035], [2, 0.035], [2.7, 0]]));
  },
  /** Cada luz roja del semáforo: un pitido corto y seco. */
  light(v, when) {
    v.tone('square', when, 0.16, [[0, 880]], v.shaped(when, [[0, 0], [0.005, 0.07], [0.13, 0.07], [0.16, 0]]));
  },
  /** Se apagan: no hay pitido, solo el golpe sordo de las luces al cortarse. */
  go(v, when) {
    v.tone('sine', when, 0.12, [[0, 180], [0.1, 70]], v.envelope(when, 0.3, 0.003, 0.11));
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
  /** Choque entre dos autos: el golpe sordo, la fibra de carbono que cruje y se astilla, y pedazos que caen. */
  bump(v, when) {
    v.tone('sine', when, 0.25, [[0, 150], [0.2, 48]], v.envelope(when, 0.7, 0.003, 0.22));
    v.hiss(when, 0.35, 'lowpass', [[0, 3200], [0.3, 500]], 0.7, v.envelope(when, 0.55, 0.002, 0.3));
    v.hiss(when, 0.2, 'highpass', [[0, 3500]], 0.7, v.envelope(when, 0.3, 0.002, 0.16));
    for (let k = 0; k < 7; k++) {
      const start = when + 0.05 + Math.random() * 0.45;
      v.hiss(start, 0.05, 'bandpass', [[0, 1800 + Math.random() * 4000]], 5, v.envelope(start, 0.07 + 0.1 * Math.random(), 0.001, 0.045));
    }
  },
  /** Llegada: fanfarria y la ovación, que sube de golpe y se apaga despacio. */
  finish(v, when) {
    v.notes('triangle', when, [NOTE(-2), NOTE(2), NOTE(5), NOTE(10)], 0.12, 0.7, 0.2);
    v.hiss(when, 3.4, 'bandpass', [[0, 900], [0.5, 1500], [3.3, 1000]], 0.6, v.shaped(when, [[0, 0], [0.35, 0.22], [1.6, 0.16], [3.4, 0]]));
    v.hiss(when, 3, 'bandpass', [[0, 2600], [2.9, 2000]], 1.2, v.shaped(when, [[0, 0], [0.5, 0.06], [3, 0]]));
  },
};
