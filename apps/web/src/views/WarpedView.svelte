<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { project, rotateScreen, toMat3, type Mat3, type RotatedRect, type Vec2 } from '@vitral/shared/geometry';
  import { CANVAS_LIMIT, contentKey, MAX_HOLD, playbackPosition, TAP_INTERVAL_MS, type Content } from '@vitral/shared/protocol';
  import { SoundDirector } from '../audio/cues';
  import { playCues, playLoops, unlockAudio } from '../audio/synth';
  import { videoSrc } from '../content/catalog';
  import { colorFor } from '../lib/device';
  import { rememberMotion, rememberedMotion } from '../motion/memory';
  import { listenMotion, motionNeedsPermission, requestMotionPermission } from '../motion/sensors';
  import { MotionTracker, type MotionState } from '../motion/tracker';
  import { SyncedVideo } from '../playback/syncedVideo';
  import { imageLayer, videoLayer } from '../render/layers';
  import { testImage } from '../render/testImage';
  import { WarpedRenderer, type Layer, type Press, type TapHint } from '../render/warpedRenderer';
  import { sceneLayer } from '../scenes';
  import type { RoomClient } from '../net/roomClient.svelte';

  let { client }: { client: RoomClient } = $props();

  let canvas: HTMLCanvasElement;
  let renderer: WarpedRenderer | undefined = $state();
  let width = $state(window.innerWidth);
  let height = $state(window.innerHeight);
  let failed = $state<string | null>(null);
  let blocked = $state(false);

  const me = $derived(client.me!);
  const room = $derived(client.room!);
  const director = $derived(room.devices.find((d) => d.id === room.directorId));
  // Cada mensaje de la sala trae objetos nuevos: con claves de texto, los efectos solo corren si cambian los valores.
  const homographyKey = $derived(me.calibration?.homography ? JSON.stringify(me.calibration.homography) : '');
  const framingKey = $derived(room.framing ? JSON.stringify(room.framing) : '');
  const contentJson = $derived(room.content ? JSON.stringify(room.content) : '');
  const homography = $derived(homographyKey ? toMat3(JSON.parse(homographyKey) as number[]) : undefined);

  let layer: Layer | null = null;
  let video: SyncedVideo | null = null;

  /**
   * Los sensores corrigen en vivo cuánto giró la pantalla sobre la mesa desde la calibración. El giro se aplica acá
   * mismo en cada lectura. A la sala se le avisa cada tanto, comparando contra lo que tiene guardado: así se corrige
   * solo un aviso perdido en una reconexión o uno viejo que llegó después de recalibrar.
   */
  const REPORT_STEP = Math.PI / 180;
  const REPORT_INTERVAL_MS = 400;
  const SILENT_SENSORS_MS = 2000;
  const tracker = new MotionTracker();
  let moved = $state(false);
  let sensorsSilent = $state(false);
  let sensorsHeard = false;
  let lastReport = 0;
  let reportTimer: ReturnType<typeof setTimeout> | undefined;
  const savedMotion = $derived(JSON.stringify(me.motion ?? null));
  let homographyFrame = 0;
  let appliedAngle = 0;

  const tapsKey = $derived(JSON.stringify(room.taps ?? []));
  const namesKey = $derived(JSON.stringify(room.devices.map(({ number, name }) => ({ number, name })).sort((a, b) => a.number - b.number)));
  /** Se consulta cada tanto y no en cada cuadro: es un texto, no hace falta más. */
  const HINT_INTERVAL_MS = 250;
  let hint = $state<TapHint | null>(null);
  let tapFlash = $state(0);
  let flashing = $state(false);
  const hintShown = $derived(!!homography && !moved && !failed && !blocked && !sensorsSilent);

  $effect(() => {
    // Si la pastilla desaparece a mitad del destello no llega animationend: que no vuelva a destellar al reaparecer.
    if (!hintShown || !hint) flashing = false;
  });

  function refreshHint() {
    const found = layer?.interaction?.hint(me.number, position()) ?? null;
    // En pausa un toque no hace nada: que la pastilla no invite a tocar.
    const next = found && !client.room?.playback?.playing ? { ...found, text: 'En pausa', enabled: false } : found;
    if (JSON.stringify(next) !== JSON.stringify(hint)) hint = next;
  }

  const canTap = () => hintShown && !!hint?.enabled && !!client.room?.playback?.playing;

  function flash() {
    tapFlash++;
    flashing = true;
  }

  /** Lo que se ve en esta pantalla, con el giro ya aplicado: con esto un punto del dedo se pasa al lienzo. */
  let screenToCanvas: Mat3 | null = null;
  let pressing: { pointer: number; press: Press } | null = null;
  /** Cuándo se mandó el último toque mantenido (ms del reloj local): la sala rechaza dos seguidos. */
  let lastSent = -Infinity;
  /** Una perspectiva extrema puede mandar el punto al infinito, y la sala rechazaría el toque entero. */
  const onCanvas = (p: Vec2) => Math.abs(p.x) <= CANVAS_LIMIT && Math.abs(p.y) <= CANVAS_LIMIT;
  const canvasPoint = (event: PointerEvent) => {
    const seen = project(screenToCanvas!, { x: event.clientX / width, y: event.clientY / height });
    return layer?.interaction?.toScene?.(seen) ?? seen;
  };

  function pressStart(event: PointerEvent) {
    const interaction = layer?.interaction;
    if (!interaction?.press) {
      if (!canTap()) return;
      const at = interaction?.aims && screenToCanvas ? canvasPoint(event) : null;
      client.send(at && onCanvas(at) ? { type: 'tap', gesture: { from: at, to: at, hold: 0 } } : { type: 'tap' });
      flash();
      return;
    }
    if (event.button !== 0 || !canTap() || !screenToCanvas || performance.now() - lastSent < TAP_INTERVAL_MS) return;
    const at = canvasPoint(event);
    if (interaction.accepts && !interaction.accepts(at)) return;
    // Si quedó uno sin terminar (un soltar que no llegó), el dedo nuevo manda.
    if (pressing) pressCancel(pressing.pointer);
    // Así el soltar llega aunque el dedo salga de la pantalla; si el navegador no lo deja, igual sirve sin eso.
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Sin captura, un dedo que se va del borde termina en pointercancel o pointerup igual.
    }
    pressing = { pointer: event.pointerId, press: { from: at, to: at, since: position() } };
    interaction.press(pressing.press);
  }

  function pressMove(event: PointerEvent) {
    if (pressing?.pointer !== event.pointerId || !screenToCanvas) return;
    pressing.press = { ...pressing.press, to: canvasPoint(event) };
    layer?.interaction?.press?.(pressing.press);
  }

  function pressEnd(event: PointerEvent) {
    if (pressing?.pointer !== event.pointerId) return;
    const { from, to, since } = pressing.press;
    pressing = null;
    // Si mientras se mantenía se pausó o se dejó de ver la escena, o el punto quedó fuera del lienzo, el toque no hace nada.
    if (!canTap() || !onCanvas(from) || !onCanvas(to)) return layer?.interaction?.press?.(null);
    const hold = Math.min(MAX_HOLD, Math.max(0, position() - since));
    layer?.interaction?.press?.({ from, to, since, hold });
    client.send({ type: 'tap', gesture: { from, to, hold } });
    lastSent = performance.now();
    flash();
  }

  function pressCancel(pointer: number) {
    if (pressing?.pointer !== pointer) return;
    pressing = null;
    layer?.interaction?.press?.(null);
  }

  /** Qué sonidos de la escena caen en esta pantalla (ver SoundDirector). */
  let sound: SoundDirector | null = null;

  function applyHomography() {
    homographyFrame = 0;
    if (!renderer || !homography) return;
    appliedAngle = tracker.current.angle;
    const screen = appliedAngle ? rotateScreen(homography, appliedAngle, { width, height }) : homography;
    screenToCanvas = screen;
    renderer.setHomography(screen);
    sound?.setScreen(screen);
  }

  function report(force = false) {
    const local = tracker.current;
    const saved = client.me?.motion ?? { angle: 0, moved: false };
    const turned = Math.abs(Math.atan2(Math.sin(local.angle - saved.angle), Math.cos(local.angle - saved.angle)));
    const differs = local.moved !== saved.moved || turned >= REPORT_STEP;
    const now = performance.now();
    if (!homography || !client.connected || !differs) return;
    const wait = lastReport + REPORT_INTERVAL_MS - now;
    if (!force && wait > 0) {
      reportTimer ??= setTimeout(() => {
        reportTimer = undefined;
        report();
      }, wait);
      return;
    }
    lastReport = now;
    client.send({ type: 'motion', angle: local.angle, moved: local.moved });
    rememberMotion(homographyKey, local);
  }

  function onMotion(state: MotionState) {
    sensorsHeard = true;
    sensorsSilent = false;
    if (!homography) return;
    if (state.angle !== appliedAngle && !homographyFrame) homographyFrame = requestAnimationFrame(applyHomography);
    const flipped = state.moved !== moved;
    moved = state.moved;
    report(flipped);
  }

  function keepGoing() {
    requestMotionPermission();
    tracker.acceptPosition();
    onMotion(tracker.current);
  }

  function enableSensors() {
    requestMotionPermission();
    sensorsSilent = false;
  }

  /** Posición de la reproducción en segundos, según el reloj sincronizado con el servidor. */
  function position(): number {
    const playback = client.room?.playback;
    return playback ? playbackPosition(playback, client.clock.now()) : 0;
  }

  function markReady(key: string) {
    if (client.me?.assetReady !== key) client.send({ type: 'assetReady', key });
  }

  function buildLayer(content: Content, framing: RotatedRect): Layer | null {
    switch (content.kind) {
      case 'testImage':
        markReady(contentKey(content));
        return imageLayer(testImage(), framing);
      case 'video': {
        const player = new SyncedVideo(videoSrc(content.id), {
          onReady: () => markReady(contentKey(content)),
          onBlocked: (value) => (blocked = value),
        });
        // Un error tardío del video anterior no debe pisar el aviso del contenido actual.
        player.element.addEventListener('error', () => video === player && (failed = 'No pude cargar el video.'), {
          once: true,
        });
        video = player;
        return videoLayer(player.element, framing);
      }
      case 'scene': {
        const scene = sceneLayer(content);
        if (!scene) failed = 'No pude armar esta animación: recargá la página o recalibrá.';
        else markReady(contentKey(content));
        return scene;
      }
    }
  }

  onMount(() => {
    const stopMotion = listenMotion((sample) => onMotion(tracker.update(sample)));
    // Si la página se recargó durante la función, nadie tocó la pantalla para dar el permiso (iPhone lo exige). En una
    // compu no hay sensores que esperar, aunque el navegador también tenga el pedido de permiso.
    const touch = matchMedia('(pointer: coarse)').matches;
    const hintTimer = setInterval(refreshHint, HINT_INTERVAL_MS);
    const silentTimer = touch && motionNeedsPermission() ? setTimeout(() => (sensorsSilent = !sensorsHeard), SILENT_SENSORS_MS) : undefined;
    renderer = new WarpedRenderer(canvas);
    renderer.setClock(position, () => {
      const playback = client.room?.playback;
      video?.sync(position(), playback?.playing ?? false);
      // Si el sonido falla, se apaga: nunca puede frenar el dibujo.
      try {
        if (sound) {
          playCues(sound.tick(position()));
          playLoops(sound.loops(position()));
        } else playLoops([]);
      } catch (error) {
        sound = null;
        console.warn('Sonido apagado:', error);
      }
    });
    return () => {
      stopMotion();
      clearInterval(hintTimer);
      clearTimeout(silentTimer);
      clearTimeout(reportTimer);
      cancelAnimationFrame(homographyFrame);
      video?.dispose();
      renderer?.dispose();
      try {
        playLoops([]);
      } catch {
        // Sin audio no hay nada que apagar.
      }
    };
  });

  $effect(() => {
    if (!renderer || !contentJson) return;
    const content = JSON.parse(contentJson) as Content;
    failed = null;
    blocked = false;
    untrack(() => {
      video?.dispose();
      video = null;
      pressing = null;
      layer = buildLayer(content, room.framing ?? { x: 0, y: 0, width: 1, height: 1, rotation: 0 });
      if (content.kind === 'scene' && room.framing) layer?.setFraming?.(room.framing);
      renderer!.setLayer(layer);
      sound = layer?.audio ? new SoundDirector(layer.audio) : null;
      layer?.interaction?.setTaps(JSON.parse(tapsKey));
      layer?.setNames?.(JSON.parse(namesKey));
      refreshHint();
      applyHomography();
    });
  });

  $effect(() => {
    const names = JSON.parse(namesKey);
    untrack(() => layer?.setNames?.(names));
  });

  $effect(() => {
    const taps = JSON.parse(tapsKey);
    untrack(() => {
      layer?.interaction?.setTaps(taps);
      refreshHint();
    });
  });

  $effect(() => {
    if (!renderer || !framingKey) return;
    const framing = JSON.parse(framingKey) as RotatedRect;
    untrack(() => {
      layer?.setFraming?.(framing);
      renderer!.render();
    });
  });

  // Va antes de aplicar la homografía. Una calibración nueva pasa a ser la referencia; si ya había movimiento para esta
  // misma calibración, la página se recargó y se retoma desde ahí.
  $effect(() => {
    void homographyKey;
    untrack(() => {
      const known = rememberedMotion(homographyKey) ?? me.motion;
      if (known) tracker.restore(known.angle, known.moved);
      else tracker.reset();
      moved = tracker.current.moved;
    });
  });

  $effect(() => {
    if (!renderer || !homography) return;
    renderer.resize(width, height, window.devicePixelRatio || 1);
    untrack(applyHomography);
  });

  // Mientras hay lecturas, cada una vuelve a comparar con lo guardado; esto cubre lo que cambia del lado de la sala.
  $effect(() => {
    void savedMotion;
    untrack(() => report());
  });

  $effect(() => {
    if (client.connected) untrack(() => report(true));
  });
</script>

<svelte:document onvisibilitychange={() => document.hidden && pressing && pressCancel(pressing.pointer)} />

<svelte:window
  onpointerup={unlockAudio}
  onclick={unlockAudio}
  onresize={() => {
    width = window.innerWidth;
    height = window.innerHeight;
  }}
/>

<canvas
  bind:this={canvas}
  class="fill"
  class:hidden={!homography}
  onpointerdown={pressStart}
  onpointermove={pressMove}
  onpointerup={pressEnd}
  onpointercancel={(event) => pressCancel(event.pointerId)}
  onlostpointercapture={(event) => pressCancel(event.pointerId)}
></canvas>

{#if !homography}
  <main class="fill center lost">
    <div class="badge" style:background={colorFor(me.number)}>{me.number + 1}</div>
    <h2>No te pude ubicar</h2>
    <p>Subí el brillo, sacá reflejos y pedile a {director?.name ?? 'quien saca la foto'} que recalibre.</p>
  </main>
{:else if moved}
  <div class="fill center moved">
    <h2>Me movieron</h2>
    <p>Pedile a {director?.name ?? 'quien saca la foto'} que recalibre.</p>
    <button class="secondary" onclick={keepGoing}>Seguir igual</button>
  </div>
{:else if failed}
  <div class="toast">{failed}</div>
{:else if blocked}
  <button class="fill center unblock" onclick={() => video?.resume()}>Tocá para empezar</button>
{:else if sensorsSilent}
  <button class="sensors" onclick={enableSensors}>Tocá para que siga los giros</button>
{:else if hint}
  {#key tapFlash}
    <div class="hint" class:off={!hint.enabled} class:flash={flashing} style:--team={hint.color} onanimationend={() => (flashing = false)}>{hint.text}</div>
  {/key}
{/if}

<style>
  canvas {
    width: 100%;
    height: 100%;
    display: block;
    /* Mantener apretado y deslizar es parte de algunas escenas: que el navegador no lo tome como scroll o zoom. */
    touch-action: none;
  }
  .hidden {
    visibility: hidden;
  }
  .lost {
    background: #3a0d14;
  }
  .sensors {
    position: fixed;
    left: 50%;
    bottom: 1rem;
    transform: translateX(-50%);
    font-size: 0.85rem;
    padding: 0.45rem 0.9rem;
  }
  .moved {
    background: rgba(11, 13, 18, 0.78);
  }
  /* Chiquito y en un borde: la imagen compartida es lo importante. No recibe toques: toda la pantalla es el botón. */
  .hint {
    position: fixed;
    left: 50%;
    bottom: 0.6rem;
    transform: translateX(-50%);
    pointer-events: none;
    font-size: 0.8rem;
    font-weight: 700;
    padding: 0.3rem 0.8rem;
    border-radius: 999px;
    color: #0b0d12;
    background: var(--team);
    opacity: 0.85;
    white-space: nowrap;
  }
  .hint.off {
    opacity: 0.35;
  }
  .hint.flash {
    animation: flash 0.4s ease-out;
  }
  @keyframes flash {
    from {
      transform: translateX(-50%) scale(1.35);
    }
  }
  .moved h2 {
    margin: 0;
    color: var(--warn);
  }
  .lost h2 {
    margin: 0;
    color: var(--bad);
  }
  .badge {
    width: 4rem;
    height: 4rem;
    border-radius: 1rem;
    display: grid;
    place-items: center;
    font-size: 2rem;
    font-weight: 900;
    color: #0b0d12;
  }
  .unblock {
    position: fixed;
    inset: 0;
    border-radius: 0;
    background: rgba(0, 0, 0, 0.6);
    font-size: 1.4rem;
  }
  .toast {
    position: fixed;
    left: 50%;
    top: 1rem;
    transform: translateX(-50%);
    background: var(--bad);
    color: #fff;
    padding: 0.5rem 1rem;
    border-radius: 999px;
    font-weight: 600;
  }
</style>
