<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { invert, project, rotateScreen, screenQuad, toMat3, type Mat3, type RotatedRect, type Vec2 } from '@vitral/shared/geometry';
  import { CANVAS_LIMIT, contentKey, MAX_HOLD, placeable, playbackPosition, TAP_INTERVAL_MS, type Content } from '@vitral/shared/protocol';
  import { SoundDirector } from '../audio/cues';
  import { playCues, playLoops, unlockAudio } from '../audio/synth';
  import { videoSrc } from '../content/catalog';
  import { rememberMotion, rememberedMotion } from '../motion/memory';
  import { listenMotion, motionNeedsPermission, requestMotionPermission } from '../motion/sensors';
  import { MotionTracker, type MotionState } from '../motion/tracker';
  import { SyncedVideo } from '../playback/syncedVideo';
  import { imageLayer, videoLayer } from '../render/layers';
  import { testImage } from '../render/testImage';
  import { WarpedRenderer, type Layer, type Press, type TapHint } from '../render/warpedRenderer';
  import { calibratedScreens, dragPlace, dragView, overviewHomography, startPlace } from '../director/framing';
  import { colorFor } from '../lib/device';
  import { sceneLayer } from '../scenes';
  import type { RoomClient } from '../net/roomClient.svelte';

  /** `onDirect`: en el teléfono de quien dirige, vuelve a los controles. */
  let { client, onDirect }: { client: RoomClient; onDirect?: () => void } = $props();

  let canvas: HTMLCanvasElement;
  let renderer: WarpedRenderer | undefined = $state();
  let width = $state(window.innerWidth);
  let height = $state(window.innerHeight);
  let failed = $state<string | null>(null);
  let blocked = $state(false);

  const me = $derived(client.me!);
  const room = $derived(client.room!);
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
  /**
   * Ubicarse a mano: mientras `placing`, los dedos mueven lo que ve esta pantalla (`draft`) y la escena no recibe
   * toques. Al confirmar se manda a la sala; el borrador se sigue mostrando hasta que vuelve confirmado.
   */
  let placing = $state(false);
  let draft = $state<Mat3 | null>(null);
  /**
   * Dos maneras de elegir el lugar. En el mapa se ve la escena entera con el recuadro de cada pantalla, y los dedos
   * mueven el propio: sirve para comparar tamaños y no pisar a nadie. En la vista propia se ve solo lo que mostraría
   * esta pantalla, y los dedos mueven la escena: sirve para el ajuste fino.
   */
  let mapMode = $state(false);
  let mapView = $state<Mat3 | null>(null);
  const others = $derived(calibratedScreens(room).filter((screen) => screen.owner !== me.number));
  const aspect = $derived(width / height);
  const outlines = $derived.by(() => {
    const view = mapMode ? mapView : draft;
    const back = placing && view ? invert(view) : null;
    if (!back) return null;
    const drawn = (quad: Vec2[]) => {
      const corners = quad.map((corner) => project(back, corner)).map((p) => ({ x: p.x * width, y: p.y * height }));
      return {
        points: corners.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
        x: corners.reduce((sum, p) => sum + p.x, 0) / 4,
        y: corners.reduce((sum, p) => sum + p.y, 0) / 4,
      };
    };
    return {
      others: others.map((screen) => ({ ...drawn(screen.quad), color: colorFor(screen.owner), label: String(screen.owner + 1) })),
      mine: mapMode && draft ? drawn(screenQuad(draft)) : null,
    };
  });
  const fingers = new Map<number, Vec2>();
  const overview = $derived(me.calibration?.status === 'overview');
  /**
   * Una sola pantalla, en la mano de quien la prueba: no hay mesa ni vecinas contra las que haya que quedarse quieta,
   * así que los sensores no giran la imagen ni avisan que la movieron.
   */
  const solo = $derived(client.isDirector && room.devices.every((d) => d.id === me.id || !d.connected));
  // Que la hayan movido no frena nada: el juego sigue y se ofrece acomodarla.
  const hintShown = $derived(!!homography && !placing && !overview && !failed && !blocked && (!sensorsSilent || solo));
  const calibrationKey = $derived(JSON.stringify(me.calibration ?? null));
  /** Cuánto se espera a que la sala confirme el lugar antes de soltar el borrador (ms). */
  const CONFIRM_WAIT_MS = 3000;
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;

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
    if (placing) {
      if (fingers.size < 2) fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      return;
    }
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
    if (placing) return placeMove(event);
    if (pressing?.pointer !== event.pointerId || !screenToCanvas) return;
    pressing.press = { ...pressing.press, to: canvasPoint(event) };
    layer?.interaction?.press?.(pressing.press);
  }

  function pressEnd(event: PointerEvent) {
    fingers.delete(event.pointerId);
    // Al soltar, el mapa se reacomoda para que el recuadro propio siga entrando entero.
    if (placing && mapMode && !fingers.size) fitMap();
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
    fingers.delete(pointer);
    if (placing && mapMode && !fingers.size) fitMap();
    if (pressing?.pointer !== pointer) return;
    pressing = null;
    layer?.interaction?.press?.(null);
  }

  /** Qué sonidos de la escena caen en esta pantalla (ver SoundDirector). */
  let sound: SoundDirector | null = null;

  function applyHomography() {
    homographyFrame = 0;
    if (!renderer || !homography) return;
    appliedAngle = solo ? 0 : tracker.current.angle;
    const screen = (placing && mapMode && mapView) || draft || (appliedAngle ? rotateScreen(homography, appliedAngle, { width, height }) : homography);
    screenToCanvas = screen;
    renderer.setHomography(screen);
    // Con el mapa abierto se sigue oyendo solo lo del lugar propio, no la escena entera.
    sound?.setScreen(placing && mapMode ? (draft ?? screen) : screen);
  }

  function report(force = false) {
    const local = tracker.current;
    const saved = client.me?.motion ?? { angle: 0, moved: false };
    const turned = Math.abs(Math.atan2(Math.sin(local.angle - saved.angle), Math.cos(local.angle - saved.angle)));
    const differs = local.moved !== saved.moved || turned >= REPORT_STEP;
    const now = performance.now();
    if (!homography || !client.connected || !differs || solo) return;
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
    if (!homography || solo) return;
    if (state.angle !== appliedAngle && !homographyFrame) homographyFrame = requestAnimationFrame(applyHomography);
    const flipped = state.moved !== moved;
    moved = state.moved;
    report(flipped);
  }

  const otherQuads = () => others.map((screen) => screen.quad);

  function fitMap() {
    mapView = overviewHomography(draft ? [...otherQuads(), screenQuad(draft)] : otherQuads(), aspect);
    applyHomography();
  }

  function startPlacing() {
    if (!screenToCanvas) return;
    if (pressing) pressCancel(pressing.pointer);
    fingers.clear();
    // Quien todavía mira la escena entera no tiene un lugar del que partir: arranca en el mapa, con un recuadro del tamaño de los demás.
    draft = overview ? startPlace(otherQuads(), aspect) : screenToCanvas;
    mapMode = overview;
    placing = true;
    fitMap();
  }

  function switchMode() {
    mapMode = !mapMode;
    fingers.clear();
    fitMap();
  }

  function justWatch() {
    if (!client.connected) return;
    placing = false;
    draft = null;
    client.send({ type: 'place', status: 'overview', homography: [...overviewHomography(otherQuads(), aspect)] });
    applyHomography();
  }

  function cancelPlacing() {
    placing = false;
    draft = null;
    applyHomography();
  }

  function confirmPlacing() {
    // Sin conexión el lugar no llegaría a la sala: se sigue acomodando hasta que vuelva.
    if (!draft || !client.connected) return;
    placing = false;
    // Quien prefiere seguir mirando la escena entera tiene su botón: lo que se confirma acá siempre es un lugar.
    client.send({ type: 'place', status: 'manual', homography: [...draft] });
    applyHomography();
    // Si la sala no lo confirma (lo rechazó, o era igual al que ya tenía), se vuelve a lo que ella dice.
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => {
      if (placing) return;
      draft = null;
      applyHomography();
    }, CONFIRM_WAIT_MS);
  }

  /** Un borrador solo vale si la sala lo aceptaría: ni dado vuelta, ni microscópico, ni del tamaño de un planeta. */
  function tryDraft(next: Mat3) {
    if (!placeable(next, 'manual')) return;
    draft = next;
    applyHomography();
  }

  const moveDraft = (prevA: Vec2, prevB: Vec2, curA: Vec2, curB: Vec2) =>
    mapMode && mapView ? dragPlace(draft!, mapView, { width, height }, prevA, prevB, curA, curB) : dragView(draft!, { width, height }, prevA, prevB, curA, curB);

  /** Los dedos de ahora contra los de recién: uno corre la vista, dos además la agrandan y giran. */
  function placeMove(event: PointerEvent) {
    const before = fingers.get(event.pointerId);
    if (!before || !draft) return;
    // Un mouse que soltó el botón fuera de la ventana no avisa: sin botón apretado, ya no arrastra.
    if (event.pointerType === 'mouse' && event.buttons === 0) return pressCancel(event.pointerId);
    const now = { x: event.clientX, y: event.clientY };
    const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1] ?? before;
    const otherNow = other === before ? now : other;
    fingers.set(event.pointerId, now);
    tryDraft(moveDraft(before, other, now, otherNow));
  }

  function placeWheel(event: WheelEvent) {
    if (!placing || !draft) return;
    event.preventDefault();
    const at = { x: event.clientX, y: event.clientY };
    // En la vista propia la rueda acerca la escena; en el mapa, agranda el recuadro.
    const factor = Math.exp(-event.deltaY * 0.0015);
    tryDraft(moveDraft(at, { x: at.x + 1, y: at.y }, at, { x: at.x + factor, y: at.y }));
    if (mapMode) fitMap();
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
      clearTimeout(confirmTimer);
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
      // Lo nuevo entra de a poco: al rearmar el juego para sumar a alguien, no se siente como un corte.
      canvas.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 600, easing: 'ease-out' });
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
  // Cualquier novedad de la sala sobre este lugar (aunque solo cambie de "mirando todo" a "ubicada") suelta el borrador.
  $effect(() => {
    void calibrationKey;
    untrack(() => {
      if (placing) return;
      draft = null;
      applyHomography();
    });
  });

  // Si la pantalla cambia de tamaño o se da vuelta, el borrador quedó con otra proporción: se empieza de nuevo.
  $effect(() => {
    void width;
    void height;
    untrack(() => placing && cancelPlacing());
  });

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

  // Quien entra con la función andando, o quien dirige al sumarse, no espera a nadie: ve la escena entera hasta elegir lugar.
  $effect(() => {
    if (homography || !client.connected || room.phase !== 'showing') return;
    // A quien está solo le da su lugar la vista de la sala: no tiene "todo" que mirar.
    if (solo) return;
    const fit = overviewHomography(untrack(otherQuads), width / height);
    client.send({ type: 'place', status: 'overview', homography: [...fit] });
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
  onwheel={placeWheel}
></canvas>

{#if !homography}
  <main class="fill center"><p class="muted">Entrando a la función…</p></main>
{:else if placing}
  {#if outlines}
    <svg class="outlines" viewBox="0 0 {width} {height}" aria-hidden="true">
      {#each outlines.others as other (other.label)}
        <polygon points={other.points} style:stroke={other.color} style:fill={other.color} />
        <text x={other.x} y={other.y} style:fill={other.color}>{other.label}</text>
      {/each}
      {#if outlines.mine}
        <polygon class="mine" points={outlines.mine.points} />
        <text class="mine" x={outlines.mine.x} y={outlines.mine.y}>Vos</text>
      {/if}
    </svg>
  {/if}
  <div class="placing">
    <p>
      {#if mapMode}
        Mové y pellizcá tu recuadro hasta donde está tu pantalla entre las demás.
      {:else}
        Arrastrá y pellizcá hasta que lo que ves coincida con tu lugar. Los recuadros son las otras pantallas.
      {/if}
    </p>
    <div class="row">
      <button onclick={confirmPlacing}>✓ Listo</button>
      <button class="secondary" onclick={switchMode}>{mapMode ? '👁 Mi vista' : '🗺 Mapa'}</button>
      <button class="secondary" onclick={justWatch}>Solo mirar</button>
      <button class="secondary" onclick={cancelPlacing}>Cancelar</button>
    </div>
  </div>
{:else if failed}
  <div class="toast">{failed}</div>
{:else if blocked}
  <button class="fill center unblock" onclick={() => video?.resume()}>Tocá para empezar</button>
{:else if sensorsSilent && !solo}
  <button class="sensors" onclick={enableSensors}>Tocá para que siga los giros</button>
{:else if hint && !overview}
  {#key tapFlash}
    <div class="hint" class:off={!hint.enabled} class:flash={flashing} style:--team={hint.color} onanimationend={() => (flashing = false)}>{hint.text}</div>
  {/key}
{/if}

{#if homography && !placing}
  <div class="corner">
    <button class="round" onclick={startPlacing} aria-label="Elegir mi lugar">⤢</button>
    {#if onDirect}<button class="round" onclick={onDirect} aria-label="Volver a dirigir">🎬</button>{/if}
  </div>
  {#if overview}
    <button class="notice" onclick={startPlacing}>Estás viendo todo. Tocá para elegir tu lugar</button>
  {:else if moved && !solo}
    <div class="notice">
      Me movieron
      <button class="link" onclick={startPlacing}>Acomodar</button>
      <button class="link" onclick={keepGoing}>Seguir igual</button>
    </div>
  {/if}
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
  .corner {
    position: fixed;
    top: max(0.5rem, env(safe-area-inset-top));
    right: 0.5rem;
    display: flex;
    gap: 0.4rem;
  }
  .round {
    width: 2.2rem;
    height: 2.2rem;
    padding: 0;
    border-radius: 50%;
    font-size: 1rem;
    background: rgba(11, 13, 18, 0.45);
    color: #fff;
    opacity: 0.6;
  }
  .notice {
    position: fixed;
    left: 50%;
    top: max(0.6rem, env(safe-area-inset-top));
    transform: translateX(-50%);
    display: flex;
    gap: 0.6rem;
    align-items: center;
    font-size: 0.8rem;
    font-weight: 600;
    padding: 0.35rem 0.8rem;
    border-radius: 999px;
    color: #fff;
    background: rgba(11, 13, 18, 0.7);
    white-space: nowrap;
  }
  .link {
    padding: 0;
    background: none;
    color: var(--warn);
    font: inherit;
    text-decoration: underline;
  }
  .outlines {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .outlines polygon {
    fill-opacity: 0.12;
    stroke-width: 2.5;
    stroke-linejoin: round;
  }
  .outlines text {
    font-size: 1.1rem;
    font-weight: 800;
    text-anchor: middle;
    dominant-baseline: central;
    paint-order: stroke;
    stroke: rgba(11, 13, 18, 0.8);
    stroke-width: 3px;
  }
  .outlines polygon.mine {
    fill: #fff;
    fill-opacity: 0.22;
    stroke: #fff;
    stroke-width: 4;
    stroke-dasharray: 10 6;
  }
  .outlines text.mine {
    fill: #fff;
  }
  .placing {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 0.7rem 0.7rem max(0.7rem, env(safe-area-inset-bottom));
    display: grid;
    gap: 0.5rem;
    justify-items: center;
    text-align: center;
    background: rgba(11, 13, 18, 0.78);
  }
  .placing p {
    margin: 0;
    font-size: 0.9rem;
  }
  .placing .row {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
  }
  .placing button {
    padding: 0.5rem 0.8rem;
    font-size: 0.85rem;
  }
  .sensors {
    position: fixed;
    left: 50%;
    bottom: max(1rem, env(safe-area-inset-bottom));
    transform: translateX(-50%);
    font-size: 0.85rem;
    padding: 0.45rem 0.9rem;
  }
  /* Chiquito y en un borde: la imagen compartida es lo importante. No recibe toques: toda la pantalla es el botón. */
  .hint {
    position: fixed;
    left: 50%;
    bottom: max(0.6rem, env(safe-area-inset-bottom));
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
    top: max(1rem, env(safe-area-inset-top));
    transform: translateX(-50%);
    background: var(--bad);
    color: #fff;
    padding: 0.5rem 1rem;
    border-radius: 999px;
    font-weight: 600;
  }
</style>
