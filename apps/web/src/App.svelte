<script lang="ts">
  import { isRoomCode } from '@vitral/shared/protocol';
  import Home from './views/Home.svelte';
  import RoomView from './views/RoomView.svelte';

  const requested = new URLSearchParams(location.search).get('r')?.trim().toUpperCase() || null;
  const code = requested && isRoomCode(requested) ? requested : null;
</script>

{#if code}
  <RoomView {code} />
{:else}
  <Home invalidCode={requested} />
{/if}
