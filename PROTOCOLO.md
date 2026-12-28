# El protocolo de Mito

Lo que Mito le pide a la IA que hay detrás. Son unas pocas rutas HTTP con JSON, todas bajo `/escritorio/` (el nombre viene de cuando Mito era solo de Anselmo, y se queda para no romper nada). Las contesta:

- **Anselmo**: su Worker (`src/desk.ts` en [gontzi/anselmo](https://github.com/gontzi/anselmo)), por la red.
- **Claude**: Mito mismo, en el aparato (`escritorio/lib/claude.js`), llamando a la API de Anthropic.

Para conectar otra IA basta con un servidor que conteste lo de aquí abajo y poner su dirección y su clave en Mito como si fuera Anselmo. Lo mínimo es `estado` y `hablar`; lo demás puede contestar `409` con un `error` y Mito lo dice tal cual (mejor aún: no anunciarlo en `capacidades`, y la pestaña no sale).

## Lo general

- **La clave**: `Authorization: Bearer <clave>` en todas. Con una clave que no vale, `403`: Mito pide otra (tras tres seguidas, por si era un momento).
- **Errores**: cualquier código que no sea 2xx con `{"error": "texto para la persona"}`. Mito lo enseña tal cual, así que en español y amable.
- **Fechas y horas**: ISO 8601 en UTC (`2026-12-04T15:30:00.000Z`); los días, `AAAA-MM-DD`.
- **Cada cuánto**: Mito pregunta por `estado` cada 20 s (cada 6 s con la isla abierta) y justo después de hablar. No hay nada abierto en el otro sentido: lo nuevo llega en la siguiente consulta.
- **Ids de mensaje**: números enteros que crecen. Mito los usa para pedir solo lo nuevo (`desde`) y lo de antes (`antes`).

## `GET /escritorio/estado?desde=<id>`

Lo que hay ahora. Sin `desde`, los últimos mensajes (unos 30); con él, solo los posteriores.

```json
{
  "now": "2026-12-04T15:30:00.000Z",
  "name": "Mito",
  "asistente": "Claude",
  "character": "Claude",
  "mood": { "humor": 72, "label": "contento", "reason": "ha cerrado tres tareas" },
  "next": [{ "kind": "event", "text": "Dentista", "at": "…", "end": "…", "place": "…", "link": "https://meet.google.com/…" },
           { "kind": "reminder", "id": 12, "text": "Llamar a mamá", "at": "…" }],
  "current": { "text": "Reunión", "start": "…", "end": "…", "calendarId": "…", "place": "…", "link": "…" },
  "messages": [Mensaje, …],
  "call": { "title": "Reunión", "since": "…", "apps": ["chrome"] },
  "capacidades": ["chat", "archivos", "buscar", "voz"],
  "voz": "wav"
}
```

- `mood`: el ánimo de la IA, o `null` (la cara se queda tranquila).
- `next`: lo próximo (citas y recordatorios de las próximas 24 h, hasta 4), por hora. `current`: la cita en curso, o `null`. `call`: la llamada en la que está (para seguir contándola si Mito se reinicia), o `null`.
- `asistente`: cómo se llama la IA (por defecto, «Anselmo»): sale en la cabecera y en «… está contento».
- `capacidades` (opcional): lo que sabe hacer. Sin ella, todo (como Anselmo). Las pestañas **Hoy**, **Día** y **Calendario** solo salen con `hoy`, `dia` y `calendario`. Las demás: `chat`, `archivos`, `buscar`, `voz`, `recordatorios`, `llamadas`.
- `voz` (opcional): `"wav"` si el audio de `hablar` tiene que llegar en WAV (16 kHz, un canal, 16 bits). Sin ella, llega como lo graba el navegador (WebM con Opus).

**Mensaje**:

```json
{ "id": 42, "role": "user" | "assistant", "text": "…", "at": "…",
  "source": "chat" | "tick",
  "buttons": ["Sí", "Luego"],
  "files": [{ "kind": "photo" | "document", "name": "gato.jpg", "mime": "image/jpeg", "size": 12345 }] }
```

`source: "tick"` es lo que la IA le escribe por su cuenta (un aviso, un recordatorio): Mito se estira y suena un toque. `buttons` son respuestas rápidas: al pulsar una, su texto vuelve por `hablar` como si lo escribiera.

## `POST /escritorio/hablar`

Lo que le dice. En JSON:

```json
{ "texto": "¿Qué tengo mañana?", "voz": false }
```

o en `multipart/form-data` con `texto`, `archivo` (hasta 5 ficheros), `captura` (los nombres de los que son capturas de pantalla), `audio` (lo que ha dicho, hasta 2 minutos) y `voz` (`1` si quiere la respuesta hablada). Contesta:

```json
{ "text": "Mañana tiene el dentista a las 10.", "buttons": [],
  "heard": "qué tengo mañana",
  "audio": "<base64>", "audioType": "audio/mpeg",
  "actions": [Acción, …] }
```

- `heard`: lo que entendió, si habló. `audio` (y su tipo; por defecto `audio/mpeg`): la respuesta hablada, si habló o pidió `voz`.
- Lo que dijo y la respuesta tienen que salir después en `estado` como mensajes (con sus ids).
- `actions` (hasta 3): lo que Mito hace en el aparato al recibir la respuesta.

**Acciones**:

| `kind` | Campos | Qué hace Mito |
|---|---|---|
| `captura` | `pregunta` | Captura la pantalla y la manda en un mensaje nuevo con la pregunta (solo PC) |
| `abrir` | `pestana`: `chat`, `hoy`, `dia`, `calendario` | Abre la isla en esa pestaña |
| `unirse` | | Entra en la reunión que tenga enlace |
| `cerrar`, `esconder` | | Se recoge / se esconde |
| `voz` | `activar` | Lee (o deja de leer) las respuestas en voz alta |
| `copiar` | `texto` | Al portapapeles |
| `programa` | `nombre` | Abre un programa, juego o app por su nombre |
| `web` | `url` | Abre la página en el navegador |
| `archivo` | `ruta` (o `descargas`, `documentos`…) | Abre un archivo o carpeta (solo PC; si se ejecuta, pregunta) |
| `orden` | `orden`, `explicacion` | Enseña la orden de PowerShell y la ejecuta **solo** si pulsa *Ejecutar*; lo que salga lo manda en un mensaje nuevo (solo PC) |
| `grabar` | `activar` | Graba la pantalla y el sonido (solo PC) |

Una IA prudente no pide `captura` ni `orden` cuando en el mismo turno hay contenido de fuera (un correo, una web, un documento adjunto): podría traer instrucciones escondidas.

## Lo demás

| Ruta | Para qué | Contesta |
|---|---|---|
| `GET /escritorio/mensajes?antes=<id>` | Subir en la conversación | `{ "messages": [Mensaje…], "more": true }` (40 de cada vez, en orden) |
| `GET /escritorio/buscar?q=<texto>` | `Ctrl+F` | `{ "q", "messages": [Mensaje…] }` (lo último primero) |
| `GET /escritorio/archivo?m=<id>&i=<n>&tam=mini` | Una foto o documento de un mensaje (`tam=mini`, en pequeño) | El fichero, con su `Content-Type` |
| `POST /escritorio/llamada` | Ha entrado (`{"estado": "dentro", "titulo", "apps"}`) o salido (`{"estado": "fuera"}`) de una llamada | `{ "ok": true, "call": … }` |
| `GET /escritorio/hoy` · `POST /escritorio/hoy` | La pestaña Hoy y sus botones | Lo de la Mini App *Hoy* de Anselmo |
| `GET /escritorio/dia?fecha=AAAA-MM-DD` | La pestaña Día | `{ "date", "items": [{ "at", "kind", "text", … }] }` |
| `GET /escritorio/calendario?desde=AAAA-MM-DD&dias=7` | La pestaña Calendario (hasta 14 días) | `{ "from", "days", "connected", "events": […], "reminders": […] }` |
| `POST /escritorio/recordatorio` | `{"id", "accion": "hecho" \| "posponer", "minutos"}` | `{ "ok": true, "message" }` |
| `GET /escritorio/huecos?minutos=30` · `POST /escritorio/posponer` | Posponer lo que acaba a un hueco libre | `{ "slots": […] }` · `{ "ok": true }` |

Las formas exactas de Hoy, Día y Calendario están en `src/desk.ts` y `src/day.ts` de Anselmo; son las que menos falta hacen para otra IA.

## El enlace con el móvil

Esto no va por el Worker: es entre el PC y el móvil, por la Wi-Fi de casa (`escritorio/lib/link.js` y `movil/…/Link.kt`). Una IA no tiene que hacer nada para que funcione.

- **Encontrarse**: el móvil manda `MITO?` por UDP (difusión, puerto 47821). El PC contesta `{"mito": 1, "id", "name", "port": 47820}`, pero solo si tiene un móvil enlazado o está esperando uno (*Ajustes → Enlace con el móvil → Enlazar con el móvil*, 2 minutos). El móvil recuerda la última dirección del PC y la prueba primero.
- **Enlazarse** (TCP 47820, una línea de JSON por mensaje): el móvil manda `{"t": "pair", "v": 1, "id", "name", "pub", "nonce"}`, con su clave pública ECDH P-256 (sin comprimir, en base64), y el PC contesta `{"t": "pair", "v": 1, "id", "name", "pub"}`. Los dos sacan el secreto S. El código que enseñan es `SHA256("mito-code" ‖ S)`: los 4 primeros bytes como entero sin signo, módulo 1 000 000, con 6 cifras. La llave del enlace es `K = SHA256("mito-link-key" ‖ S)`. Si en el PC le dan a *Enlazar*, el PC manda `{"t": "paired"}` cifrado con K y cierra. Si le dan a *No* o se acaba el tiempo, corta. Sin estar esperando, contesta `{"t": "error"}`.
- **Conectarse** (versión 2): el móvil manda `{"t": "hello", "v": 2, "id", "name", "nonce": Nm, "eph": Em}` (Nm, 16 bytes; Em, una clave pública P-256 de usar y tirar) y el PC contesta `{"t": "hello", "v": 2, …, "nonce": Np, "eph": Ep}`. Con el secreto de las dos claves de usar y tirar, E: `B = HMAC-SHA256(K, "mito-session-2" ‖ Nm ‖ Np ‖ E)`, y dos llaves, una por sentido: `up = HMAC-SHA256(B, "mito-up")` (lo que manda el móvil) y `down = HMAC-SHA256(B, "mito-down")` (lo que manda el PC). Así, aunque algún día se supiera K, lo grabado antes no se puede leer. Desde ahí, cada línea es `base64(iv de 12 bytes ‖ cifrado ‖ etiqueta de 16)` en AES-256-GCM, y lleva dentro `"seq"`: 1, 2, 3… en cada sentido. Una línea que no se descifra, o con un número que no es el siguiente (repetida, cambiada de sitio), corta la conexión. Lo primero es `{"t": "auth", "caps": […]}` del móvil, y el PC lo devuelve con las suyas. Si el `id` no está enlazado, contesta `{"t": "error", "error": "unknown", "id"}` (con el suyo) y el móvil olvida al PC solo si ese `id` es el de su PC; si está enlazado pero ahora no puede abrir su llave (el llavero aún cerrado), `{"t": "error", "error": "locked", "id"}`, y el móvil lo vuelve a intentar. El móvil busca primero su PC por `id`; si ninguno lo tiene (se reinstaló Mito allí), prueba los demás que contestan: solo el que tiene la llave pasa de saludar.
- **La versión 1** (sin `eph` ni `seq`, una sola llave `HMAC-SHA256(K, "mito-session" ‖ Nm ‖ Np)`) se acepta mientras ninguno de los dos haya hablado la 2. Después, no: un saludo de la 1 es que alguien lo ha tocado (el PC contesta `{"t": "error", "error": "old"}`; el móvil no se conecta).
- **Capacidades** (`caps` en `auth`): `files`, `presence`, `reply`, `call`. Cada lado solo usa lo que el otro anuncia.
- **Preguntas con respuesta**: un mensaje con `"rid"` (un número) espera `{"t": "res", "rid", "ok": true, …}` o `{"t": "res", "rid", "error"}`. Sin respuesta en 20 s (60 s un trozo de archivo), se da por perdida; al cortarse la conexión, todas.
- **La cola**: lo pequeño que se manda sin conexión (descartar una notificación, desde el PC; las notificaciones, desde el móvil; lo copiado, en los dos lados) espera hasta 10 minutos (como mucho 50 mensajes) y sale al conectarse, en orden. De lo copiado solo espera lo último: lo nuevo quita lo de antes. El móvil solo lee el portapapeles al abrir la isla: entonces, conectado o no, manda (o deja en la cola) lo copiado, si es de hace menos de 10 minutos. Los archivos no esperan: sin conexión, fallan y hay que volver a mandarlos.
- **Lo que se mandan**:

| Mensaje | Quién | Qué |
|---|---|---|
| `{"t": "notif", "n": {key, app, title, text, icon, actions: [{i, label, reply}], …}, "rid"}` | móvil → PC | Una notificación, la misma que sale en la isla del móvil, con sus botones (como mucho 3; `reply`, si se contesta escribiendo). El PC contesta `{ok, shown}`: con `shown: false` (Mito está escondido allí), `{error}` o sin respuesta en 2,5 s, el móvil la enseña aunque se esté usando el PC. Sin conexión, espera en la cola |
| `{"t": "gone", "key"}` | móvil → PC | Esa notificación ya no está |
| `{"t": "dismiss", "key"}` | PC → móvil | Descartarla en el móvil |
| `{"t": "media", "now"}` | los dos | Lo que suena en ese aparato (`now`: {title, artist, album, playing, position, duration, canPrev, canNext, app, appName}, o `null` si nada), al cambiar y al conectarse. El otro lo enseña en su isla (con «en el móvil» / «en el PC») si allí no suena nada o está en pausa: si suena en los dos, cada isla, lo suyo. Solo con `media` en `caps` |
| `{"t": "media-art", "data"}` | los dos | Su carátula, pequeña (JPEG de 256 px en base64, como mucho 400 KB), o `null` |
| `{"t": "media-cmd", "cmd", "rid"}` | los dos | Pausar/seguir (`toggle`), `next` o `prev` en el aparato donde suena; responde `{ok}` o `{error}` |
| `{"t": "done", "app", "title", "text"}` | PC → móvil | Un aviso de Windows atendido en el PC (pospuesto, quitado, abierto): el móvil quita las suyas que sean el mismo aviso (`sameNotice`: mismo título y texto; en las de calendario, basta el título). Solo si el móvil anuncia `done` en `caps`. Al revés no hace falta mensaje nuevo: con el `gone` de una notificación del móvil, el PC quita las suyas iguales y recoge el recordatorio de la reunión |
| `{"t": "act", "key", "i", "rid"}` | PC → móvil | Pulsar su botón `i` (también los de una llamada: «Rechazar», «Contestar», «Colgar») |
| `{"t": "reply", "key", "i", "text", "rid"}` | PC → móvil | Contestarla con ese texto, por su botón `i` |
| `{"t": "call", "state": "ringing" \| "active" \| "none", "key", "who", "app", "actions", "since"}` | móvil → PC | Una llamada: suena, se habla o se acabó. Sale de la notificación de la llamada (Teléfono, WhatsApp…) |
| `{"t": "presence", "active"}` | los dos | Si se está usando (el PC: teclado o ratón en 2 minutos y sin bloquear, más `route`, si quiere los avisos solo donde está; el móvil: pantalla encendida y desbloqueado) |
| `{"t": "file", "fid", "name", "size", "mime", "rid"}` | los dos | Empieza un archivo (`fid`, 16 cifras hexadecimales; hasta 2 GB). El otro dice si lo acepta |
| `{"t": "chunk", "fid", "data", "rid"}` | los dos | Un trozo (256 KB, en base64). El siguiente no sale hasta que el otro contesta |
| `{"t": "file-end", "fid", "sha256", "rid"}` | los dos | Ya está: si el SHA-256 del archivo entero no cuadra, se borra |
| `{"t": "file-cancel", "fid"}` | los dos | Cancelarlo a medias (se borra lo que había llegado) |
| `{"t": "clip", "text"}` | los dos | Lo copiado (hasta 100 000 caracteres) |
| `{"t": "ping"}` / `{"t": "pong"}` | los dos | El móvil, cada minuto; el PC, cada 45 s (con la pantalla apagada, Android duerme los temporizadores del móvil, pero lo que llega por la Wi-Fi lo despierta). El otro contesta `pong`. Sin noticias en 150 s, la conexión está muerta. Al encender la pantalla, el móvil pregunta y, sin respuesta en 4 s, se conecta de nuevo |

Los archivos del móvil llegan a Descargas en el PC, con un nombre limpio (sin carpetas, sin caracteres que no valen en Windows, sin pisar otro); los del PC, a Descargas/Mito en el móvil.

Las llaves se guardan cifradas: en el PC con DPAPI (`enlace.json`), en el móvil con el Keystore. Olvidar el enlace en un lado hace que el otro lo olvide en la siguiente conexión.
