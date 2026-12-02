// Mito (de AnselMITO): Anselmo en el escritorio. Una isla pequeña arriba, en el centro de la pantalla, con su
// mayordomito dentro: dormida, se estira con los avisos o el ratón encima y se abre del todo al pulsarla. Habla con el Worker (/escritorio/*) con su propia clave;
// la clave vive solo aquí, en el proceso principal, cifrada con DPAPI (safeStorage): la página no la ve nunca.
//
//   npm start          arranca la isla (la primera vez pide la dirección y la clave del panel)

const { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeImage, net, safeStorage, screen, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { readConfig, writeConfig, normaliseUrl } = require("./lib/config");

/** Cada cuánto se pregunta al Worker. Con la isla abierta, más a menudo. */
const POLL_MS = 20_000;
const POLL_OPEN_MS = 6_000;
/** La ventana es fija y transparente; la isla se dibuja dentro, arriba y en el centro. */
const WIDTH = 460;
const HEIGHT = 600;
/**
 * El atajo para abrirla (y cerrarla): Alt+M, o el que elija en la bandeja. Si lo tiene otra app, el primero libre
 * de la lista. Ninguno escribe nada (Ctrl+Alt es AltGr en teclados europeos, por eso no va solo).
 */
const SHORTCUTS = ["Alt+M", "Control+Shift+M", "Control+Alt+M", "Control+Shift+Space", "Alt+Shift+A"];
let shortcut = null;
/** Cómo se lee en el menú: Ctrl+Mayús+M. */
const shortcutLabel = (k) => k.replace("Control", "Ctrl").replace("Shift", "Mayús").replace("Space", "Espacio");

function registerShortcut() {
  globalShortcut.unregisterAll();
  const prefer = readPrefs().shortcut;
  const order = SHORTCUTS.includes(prefer) ? [prefer, ...SHORTCUTS.filter((k) => k !== prefer)] : SHORTCUTS;
  shortcut = order.find((k) => globalShortcut.register(k, () => (win.showInactive(), send("toggle")))) ?? null;
  if (shortcut !== order[0]) log(`atajo ${order[0]} ocupado; uso ${shortcut ?? "ninguno"}`);
  updateTray();
}

let win = null;
let tray = null;
let timer = null;
let lastId = null;
let open = false;
let failing = false;
/** «Clave incorrecta» seguidos: con uno solo no se pide la clave (puede ser un instante de la base de datos). */
let rejected = 0;
const REJECTS_BEFORE_SETUP = 3;
const POLL_RETRY_MS = 5_000;
const POLL_SETUP_MS = 60_000;
let config = null;

const configPath = () => path.join(app.getPath("userData"), "config.json");

/** Un registro pequeño en la carpeta de Mito (mito.log), para saber qué ha pasado. Nunca lleva la clave. */
function log(...parts) {
  try {
    const file = path.join(app.getPath("userData"), "mito.log");
    if (fs.existsSync(file) && fs.statSync(file).size > 200_000) fs.renameSync(file, `${file}.1`);
    fs.appendFileSync(file, `${new Date().toISOString()} ${parts.join(" ")}
`);
  } catch {}
}
const crypt = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (s) => safeStorage.encryptString(s).toString("base64"),
  decrypt: (b64) => safeStorage.decryptString(Buffer.from(b64, "base64")),
};

// ── La ventana ──────────────────────────────────────────────────────────────

function place() {
  const { workArea } = screen.getPrimaryDisplay();
  win.setBounds({ x: Math.round(workArea.x + (workArea.width - WIDTH) / 2), y: workArea.y, width: WIDTH, height: HEIGHT });
}

function createWindow() {
  win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setAlwaysOnTop(true, "pop-up-menu");
  place();
  // Fuera de la isla, los clics pasan a lo que haya debajo; la página avisa cuando el ratón entra en ella.
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, "ui", "island.html"));
  win.once("ready-to-show", () => win.showInactive());
  // Nada de abrir otras páginas dentro de la isla: los enlaces van al navegador.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  screen.on("display-metrics-changed", place);
  screen.on("display-added", place);
  screen.on("display-removed", place);
}

const send = (channel, data) => win && !win.isDestroyed() && win.webContents.send(channel, data);

// ── Hablar con el Worker ────────────────────────────────────────────────────

async function call(pathname, init = {}) {
  if (!config) throw Object.assign(new Error("Sin configurar"), { setup: true });
  // Con la red de Chromium (net.fetch), no la de Node: si IPv6 no llega (pasa con algunas redes y Cloudflare), prueba
  // IPv4 como el navegador, y usa el proxy de Windows. El fetch de Node se quedaba colgado en IPv6 («fetch failed»).
  const res = await net.fetch(`${config.url}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json", ...(init.headers || {}) },
    signal: AbortSignal.timeout(init.timeout ?? 15_000),
  });
  if (res.status === 403) throw Object.assign(new Error("La clave no vale. Póngala de nuevo (la del panel de Anselmo, Ajustes → Mito en el escritorio)."), { setup: true });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Anselmo contesta ${res.status}`);
  return body;
}

async function poll() {
  clearTimeout(timer);
  try {
    const q = lastId === null ? "" : `?desde=${lastId}`;
    const state = await call(`/escritorio/estado${q}`);
    if (state.messages.length) lastId = state.messages[state.messages.length - 1].id;
    if (failing || q === "") log("conectado con Anselmo");
    failing = false;
    send("state", { ...state, first: q === "" });
    rejected = 0;
  } catch (err) {
    failing = true;
    log("consulta fallida:", err.message, err.setup ? "(clave)" : "");
    // Un «clave incorrecta» suelto no basta para pedirla otra vez: justo después de crearla o cambiarla, la base
    // de datos puede tardar unos segundos en dársela al Worker. Solo tras varios seguidos se pide la clave.
    if (err.setup && config) rejected++;
    const ask = err.setup && (!config || rejected >= REJECTS_BEFORE_SETUP);
    send("problem", { message: err.message, setup: ask });
    if (ask) log("pido la clave");
    if (ask) {
      // Sigue probando despacio: si la clave vuelve a valer (o se arregla en el Worker), Mito se recupera solo.
      if (config) timer = setTimeout(poll, POLL_SETUP_MS);
      return;
    }
    if (err.setup) {
      timer = setTimeout(poll, POLL_RETRY_MS);
      return;
    }
  } finally {
    updateTray();
  }
  timer = setTimeout(poll, open ? POLL_OPEN_MS : POLL_MS);
}

// ── Lo que pide la página ───────────────────────────────────────────────────

ipcMain.on("mouse", (_e, inside) => {
  if (!win) return;
  win.setIgnoreMouseEvents(!inside, { forward: true });
});

ipcMain.on("open", (_e, isOpen) => {
  const was = open;
  open = Boolean(isOpen);
  // Para escribir hace falta el foco; al cerrarla se devuelve a lo que hubiera.
  if (open && !was) win.focus();
  if (!open && was) win.blur();
  if (open && !was) poll();
});

ipcMain.handle("talk", async (_e, text) => {
  if (typeof text !== "string" || !text.trim()) return { error: "Sin texto" };
  try {
    const r = await call("/escritorio/hablar", { method: "POST", body: JSON.stringify({ texto: text.slice(0, 2000) }), timeout: 120_000 });
    return { text: r.text, buttons: r.buttons ?? [] };
  } catch (err) {
    return { error: err.message, setup: Boolean(err.setup) };
  } finally {
    // La respuesta ya está en la conversación: que llegue por el camino de siempre.
    poll();
  }
});

// Lo que se pide al cambiar de pestaña o subir en la conversación. Solo números y fechas: nada más pasa al Worker.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
async function ask(pathname) {
  try {
    return await call(pathname);
  } catch (err) {
    return { error: err.message, setup: Boolean(err.setup) };
  }
}
ipcMain.handle("older", (_e, before) => (Number.isInteger(before) && before > 0 ? ask(`/escritorio/mensajes?antes=${before}`) : { error: "Sin mensaje" }));
ipcMain.handle("day", (_e, date) => (DATE.test(String(date)) ? ask(`/escritorio/dia?fecha=${date}`) : { error: "Fecha incorrecta" }));
ipcMain.handle("calendar", (_e, { from, days }) =>
  DATE.test(String(from)) && Number.isInteger(days) && days >= 1 && days <= 14 ? ask(`/escritorio/calendario?desde=${from}&dias=${days}`) : { error: "Fechas incorrectas" },
);

ipcMain.handle("setup", async (_e, { url, token }) => {
  const clean = normaliseUrl(url);
  if (!clean) return { error: "Esa dirección no vale. Es la del Worker, empieza por https://" };
  if (typeof token !== "string" || token.trim().length < 16) return { error: "Esa clave es demasiado corta." };
  if (!crypt.available()) return { error: "Windows no deja cifrar la clave en este usuario." };
  const prev = config;
  config = { url: clean, token: token.trim() };
  try {
    await call("/escritorio/estado");
  } catch (err) {
    config = prev;
    return { error: err.message };
  }
  writeConfig(configPath(), config, crypt);
  rejected = 0;
  lastId = null;
  poll();
  return { ok: true };
});

ipcMain.handle("settings", () => ({ sound: readPrefs().sound !== false, url: config?.url ?? "" }));

// ── Preferencias pequeñas (el sonido) ───────────────────────────────────────

const prefsPath = () => path.join(app.getPath("userData"), "prefs.json");
function readPrefs() {
  try {
    return JSON.parse(fs.readFileSync(prefsPath(), "utf8"));
  } catch {
    return {};
  }
}
function savePrefs(patch) {
  fs.writeFileSync(prefsPath(), JSON.stringify({ ...readPrefs(), ...patch }, null, 2));
}

// ── La bandeja ──────────────────────────────────────────────────────────────

function loginArgs() {
  // Con «npm start» el ejecutable es electron.exe y hay que decirle qué app abrir.
  return app.isPackaged ? [] : [path.resolve(__dirname)];
}

function updateTray() {
  if (!tray) return;
  const visible = win && win.isVisible();
  const atLogin = app.getLoginItemSettings({ path: process.execPath, args: loginArgs() }).openAtLogin;
  const sound = readPrefs().sound !== false;
  tray.setToolTip(failing ? "Mito · sin conexión con Anselmo" : "Mito");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Abrir a Mito", ...(shortcut ? { accelerator: shortcut } : {}), click: () => (win.showInactive(), send("toggle", true)) },
      { label: visible ? "Esconder a Mito" : "Mostrar a Mito", click: () => (visible ? win.hide() : win.showInactive(), updateTray()) },
      { type: "separator" },
      { label: "Sonido al avisar", type: "checkbox", checked: sound, click: (i) => (savePrefs({ sound: i.checked }), send("prefs", { sound: i.checked })) },
      {
        label: shortcut ? `Atajo para abrir: ${shortcutLabel(shortcut)}` : "Atajo para abrir: ninguno libre",
        submenu: SHORTCUTS.map((k) => ({
          label: shortcutLabel(k),
          type: "radio",
          checked: k === shortcut,
          click: () => (savePrefs({ shortcut: k }), registerShortcut()),
        })),
      },
      {
        label: "Arrancar con Windows",
        type: "checkbox",
        checked: atLogin,
        click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked, path: process.execPath, args: loginArgs() }),
      },
      { label: "Cambiar la dirección o la clave…", click: () => (win.showInactive(), send("setup", { url: config?.url ?? "" })) },
      { type: "separator" },
      { label: "Salir", click: () => app.quit() },
    ]),
  );
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "assets", "mito.png")).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.on("click", () => (win.showInactive(), send("toggle", true)));
  updateTray();
}

// ── Arranque ────────────────────────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => win && (win.showInactive(), send("toggle", true)));
  app.whenReady().then(() => {
    app.setAppUserModelId("Anselmo.Mito");
    config = readConfig(configPath(), crypt);
    // Para probarla sin tocar la configuración guardada: ANSELMO_URL y ANSELMO_TOKEN (solo con «npm start»).
    if (!app.isPackaged && process.env.ANSELMO_URL && process.env.ANSELMO_TOKEN) {
      const url = normaliseUrl(process.env.ANSELMO_URL);
      if (url) config = { url, token: process.env.ANSELMO_TOKEN };
      // Con ANSELMO_GUARDAR=1 se queda guardada (cifrada) y Mito arranca con Windows: así se instala sin teclear la clave.
      if (url && process.env.ANSELMO_GUARDAR === "1" && crypt.available()) {
        writeConfig(configPath(), config, crypt);
        app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: loginArgs() });
      }
    }
    createWindow();
    createTray();
    registerShortcut();
    log(`arranco ${app.getVersion()}: ${config ? `con dirección ${config.url}` : "sin configuración"}; cifrado ${crypt.available() ? "sí" : "no"}`);
    win.webContents.once("did-finish-load", () => {
      send("prefs", { sound: readPrefs().sound !== false });
      // Con la clave guardada, a preguntar; sin ella (la primera vez), el formulario.
      if (config) poll();
      else send("setup", { url: "", first: true });
      // Para probarla: ANSELMO_CAPTURA=<carpeta> guarda cómo se ve la ventana en cada modo (solo con «npm start»).
      if (!app.isPackaged && process.env.ANSELMO_CAPTURA) require("./dev/captura").run(win, send, process.env.ANSELMO_CAPTURA);
    });
  });
  app.on("will-quit", () => globalShortcut.unregisterAll());
  // Sin ventanas no se cierra: vive en la bandeja.
  app.on("window-all-closed", (e) => e.preventDefault());
}
