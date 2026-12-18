#!/usr/bin/env bash
# Genera los videos de demo con los generadores que trae ffmpeg: sin material de terceros ni derechos.
# Uso: scripts/generate-videos.sh [carpeta destino]   (por defecto apps/web/public/videos)
set -euo pipefail

if ! command -v ffmpeg >/dev/null; then
  echo "Falta ffmpeg. En Ubuntu/Debian: sudo apt install ffmpeg" >&2
  exit 1
fi

out="${1:-$(dirname "$0")/../apps/web/public/videos}"
mkdir -p "$out"
seconds=20
fps=30

# 720p alcanza: cada pantalla muestra solo una parte. El tope de bitrate mantiene la descarga y el decode livianos
# para muchos celulares en la misma WiFi. Keyframe cada medio segundo: la corrección de deriva hace seeks.
encode=(-an -c:v libx264 -preset slow -crf 28 -maxrate 3M -bufsize 6M -pix_fmt yuv420p -g $((fps / 2))
  -movflags +faststart -t "$seconds")

render() {
  local name=$1 filter=$2
  echo "→ $name.mp4"
  ffmpeg -hide_banner -loglevel error -y -f lavfi -i "$filter" "${encode[@]}" "$out/$name.mp4"
}

render mandelbrot "mandelbrot=s=1280x720:rate=$fps:maxiter=1024:end_scale=0.02,format=yuv420p,hue=H=t*0.3"
render vida "life=s=480x270:rate=$fps:ratio=0.12:mold=12:life_color=#9b7bff:death_color=#160a33:mold_color=#06030f,scale=1280:720:flags=neighbor"
# Prueba de sincronía: cuadro, tiempo y una barra que barre la pantalla una vez por segundo.
render sincro "color=c=#0b0d12:s=1280x720:rate=$fps,\
drawbox=x='mod(t,1)*iw-40':y=0:w=80:h=ih:color=#7c5cff@0.9:t=fill,\
drawgrid=w=128:h=72:t=2:c=#ffffff@0.25,\
drawtext=text='%{eif\\:n\\:d}':fontsize=230:fontcolor=white:x=(w-tw)/2:y=(h-th)/2-50,\
drawtext=text='%{pts\\:hms}':fontsize=72:fontcolor=#ffd166:x=(w-tw)/2:y=h/2+130"

ls -lh "$out"
