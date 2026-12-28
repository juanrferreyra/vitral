<script lang="ts">
  import { untrack } from 'svelte';
  import { isRoomCode } from '@vitral/shared/protocol';
  import { ROOMS_URL } from '../lib/config';
  import HomeScreenTip from './HomeScreenTip.svelte';

  let { invalidCode = null }: { invalidCode?: string | null } = $props();

  let joinCode = $state('');
  let creating = $state(false);
  // Solo el mensaje inicial sale del código inválido de la URL; después lo maneja la vista.
  let error = $state<string | null>(untrack(() => (invalidCode ? `"${invalidCode}" no es un código de grupo válido.` : null)));

  function go(code: string) {
    location.href = `${import.meta.env.BASE_URL}?r=${code}`;
  }

  async function create() {
    creating = true;
    error = null;
    try {
      const response = await fetch(`${ROOMS_URL}/rooms`, { method: 'POST' });
      if (!response.ok) throw new Error(await response.text());
      const { code } = (await response.json()) as { code: string };
      go(code);
    } catch {
      error = 'No se pudo crear el grupo. ¿Hay conexión?';
      creating = false;
    }
  }

  function join(event: SubmitEvent) {
    event.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (isRoomCode(code)) go(code);
    else error = `"${code}" no es un código de grupo válido.`;
  }
</script>

<main class="fill center">
  <div class="logo" aria-hidden="true">
    <span style:background="#ff5d73"></span><span style:background="#ffc93c"></span>
    <span style:background="#36c5f0"></span><span style:background="#7c5cff"></span>
  </div>
  <h1>Vitral</h1>
  <p class="muted">Una animación repartida entre todas las pantallas de la mesa.</p>

  <button onclick={create} disabled={creating}>{creating ? 'Creando…' : 'Crear grupo'}</button>

  <form onsubmit={join}>
    <input bind:value={joinCode} maxlength="4" placeholder="Código" autocapitalize="characters" autocomplete="off" />
    <button class="secondary" disabled={joinCode.trim().length !== 4}>Unirme</button>
  </form>

  {#if error}<p class="error">{error}</p>{/if}
  <HomeScreenTip />
</main>

<style>
  h1 {
    font-size: 3rem;
    margin: 0;
    letter-spacing: 0.04em;
  }
  p {
    margin: 0 0 1rem;
  }
  .logo {
    display: grid;
    grid-template-columns: repeat(2, 2.2rem);
    gap: 6px;
    transform: rotate(-8deg);
  }
  .logo span {
    height: 2.2rem;
    border-radius: 6px;
  }
  form {
    display: flex;
    gap: 0.5rem;
  }
  input {
    width: 7.5rem;
    text-align: center;
    text-transform: uppercase;
    letter-spacing: 0.3em;
  }
  .error {
    color: var(--bad);
  }
</style>
