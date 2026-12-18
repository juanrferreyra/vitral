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
</script>

{#if client.fatal}
  <main class="fill center">
    <h2>{client.error}</h2>
    <button onclick={() => (location.href = import.meta.env.BASE_URL)}>Volver al inicio</button>
  </main>
{:else if !client.room || !client.me}
  <main class="fill center"><p class="muted">Conectando al grupo {code}…</p></main>
{:else if client.isDirector}
  <DirectorView {client} />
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
    top: 0.5rem;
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
