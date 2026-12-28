<script lang="ts">
  import { needsHomeScreen } from '../lib/screen.svelte';

  /** `code`: el grupo al que hay que volver a entrar después de abrir la app desde el inicio. */
  let { code = null }: { code?: string | null } = $props();
  let open = $state(false);
  /** Chrome, Firefox y los navegadores de adentro de otras apps no pueden agregar al inicio: solo Safari. */
  const safari = /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);
</script>

{#if needsHomeScreen}
  <div class="tip">
    <button class="link" onclick={() => (open = !open)}>📱 En iPhone, así se ve a pantalla completa {open ? '▴' : '▾'}</button>
    {#if open}
      <ol>
        {#if !safari}<li>Abrí esta página en <strong>Safari</strong>.</li>{/if}
        <li>Tocá <strong>Compartir</strong> (el cuadrado con la flecha).</li>
        <li>Elegí <strong>Agregar a inicio</strong>.</li>
        <li>Abrí <strong>Vitral</strong> desde ese ícono{code ? ' y entrá con el código ' : '.'}{#if code}<strong class="code">{code}</strong>.{/if}</li>
      </ol>
      <p class="muted">Safari no deja que una página esconda sus barras: solo desde el ícono.</p>
    {/if}
  </div>
{/if}

<style>
  .tip {
    font-size: 0.85rem;
    text-align: left;
    max-width: 22rem;
  }
  .link {
    padding: 0;
    background: none;
    color: var(--warn);
    font: inherit;
    font-weight: 600;
  }
  ol {
    margin: 0.4rem 0 0;
    padding-left: 1.2rem;
    display: grid;
    gap: 0.2rem;
  }
  p {
    margin: 0.3rem 0 0;
    font-size: 0.75rem;
  }
  .code {
    letter-spacing: 0.08em;
  }
</style>
