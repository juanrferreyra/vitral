<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { toMat3, type RotatedRect } from '@vitral/shared/geometry';
  import { contentKey, playbackPosition, type Content } from '@vitral/shared/protocol';
  import { videoSrc } from '../content/catalog';
  import { colorFor } from '../lib/device';
  import { SyncedVideo } from '../playback/syncedVideo';
  import { imageLayer, videoLayer, type FramedLayer } from '../render/layers';
  import { testImage } from '../render/testImage';
  import { WarpedRenderer, type Layer } from '../render/warpedRenderer';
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
    renderer = new WarpedRenderer(canvas);
    renderer.setClock(position, () => {
      const playback = client.room?.playback;
      video?.sync(position(), playback?.playing ?? false);
    });
    return () => {
      video?.dispose();
      renderer?.dispose();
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
      layer = buildLayer(content, room.framing ?? { x: 0, y: 0, width: 1, height: 1, rotation: 0 });
      renderer!.setLayer(layer);
    });
  });

  $effect(() => {
    if (!renderer || !framingKey) return;
    const framing = JSON.parse(framingKey) as RotatedRect;
    untrack(() => {
      (layer as FramedLayer | null)?.setFraming?.(framing);
      renderer!.render();
    });
  });

  $effect(() => {
    if (!renderer || !homography) return;
    renderer.resize(width, height, window.devicePixelRatio || 1);
    renderer.setHomography(homography);
  });
</script>

<svelte:window
  onresize={() => {
    width = window.innerWidth;
    height = window.innerHeight;
  }}
/>

<canvas bind:this={canvas} class="fill" class:hidden={!homography}></canvas>

{#if !homography}
  <main class="fill center lost">
    <div class="badge" style:background={colorFor(me.number)}>{me.number + 1}</div>
    <h2>No te pude ubicar</h2>
    <p>Subí el brillo, sacá reflejos y pedile a {director?.name ?? 'quien saca la foto'} que recalibre.</p>
  </main>
{:else if failed}
  <div class="toast">{failed}</div>
{:else if blocked}
  <button class="fill center unblock" onclick={() => video?.resume()}>Tocá para empezar</button>
{/if}

<style>
  canvas {
    width: 100%;
    height: 100%;
    display: block;
  }
  .hidden {
    visibility: hidden;
  }
  .lost {
    background: #3a0d14;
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
