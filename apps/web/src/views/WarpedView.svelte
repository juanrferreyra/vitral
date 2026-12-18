<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { toMat3 } from '@vitral/shared/geometry';
  import { colorFor } from '../lib/device';
  import { testImage } from '../render/testImage';
  import { WarpedRenderer } from '../render/warpedRenderer';
  import type { RoomClient } from '../net/roomClient.svelte';

  let { client }: { client: RoomClient } = $props();

  let canvas: HTMLCanvasElement;
  let renderer: WarpedRenderer | undefined = $state();
  let width = $state(window.innerWidth);
  let height = $state(window.innerHeight);

  const me = $derived(client.me!);
  const director = $derived(client.room!.devices.find((d) => d.id === client.room!.directorId));
  // Cada mensaje de la sala trae objetos nuevos: con claves de texto, los efectos solo corren si cambian los valores.
  const homographyKey = $derived(me.calibration?.homography ? JSON.stringify(me.calibration.homography) : '');
  const framingKey = $derived(client.room!.framing ? JSON.stringify(client.room!.framing) : '');
  const homography = $derived(homographyKey ? toMat3(JSON.parse(homographyKey) as number[]) : undefined);

  onMount(() => {
    renderer = new WarpedRenderer(canvas);
    return () => renderer?.dispose();
  });

  $effect(() => {
    if (!renderer || !framingKey) return;
    renderer.setImage(testImage(), JSON.parse(framingKey));
    // La homografía no es dependencia de este efecto: tiene el suyo, y re-subir la imagen por ella sería en vano.
    untrack(() => homography && renderer!.setHomography(homography) && renderer!.render());
  });

  $effect(() => {
    if (!renderer || !homography || !framingKey) return;
    renderer.resize(width, height, window.devicePixelRatio || 1);
    if (renderer.setHomography(homography)) renderer.render();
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
</style>
