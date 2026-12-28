<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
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
  $effect(() => {
    if (client.room && client.room.phase !== 'showing') joined = false;
  });
</script>

{#if client.fatal}
  <main class="fill center">
    <h2>{client.error}</h2>
    <button onclick={() => (location.href = import.meta.env.BASE_URL)}>Volver al inicio</button>
  </main>
{:else if !client.room || !client.me}
  <main class="fill center"><p class="muted">Conectando al grupo {code}…</p></main>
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
  <Lobby {client} />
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
