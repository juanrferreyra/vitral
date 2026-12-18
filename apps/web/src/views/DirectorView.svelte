<script lang="ts">
  import { onMount } from 'svelte';
  import { boundingRect, coverRect, screenQuad, toMat3 } from '@vitral/shared/geometry';
  import type { CalibrationStatus, DeviceCalibration } from '@vitral/shared/protocol';
  import type { DetectRequest, DetectResponse } from '../calibration/detector.worker';
  import DetectorWorker from '../calibration/detector.worker?worker';
  import { MarkerAccumulator, solveCalibration, type DeviceSolution } from '../calibration/solve';
  import { colorFor } from '../lib/device';
  import { TEST_IMAGE_ASPECT } from '../render/testImage';
  import type { RoomClient } from '../net/roomClient.svelte';

  let { client }: { client: RoomClient } = $props();

  const DETECT_MAX_WIDTH = 1600;
  const SCAN_STATUS_INTERVAL_MS = 500;
  const STATUS_LABEL: Record<CalibrationStatus, string> = {
    ok: 'OK',
    partial: 'Parcial',
    doubtful: 'Dudosa',
    missing: 'No la veo',
  };

  let video: HTMLVideoElement;
  let overlay: HTMLCanvasElement;
  let cameraError = $state<string | null>(null);
  let detectError = $state<string | null>(null);
  let solutions = $state<DeviceSolution[]>([]);
  let detectMs = $state(0);
  let photo = $state({ width: 0, height: 0 });
  let showOutlines = $state(true);

  const room = $derived(client.room!);
  const calibrating = $derived(room.phase === 'calibrating');
  const screens = $derived(room.devices.filter((d) => d.id !== client.you && d.connected));
  const targets = $derived(
    screens.filter((d) => d.markers?.length).map((d) => ({ deviceId: d.id, markers: d.markers! })),
  );
  const located = $derived(solutions.filter((s) => s.homography));

  const accumulator = new MarkerAccumulator();
  let lastStatusSent = '';
  let lastStatusAt = 0;

  function statusOf(deviceId: string): CalibrationStatus | 'waiting' {
    if (calibrating) return solutions.find((s) => s.deviceId === deviceId)?.status ?? 'waiting';
    return room.devices.find((d) => d.id === deviceId)?.calibration?.status ?? 'missing';
  }

  function publishScanStatus() {
    const statuses = Object.fromEntries(solutions.map((s) => [s.deviceId, s.status]));
    const serialized = JSON.stringify(statuses);
    const now = performance.now();
    if (serialized === lastStatusSent || now - lastStatusAt < SCAN_STATUS_INTERVAL_MS) return;
    lastStatusSent = serialized;
    lastStatusAt = now;
    client.send({ type: 'scanStatus', statuses });
  }

  function drawOverlay() {
    const rect = overlay.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    overlay.width = Math.round(rect.width * dpr);
    overlay.height = Math.round(rect.height * dpr);
    const ctx = overlay.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    // Si el director recargó en plena muestra, el detector no corre: se usa el tamaño del video o el de la calibración.
    const frame = photo.width
      ? photo
      : video?.videoWidth
        ? { width: video.videoWidth, height: video.videoHeight }
        : (room.photo ?? photo);
    if (!showOutlines || !frame.width) return;

    // El video se muestra con object-fit: contain.
    const scale = Math.min(rect.width / frame.width, rect.height / frame.height);
    const offsetX = (rect.width - frame.width * scale) / 2;
    const offsetY = (rect.height - frame.height * scale) / 2;

    const shown = calibrating
      ? solutions
      : room.devices
          .filter((d) => d.calibration?.homography && room.photo)
          .map((d) => ({
            deviceId: d.id,
            quad: screenQuad(toMat3(d.calibration!.homography!)).map((p) => ({ x: p.x * room.photo!.width, y: p.y * room.photo!.width })),
          }));

    for (const solution of shown) {
      if (!solution.quad) continue;
      const device = room.devices.find((d) => d.id === solution.deviceId);
      ctx.beginPath();
      solution.quad.forEach((p, i) => {
        const x = offsetX + p.x * scale;
        const y = offsetY + p.y * scale;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.lineWidth = 3;
      ctx.strokeStyle = device ? colorFor(device.number) : '#fff';
      ctx.stroke();
      if (device) {
        const cx = offsetX + (solution.quad.reduce((s, p) => s + p.x, 0) / 4) * scale;
        const cy = offsetY + (solution.quad.reduce((s, p) => s + p.y, 0) / 4) * scale;
        ctx.font = '700 22px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#000';
        ctx.strokeText(String(device.number + 1), cx, cy);
        ctx.fillStyle = '#fff';
        ctx.fillText(String(device.number + 1), cx, cy);
      }
    }
  }

  function confirm() {
    const quads = located.flatMap((s) => screenQuad(s.homography!));
    if (quads.length === 0) return;
    const devices: Record<string, DeviceCalibration> = Object.fromEntries(
      solutions.map((s) => [
        s.deviceId,
        { status: s.status, markers: s.markers, homography: s.homography ? [...s.homography] : undefined, error: s.error },
      ]),
    );
    client.send({
      type: 'calibration',
      photo: { ...photo },
      devices,
      framing: coverRect(boundingRect(quads), TEST_IMAGE_ASPECT),
      content: { kind: 'testImage' },
    });
  }

  function recalibrate() {
    accumulator.clear();
    solutions = [];
    client.send({ type: 'recalibrate' });
  }

  onMount(() => {
    let stream: MediaStream | undefined;
    let stopped = false;
    let busy = false;
    const worker = new DetectorWorker();

    worker.onerror = () => {
      busy = false;
      detectError = 'Falló el detector de marcadores.';
    };

    worker.onmessage = (event: MessageEvent<DetectResponse>) => {
      busy = false;
      const { markers, width, height, ms, error } = event.data;
      detectError = error ? `Falló la detección: ${error}` : null;
      if (width !== photo.width || height !== photo.height) {
        accumulator.clear();
        photo = { width, height };
      }
      detectMs = ms;
      const now = performance.now();
      accumulator.add(markers, now);
      if (calibrating) {
        solutions = solveCalibration(targets, accumulator.snapshot(now), photo);
        publishScanStatus();
      }
      drawOverlay();
    };

    async function tick() {
      if (stopped) return;
      if (!busy && calibrating && video.readyState >= 2 && video.videoWidth > 0) {
        busy = true;
        try {
          const frame = await createImageBitmap(video);
          worker.postMessage({ frame, maxWidth: DETECT_MAX_WIDTH } satisfies DetectRequest, [frame]);
        } catch {
          busy = false;
        }
      }
      requestAnimationFrame(tick);
    }

    async function startCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        video.srcObject = stream;
        await video.play();
        drawOverlay();
        requestAnimationFrame(tick);
      } catch {
        cameraError = 'No pude abrir la cámara. Revisá los permisos del navegador (y que la página sea HTTPS).';
      }
    }

    if (navigator.mediaDevices) void startCamera();
    else cameraError = 'Este navegador no da acceso a la cámara (¿la página es HTTPS?).';

    const onResize = () => drawOverlay();
    window.addEventListener('resize', onResize);

    return () => {
      stopped = true;
      worker.terminate();
      stream?.getTracks().forEach((t) => t.stop());
      window.removeEventListener('resize', onResize);
    };
  });

  $effect(() => {
    void room;
    void showOutlines;
    if (overlay) drawOverlay();
  });
</script>

<main class="fill director">
  <div class="viewport">
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={video} playsinline muted></video>
    <canvas bind:this={overlay}></canvas>
    {#if cameraError}<div class="center fill camera-error">{cameraError}</div>{/if}
  </div>

  <section class="panel">
    {#if calibrating}
      <p class="hint">
        Pará donde vas a mirar y encuadrá todas las pantallas. Mantené el celu quieto.
        <span class="muted">{located.length}/{screens.length} ubicadas · {Math.round(detectMs)} ms</span>
      </p>
      {#if detectError}<p class="hint error">{detectError}</p>{/if}
    {:else}
      <p class="hint">Desde acá se ve completo. <span class="muted">No muevas el celu ni las pantallas.</span></p>
    {/if}

    <ul class="chips">
      {#each screens as device (device.id)}
        {@const status = statusOf(device.id)}
        <li class={status}>
          <span class="dot" style:background={colorFor(device.number)}>{device.number + 1}</span>
          {status === 'waiting' ? (device.markers ? 'Buscando…' : 'Sin patrón') : STATUS_LABEL[status]}
        </li>
      {/each}
    </ul>

    <div class="actions">
      {#if calibrating}
        <button onclick={confirm} disabled={located.length === 0}>
          {located.length === screens.length ? '¡Listo! Mostrar' : `Mostrar igual (${located.length}/${screens.length})`}
        </button>
      {:else}
        <button onclick={recalibrate}>Recalibrar</button>
        <button class="secondary" onclick={() => (showOutlines = !showOutlines)}>
          {showOutlines ? 'Ocultar contornos' : 'Ver contornos'}
        </button>
      {/if}
      <button class="secondary" onclick={() => client.send({ type: 'releaseDirector' })}>Salir</button>
    </div>
  </section>
</main>

<style>
  .director {
    display: flex;
    flex-direction: column;
    background: #000;
  }
  .viewport {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  video,
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .camera-error {
    position: absolute;
    color: var(--bad);
  }
  .panel {
    background: var(--panel);
    padding: 0.8rem 1rem max(0.8rem, env(safe-area-inset-bottom));
    display: grid;
    gap: 0.6rem;
  }
  .hint {
    margin: 0;
    font-size: 0.95rem;
  }
  .error {
    color: var(--bad);
  }
  .hint .muted {
    display: block;
    font-size: 0.8rem;
  }
  .chips {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .chips li {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.2rem 0.7rem 0.2rem 0.2rem;
    border-radius: 999px;
    background: #252b38;
    font-size: 0.85rem;
  }
  .chips li.ok {
    background: color-mix(in srgb, var(--ok) 35%, #252b38);
  }
  .chips li.partial,
  .chips li.doubtful {
    background: color-mix(in srgb, var(--warn) 35%, #252b38);
  }
  .chips li.missing {
    background: color-mix(in srgb, var(--bad) 35%, #252b38);
  }
  .dot {
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-size: 0.75rem;
    font-weight: 800;
    color: #0b0d12;
  }
  .actions {
    display: flex;
    gap: 0.5rem;
  }
  .actions button:first-child {
    flex: 1;
  }
</style>
