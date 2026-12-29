<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { rotatedCorners, screenQuad, splinePolyline, type Mat3, type RotatedRect, type Vec2 } from '@vitral/shared/geometry';
  import { placeable, screenHomography, type CalibrationStatus, type DeviceCalibration, type DeviceState } from '@vitral/shared/protocol';
  import type { DetectRequest, DetectResponse } from '../calibration/detector.worker';
  import DetectorWorker from '../calibration/detector.worker?worker';
  import { MarkerAccumulator, solveCalibration, type DeviceSolution } from '../calibration/solve';
  import { coverScreens, movePlace, photoless, pinch, rotateAround, screenAt, startPlace, zoomAround } from '../director/framing';
  import { findScene, findVideo } from '../content/catalog';
  import { cameraFor, zoomed, zoomFor } from '../scenes/blackhole/well';
  import { colorFor } from '../lib/device';
  import { TEST_IMAGE_ASPECT, testImage } from '../render/testImage';
  import type { RoomClient } from '../net/roomClient.svelte';
  import ShowControls from './ShowControls.svelte';

  let { client, onJoin }: { client: RoomClient; onJoin: () => void } = $props();

  const DETECT_MAX_WIDTH = 1600;
  const SCAN_STATUS_INTERVAL_MS = 500;
  const STATUS_LABEL: Record<CalibrationStatus, string> = {
    ok: 'OK',
    partial: 'Parcial',
    doubtful: 'Dudosa',
    missing: 'No la veo',
    manual: 'A mano',
    overview: 'Viendo todo',
  };

  let video: HTMLVideoElement;
  let overlay: HTMLCanvasElement;
  let cameraError = $state<string | null>(null);
  let detectError = $state<string | null>(null);
  let solutions = $state<DeviceSolution[]>([]);
  let detectMs = $state(0);
  let photo = $state({ width: 0, height: 0 });
  let showOutlines = $state(true);
  let editing = $state(false);
  /** Encuadre mientras el director lo arrastra, antes de que vuelva confirmado por el servidor. */
  let localFraming = $state<RotatedRect | null>(null);
  /**
   * Acomodar a mano la pantalla de otro, sobre la foto: se elige una (`picked`) y los dedos mueven su contorno.
   * `placeDraft` es el lugar mientras se arrastra; al soltar se manda a la sala y se muestra hasta que vuelve confirmado.
   */
  let arranging = $state(false);
  let picked = $state<string | null>(null);
  let placeDraft = $state<Mat3 | null>(null);

  const room = $derived(client.room!);
  const calibrating = $derived(room.phase === 'calibrating');
  /** Sin foto no hay nada que mirar por la cámara: no se abre (ni se pide el permiso) hasta que haga falta calibrar. */
  const noPhoto = $derived(photoless(room));
  let openCamera: (() => void) | undefined;
  const screens = $derived(room.devices.filter((d) => d.id !== client.you && d.connected));
  const targets = $derived(
    screens.filter((d) => d.markers?.length).map((d) => ({ deviceId: d.id, markers: d.markers! })),
  );
  const located = $derived(solutions.filter((s) => s.homography));

  const accumulator = new MarkerAccumulator();
  let lastStatusSent = '';
  let lastStatusAt = 0;

  /** Lo que informan los sensores de cada pantalla después de calibrar: si quedó movida o cuánto la giraron. */
  function motionLabel(device: DeviceState, status: CalibrationStatus | 'waiting'): string | null {
    if (status === 'waiting' || !device.motion) return null;
    if (device.motion.moved) return 'Movida';
    const degrees = Math.round((device.motion.angle * 180) / Math.PI);
    return degrees ? `${STATUS_LABEL[status]} · girada ${degrees}°` : null;
  }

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

  /** Cómo se ve la foto dentro del overlay (el video usa object-fit: contain). */
  function viewMapping() {
    const rect = overlay.getBoundingClientRect();
    // Si el director recargó en plena muestra, el detector no corre: se usa el tamaño del video o el de la calibración.
    const frame = photo.width
      ? photo
      : video?.videoWidth
        ? { width: video.videoWidth, height: video.videoHeight }
        : (room.photo ?? photo);
    const scale = frame.width ? Math.min(rect.width / frame.width, rect.height / frame.height) : 1;
    return {
      rect,
      frame,
      scale,
      offsetX: (rect.width - frame.width * scale) / 2,
      offsetY: (rect.height - frame.height * scale) / 2,
      // El lienzo son coordenadas de la foto de calibración divididas por su ancho.
      canvasWidth: room.photo?.width ?? frame.width,
    };
  }

  function canvasToView(p: Vec2, m = viewMapping()): Vec2 {
    return { x: m.offsetX + p.x * m.canvasWidth * m.scale, y: m.offsetY + p.y * m.canvasWidth * m.scale };
  }

  function viewToCanvas(event: { clientX: number; clientY: number }, m = viewMapping()): Vec2 {
    return {
      x: (event.clientX - m.rect.left - m.offsetX) / m.scale / m.canvasWidth,
      y: (event.clientY - m.rect.top - m.offsetY) / m.scale / m.canvasWidth,
    };
  }

  const framing = $derived(localFraming ?? room.framing ?? null);

  function drawContentPreview(ctx: CanvasRenderingContext2D, m: ReturnType<typeof viewMapping>, dpr: number) {
    const content = room.content;
    if (!content) return;
    if (content.kind === 'scene') {
      if (editing && framing && content.screens?.length) return drawSceneFraming(ctx, m, content.screens, framing);
      if (!showOutlines) return;
      const zoom = framing && content.screens?.length && findScene(content.id)?.framable ? zoomFor(content.screens, framing) : null;
      const line = splinePolyline(content.path.points, content.path.closed).map((p) => canvasToView(zoom ? zoomed(zoom, p) : p, m));
      ctx.setLineDash([8, 8]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.beginPath();
      line.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    if (!editing || !framing) return;
    const [topLeft, topRight, bottomRight, bottomLeft] = rotatedCorners(framing).map((p) => canvasToView(p, m));
    if (content.kind === 'testImage') {
      const image = testImage();
      // Transformación afín que lleva la imagen a su rectángulo (rotado) en la vista.
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.setTransform(
        (dpr * (topRight!.x - topLeft!.x)) / image.width,
        (dpr * (topRight!.y - topLeft!.y)) / image.width,
        (dpr * (bottomLeft!.x - topLeft!.x)) / image.height,
        (dpr * (bottomLeft!.y - topLeft!.y)) / image.height,
        dpr * topLeft!.x,
        dpr * topLeft!.y,
      );
      ctx.drawImage(image, 0, 0);
      ctx.restore();
    }
    ctx.beginPath();
    [topLeft, topRight, bottomRight, bottomLeft].forEach((p, i) => (i === 0 ? ctx.moveTo(p!.x, p!.y) : ctx.lineTo(p!.x, p!.y)));
    ctx.closePath();
    if (content.kind === 'video') {
      ctx.fillStyle = 'rgba(124,92,255,0.25)';
      ctx.fill();
      ctx.font = '600 16px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      const center = { x: (topLeft!.x + bottomRight!.x) / 2, y: (topLeft!.y + bottomRight!.y) / 2 };
      ctx.fillText(findVideo(content.id)?.title ?? 'Video', center.x, center.y);
    }
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }

  /** Encuadre de una escena: el rectángulo que ocupaba el armado y, en punteado, dónde queda el horizonte de la malla. */
  function drawSceneFraming(ctx: CanvasRenderingContext2D, m: ReturnType<typeof viewMapping>, screens: Vec2[][], framing: RotatedRect) {
    const corners = rotatedCorners(framing).map((p) => canvasToView(p, m));
    ctx.beginPath();
    corners.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(124,92,255,0.18)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    const horizon = zoomed(zoomFor(screens, framing), { x: 0, y: cameraFor(screens).horizon }).y;
    const [left, right] = [canvasToView({ x: framing.x, y: horizon }, m), canvasToView({ x: framing.x + framing.width, y: horizon }, m)];
    ctx.setLineDash([10, 6]);
    ctx.strokeStyle = '#ffd54a';
    ctx.beginPath();
    ctx.moveTo(left.x, left.y);
    ctx.lineTo(right.x, right.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '600 14px system-ui';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd54a';
    ctx.fillText('Horizonte', left.x + 6, left.y - 6);
  }

  function placeOf(device: DeviceState): Mat3 | undefined {
    if (device.id === picked && placeDraft) return placeDraft;
    return device.calibration?.status === 'overview' ? undefined : screenHomography(device);
  }

  /** Las pantallas con lugar, con su contorno en el lienzo. */
  const placedScreens = () =>
    room.devices.flatMap((device) => {
      const place = placeOf(device);
      return place ? [{ deviceId: device.id, quad: screenQuad(place) }] : [];
    });

  function drawOverlay() {
    const m = viewMapping();
    const { rect, frame, scale, offsetX, offsetY } = m;
    const dpr = window.devicePixelRatio || 1;
    overlay.width = Math.round(rect.width * dpr);
    overlay.height = Math.round(rect.height * dpr);
    const ctx = overlay.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    if (!frame.width) return;
    if (!calibrating) drawContentPreview(ctx, m, dpr);
    if (!showOutlines && !arranging) return;

    const shown = calibrating
      ? solutions
      : room.photo
        ? placedScreens().map(({ deviceId, quad }) => ({ deviceId, quad: quad.map((p) => ({ x: p.x * room.photo!.width, y: p.y * room.photo!.width })) }))
        : [];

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
      if (arranging && solution.deviceId === picked) {
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fill();
        ctx.lineWidth = 7;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
      }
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
      framing: coverScreens(located.map((s) => screenQuad(s.homography!)), TEST_IMAGE_ASPECT),
      content: { kind: 'testImage' },
    });
  }

  function recalibrate() {
    sendPlace();
    accumulator.clear();
    solutions = [];
    editing = false;
    client.send({ type: 'recalibrate' });
  }

  // --- Encuadre con gestos: un dedo mueve; dos dedos escalan y rotan; rueda = zoom, Shift + rueda = rotar.
  const pointers = new Map<number, Vec2>();
  let activePointers = $state(0);
  let sendPending = $state(false);
  let lastSentJson = '';
  let lastSentAt = 0;
  let sendTimer: ReturnType<typeof setTimeout> | undefined;

  function sendFraming() {
    clearTimeout(sendTimer);
    sendPending = false;
    if (!localFraming) return;
    const json = JSON.stringify(localFraming);
    if (json === lastSentJson) return;
    lastSentJson = json;
    lastSentAt = performance.now();
    client.send({ type: 'setFraming', framing: localFraming });
  }

  /** Las escenas no giran con el encuadre: así todas las pantallas hacen la misma cuenta, sin senos ni cosenos. */
  const upright = $derived(room.content?.kind === 'scene');

  /** Hasta ~10 actualizaciones por segundo: las pantallas siguen el gesto en vivo sin saturar la sala. */
  function queueFraming(next: RotatedRect) {
    localFraming = upright ? { ...next, rotation: 0 } : next;
    drawOverlay();
    const wait = 100 - (performance.now() - lastSentAt);
    clearTimeout(sendTimer);
    if (wait <= 0) return sendFraming();
    sendPending = true;
    sendTimer = setTimeout(sendFraming, wait);
  }

  // --- Acomodar pantallas: se toca una para elegirla; un dedo la corre, dos la agrandan y giran.
  const CONFIRM_WAIT_MS = 3000;
  const WHEEL_SETTLE_MS = 300;
  /** Cuánto tiene que correrse un dedo (px) para que sea un arrastre: un toque para elegir no mueve nada. */
  const DRAG_START = 7;
  /** Los dedos van en píxeles: el panel de abajo puede cambiar de alto en pleno gesto y correr la foto. */
  const placeFingers = new Map<number, Vec2>();
  let fingerCount = $state(0);
  let dragging = false;
  /** El borrador tiene cambios que la sala todavía no recibió. */
  let unsent = false;
  /** Lo último que se mandó, y cuándo: el borrador se suelta cuando la sala devuelve eso mismo, o si tarda demasiado. */
  let sent = '';
  let sentAt = 0;
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  let wheelTimer: ReturnType<typeof setTimeout> | undefined;
  const pickedHomography = $derived(JSON.stringify(room.devices.find((d) => d.id === picked)?.calibration?.homography ?? null));

  function pick(deviceId: string | null) {
    if (deviceId === picked) return;
    sendPlace();
    picked = deviceId;
    placeDraft = null;
    sent = '';
  }

  /**
   * Desde la lista: elige la pantalla y, si no tenía lugar (no salió en la foto o mira la escena entera), le propone uno
   * en el medio. No se manda hasta que la arrastren: un toque sin querer no saca a nadie de mirar la escena entera.
   */
  function pickChip(device: DeviceState) {
    pick(device.id);
    if (placeOf(device)) return;
    const proposed = startPlace(placedScreens().map((screen) => screen.quad), device.viewport.width / device.viewport.height);
    if (placeable(proposed, 'manual')) placeDraft = proposed;
  }

  function sendPlace() {
    clearTimeout(wheelTimer);
    if (!unsent) return;
    unsent = false;
    // Sin conexión el lugar no llegaría: se vuelve al que tiene la sala.
    if (!picked || !placeDraft || !client.connected) return void (placeDraft = null);
    const homography = [...placeDraft];
    client.send({ type: 'place', device: picked, status: 'manual', homography });
    sent = JSON.stringify(homography);
    sentAt = performance.now();
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(settle, CONFIRM_WAIT_MS);
  }

  /** Suelta el borrador cuando la sala ya tiene ese lugar, o si no lo confirmó a tiempo (lo rechazó). Nunca en pleno gesto. */
  function settle() {
    if (unsent || placeFingers.size || !sent || !placeDraft) return;
    if (sent === pickedHomography || performance.now() - sentAt >= CONFIRM_WAIT_MS) placeDraft = null;
  }

  /** Un lugar solo vale si la sala lo aceptaría: ni dado vuelta, ni microscópico, ni enorme. */
  function tryPlace(next: Mat3) {
    if (!placeable(next, 'manual')) return;
    placeDraft = next;
    unsent = true;
    drawOverlay();
  }

  const pickedPlace = () => {
    const device = room.devices.find((d) => d.id === picked);
    return device && placeOf(device);
  };

  function placeDown(event: PointerEvent) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!placeFingers.size) {
      const screens = placedScreens();
      // Tocar afuera no suelta la elegida: así una pantalla chiquita se puede pellizcar con los dedos alrededor.
      const under = screenAt(screens, viewToCanvas(event), screens.find((screen) => screen.deviceId === picked));
      if (under) pick(under.deviceId);
      dragging = false;
    } else dragging = true;
    if (!picked || placeFingers.size >= 2) return;
    try {
      overlay.setPointerCapture(event.pointerId);
    } catch {
      // Sin captura, un dedo que se va del borde termina en pointercancel o pointerup igual.
    }
    placeFingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    fingerCount = placeFingers.size;
  }

  function placeMove(event: PointerEvent) {
    const before = placeFingers.get(event.pointerId);
    const place = pickedPlace();
    if (!before || !place) return;
    // Un mouse que soltó el botón fuera de la ventana no avisa: sin botón apretado, ya no arrastra.
    if (event.pointerType === 'mouse' && event.buttons === 0) return placeUp(event);
    const now = { x: event.clientX, y: event.clientY };
    if (!dragging) {
      if (Math.hypot(now.x - before.x, now.y - before.y) < DRAG_START) return;
      dragging = true;
      placeFingers.set(event.pointerId, now);
      return;
    }
    const other = [...placeFingers].find(([id]) => id !== event.pointerId)?.[1] ?? before;
    placeFingers.set(event.pointerId, now);
    const mapping = viewMapping();
    const onCanvas = (finger: Vec2) => viewToCanvas({ clientX: finger.x, clientY: finger.y }, mapping);
    tryPlace(movePlace(place, onCanvas(before), onCanvas(other), onCanvas(now), onCanvas(other === before ? now : other)));
  }

  function placeUp(event: { pointerId: number }) {
    placeFingers.delete(event.pointerId);
    fingerCount = placeFingers.size;
    if (placeFingers.size) return;
    sendPlace();
    settle();
  }

  function placeWheel(event: WheelEvent, delta: number) {
    const place = pickedPlace();
    if (!place) return;
    const at = viewToCanvas(event);
    const to = event.shiftKey ? { x: at.x + Math.cos(delta * 0.002), y: at.y + Math.sin(delta * 0.002) } : { x: at.x + Math.exp(-delta * 0.0015), y: at.y };
    tryPlace(movePlace(place, at, { x: at.x + 1, y: at.y }, at, to));
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(sendPlace, WHEEL_SETTLE_MS);
  }

  function onPointerDown(event: PointerEvent) {
    if (arranging) return placeDown(event);
    if (!editing || !framing) return;
    overlay.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, viewToCanvas(event));
    activePointers = pointers.size;
  }

  function onPointerMove(event: PointerEvent) {
    if (arranging) return placeMove(event);
    if (!editing || !framing || !pointers.has(event.pointerId)) return;
    const previous = new Map(pointers);
    pointers.set(event.pointerId, viewToCanvas(event));
    const [a, b = a] = [...pointers.keys()].slice(0, 2);
    queueFraming(pinch(framing, previous.get(a!)!, previous.get(b!)!, pointers.get(a!)!, pointers.get(b!)!, upright));
  }

  function onPointerUp(event: PointerEvent) {
    if (arranging) return placeUp(event);
    pointers.delete(event.pointerId);
    activePointers = pointers.size;
    if (pointers.size === 0) sendFraming();
  }

  /** Píxeles por unidad de `deltaMode`: Firefox mide la rueda en líneas. */
  const WHEEL_UNIT = [1, 16, 400];

  function onWheel(event: WheelEvent) {
    if (!arranging && (!editing || !framing)) return;
    event.preventDefault();
    // Con Shift, varios navegadores y macOS convierten la rueda en scroll horizontal: el valor llega en deltaX.
    const delta = (event.deltaY || event.deltaX) * (WHEEL_UNIT[event.deltaMode] ?? 1);
    if (arranging) return placeWheel(event, delta);
    if (!framing) return;
    const anchor = viewToCanvas(event);
    if (event.shiftKey && upright) return;
    queueFraming(event.shiftKey ? rotateAround(framing, anchor, delta * 0.002) : zoomAround(framing, anchor, Math.exp(-delta * 0.0015)));
  }

  $effect(() => {
    // Cuando el servidor confirma el último encuadre enviado y no hay gesto ni envío en curso, se suelta la copia local.
    const confirmed = (room.framing ? JSON.stringify(room.framing) : '') === lastSentJson;
    const idle = activePointers === 0 && !sendPending;
    if (confirmed && idle && localFraming) localFraming = null;
  });

  $effect(() => {
    if (editing) return;
    untrack(() => {
      if (sendPending) sendFraming();
      pointers.clear();
      activePointers = 0;
      localFraming = null;
    });
  });

  // Cuando la sala trae novedades del lugar de la pantalla elegida, manda ella; y si se fue del grupo, se suelta.
  $effect(() => {
    void pickedHomography;
    void fingerCount;
    untrack(() => {
      if (picked && !room.devices.some((d) => d.id === picked)) pick(null);
      settle();
    });
  });

  $effect(() => {
    if (arranging && !calibrating) return;
    untrack(() => {
      sendPlace();
      placeFingers.clear();
      fingerCount = 0;
      arranging = false;
      picked = null;
      placeDraft = null;
    });
  });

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

    openCamera = () => {
      openCamera = undefined;
      if (navigator.mediaDevices) void startCamera();
      else cameraError = 'Este navegador no da acceso a la cámara (¿la página es HTTPS?).';
    };

    const onResize = () => drawOverlay();
    window.addEventListener('resize', onResize);

    return () => {
      clearTimeout(sendTimer);
      sendPlace();
      clearTimeout(confirmTimer);
      stopped = true;
      worker.terminate();
      stream?.getTracks().forEach((t) => t.stop());
      window.removeEventListener('resize', onResize);
    };
  });

  // Va después de onMount: para cuando corre, `openCamera` ya existe.
  $effect(() => {
    if (!noPhoto) untrack(() => openCamera?.());
  });

  $effect(() => {
    void room;
    void showOutlines;
    void editing;
    void framing;
    void arranging;
    void picked;
    void placeDraft;
    if (overlay) drawOverlay();
  });
</script>

<main class="fill director">
  <div class="viewport">
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={video} playsinline muted></video>
    <canvas
      bind:this={overlay}
      class:editing={editing || arranging}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      onlostpointercapture={(event) => arranging && placeUp(event)}
      onwheel={onWheel}
    ></canvas>
    {#if cameraError}<div class="center fill camera-error">{cameraError}</div>{/if}
  </div>

  <section class="panel">
    {#if calibrating}
      <p class="hint">
        Pará donde vas a mirar y encuadrá todas las pantallas. Mantené el celu quieto.
        <span class="muted">{located.length}/{screens.length} ubicadas · {Math.round(detectMs)} ms</span>
      </p>
      {#if detectError}<p class="hint error">{detectError}</p>{/if}
    {:else if arranging}
      <p class="hint">
        Tocá una pantalla y arrastrala a su lugar; con dos dedos, agrandala y girala.
        <span class="muted">Las que no tienen lugar: elegilas en la lista y arrastralas. En la compu: rueda = tamaño, Shift + rueda = girar.</span>
      </p>
    {:else if editing}
      <p class="hint">Arrastrá para mover; con dos dedos, escalá y rotá. <span class="muted">En la compu: rueda = zoom, Shift + rueda = rotar.</span></p>
    {:else if noPhoto}
      <p class="hint">Función sin foto. <span class="muted">Para sumar más pantallas, juntalas y tocá "Recalibrar todo".</span></p>
    {:else}
      <p class="hint">Desde acá se ve completo. <span class="muted">No muevas el celu ni las pantallas.</span></p>
    {/if}

    <ul class="chips">
      {#each screens as device (device.id)}
        {@const status = statusOf(device.id)}
        {@const motion = calibrating ? null : motionLabel(device, status)}
        <li class={device.motion?.moved && !calibrating ? 'moved' : status}>
          {#snippet chip()}
            <span class="dot" style:background={colorFor(device.number)}>{device.number + 1}</span>
            {motion ?? (status === 'waiting' ? (device.markers ? 'Buscando…' : 'Sin patrón') : STATUS_LABEL[status])}
          {/snippet}
          {#if arranging}
            <button class="pick" class:picked={device.id === picked} aria-pressed={device.id === picked} aria-label={`Acomodar la pantalla ${device.number + 1}`} onclick={() => pickChip(device)}>{@render chip()}</button>
          {:else}
            {@render chip()}
          {/if}
        </li>
      {/each}
    </ul>

    {#if calibrating}
      <div class="actions">
        <button onclick={confirm} disabled={located.length === 0}>
          {located.length === screens.length ? '¡Listo! Mostrar' : `Mostrar igual (${located.length}/${screens.length})`}
        </button>
        <button class="secondary" onclick={() => client.send({ type: 'releaseDirector' })}>Salir</button>
      </div>
    {:else}
      <ShowControls {client} bind:editing bind:arranging bind:showOutlines onRecalibrate={recalibrate} onFraming={queueFraming} {onJoin} />
    {/if}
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
  canvas.editing {
    touch-action: none;
    cursor: grab;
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
  .chips li.missing,
  .chips li.moved {
    background: color-mix(in srgb, var(--bad) 35%, #252b38);
  }
  .pick {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: -0.2rem -0.7rem -0.2rem -0.2rem;
    padding: 0.2rem 0.7rem 0.2rem 0.2rem;
    border-radius: 999px;
    background: none;
    color: inherit;
    font: inherit;
  }
  .pick.picked {
    box-shadow: 0 0 0 2px #fff;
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
