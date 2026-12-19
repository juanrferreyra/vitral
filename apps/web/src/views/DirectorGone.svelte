<script lang="ts">
  import { prepareScreen } from '../lib/screen.svelte';
  import type { RoomClient } from '../net/roomClient.svelte';

  let { client }: { client: RoomClient } = $props();

  /** Un bloqueo de pantalla corto del director no debería tapar las pantallas: se espera antes de avisar. */
  const GRACE_MS = 8000;

  const room = $derived(client.room!);
  const director = $derived(room.devices.find((d) => d.id === room.directorId));
  const gone = $derived(!director?.connected);
  let visible = $state(false);

  $effect(() => {
    if (!gone) {
      visible = false;
      return;
    }
    const timer = setTimeout(() => (visible = true), GRACE_MS);
    return () => clearTimeout(timer);
  });

  async function claim() {
    await prepareScreen();
    client.send({ type: 'claimDirector' });
  }
</script>

{#if visible}
  <aside>
    <p>{director?.name ?? 'Quien sacaba la foto'} se desconectó.</p>
    <div>
      <button onclick={claim}>📷 Yo saco la foto</button>
      <button class="secondary" onclick={() => client.send({ type: 'releaseDirector' })}>Volver al lobby</button>
    </div>
  </aside>
{/if}

<style>
  aside {
    position: fixed;
    left: 1rem;
    right: 1rem;
    bottom: max(1rem, env(safe-area-inset-bottom));
    background: var(--panel);
    border-radius: 16px;
    padding: 0.8rem;
    display: grid;
    gap: 0.6rem;
    z-index: 20;
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.5);
  }
  p {
    margin: 0;
    text-align: center;
  }
  div {
    display: flex;
    gap: 0.5rem;
  }
  button {
    flex: 1;
  }
</style>
