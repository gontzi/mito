// Lo único que la página puede pedir al proceso principal. La clave no pasa nunca por aquí.

const { contextBridge, ipcRenderer, webUtils } = require("electron");

const on = (channel) => (fn) => {
  const handler = (_e, data) => fn(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("anselmo", {
  /** El tamaño de la isla: la ventana solo coge el ratón (y lo que se suelta) ahí. */
  shape: (s) => ipcRenderer.send("shape", { w: Number(s.w), h: Number(s.h), open: Boolean(s.open) }),
  /** Que pregunte ya al Worker (después de cambiar algo). */
  refresh: () => ipcRenderer.send("refresh"),
  /** La isla se abre o se cierra (para el foco y para preguntar más a menudo). */
  setOpen: (open) => ipcRenderer.send("open", Boolean(open)),
  /** Le habla: texto, ficheros ({name, type, data, screenshot}) o un audio ({type, data}); voice pide la respuesta hablada. */
  talk: (msg) =>
    ipcRenderer.invoke("talk", {
      text: String(msg.text ?? ""),
      files: (msg.files ?? []).map((f) => ({ name: String(f.name), type: String(f.type), data: f.data, screenshot: Boolean(f.screenshot) })),
      audio: msg.audio ? { type: String(msg.audio.type), data: msg.audio.data } : null,
      voice: Boolean(msg.voice),
    }),
  screenshot: () => ipcRenderer.invoke("screenshot"),
  /** Lo que le pidió a Mito y hace el proceso principal: {kind: "esconder"} o {kind: "voz", activar}. */
  act: (a) => ipcRenderer.invoke("act", { kind: String(a?.kind), activar: a?.activar === true }),
  /** Huecos libres para posponer algo de tantos minutos. */
  slots: (minutes) => ipcRenderer.invoke("slots", Number(minutes)),
  /** Ponerlo otra vez en el calendario: {titulo, inicio, minutos, calendario}. */
  postpone: (p) => ipcRenderer.invoke("postpone", { titulo: String(p.titulo), inicio: String(p.inicio), minutos: Number(p.minutos), calendario: p.calendario ? String(p.calendario) : null }),
  openLink: (url) => ipcRenderer.invoke("openLink", String(url)),
  copy: (text) => ipcRenderer.invoke("copy", String(text)),
  /** En el PC: abrir un programa, una página o un archivo, o ejecutar una orden (esta, ya confirmada). */
  pc: (a) =>
    ipcRenderer.invoke("pc", {
      kind: String(a?.kind),
      nombre: String(a?.nombre ?? ""),
      url: String(a?.url ?? ""),
      ruta: String(a?.ruta ?? ""),
      orden: String(a?.orden ?? ""),
      confirmado: a?.confirmado === true,
    }),
  /** Grabar la pantalla: empezar (con el título para el fichero), los trozos, parar y enseñarla en su carpeta. */
  recStart: (title) => ipcRenderer.invoke("rec-start", String(title ?? "")),
  recChunk: (buf) => ipcRenderer.invoke("rec-chunk", buf),
  recStop: () => ipcRenderer.invoke("rec-stop"),
  recShow: () => ipcRenderer.invoke("rec-show"),
  /** Las llamadas del PC: las dos pistas para transcribir (PCM de 16 bits a 16 kHz) y la llamada tal cual (MP4). Se ven en Ajustes. */
  callRecStart: () => ipcRenderer.invoke("callrec-start"),
  callRecChunk: (me, them) => ipcRenderer.invoke("callrec-chunk", me, them),
  callRecVideo: (buf, kind) => ipcRenderer.invoke("callrec-video", buf, kind === "audio" ? "audio" : "video"),
  callRecStop: () => ipcRenderer.invoke("callrec-stop"),
  remind: (id, accion) => ipcRenderer.invoke("remind", { id: Number(id), accion: String(accion) }),
  today: () => ipcRenderer.invoke("today"),
  todayAction: (body) => ipcRenderer.invoke("todayAction", body),
  search: (q) => ipcRenderer.invoke("search", String(q)),
  /** Una foto o documento de un mensaje: {type, data}. size «mini» para la foto en pequeño. */
  file: (message, index, size) => ipcRenderer.invoke("file", { message: Number(message), index: Number(index), size: size === "mini" ? "mini" : "full" }),
  /** Lo abre con su programa (o enseña dónde está, si no es de los que se abren sin peligro). */
  openFile: (message, index, name) => ipcRenderer.invoke("openFile", { message: Number(message), index: Number(index), name: String(name) }),
  /** Lo de antes en la conversación, el día (lo que hizo Anselmo) y el calendario. */
  older: (before) => ipcRenderer.invoke("older", Number(before)),
  day: (date) => ipcRenderer.invoke("day", String(date)),
  calendar: (from, days) => ipcRenderer.invoke("calendar", { from: String(from), days: Number(days) }),
  setup: (url, token, connector) => ipcRenderer.invoke("setup", { url: String(url), token: String(token), connector: connector === "claude" ? "claude" : "anselmo" }),
  settings: () => ipcRenderer.invoke("settings"),
  onState: on("state"),
  onProblem: on("problem"),
  onToggle: on("toggle"),
  onSetup: on("setup"),
  onPrefs: on("prefs"),
  onScreenshot: on("screenshot"),
  /** Entra o sale de una llamada: {active, since, title, apps, ended}. */
  onCall: on("call"),
  onMeetingDone: on("meeting-done"),
  /** Mantener el atajo: «start» graba, «stop» lo manda. */
  onPtt: on("ptt"),
  /** Ha oído «Hey Mito»: escuchar y mandarlo solo al callarse. */
  onWake: on("wake"),
  /** Lo que suena: {title, artist, album, playing, position, duration, updated, canPrev, canNext, appName} o null. */
  onMedia: on("media"),
  /** La carátula, en base64 (o null). */
  onMediaArt: on("media-art"),
  /** Lo que hace (para que Mito reaccione): {fg: «game», «video», «code», «work», «chat» o null, away}. */
  onActivity: on("activity"),
  /** Pausar o seguir, siguiente y anterior. */
  media: (cmd) => ipcRenderer.invoke("media", String(cmd)),
  /** Una notificación de Windows, para salir de la isla: {key, app, title, text, icon, canOpen}; y cuando se va. */
  onNotification: on("notification"),
  onNotificationGone: on("notification-gone"),
  /** Un aviso atendido en el móvil ({app, title, text}): si la isla enseña lo mismo (la reunión), se recoge. */
  onNoticeDone: on("notice-done"),
  /** Las actividades en directo (en el PC, el juego: lib/game.js). */
  onLive: on("live"),
  /**
   * Abrir su app («open») o quitarla del centro de notificaciones («dismiss»). Las del móvil: pulsar uno de sus botones
   * («act:<i>») o contestarla («reply:<i>», con el texto). Un archivo que ha llegado: «open» o «show».
   */
  notification: (action, key, text) =>
    ipcRenderer.invoke("notification", { action: String(action), key: String(key), ...(typeof text === "string" ? { text: text.slice(0, 2000) } : {}) }),
  /** Coger el foco (para escribir en la isla estirada, al contestar una notificación) o devolverlo. */
  focus: (yes) => ipcRenderer.send("focus", Boolean(yes)),
  /** El enlace con el móvil conectado o no ({connected, files}). */
  onPhoneLink: on("phone-link"),
  /** El enlace con el móvil se acaba de conectar o de cortar: {connected, name}. */
  onLinked: on("linked"),
  /** Mandar al móvil los ficheros que se han soltado en la isla (Files de la página: aquí se saca su ruta). */
  toPhone: (files) =>
    ipcRenderer.invoke(
      "to-phone",
      [...(files ?? [])].map((f) => webUtils.getPathForFile(f)).filter(Boolean),
    ),
  /** El enlace con el móvil: enlazarse («code» con el código, «wait», «off»…) y contestar si se enlaza. */
  onLink: on("link"),
  linkAnswer: (yes) => ipcRenderer.invoke("link-answer", yes === true),
  /** Lo copiado en el móvil, ya en el portapapeles del PC: {from, text}. */
  onClip: on("clip"),
});
