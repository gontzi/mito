// Lo que el asistente de primera vez puede pedir al proceso principal. La clave va una vez, al ponerla, y no vuelve.

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("bienvenida", {
  /** El estado: la IA, los ajustes, las herramientas de las llamadas y el móvil. */
  get: () => ipcRenderer.invoke("welcome-get"),
  /** Pone la IA: {connector: "anselmo" | "claude", url, token}. Devuelve {ok} o {error}. */
  setup: (input) => ipcRenderer.invoke("welcome-setup", input),
  /** atLogin, look, callRecord, notifications. */
  set: (key, value) => ipcRenderer.invoke("welcome-set", String(key), value),
  /** start, cancel, gpu, cpu. */
  tools: (what) => ipcRenderer.invoke("welcome-tools", String(what)),
  /** start (la app por la Wi-Fi y esperar al móvil) o stop. */
  phone: (what) => ipcRenderer.invoke("welcome-phone", String(what)),
  /** min o close. */
  window: (what) => ipcRenderer.invoke("welcome-window", String(what)),
  finish: () => ipcRenderer.invoke("welcome-finish"),
  onState: (fn) => ipcRenderer.on("welcome-state", (_e, s) => fn(s)),
});
