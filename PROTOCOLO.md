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
