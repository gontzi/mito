// Lo único que la página puede pedir al proceso principal. La clave no pasa nunca por aquí.

const { contextBridge, ipcRenderer } = require("electron");

const on = (channel) => (fn) => {
  const handler = (_e, data) => fn(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("anselmo", {
  /** El ratón entra o sale de la isla: fuera, los clics pasan a lo que hay debajo. */
  mouse: (inside) => ipcRenderer.send("mouse", Boolean(inside)),
  /** La isla se abre o se cierra (para el foco y para preguntar más a menudo). */
  setOpen: (open) => ipcRenderer.send("open", Boolean(open)),
  talk: (text) => ipcRenderer.invoke("talk", String(text)),
  /** Lo de antes en la conversación, el día (lo que hizo Anselmo) y el calendario. */
  older: (before) => ipcRenderer.invoke("older", Number(before)),
  day: (date) => ipcRenderer.invoke("day", String(date)),
  calendar: (from, days) => ipcRenderer.invoke("calendar", { from: String(from), days: Number(days) }),
  setup: (url, token) => ipcRenderer.invoke("setup", { url: String(url), token: String(token) }),
  settings: () => ipcRenderer.invoke("settings"),
  onState: on("state"),
  onProblem: on("problem"),
  onToggle: on("toggle"),
  onSetup: on("setup"),
  onPrefs: on("prefs"),
});
