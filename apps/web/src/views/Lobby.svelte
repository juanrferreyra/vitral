<script lang="ts">
  import { untrack } from 'svelte';
  import QRCode from 'qrcode';
  import { chime } from '../audio/synth';
  import { anotherName, colorFor, saveDeviceName } from '../lib/device';
  import { joinUrl } from '../lib/config';
  import { prepareScreen } from '../lib/screen.svelte';
  import HomeScreenTip from './HomeScreenTip.svelte';
  import type { RoomClient } from '../net/roomClient.svelte';

  /** `onSolo`: arranca la función sin foto, con esta sola pantalla. */
  let { client, onSolo }: { client: RoomClient; onSolo: () => void } = $props();

  const me = $derived(client.me!);
  const screens = $derived(client.room!.devices.filter((d) => d.connected));
  const readyCount = $derived(screens.filter((d) => d.ready).length);
  let qr = $state<string | null>(null);
  let showQr = $state(true);
  let copied = $state(false);
  const canShare = typeof navigator.share === 'function';
  let name = $state(untrack(() => client.me?.name ?? ''));
  let editing = $state(false);

  $effect(() => {
    const fromRoom = me.name;
    if (!untrack(() => editing)) name = fromRoom;
  });

  /** El nombre se manda al terminar de escribirlo: vacío vuelve al que tenía. */
  function rename(next: string) {
    const wanted = next.trim();
    name = wanted || me.name;
    if (!wanted || wanted === me.name) return;
    saveDeviceName(wanted);
    client.send({ type: 'rename', name: wanted });
  }

  /** Para sumar dispositivos que no pueden escanear (otra ventana de la compu, alguien por WhatsApp). */
  async function shareLink() {
    const url = joinUrl(client.code);
    if (canShare) {
      await navigator.share({ title: 'Vitral', text: `Sumate al grupo ${client.code}`, url }).catch(() => undefined);
      return;
    }
    const ok = await navigator.clipboard?.writeText(url).then(
      () => true,
      () => false,
    );
    if (!ok) return void prompt('Copiá este link:', url);
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }

  $effect(() => {
    QRCode.toDataURL(joinUrl(client.code), { margin: 1, width: 360, color: { dark: '#0b0d12', light: '#ffffff' } }).then(
      (url) => (qr = url),
    );
  });

  async function toggleReady() {
    if (!me.ready) {
      await prepareScreen();
      chime();
    }
    client.send({ type: 'ready', ready: !me.ready });
  }

  async function claimDirector() {
    await prepareScreen();
    client.send({ type: 'claimDirector' });
  }

  async function solo() {
    await prepareScreen();
    onSolo();
  }
</script>

<main class="fill lobby">
  <header>
    <div class="badge" style:background={colorFor(me.number)}>{me.number + 1}</div>
    <div>
      <div class="name-row">
        <input class="name" bind:value={name} maxlength="24" aria-label="Tu nombre" autocomplete="off" enterkeyhint="done" onfocus={() => (editing = true)} onblur={() => { editing = false; rename(name); }} onkeydown={(event) => event.key === 'Enter' && !event.isComposing && event.currentTarget.blur()} />
        <button class="secondary small" title="Otro apodo" aria-label="Otro apodo" onclick={() => rename(anotherName(me.name))}>🎲</button>
      </div>
      <div class="muted">Grupo <strong class="code">{client.code}</strong> · {readyCount}/{screens.length} listos</div>
    </div>
  </header>

  <HomeScreenTip code={client.code} />

  <section class="qr">
    {#if showQr && qr}
      <img src={qr} alt="QR para unirse al grupo" />
      <p class="muted">Escaneen para sumarse</p>
    {/if}
    <div class="qr-actions">
      <button class="secondary small" onclick={() => (showQr = !showQr)}>{showQr ? 'Ocultar QR' : 'Mostrar QR'}</button>
      <button class="secondary small" onclick={shareLink}>{copied ? '✓ Copiado' : canShare ? 'Compartir link' : 'Copiar link'}</button>
    </div>
  </section>

  <ul class="devices">
    {#each screens as device (device.id)}
      <li class:me={device.id === me.id}>
        <span class="dot" style:background={colorFor(device.number)}>{device.number + 1}</span>
        {device.name}
        {#if device.ready}<span class="ok">✓</span>{/if}
      </li>
    {/each}
  </ul>

  <footer>
    <button class:secondary={me.ready} onclick={toggleReady}>{me.ready ? '✓ Listo' : 'Estoy listo'}</button>
    <button class="secondary" onclick={claimDirector}>📷 Yo saco la foto</button>
    {#if screens.length === 1}
      <button class="secondary solo" onclick={solo}>
        ▶ Probar con esta sola
        <span class="muted">Sin foto, para ver qué hace</span>
      </button>
    {/if}
  </footer>
  {#if client.error}<p class="error">{client.error}</p>{/if}
</main>

<style>
  .lobby {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: max(1rem, env(safe-area-inset-top)) 1rem max(1rem, env(safe-area-inset-bottom));
    overflow-y: auto;
  }
  header {
    display: flex;
    align-items: center;
    gap: 1rem;
  }
  .badge {
    width: 5rem;
    height: 5rem;
    border-radius: 1.2rem;
    display: grid;
    place-items: center;
    font-size: 2.6rem;
    font-weight: 900;
    color: #0b0d12;
    flex-shrink: 0;
  }
  .name-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .name {
    flex: 1;
    min-width: 0;
    font-size: 1.3rem;
    font-weight: 700;
    padding: 0.2rem 0.5rem;
  }
  .code {
    color: var(--text);
    letter-spacing: 0.15em;
  }
  .qr {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
  }
  .qr img {
    width: min(60vw, 240px);
    border-radius: 12px;
  }
  .qr p {
    margin: 0;
  }
  .qr-actions {
    display: flex;
    gap: 0.5rem;
  }
  .small {
    padding: 0.4rem 0.8rem;
    font-size: 0.85rem;
  }
  .devices {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .devices li {
    background: var(--panel);
    border-radius: 999px;
    padding: 0.3rem 0.8rem 0.3rem 0.3rem;
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .devices li.me {
    outline: 2px solid var(--accent);
  }
  .dot {
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-size: 0.8rem;
    font-weight: 800;
    color: #0b0d12;
  }
  .ok {
    color: var(--ok);
  }
  footer {
    margin-top: auto;
    display: grid;
    gap: 0.6rem;
  }
  .solo span {
    display: block;
    font-size: 0.75rem;
    font-weight: 400;
  }
  .error {
    color: var(--bad);
    text-align: center;
  }
</style>
