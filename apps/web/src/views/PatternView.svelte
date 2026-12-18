<script lang="ts">
  import type { CalibrationStatus } from '@vitral/shared/protocol';
  import { drawPattern, patternLayout } from '../calibration/pattern';
  import type { RoomClient } from '../net/roomClient.svelte';

  let { client }: { client: RoomClient } = $props();

  const FRAME_COLORS: Record<CalibrationStatus | 'waiting', string> = {
    waiting: '#c5cad3',
    ok: '#2eb67d',
    partial: '#ffb020',
    doubtful: '#ffb020',
    missing: '#ff4d5e',
  };

  let canvas: HTMLCanvasElement;
  let width = $state(window.innerWidth);
  let height = $state(window.innerHeight);
  const number = $derived(client.me!.number);
  const layout = $derived(patternLayout(number, width, height));
  const frameColor = $derived(FRAME_COLORS[client.me!.scanStatus ?? 'waiting']);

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

<style>
  canvas {
    width: 100%;
    height: 100%;
    display: block;
    background: #fff;
  }
</style>
