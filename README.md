# Vitral

Una animación repartida entre todas las pantallas de una mesa, que se ve completa desde un punto de vista.
Ver [PLAN.md](PLAN.md) para el diseño completo.

## Requisitos

- Node 22.19+ (`nvm use`)
- pnpm (viene con Node vía `corepack`)
- Opcional, para probar con celulares: [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)

## Desarrollo

```bash
pnpm install
pnpm dev          # web en :5173 + servidor de salas (wrangler) en :8787
pnpm test         # tests de geometría, protocolo y calibración con foto sintética
pnpm typecheck
```

En la compu alcanza con `http://localhost:5173`. Los celulares necesitan HTTPS para usar la cámara, así que se expone
el servidor de desarrollo con un túnel:

```bash
cloudflared tunnel --url http://localhost:5173
```

y se abre en los celulares la URL `https://….trycloudflare.com` que imprime.

### Videos de demo

Los videos no se versionan: se generan con ffmpeg (el deploy lo hace solo). Para tenerlos en local:

```bash
sudo apt install ffmpeg
scripts/generate-videos.sh   # deja los .mp4 en apps/web/public/videos
```

## Estructura

| Carpeta | Qué hay |
|---|---|
| `apps/web` | La app (Vite + Svelte + Three.js): lobby, patrón, cámara del director, render deformado |
| `apps/rooms` | Servidor de salas: Cloudflare Worker + Durable Object |
| `packages/shared` | Geometría (homografías, proyección, spline, análisis del layout), reloj y protocolo/lógica de sala |
| `scripts` | Generación de los videos de demo |
