import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  // GitHub Pages publica el sitio en /vitral/.
  base: command === 'build' ? '/vitral/' : '/',
  plugins: [svelte()],
  worker: { format: 'es' },
  server: {
    // Para probar con celulares a través de `cloudflared tunnel --url http://localhost:5173`.
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      '/api': { target: 'http://localhost:8787', ws: true },
    },
  },
}));
