/** Una lectura de los sensores, en el sistema del dispositivo (x a la derecha, y hacia arriba, z saliendo de la pantalla). */
export interface MotionSample {
  /** Segundos desde la lectura anterior. */
  dt: number;
  /** Velocidad de giro en grados por segundo; `alpha` es alrededor de z (giro sobre la mesa). */
  rotationRate: { alpha: number; beta: number; gamma: number } | null;
  /** Aceleración con la gravedad, en m/s²: en reposo es la dirección de "abajo". */
  accelerationIncludingGravity: { x: number; y: number; z: number } | null;
}

export interface MotionState {
  /** Radianes que giró sobre la mesa desde el último reset, en (−π, π] (antihorario visto de frente). */
  angle: number;
  /** La están moviendo ahora. */
  moving: boolean;
  /** La levantaron, la inclinaron o los sensores dejaron de leer: el giro solo ya no alcanza para corregirla. */
  moved: boolean;
}

const DEG = Math.PI / 180;
/** Velocidades de giro (°/s, la del eje que más gira) para decidir que empezó a moverse y que volvió a quedar quieta. */
const START_RATE = 6;
const STILL_RATE = 1.5;
const STILL_SECONDS = 0.4;
/**
 * Giro lento: quieta, lo que mide el giroscopio se acumula en una ventana que se olvida en ~2 s. START_ANGLE dividido
 * esa memoria no queda por debajo de STILL_RATE, así un giro lento que arranca un movimiento no lo termina enseguida.
 */
const PENDING_MEMORY_SECONDS = 2;
const START_ANGLE = 3 * DEG;
/**
 * El error fijo del giroscopio se aprende quieta, en los tres ejes: al principio como promedio de todo lo visto (para
 * tenerlo pronto) y después con memoria de BIAS_MEMORY_SECONDS. Un error más grande que STILL_RATE no se puede
 * separar de un giro lento: en ese caso el movimiento nunca termina y, pasado MAX_EPISODE_SECONDS, se avisa.
 */
const BIAS_MEMORY_SECONDS = 8;
const MAX_EPISODE_SECONDS = 20;
/**
 * Más inclinación que esto respecto de cómo estaba al calibrar: está "movida". Solo se mira quieta, porque girando la
 * aceleración centrípeta se suma a la gravedad.
 */
const MAX_TILT = 10 * DEG;
/** Sin lecturas por más que esto (pantalla bloqueada, pestaña oculta), pudo pasar cualquier cosa. */
const MAX_GAP_SECONDS = 1;
const GRAVITY_MEMORY_SECONDS = 0.15;

type Vec3 = { x: number; y: number; z: number };
const length3 = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
const wrap = (angle: number) => angle - 2 * Math.PI * Math.ceil((angle - Math.PI) / (2 * Math.PI));

/**
 * Sigue el giro de la pantalla sobre la mesa con el giroscopio y detecta cuando la inclinaron.
 *
 * El giro solo se integra mientras se está moviendo (o se acumula lo suficiente para saber que es un giro lento):
 * quieta, cualquier lectura es error del sensor. Así no se acumula deriva aunque pase horas sobre la mesa.
 *
 * No intenta detectar que la corrieron: integrar dos veces el acelerómetro de un celular no da una distancia
 * confiable (el ruido crece con la duración del movimiento y un giro se confunde con un desplazamiento).
 */
export class MotionTracker {
  private state: MotionState = { angle: 0, moving: false, moved: false };
  private bias = { alpha: 0, beta: 0, gamma: 0 };
  private pending = 0;
  private calm = 0;
  private episode = 0;
  private stillTime = 0;
  private gravity: Vec3 | null = null;
  private reference: Vec3 | null = null;
  private referenceAngle = 0;

  get current(): MotionState {
    return this.state;
  }

  /** Vuelve a cero: se llama cuando llega una calibración nueva, que pasa a ser la referencia. */
  reset(): void {
    this.restore(0, false);
  }

  /** Retoma lo que ya se sabía de esta calibración (por ejemplo, después de recargar la página). */
  restore(angle: number, moved: boolean): void {
    this.state = { angle: wrap(angle), moving: false, moved };
    this.settle();
  }

  /** Acepta la posición actual como buena aunque se haya movido (cuando alguien decide seguir igual). */
  acceptPosition(): void {
    this.restore(this.state.angle, false);
  }

  update(sample: MotionSample): MotionState {
    let { angle, moving, moved } = this.state;
    if (sample.dt > MAX_GAP_SECONDS) moved = true;
    const dt = Math.min(Math.max(sample.dt, 0), MAX_GAP_SECONDS);
    this.trackGravity(sample.accelerationIncludingGravity, dt);
    if (moved) {
      this.state = { angle, moving: false, moved };
      return this.state;
    }

    const raw = sample.rotationRate;
    const rate = raw ? { alpha: raw.alpha - this.bias.alpha, beta: raw.beta - this.bias.beta, gamma: raw.gamma - this.bias.gamma } : { alpha: 0, beta: 0, gamma: 0 };
    const spin = Math.max(Math.abs(rate.alpha), Math.abs(rate.beta), Math.abs(rate.gamma));

    if (!moving) {
      this.pending = this.pending * Math.max(0, 1 - dt / PENDING_MEMORY_SECONDS) + rate.alpha * DEG * dt;
      if (spin > START_RATE || Math.abs(this.pending) > START_ANGLE) {
        moving = true;
        angle += this.pending;
        this.pending = 0;
        this.calm = 0;
        this.episode = 0;
      } else if (raw && spin < STILL_RATE) {
        this.stillTime = Math.min(this.stillTime + dt, BIAS_MEMORY_SECONDS);
        const k = this.stillTime > 0 ? dt / this.stillTime : 0;
        this.bias = { alpha: this.bias.alpha + rate.alpha * k, beta: this.bias.beta + rate.beta * k, gamma: this.bias.gamma + rate.gamma * k };
      }
    } else {
      angle += rate.alpha * DEG * dt;
      this.episode += dt;
      this.calm = spin < STILL_RATE ? this.calm + dt : 0;
      if (this.calm >= STILL_SECONDS) moving = false;
      else if (this.episode > MAX_EPISODE_SECONDS) [moving, moved] = [false, true];
    }

    if (this.gravity && !moving) {
      if (!this.reference) [this.reference, this.referenceAngle] = [this.gravity, angle];
      else if (this.tilt(angle) > MAX_TILT) moved = true;
    }

    this.state = { angle: wrap(angle), moving, moved };
    return this.state;
  }

  private trackGravity(g: Vec3 | null, dt: number): void {
    if (!g) return;
    const previous = this.gravity ?? g;
    const k = this.gravity ? Math.min(1, dt / GRAVITY_MEMORY_SECONDS) : 1;
    this.gravity = { x: previous.x + (g.x - previous.x) * k, y: previous.y + (g.y - previous.y) * k, z: previous.z + (g.z - previous.z) * k };
  }

  /**
   * Cuánto se inclinó respecto de la referencia. Si estaba apoyada en ángulo, girarla sobre la mesa mueve la gravedad
   * vista desde el aparato: la referencia se gira lo mismo (al revés, porque gira el aparato y no la gravedad).
   */
  private tilt(angle: number): number {
    const turn = this.referenceAngle - angle;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const r = this.reference!;
    const [a, b] = [this.gravity!, { x: c * r.x - s * r.y, y: s * r.x + c * r.y, z: r.z }];
    const cos = (a.x * b.x + a.y * b.y + a.z * b.z) / (length3(a) * length3(b) || 1);
    return Math.acos(Math.min(1, Math.max(-1, cos)));
  }

  /** La referencia de inclinación se vuelve a tomar en la próxima lectura quieta. */
  private settle(): void {
    this.reference = null;
    this.pending = 0;
    this.calm = 0;
    this.episode = 0;
  }
}
