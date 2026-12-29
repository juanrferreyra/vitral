<script lang="ts">
  import type { RotatedRect } from '@vitral/shared/geometry';
  import { contentKey, type Content } from '@vitral/shared/protocol';
  import { SCENES, VIDEOS, findScene, findVideo } from '../content/catalog';
  import { calibratedQuads, calibratedScreens, sceneContent, staleScene, startFraming } from '../director/framing';
  import { TEST_IMAGE_ASPECT } from '../render/testImage';
  import type { RoomClient } from '../net/roomClient.svelte';

  let {
    client,
    editing = $bindable(false),
    arranging = $bindable(false),
    showOutlines = $bindable(true),
    onRecalibrate,
    onFraming,
    onJoin,
  }: {
    client: RoomClient;
    editing?: boolean;
    /** Quien dirige está corriendo de lugar las pantallas de los demás sobre la foto. */
    arranging?: boolean;
    showOutlines?: boolean;
    onRecalibrate: () => void;
    /** El encuadre pasa por el editor del director, que mantiene su copia local en sintonía. */
    onFraming: (framing: RotatedRect) => void;
    /** Quien dirige pasa a mostrar la escena en su propio teléfono. */
    onJoin: () => void;
  } = $props();

  const room = $derived(client.room!);
  const content = $derived(room.content);
  const selected = $derived(
    content?.kind === 'video' ? `video:${content.id}` : content?.kind === 'scene' ? `scene:${content.id}` : 'testImage',
  );
  const playable = $derived(content?.kind === 'video' || content?.kind === 'scene');
  const framable = $derived(content?.kind === 'testImage' || content?.kind === 'video' || (content?.kind === 'scene' && !!findScene(content.id)?.framable));
  const playing = $derived(room.playback?.playing ?? false);
  const screens = $derived(room.devices.filter((d) => d.id !== client.you && d.connected && d.calibration?.homography));
  const loaded = $derived(content ? screens.filter((d) => d.assetReady === contentKey(content)).length : 0);

  const stale = $derived(staleScene(content, room));

  /** Vuelve a armar la escena con las pantallas como están ahora, sin frenar la función: arranca sola desde el principio. */
  function rebuild() {
    if (content?.kind !== 'scene') return;
    const screens = calibratedScreens(room);
    const quads = screens.map((screen) => screen.quad);
    const next = sceneContent(content.id, quads, content.seed, screens.map((screen) => screen.owner));
    editing = false;
    // En las escenas que se encuadran, el encuadre que eligió quien dirige se conserva.
    const framing = framable && room.framing ? room.framing : startFraming(next, quads, aspectOf(next));
    client.send({ type: 'setContent', content: next, framing, resume: true });
  }

  function aspectOf(next: Content): number {
    return next.kind === 'video' ? (findVideo(next.id)?.aspect ?? 16 / 9) : TEST_IMAGE_ASPECT;
  }

  function choose(value: string) {
    const screens = calibratedScreens(room);
    const quads = screens.map((screen) => screen.quad);
    if (quads.length === 0) return;
    const [kind, id] = value.split(':') as [string, string | undefined];
    const next: Content =
      kind === 'video'
        ? { kind: 'video', id: id! }
        : kind === 'scene'
          ? sceneContent(id!, quads, Math.floor(Math.random() * 2 ** 31), screens.map((screen) => screen.owner))
          : { kind: 'testImage' };
    editing = false;
    client.send({ type: 'setContent', content: next, framing: startFraming(next, quads, aspectOf(next)) });
  }
</script>

<div class="row">
  <select value={selected} onchange={(e) => choose(e.currentTarget.value)} aria-label="Contenido">
    <optgroup label="Imagen">
      <option value="testImage">Imagen de prueba</option>
    </optgroup>
    <optgroup label="Animaciones">
      {#each SCENES as scene (scene.id)}
        <option value={`scene:${scene.id}`}>{scene.title}</option>
      {/each}
    </optgroup>
    <optgroup label="Videos">
      {#each VIDEOS as video (video.id)}
        <option value={`video:${video.id}`}>{video.title}</option>
      {/each}
    </optgroup>
  </select>
  {#if playable}
    <button class="play" onclick={() => client.send({ type: playing ? 'pause' : 'play' })}>
      {playing ? '⏸ Pausa' : '▶ Play'}
    </button>
  {/if}
</div>

<p class="status muted">
  Cargado en {loaded}/{screens.length} pantallas
  {#if client.clockError !== null}· reloj ±{client.clockError} ms{/if}
</p>

{#if stale.outside || stale.moved}
  <button class="include" onclick={rebuild}>
    {stale.outside ? `Incluir ${stale.outside === 1 ? 'a la pantalla nueva' : `a las ${stale.outside} pantallas nuevas`} en el juego` : 'Rearmar el juego con los lugares nuevos'}
  </button>
{/if}

<div class="row wrap">
  <button class="secondary small" onclick={onJoin}>📱 Sumar mi pantalla</button>
  {#if framable}
    <button
      class="secondary small"
      class:active={editing}
      onclick={() => {
        editing = !editing;
        arranging = false;
      }}
    >
      {editing ? '✓ Listo' : '✋ Encuadre'}
    </button>
  {/if}
  <button
    class="secondary small"
    class:active={arranging}
    aria-pressed={arranging}
    onclick={() => {
      arranging = !arranging;
      editing = false;
    }}
  >
    {arranging ? '✓ Listo' : '↔ Acomodar pantallas'}
  </button>
  {#if editing && content}
    <button
      class="secondary small"
      onclick={() => onFraming(startFraming(content, (content.kind === 'scene' && content.screens) || calibratedQuads(room), aspectOf(content)))}
    >
      Centrar
    </button>
  {/if}
  <button class="secondary small" onclick={() => (showOutlines = !showOutlines)}>
    {showOutlines ? 'Ocultar contornos' : 'Ver contornos'}
  </button>
  <button class="secondary small" onclick={onRecalibrate}>Recalibrar todo</button>
  <button class="secondary small" onclick={() => client.send({ type: 'releaseDirector' })}>Salir</button>
</div>

<style>
  .row {
    display: flex;
    gap: 0.5rem;
  }
  .wrap {
    flex-wrap: wrap;
  }
  select {
    flex: 1;
    font: inherit;
    border-radius: 14px;
    border: 1px solid #2a3140;
    background: #252b38;
    color: var(--text);
    padding: 0.7rem 0.8rem;
  }
  .play {
    min-width: 7rem;
  }
  .status {
    margin: 0;
    font-size: 0.8rem;
  }
  .small {
    padding: 0.45rem 0.8rem;
    font-size: 0.85rem;
  }
  .active {
    background: var(--accent);
  }
  .include {
    padding: 0.55rem 0.8rem;
    font-size: 0.9rem;
  }
</style>
