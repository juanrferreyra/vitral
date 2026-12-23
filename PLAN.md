# Vitral — Plan técnico

> Una animación que se arma entre los celulares que hay sobre una mesa y se ve completa solo desde un punto de vista.
> El efecto tiene nombre: **anamorfosis**. Lo distribuimos entre muchas pantallas y lo calibramos con una foto.

---

## 1. Veredicto: ¿es factible?

**Sí, y el núcleo es más simple de lo que parece.** Lo que suena a magia (recortar, rotar y deformar la parte de cada pantalla según su perspectiva) se reduce a **una matriz 3×3 por dispositivo**, una *homografía*.

Por qué funciona tan bien:

- Una pantalla es un **rectángulo plano**. Una cámara que mira un plano lo ve deformado por una transformación proyectiva, y esa transformación es una homografía. Es matemáticamente exacta (salvo la distorsión de lente, que en los celulares ya viene corregida).
- Si cada pantalla muestra marcadores en posiciones que **ella misma conoce** y la cámara los encuentra en la foto, tenemos pares de puntos *(pantalla → foto)*. Con 4 pares o más se calcula la homografía `H_i` de ese dispositivo.
- Después, cada dispositivo dibuja la animación "global" (definida en coordenadas de la foto) aplicando `H_i⁻¹`. Desde el lugar donde se sacó la foto, todo encaja.

| Parte | Dificultad | Comentario |
|---|---|---|
| Grupo + QR + WebSockets | Baja | Resuelto con herramientas estándar |
| Detectar marcadores y calcular homografías | Media | Hay librerías maduras (ArUco / AprilTag) |
| Dibujar cada parte deformada | Baja-media | Una matriz de proyección en WebGL |
| Sincronizar en el tiempo | Media | Reloj sincronizado tipo NTP + arranque programado |
| Video "normal" sincronizado | Media | El video es más difícil de sincronizar que lo procedural |
| Animaciones procedurales según la disposición | Media-alta | Es la parte creativa y la que más impresiona |
| Recalibrar en vivo | Alta | Factible, pero conviene dejarla para el final |

**Conclusión:** la versión con foto + video/animación es alcanzable. Recalibrar en vivo es el "nivel jefe": se puede, pero recién cuando lo anterior esté sólido.

---

## 2. Roles y flujo de usuario

### Roles

- **Anfitrión**: crea el grupo y muestra el QR. Después puede ser pantalla o fotógrafo.
- **Pantalla**: cualquier dispositivo que participa mostrando su parte.
- **Director** (el fotógrafo): calibra con la cámara, elige el contenido, ajusta el encuadre y da play. No muestra animación. Su punto de vista es el bueno.

### Flujo

```
LOBBY ──► CALIBRACIÓN ──► LISTO ──► REPRODUCIENDO
  ▲            │  ▲                      │
  │            ▼  │ (reintento)          ▼
  └──────── RESULTADO ◄──────── (alguien movió algo → recalibrar)
```

1. **Crear grupo**: el anfitrión abre la URL, se crea la sala `ABCD` y se muestra un QR con `https://app/r/ABCD`.
2. **Unirse**: cada uno escanea el QR y toca **"Estoy listo"**. Ese toque es obligatorio, porque habilita pantalla completa, wake lock (que la pantalla no se apague), audio, autoplay y permisos de sensores. Cada pantalla recibe un **número y un color grandes** para que la gente la identifique ("la 3, la verde").
3. **Ubicar** los dispositivos sobre la mesa, la cama o donde sea.
4. **Postularse como director**: uno toca "Yo saco la foto". Todas las pantallas pasan a mostrar su **patrón de calibración**.
5. **Escanear**: se abre la cámara del director. Recomendado: **escaneo en vivo** en lugar de una sola foto. La app analiza los frames de forma continua, dibuja encima un contorno verde sobre cada pantalla reconocida y acumula las detecciones hasta que estén todas. También hay un botón "Sacar foto" en alta resolución para casos difíciles.
6. **Resultado**:
   - Las pantallas reconocidas se ponen en verde ✓.
   - Las no reconocidas muestran una advertencia roja grande con una pista concreta: *"No te veo: subí el brillo / sacá el reflejo / acercate al centro"*.
   - El director ve la lista: "7/8 dispositivos. Falta: 5 (iPhone de Juan)".
7. **Encuadre**: el director ve una vista previa de cómo quedará el contenido sobre la foto y lo puede **mover, escalar y rotar con gestos**.
8. **Play**: el director elige video o animación y toca Play. Se programa un arranque sincronizado ~1,5 s en el futuro.
9. **Vista del director**: mientras se reproduce, el celular del director puede mostrar la cámara en vivo, donde se ve la animación armada. Todos se juntan detrás para mirar.

> 💡 Consejo de UX: el director debería apoyar el celular en algo fijo (un vaso, una pila de libros o un mini trípode), porque ese punto de vista es "el bueno". Así también queda preparado para la recalibración en vivo.

---

## 3. Arquitectura

```
┌──────────────────────────── Navegador (todos) ────────────────────────────┐
│  UI (Svelte)  ─  Cliente de sala (WebSocket)  ─  Reloj sincronizado        │
│                                                                            │
│  Rol PANTALLA                       Rol DIRECTOR                           │
│  ├─ Patrón de calibración           ├─ Cámara (getUserMedia)               │
│  ├─ Renderer WebGL (Three.js)       ├─ Worker de detección (WASM)          │
│  │   └─ proyección = H⁻¹            ├─ Cálculo de homografías (RANSAC)     │
│  ├─ Motor de escenas / video        ├─ Análisis de layout (camino, forma)  │
│  └─ Sensores (DeviceMotion)         └─ Editor de encuadre + preview        │
└────────────────────────────────────────────────────────────────────────────┘
                     ▲  WebSocket (JSON chico, ~KB)  ▲
                     ▼                               ▼
          ┌───────────────────────────────────────────────┐
          │  Cloudflare Worker + Durable Object "Room"     │
          │  (una instancia por sala, TypeScript)          │
          │  - Estado de la sala, roles, fases             │
          │  - Relay de mensajes + fuente de verdad        │
          │  - Reloj de referencia (clockPing/Pong)        │
          │  - Señalización WebRTC (videos P2P)            │
          └───────────────────────────────────────────────┘

  GitHub: repo + Actions ──► GitHub Pages (frontend estático, HTTPS)
                         └─► Cloudflare (deploy del Worker con wrangler)
```

**Principio clave:** por la red **nunca viaja video ni frames renderizados**. Viajan matrices, parámetros, semillas y timestamps. Cada dispositivo renderiza solo lo suyo, a resolución nativa. Por eso escala a 20 o 30 dispositivos sin problema.

### Stack propuesto

| Capa | Tecnología | Por qué |
|---|---|---|
| Lenguaje | **TypeScript** en todo | Tipos y protocolo compartidos entre cliente y servidor |
| Monorepo | **pnpm workspaces** | `apps/web`, `apps/rooms`, `packages/shared` |
| Build web | **Vite** | Rápido, HMR, soporta Workers y WASM |
| UI | **Svelte 5** | Liviano; la UI es chica y lo pesado es el canvas |
| Render | **Three.js** (WebGL2) | Proyección custom, shaders, texturas de video y partículas |
| Detección | **js-aruco2** + refinamiento propio al estilo de OpenCV | js-aruco2 es JS puro y liviano; el refinamiento por contorno (como el del módulo ArUco de OpenCV) y `findHomography` con RANSAC están escritos en TS, sin los varios MB de OpenCV.js |
| Tiempo real | **Cloudflare Worker + Durable Objects** (WebSocket Hibernation API) + mensajes validados con **zod** | Una instancia con estado por sala, HTTPS/WSS incluido, sin servidor que mantener |
| Hosting web | **GitHub Pages** vía GitHub Actions | HTTPS gratis, deploy en cada push a `main` |
| Videos propios | **WebRTC** (DataChannel) del director a las pantallas | Sin storage pago; el Durable Object hace de señalización |
| QR | `qrcode` | Generar el QR en el cliente |
| PWA | `vite-plugin-pwa` | "Agregar a inicio" = pantalla completa en iPhone |
| Tests | **Vitest** + **Playwright** | Unitarios de geometría + E2E con varios contextos y cámara falsa |

**¿Por qué web y no app nativa?** Por cero instalación: escanear un QR y listo. Para impresionar a la familia, esto pesa más que cualquier ventaja nativa.

### ⚠️ Restricción importante: HTTPS

`getUserMedia` (cámara), `DeviceMotion` en iOS, Wake Lock y otras APIs **requieren un contexto seguro (HTTPS)**. En una red local con `http://192.168.x.x` **la cámara no funciona**. Por eso el proyecto se publica en la nube aunque se use en la WiFi de casa. La latencia a la nube (30-80 ms) **no importa**: la sincronización se hace con reloj compartido y arranque programado, no con mensajes en tiempo real.

### Hosting y deploy (decisión: GitHub Pages + Cloudflare Worker)

| Pieza | Dónde | URL |
|---|---|---|
| Código | GitHub, repo **público** (Pages gratis lo requiere) | `github.com/juanrferreyra/vitral` |
| Frontend | GitHub Pages | `https://juanrferreyra.github.io/vitral/` |
| Servidor de salas | Cloudflare Workers + Durable Objects (plan Free) | `wss://vitral-rooms.<subdominio>.workers.dev` |

**Servidor de salas con Durable Objects:**
- Cada sala es **un Durable Object** direccionado por su código: `env.ROOMS.idFromName(code)`. Todos los WebSockets de la sala terminan en la misma instancia, que es la fuente de verdad y no necesita base de datos ni Redis.
- Endpoints del Worker:
  - `POST /rooms`: genera un código de 4 letras sin ambigüedades (sin `O/0`, `I/1`).
  - `GET /rooms/:code/ws`: hace el upgrade a WebSocket y lo deriva al DO.
- Se usa la **WebSocket Hibernation API** (`ctx.acceptWebSocket`): mientras la sala está quieta, el DO hiberna y no consume. Hay una consecuencia: **el estado en memoria se pierde al hibernar**. Por eso:
  - el estado de la sala (fase, dispositivos, homografías, contenido) se persiste en el **storage SQLite del DO**;
  - los datos de cada conexión (deviceId, rol) se guardan con `ws.serializeAttachment()`.
- Una **alarma** del DO borra la sala tras 2 h de inactividad.
- **Seguridad mínima**: validar el header `Origin` en el upgrade (solo el dominio de Pages y `localhost`), limitar el tamaño de los mensajes y la cantidad de dispositivos por sala (por ejemplo, 40), y validar todo con zod.
- Los límites del plan Free (requests por día y mensajes WebSocket, que se facturan a razón de 20:1) sobran para este uso. De todos modos hay que **verificar los límites vigentes** al arrancar. El ping de reloj cada 30 s por dispositivo es el tráfico dominante y es insignificante.

**Frontend en Pages:**
- En Vite, `base: '/vitral/'`.
- Pages no tiene reescritura de rutas de una aplicación de una sola página. Por eso la sala va **por query string**: el QR apunta a `…/vitral/?r=ABCD`. Se evita el truco del `404.html`.
- La URL del Worker se inyecta en el build (`VITE_ROOMS_URL`).
- Videos demo dentro de `public/videos/` (límite de Pages: 100 MB por archivo y ~1 GB por sitio; los demos en 720p entran de sobra).

**CI/CD (GitHub Actions):**
1. `ci.yml` en cada push y PR: `pnpm install` → typecheck → Vitest → build.
2. `deploy.yml` en push a `main`:
   - **web**: build → `actions/upload-pages-artifact` → `actions/deploy-pages`;
   - **rooms**: `cloudflare/wrangler-action` con los secrets `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`.
3. Se despliega primero el Worker y después la web, porque el protocolo debe ser compatible hacia atrás durante el instante en que conviven las versiones. El protocolo lleva un campo `v`, y si no coincide el cliente muestra "actualizá la página".

**Desarrollo local:**
- `pnpm dev` levanta Vite (`:5173`) y `wrangler dev` (`:8787`) en paralelo. Vite hace proxy de `/rooms` al Worker, así el navegador ve un solo origen.
- En la PC alcanza con `localhost`, que cuenta como contexto seguro. Para probar **con celulares**: `cloudflared tunnel --url http://localhost:5173` da una URL HTTPS temporal a la que se llega con un QR. Un solo túnel cubre todo gracias al proxy.
- Alternativa sin túnel: deploy automático de **previews** del Worker (`wrangler versions upload`) y probar contra Pages.

**Cuentas necesarias:** GitHub (ya está) y una cuenta gratuita de Cloudflare. No hace falta dominio propio: alcanza con `*.workers.dev` y `*.github.io`. Si más adelante se quiere una URL linda, un dominio en Cloudflare sirve para las dos cosas.

---

## 4. Calibración en detalle

### 4.1 El patrón

Cada pantalla muestra, sobre fondo blanco (margen de "zona silenciosa"):

- Una **grilla de marcadores fiduciales** adaptada a su relación de aspecto: 1×2 en vertical, 2×1 en horizontal y 2×2 en tablet. Cada marcador tiene un **ID único** del rango asignado al dispositivo (por ejemplo, el dispositivo *k* usa los IDs `4k … 4k+3`).
- Un margen respecto de los bordes redondeados y del notch (`env(safe-area-inset-*)`).
- El número y el color del dispositivo, chiquitos, para humanos.

Diccionario: **AprilTag 36h11** o **ArUco 4×4/5×5**. Menos bits significa celdas más grandes y más robustez cuando el celular sale chico en la foto. Con 4 marcadores por dispositivo y 30 dispositivos se usan 120 IDs, lo que da holgura.

> Más de un marcador por pantalla significa más puntos (8-16 en lugar de 4): homografía más precisa por mínimos cuadrados, y tolerancia a que un marcador tenga un reflejo encima.

### 4.2 Coordenadas

- **Espacio pantalla `S_i`**: coordenadas normalizadas del *viewport* del dispositivo `[0,1]²`. Es importante que sea el viewport y no la pantalla física: si el navegador muestra barras, no importa, siempre que **no cambien** entre la calibración y la reproducción. Por eso se bloquea el scroll, se usa pantalla completa o PWA, y si el viewport cambia se marca "recalibrar".
- **Espacio lienzo `C`**: coordenadas de la foto del director, normalizadas. **Este es el mundo** donde viven el video y las animaciones.
- `H_i : S_i → C` se estima con los marcadores. El dispositivo renderiza con `H_i⁻¹`.

### 4.3 Pipeline de detección (en el celular del director, dentro de un Web Worker)

1. Frame de cámara (video en vivo a ~1080p, o foto a máxima resolución con `ImageCapture.takePhoto()`).
2. Escala de grises → detección de marcadores → `(id, 4 esquinas)`.
3. Refinamiento subpíxel de las esquinas, con la foto a resolución completa: cada lado del marcador es una recta ajustada con muchos puntos de su borde y cada esquina es el cruce de dos lados (como el refinamiento por contorno de ArUco en OpenCV; `cornerSubPix` corre hacia adentro las esquinas en L).
4. Se agrupan por dispositivo según el ID → pares `(punto en S_i, punto en C)`.
5. `findHomography` con RANSAC → `H_i` + **error de reproyección**.
6. Controles de calidad: el cuadrilátero proyectado debe ser convexo, de área razonable y con error < umbral.
7. **Acumulación temporal** en modo en vivo: se promedian las detecciones de varios frames (filtro de mediana) y se agregan las pantallas que van apareciendo.

Estados por dispositivo, que se informan a cada pantalla: `OK` · `PARCIAL` (pocos marcadores, menor precisión) · `NO_DETECTADO` · `DUDOSO` (error alto).

### 4.4 Enemigos de la detección y cómo combatirlos

| Problema | Mitigación |
|---|---|
| Brillo bajo / auto-brillo | Pedir brillo al máximo (la web no lo puede forzar); fondo blanco puro |
| Reflejos de luz | Varios marcadores por pantalla; pista "inclinalo un poco" |
| Moiré (cámara vs píxeles) | Marcadores grandes con pocas celdas; leve desenfoque digital |
| Dispositivo chico en la foto | Diccionario de pocos bits; sugerir zoom o acercarse |
| La pantalla se apaga | Wake Lock API + "Estoy listo" con gesto |
| Bordes redondeados / notch | Safe areas + margen |
| Modo oscuro / filtros de luz azul | Patrón negro sobre blanco, sin colores |

### 4.5 Precisión esperada

Con un celular de 12 MP y pantallas de 300-600 px en la foto, el error típico es de **1-3 px** en la foto. A la vista, las costuras entre pantallas quedan alineadas a simple vista. Sobra para el efecto.

---

## 5. Render deformado: el truco elegante

En lugar de renderizar la escena completa y después deformarla (lo que resamplea, pierde nitidez y desperdicia GPU), **se mete la homografía dentro de la matriz de proyección**.

Una homografía `M = H_i⁻¹` (lienzo → pantalla) se embebe en una matriz 4×4:

```
            ┌ m00  m01  0  m02 ┐
P_i = N ·   │ m10  m11  0  m12 │      N = conversión de [0,1]² a clip space [-1,1]²
            │  0    0   0   0  │      (z = 0; normalizar el signo para que w > 0)
            └ m20  m21  0  m22 ┘
```

Se usa como `camera.projectionMatrix` en Three.js y toda la escena 2D (sprites, video, partículas, shaders) se dibuja **directamente deformada, con interpolación perspectivamente correcta y a resolución nativa**. Lo que cae fuera del viewport lo recorta la GPU gratis.

- **Video**: un quad texturizado con `VideoTexture`, ubicado en el lienzo según el encuadre que eligió el director.
- **Escenas procedurales**: geometría 2D en coordenadas de lienzo.
- **Efectos de pantalla completa** (agua, fluidos en shader): fragment shader que aplica `H_i` por píxel → `uv_lienzo`.

---

## 6. Sincronización temporal

### 6.1 Reloj compartido

Es un protocolo estilo NTP sobre el WebSocket:

1. El cliente envía `ping(t0)` y el servidor responde con `pong(t0, tServidor)`. El cliente anota `t1`.
2. `rtt = t1 - t0` y `offset = tServidor + rtt/2 - t1`.
3. Se toman ~15 muestras, **se queda con las de menor RTT** y se promedian los offsets.
4. Se re-sincroniza cada 30 s, con suavizado para evitar saltos.

Precisión típica en WiFi: **5-15 ms**. Basta: a 60 fps, un frame dura 16 ms.

Los relojes se leen con `performance.now()`, nunca con `Date.now()`, porque este último salta si el sistema ajusta la hora.

### 6.2 Arranque programado

El director envía `play { contentId, startAt: tServidor + 1500ms }`. Cada dispositivo calcula `t = relojServidor() - startAt` en cada `requestAnimationFrame`. **Nadie espera mensajes durante la reproducción.**

### 6.3 Escenas procedurales: determinismo

Cada dispositivo simula **el mundo entero** y dibuja solo su parte. Para que todos vean lo mismo:

- **Escenas como función pura del tiempo** cuando se pueda: `estado = f(t, semilla, layout)`. Así no hay acumulación de error.
- **Evitar simulaciones caóticas acumulativas** (física paso a paso). `Math.sin` y compañía **pueden diferir en el último bit** entre motores JS (V8 en Android vs JavaScriptCore en iOS), y en un sistema caótico eso diverge a los pocos segundos.
- Cuando haga falta "planificar" (una carrera, saltos), **el director pre-calcula un guion** (keyframes: qué auto va dónde y cuándo, cada salto con su parábola) y lo transmite una vez. Las pantallas solo interpolan.
- PRNG con semilla (`mulberry32` o similar), nunca `Math.random()`.

### 6.4 Video sincronizado

Es más delicado que lo procedural:

- Todos cargan **el mismo archivo** (preset hosteado o video subido al servidor por el director) y esperan `canplaythrough` antes de reportar "listo".
- Los videos arrancan **muteados** (política de autoplay). El audio va en **un solo dispositivo**, idealmente el del director o uno elegido.
- **Bucle de corrección de deriva**: se compara `video.currentTime` con el tiempo esperado (usando `requestVideoFrameCallback` para precisión de frame):
  - diferencia < 20 ms → nada;
  - 20-300 ms → ajustar `playbackRate` (0,95-1,05) hasta converger;
  - > 300 ms → `seek` duro.
- **Fase avanzada**: decodificar con **WebCodecs** y pintar el frame que corresponde al timestamp. Da sincronía exacta al frame, pero hay más código.

Sincronía esperada: **20-40 ms con `<video>`**. A la vista es imperceptible para la mayoría del contenido.

---

## 7. Análisis del layout ("¿cómo están ubicados?")

Con los cuadriláteros de cada pantalla en el lienzo se extrae la información que alimenta a las escenas:

1. **Geometría por pantalla**: centroide, área, orientación del eje largo y polígono.
2. **Forma global**:
   - **Fila**: PCA de los centroides. Si la varianza en el 2.º eje es mucho menor que en el 1.º, ordenar por proyección sobre el eje principal.
   - **Círculo / anillo**: ajuste de círculo por mínimos cuadrados. Si el residuo es bajo, ordenar por ángulo y el camino queda **cerrado**.
   - **Disperso**: camino abierto que minimiza la distancia total (vecino más cercano + mejora 2-opt; con N ≤ 30 es instantáneo).
   - **Grilla**: detectar filas y columnas con clustering → camino en zigzag ("serpentina").
3. **Camino suave**: spline Catmull-Rom centrípeta que pasa por los centroides, con la **longitud de arco** parametrizada para mover cosas a velocidad constante.
4. **Huecos**: para cada tramo del camino, la longitud que queda fuera de pantallas (donde lo dibujado es invisible). Es clave para el diseño de las escenas.

> 🎨 **Principio de diseño de las escenas: las "islas".** Lo que se dibuja en los huecos entre pantallas no se ve. La magia aparece cuando **algo sale de una pantalla y entra en otra exactamente donde y cuando debe**. El cerebro completa el recorrido invisible. Toda escena debería aprovechar esos cruces.

---

## 8. Catálogo de escenas procedurales

Todas reciben `(layout, semilla, t)` y se dibujan en el lienzo.

| # | Escena | Idea | Usa del layout |
|---|---|---|---|
| 1 | **Río de luz** | Partículas brillantes que fluyen siguiendo el camino como un río; se arremolinan dentro de cada pantalla y "caen" de una a la siguiente | Camino + huecos |
| 2 | **Vendaval** | Hojas, papelitos y confeti arrastrados por un campo de viento (curl noise) con una corriente principal a lo largo del camino. Cada tanto, una ráfaga los vuela de pantalla en pantalla | Camino + áreas |
| 3 | **Serpiente** | Una serpiente que recorre las pantallas, se come frutas que aparecen en ellas y crece. En los huecos "se sumerge" | Camino (cerrado = loop infinito) |
| 4 | **Gran Premio** | Pista de carreras por el camino; 4-6 autos con carrera pre-guionada (adelantamientos, un trompo). La pantalla de llegada muestra la bandera a cuadros y el podio | Camino; la última pantalla = meta |
| 5 | **Saltarín** | Un personaje que corre por cada pantalla como si fuera una plataforma. Si la siguiente está cerca, pega un saltito; si está lejos, toma carrera y hace un salto largo. Si está **muy** lejos, usa un resorte o un cañón. Si en el camino hay una pantalla rotada, la usa como rampa | Huecos + orientación de cada pantalla |
| 6 | **Pecera** | Cada pantalla es una ventana a un mismo acuario: peces que nadan entre pantallas y un pulpo que asoma un tentáculo de una a otra | Áreas + huecos |
| 7 | **Fuegos artificiales** | Un cohete sale de una pantalla, sube y explota cubriendo varias a la vez | Distribución espacial |
| 8 | **Dominó cósmico** | Fichas que caen en cadena siguiendo el camino, con una bolita que salta los huecos para seguir la reacción | Camino + huecos |
| 9 | **Rayo** | Arcos eléctricos que saltan entre pantallas vecinas (grafo de cercanía) con flashes sincronizados | Grafo de vecinos |
| 10 | **Ola de nombres** | Los nombres de los participantes recorren las pantallas como un cartel luminoso | Camino + nombres de la sala |

**Primeras 3 recomendadas:** Río de luz (fácil y muy vistosa), Saltarín (la más "inteligente"; muestra que la app *entiende* dónde está cada cosa) y Gran Premio (narrativa + final con ganador).

### Motor de escenas

```ts
interface Escena {
  id: string;
  preparar(layout: Layout, semilla: number): Guion;   // solo en el director; resultado serializable
  crear(ctx: ContextoRender, guion: Guion): Instancia; // en cada pantalla
}
interface Instancia {
  actualizar(t: number): void;   // t en segundos desde startAt; función pura de t
  destruir(): void;
}
```

---

## 9. Recalibración en vivo (fase avanzada)

Objetivo: si alguien mueve un dispositivo durante la reproducción, que la animación se reacomode sola.

**Estrategia combinada (de más barata a más cara):**

1. **Detectar el movimiento en el propio dispositivo** con `DeviceMotionEvent`, usando el acelerómetro y el giroscopio. En iOS hace falta `DeviceMotionEvent.requestPermission()` dentro de un gesto (el toque de "Estoy listo") y HTTPS. Umbral de aceleración/rotación → evento `moviendo`; reposo durante ~400 ms → evento `quieto`.
2. **Predicción inmediata**: con el giroscopio se integra la rotación alrededor del eje perpendicular a la pantalla y se aplica una corrección aproximada a `H_i` mientras se mueve. Si está muy movido, el dispositivo baja la opacidad (fade) para no mostrar basura. Los sensores no alcanzan solos: el giroscopio no sabe alrededor de qué punto se giró, y un desplazamiento sobre la mesa no se puede medir (integrar dos veces el acelerómetro acumula centímetros de error en menos de un segundo). Por eso siempre termina en el paso 3.
3. **Re-detección dirigida**: al quedar quieto, el dispositivo **muestra su patrón por ~150-250 ms** (un "flash" que se puede disimular con un efecto de glitch o de destello en la escena). La cámara del director, que sigue activa y sabe **qué ID buscar y cuándo**, lo detecta y recalcula `H_i`. La nueva matriz se difunde y la escena sigue.
4. **Alternativa sin flash: marcadores permanentes**. Las escenas tienen un "marco" estético con marcadores chicos en las esquinas (un look sci-fi / HUD). El director los rastrea en continuo. Es más robusto pero condiciona la estética.
5. Si cambia la **forma** del layout (por ejemplo, de fila a círculo), las escenas que dependen del camino recalculan el guion "desde el instante actual" con una transición suave.

Requisito práctico: el director **en un soporte fijo**. Si el director mueve su cámara, cambian *todas* las homografías: eso es una recalibración total, que también se puede hacer automáticamente detectando su propio movimiento con sus sensores.

---

## 10. Protocolo de mensajes (borrador)

```ts
// Cliente → Servidor
join        { roomCode, nombre, viewport: {w, h, dpr}, ua }
ready       { }                                   // tocó "Estoy listo"
claimDirector { }
calibrationResult { photo: {w,h}, devices: { [deviceId]: { H: number[9], quad: number[8], error, status } } }
setFraming  { transform: number[9] }              // encuadre del contenido en el lienzo
selectContent { type: 'video'|'scene', src?, sceneId?, guion?, semilla? }
play        { startAt }   pause { at }   stop { }
motion      { state: 'moving'|'still' }
assetReady  { contentId }
clockPing   { t0 }

// Servidor → Cliente
roomState   { phase, devices[], directorId, content?, startAt? }
showPattern { markerIds: number[], layout: '1x2'|'2x1'|'2x2' }
calibrationFeedback { status, hint? }             // por dispositivo
homography  { H: number[9] }                      // la de ESTE dispositivo
clockPong   { t0, tServer }
```

**Modelo de la sala (servidor, en memoria):**

```ts
Room {
  code: string; createdAt; hostId;
  phase: 'lobby' | 'calibrating' | 'ready' | 'playing';
  devices: Record<id, { nombre, color, numero, viewport, ready, status, H?, connected }>;
  directorId?: string;
  content?: Contenido; framing?: Mat3; startAt?: number;
}
```

`Room` vive en el storage del Durable Object y sobrevive a la hibernación. Los sockets no se guardan en el estado: se recuperan con `ctx.getWebSockets()` y cada uno lleva su `deviceId` en el *attachment*.

Mensajes de señalización WebRTC para pasar videos propios: `rtcSignal { to, data }`. El DO solo los reenvía.

Las salas expiran a las 2 h de inactividad (alarma del DO). Si un dispositivo se reconecta (se apagó la pantalla, se cortó el WiFi), recupera su identidad con un id + secreto en `sessionStorage` y **conserva su homografía** mientras su viewport no haya cambiado. Las conexiones se mantienen con un `ping` cada 15 s, respondido por el runtime sin despertar al Durable Object, y una alarma cierra las que dejaron de responder.

---

## 11. Estructura del repo

```
vitral/
├─ apps/
│  ├─ web/                  # Vite + Svelte + Three.js
│  │  ├─ src/
│  │  │  ├─ routes/         # Inicio, Sala, Pantalla, Director
│  │  │  ├─ net/            # cliente WS, reloj sincronizado
│  │  │  ├─ calibration/    # patrón, worker de detección, homografías
│  │  │  ├─ render/         # renderer con proyección H⁻¹, video sync
│  │  │  ├─ scenes/         # río, saltarín, gran premio, ...
│  │  │  └─ sensors/        # wake lock, fullscreen, device motion
│  │  └─ public/videos/     # demos
│  └─ rooms/                # Cloudflare Worker + Durable Object (wrangler.toml)
├─ packages/
│  └─ shared/               # protocolo (zod), geometría (homografías, splines, layout), PRNG
├─ tools/
│  └─ synthetic-photos/     # generador de fotos sintéticas para tests
├─ .github/workflows/       # ci.yml, deploy.yml
└─ PLAN.md
```

La geometría vive en `shared` porque es pura, testeable, y la usan tanto el director como las pantallas.

---

## 12. Estrategia de testing

- **Unitarios (Vitest)**: DLT y homografía (ida y vuelta, ruido, RANSAC con outliers), embebido en la 4×4, análisis de layout (fila, círculo y grilla generados), splines, sincronización de reloj con latencias simuladas.
- **Fotos sintéticas** (gran herramienta): una escena Three.js con N "celulares" virtuales en poses conocidas sobre una mesa, mostrando sus patrones, renderizada desde una cámara virtual con ruido, blur y reflejos. Con eso se corre la detección y se compara contra las homografías reales. Es un test de regresión de la calibración que **no necesita celulares**.
- **E2E (Playwright)**: N contextos de navegador como pantallas + uno como director con cámara falsa (`--use-file-for-fake-video-capture=foto-sintetica.y4m`). Verifica el flujo completo: unirse → calibrar → play.
- **Prueba real**: un set fijo de 3-4 dispositivos propios (Android + iPhone + tablet) para cada hito.

---

## 13. Roadmap por fases

### Fase 0 — Spike de la magia (1-2 fines de semana) ✅
**Objetivo: probar lo riesgoso antes de construir nada lindo.**
- Página que muestra marcadores con IDs fijos según `?id=n`.
- Página de cámara que detecta, calcula `H_i` y muestra el overlay.
- Copiar a mano las matrices y mostrar una **imagen estática** deformada en 2-3 celulares.
- ✅ Éxito = desde el punto de la foto, la imagen se ve continua entre pantallas.

### Fase 1 — MVP jugable ✅
- Servidor de salas, QR, roles, reconexión.
- Flujo de calibración completo con feedback por dispositivo.
- Reloj sincronizado + arranque programado.
- Contenido: imagen y video (presets) con corrección de deriva.
- Editor de encuadre del director.
- Deploy: GitHub Pages + Worker de salas con GitHub Actions.

### Fase 2 — Escenas procedurales
- Análisis de layout + spline. ✅
- Motor de escenas + Río de luz ✅, Saltarín ✅ y Gran Premio ✅.
- Detección refinada: subpíxel por contorno con la foto a resolución completa, RANSAC y acumulación temporal. ✅
- Audio sincronizado y "posicional": cada escena calcula sus eventos (saltos, resorte, cometas, largada, autos que pasan, llegada) y suena el dispositivo donde ocurren, con sonidos sintetizados con Web Audio. El sonido se habilita con el toque de "Estoy listo". ✅
- Control de volumen o silencio desde el director.
- Gran Premio como carrera de verdad: pilotos con personalidad (velocidad en recta, agarre en curva, frenada, agresividad, desgaste), trazada ideal, rebufo, ataques y defensas, errores (irse largo) y trompos con motivo visible (pisar la grava o un toque rueda con rueda, con chispas) con humo y huellas, sonido de motor de F1 con efecto Doppler, luces de freno y tabla de posiciones con vuelta más rápida en el semáforo. ✅
- Gran Premio: entorno (pasto cortado, grava en las curvas cerradas, tribuna con público que festeja, boxes por equipo, árboles, sombras con sol fijo), ruedas que doblan y gomas que ruedan, y chicanas en las rectas largas. ✅
- Gran Premio: con pantallas en fila o dispersas, el circuito es un 8 con puente (si el cruce entra limpio), así en la segunda mitad las curvas giran para el otro lado. ✅
- Interactividad sin romper la sincronía: cada pantalla maneja un auto del Gran Premio y, tocándola, le da hasta 3 turbos por carrera (más rápido unos segundos, pero se equivoca más). El toque hace efecto 0,6 s en el futuro y todas las pantallas recalculan esa vuelta igual. ✅
- Saltarín como juego de plataformas: cada pantalla es un mundo (noche, atardecer, bosque, nieve, desierto, volcán) con montañas en paralaje y clima; personaje con vincha al viento, manos y caras; huecos grandes con resorte, cañón o portal, bajadas en tirolesa; pinches, bichos para pisar y monedas. Un "ding" al tocar "Estoy listo" confirma que hay sonido. ✅
- Saltarín con vueltas que no se repiten: cada vuelta recorre las pantallas en otro orden (casi siempre a una vecina, a veces a una lejana), la meta aparece en una pantalla al azar y la vuelta siguiente arranca desde ahí. Lo de cada pantalla queda hasta que el personaje vuelve a pasar y ahí cambia. ✅
- Saltarín interactivo: cada pantalla tiene una estrella en el aire; tocarla la deja lista y el personaje salta a agarrarla cuando pasa (así no importa la demora del toque); cada pantalla cuenta las suyas. ✅
- Saltarín: contador de monedas en la esquina de cada pantalla, igual en todas, con un saltito en la pantalla donde se agarra cada moneda. ✅
- Saltarín: plataformas móviles.
- Agujero negro: la malla del espacio-tiempo, un piso en perspectiva que se pierde en el horizonte, se hunde como una sábana elástica donde hay masa. Cada pantalla tiene a ratos una masa de su tamaño que se evapora (la vida crece con el cubo de la masa, como en la radiación de Hawking) y en la más grande hay un agujero negro permanente con disco de acreción y materia que cae en espiral. La malla se corre pero los pozos quedan quietos, y lo que queda tapado se ve tenue. ✅
  - Mantener apretada la pantalla suma una masa: una esfera del color de la pantalla crece bajo el dedo y al soltar se hunde en la malla; cuanto más se mantiene, más grande y más dura. El toque viaja con el punto, el arrastre y la duración. ✅
  - El director la encuadra como a la imagen de prueba (correrla y agrandarla, sin girarla): así puede bajar el horizonte hasta las pantallas. Los toques viajan ya llevados a la malla, así ningún encuadre posterior los mueve. ✅
  - Deslizar y mantener lanza un planeta desde donde se apoyó el dedo, con la velocidad que marca la flecha: rueda por la pendiente de la malla y termina tragado por un pozo, escapado de la pared o en órbita. Se simula con paso fijo de 1/120 s, leapfrog y solo operaciones exactas, así todas las pantallas llegan al mismo planeta sin mandarse posiciones. ✅
- Rayo: tormenta con nubes y lluvia, rayos que saltan entre pantallas vecinas e iluminan las nubes, con chasquido y trueno; tocar tu pantalla lanza un rayo de tu color hacia una vecina. ✅
- Ola de nombres: un cartel de LEDs que corre por todas las pantallas en el orden del camino, con los nombres de la sala cada uno en el color de su pantalla, ondulando como una bandera. ✅
- Serpiente: va de fruta en fruta por las pantallas, crece con cada una y se sumerge en los huecos; tocar tu pantalla le pone una fruta ahí. ✅
- Río de luz interactivo: tocar tu pantalla manda por el río una ola de tu color que sale de tu pantalla hacia los dos lados. ✅
- Fuegos artificiales: cohetes que salen del pie de las pantallas (sobre una ciudad recortada) y explotan cubriendo varias, en peonía, anillo, sauce, dos colores o destellos, con silbido y estruendo; cada 45 s, un gran final. Tocar tu pantalla lanza un cohete de tu color desde ahí. ✅

### Fase 3 — Pulido "wow"
- PWA (pantalla completa en iPhone), animaciones de UI, sonidos.
- Vista del director con cámara en vivo durante la reproducción.
- Subir video propio: se transfiere P2P por WebRTC desde el director, con el DO como señalización. Si algún día hiciera falta storage, la opción es Cloudflare R2.
- Más escenas del catálogo.

### Fase 4 — Recalibración en vivo
- Giroscopio: el giro sobre la mesa se corrige en vivo, sin cámara. ✅
- Estado "movida" (inclinada o sin lecturas de los sensores): se atenúa y avisa al director. ✅
- Que la corran sobre la mesa no se detecta: el acelerómetro de un celular no da una distancia confiable (probado y descartado).
- Flash de patrón + re-detección dirigida con la cámara del director, para corregir desplazamientos.
- Opción de marco con marcadores permanentes.

### Fase 5 — Ideas futuras
- **Modo interactivo**: tocar tu pantalla afecta al mundo compartido (soplar hojas, frenar un auto, hacer saltar al personaje). Requiere estado autoritativo en el director o en el servidor.
- **Pseudo-3D**: estimar el plano de la mesa con la pose de cada pantalla (descomposición de la homografía + FOV aproximado) para mostrar objetos que "flotan" sobre la mesa desde el punto de vista.
- Grabar el resultado desde la cámara del director y compartirlo.

---

## 14. Riesgos y limitaciones conocidas

| Riesgo | Impacto | Mitigación |
|---|---|---|
| iPhone sin Fullscreen API en elementos | Las barras del navegador ocupan lugar | Funciona igual (se calibra el viewport); PWA para pantalla completa real |
| El viewport cambia (rotación, barra que aparece) | La homografía queda inválida | Detectar el `resize` → avisar "recalibrar" |
| Modo ahorro de batería: rAF a 30 fps, CPU limitada | Animación entrecortada | Escenas livianas; aviso en el lobby |
| Celulares viejos con video HD | Drops de frames | Videos en 720p; calidad adaptativa |
| Calentamiento / throttling | Caída de fps tras varios minutos | Sesiones cortas (las demos duran 1-3 min) |
| Se ve bien **solo** desde el punto de vista | Los demás lo ven "raro" | Es parte del encanto (anamorfosis): vista del director + que la gente se turne |
| Pantallas con brillo o color distintos | Costuras visibles | Calibración de brillo opcional (fase 3): cada pantalla muestra gris y la cámara mide |
| Pantallas curvas o plegables | La homografía no es exacta | Fuera de alcance |
| El Durable Object hiberna y pierde la memoria | Sala "olvidada" a mitad de la sesión | Estado en el storage SQLite + `serializeAttachment` (sección 3) |
| Cambian los límites del plan Free de Cloudflare | El servicio se corta o empieza a cobrar | Verificarlos al arrancar; el uso esperado está órdenes de magnitud por debajo |
| Wi-Fi de invitados con aislamiento de clientes | El P2P (videos propios) no conecta | El resto funciona porque va por la nube; los videos propios usan servidores STUN públicos y avisan si falla |

---

## 15. Próximos pasos concretos

1. Inicializar el monorepo (pnpm + Vite + Svelte + TS + Vitest) y `git init`.
2. Crear el repo público `juanrferreyra/vitral`, activar Pages con la fuente "GitHub Actions" y subir `ci.yml` + el deploy de la web.
3. **Fase 0, spike**: `packages/shared/geometry` (DLT + homografía + tests) → página de marcadores → página de detección → imagen estática deformada. El spike no necesita servidor: las matrices se pasan a mano o por URL.
4. Probarlo con 2-3 celulares propios, directamente en GitHub Pages o vía `cloudflared`.
5. Crear la cuenta de Cloudflare + un API token y arrancar `apps/rooms` (Durable Object) al comenzar la Fase 1.
