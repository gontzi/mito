// Lo único que la ventana de Ajustes puede pedir al proceso principal: leer los ajustes, cambiar uno y unas pocas
// acciones (enlazar el móvil, olvidarlo, cambiar la clave). La clave no pasa nunca por aquí.

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ajustes", {
  /** Todo lo que enseña la ventana: los ajustes, las pantallas, el móvil y la cuenta. */
  get: () => ipcRenderer.invoke("ajustes-get"),
  /** Cambia un ajuste; devuelve el estado nuevo. */
  set: (key, value) => ipcRenderer.invoke("ajustes-set", String(key), value),
  /** pair, pair-yes, pair-no, forget, change-key. */
  action: (name) => ipcRenderer.invoke("ajustes-action", String(name)),
  /** Cuando algo cambia fuera (el móvil se conecta, el atajo estaba ocupado…). */
  onState: (fn) => ipcRenderer.on("ajustes-state", (_e, s) => fn(s)),
  /** Ir a una sección (al abrir desde la bandeja con una ya abierta). */
  onGo: (fn) => ipcRenderer.on("ajustes-go", (_e, s) => fn(String(s))),
  /** Las llamadas grabadas: la lista, una (lo que se dijo y su vídeo) y lo que se hace con ella. */
  calls: () => ipcRenderer.invoke("ajustes-calls"),
  call: (id) => ipcRenderer.invoke("ajustes-call", String(id)),
  callDo: (id, what, text) => ipcRenderer.invoke("ajustes-call-do", String(id), String(what), text == null ? null : String(text)),
  onCalls: (fn) => ipcRenderer.on("ajustes-calls", () => fn()),
  /** Los programas que usan el micrófono o la cámara, y cuáles cuentan como llamada. */
  mic: () => ipcRenderer.invoke("ajustes-mic"),
  micSet: (id, on) => ipcRenderer.invoke("ajustes-mic-set", String(id), on === true),
  onMic: (fn) => ipcRenderer.on("ajustes-mic", () => fn()),
  /** Abrir una llamada (al colgar, la que se acaba de grabar). */
  onOpenCall: (fn) => ipcRenderer.on("ajustes-open-call", (_e, id) => fn(String(id))),
  /** La ventana a pantalla completa (el vídeo de una llamada), y cuando sale de ella por su cuenta. */
  fullScreen: (on) => ipcRenderer.invoke("ajustes-fullscreen", Boolean(on)),
  onFullScreen: (fn) => ipcRenderer.on("ajustes-fullscreen", (_e, on) => fn(Boolean(on))),
});
