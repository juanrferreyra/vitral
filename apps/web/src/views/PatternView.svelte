<script lang="ts">
  import type { CalibrationStatus } from '@vitral/shared/protocol';
  import { drawPattern, patternLayout } from '../calibration/pattern';
  import { fullscreenSupported, prepareScreen, screenState } from '../lib/screen.svelte';
  import { forgetMotion } from '../motion/memory';
  import type { RoomClient } from '../net/roomClient.svelte';

  let { client }: { client: RoomClient } = $props();

  forgetMotion();

  const FRAME_COLORS: Record<CalibrationStatus | 'waiting', string> = {
    waiting: '#c5cad3',
    ok: '#2eb67d',
    partial: '#ffb020',
    doubtful: '#ffb020',
    missing: '#ff4d5e',
    manual: '#ff4d5e',
    overview: '#ff4d5e',
  };

  let canvas: HTMLCanvasElement;
  let width = $state(window.innerWidth);
  let height = $state(window.innerHeight);
  const number = $derived(client.me!.number);
  const layout = $derived(patternLayout(number, width, height));
  const frameColor = $derived(FRAME_COLORS[client.me!.scanStatus ?? 'waiting']);

  /**
   * Tras recargar la página o volver de otra app el navegador sale de pantalla completa, y solo se puede volver con un
   * toque. Se pide una vez: si el navegador no la concede, no se insiste tapando el patrón. Solo en pantallas táctiles:
   * en una compu con dos ventanas como pantallas, la pantalla completa taparía la otra ventana.
   */
  const touchScreen = window.matchMedia('(pointer: coarse)').matches;
  let fullscreenAsked = $state(false);
  const askFullscreen = $derived(touchScreen && fullscreenSupported && !screenState.fullscreen && !fullscreenAsked);

  $effect(() => {
    if (screenState.fullscreen) fullscreenAsked = false;
  });

  function enterFullscreen() {
    fullscreenAsked = true;
    void prepareScreen();
  }

  $effect(() => {
    client.sendPattern(layout);
  });

  $effect(() => {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    drawPattern(ctx, layout, width, height, frameColor);
  });
</script>

<svelte:window
  onresize={() => {
    width = window.innerWidth;
    height = window.innerHeight;
  }}
/>

<canvas bind:this={canvas} class="fill"></canvas>

{#if askFullscreen}
  <button class="fill center fullscreen" onclick={enterFullscreen}>Tocá para pantalla completa</button>
{/if}

<style>
  canvas {
    width: 100%;
    height: 100%;
    display: block;
    background: #fff;
  }
  .fullscreen {
    border-radius: 0;
    background: rgba(11, 13, 18, 0.85);
    font-size: 1.4rem;
  }
</style>
