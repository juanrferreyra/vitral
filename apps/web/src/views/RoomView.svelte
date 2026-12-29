<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { soloFit, soloStart } from '../director/framing';
  import { currentViewport } from '../lib/screen.svelte';
  import { RoomClient } from '../net/roomClient.svelte';
  import DirectorGone from './DirectorGone.svelte';
  import DirectorView from './DirectorView.svelte';
  import Lobby from './Lobby.svelte';
  import PatternView from './PatternView.svelte';
  import WarpedView from './WarpedView.svelte';

  let { code }: { code: string } = $props();

  // El código sale de la URL y no cambia durante la vida de la vista.
  const client = new RoomClient(untrack(() => code));
  onDestroy(() => client.close());

  /** Quien dirige eligió mostrar la escena en su teléfono; vuelve a los controles con un botón, o solo si se recalibra. */
  let joined = $state(false);
  const directing = $derived(client.isDirector && !(joined && client.room?.phase === 'showing'));
  /**
   * Arrancando sin foto: entre tomar la dirección y pasar a mostrar hay un instante en que la sala está calibrando.
   * Mientras dura no se abre la vista de quien dirige, que pediría la cámara para nada.
   */
  const SOLO_WAIT_MS = 4000;
  let startingSolo = $state(false);
  let soloTimer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(soloTimer));

  function startSolo() {
    if (!client.me || !client.connected) return;
    startingSolo = true;
    joined = true;
    for (const message of soloStart(currentViewport(), client.me.number, Math.floor(Math.random() * 2 ** 31))) client.send(message);
    // Si la sala no lo aceptó (otro tomó la dirección justo antes), se vuelve a lo que ella diga.
    clearTimeout(soloTimer);
    soloTimer = setTimeout(() => {
      // Con la dirección ya tomada solo falta que llegue el paso a mostrar: en una red lenta se sigue esperando.
      if (!client.isDirector) startingSolo = false;
    }, SOLO_WAIT_MS);
  }

  $effect(() => {
    if (!client.room) return;
    const taken = !!client.room.directorId && !client.isDirector;
    if (client.room.phase === 'showing' || taken) startingSolo = false;
    else if (!startingSolo) joined = false;
  });

  /**
   * Quien dirige y es la única pantalla conectada ocupa el lienzo entero. Se le da ese lugar apenas le falte: al
   * arrancar sin foto y cada vez que la sala se lo saca porque cambió de tamaño (pantalla completa, girar el teléfono).
   * Va acá y no en una vista para que valga también mientras elige escena en los controles.
   */
  const alone = $derived(client.room?.devices.every((d) => d.id === client.you || !d.connected) ?? false);
  const unplaced = $derived(!client.me?.calibration?.homography);
  const sizeKey = $derived(client.me ? `${client.me.viewport.width}x${client.me.viewport.height}` : '');
  let fitted = { key: '', at: 0 };
  $effect(() => {
    if (!client.connected || !client.isDirector || client.room?.phase !== 'showing' || !alone || !unplaced || !sizeKey) return;
    untrack(() => {
      const now = performance.now();
      // Cada novedad de la sala vuelve a pasar por acá: no se repite el pedido mientras el anterior está en camino.
      if (fitted.key === sizeKey && now - fitted.at < SOLO_WAIT_MS) return;
      fitted = { key: sizeKey, at: now };
      const { viewport, number } = client.me!;
      for (const message of soloFit(client.room!.content, viewport.width / viewport.height, number)) client.send(message);
    });
  });
</script>

{#if client.fatal}
  <main class="fill center">
    <h2>{client.error}</h2>
    <button onclick={() => (location.href = import.meta.env.BASE_URL)}>Volver al inicio</button>
  </main>
{:else if !client.room || !client.me}
  <main class="fill center"><p class="muted">Conectando al grupo {code}…</p></main>
{:else if startingSolo && client.room.phase !== 'showing'}
  <main class="fill center"><p class="muted">Armando la función…</p></main>
{:else if directing}
  <DirectorView {client} onJoin={() => (joined = true)} />
{:else if client.isDirector}
  <WarpedView {client} onDirect={() => (joined = false)} />
{:else if client.room.phase === 'calibrating'}
  <PatternView {client} />
  <DirectorGone {client} />
{:else if client.room.phase === 'showing'}
  <WarpedView {client} />
  <DirectorGone {client} />
{:else}
  <Lobby {client} onSolo={startSolo} />
{/if}

{#if client.room && !client.connected && !client.fatal}
  <div class="banner">Reconectando…</div>
{/if}

<style>
  .banner {
    position: fixed;
    top: max(0.5rem, env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    background: var(--warn);
    color: #000;
    padding: 0.3rem 0.8rem;
    border-radius: 999px;
    font-size: 0.85rem;
    font-weight: 600;
    z-index: 10;
  }
</style>
