// Mito: una isla pequeña arriba, en el centro de la pantalla, con un mayordomito dentro: dormida, se estira con los
// avisos o el ratón encima y se abre del todo al pulsarla. Habla con una IA por medio de un conector (PROTOCOLO.md):
// Anselmo (su Worker, /escritorio/*, con la clave de Mito) o Claude (la API de Anthropic, con la clave de quien lo
// usa). La clave vive solo aquí, en el proceso principal, cifrada con safeStorage (DPAPI en Windows, el llavero de
// GNOME en Ubuntu): la página no la ve nunca.
//
//   npm start          arranca la isla (la primera vez pregunta con quién hablar y su clave)
//   npm run instalador         Mito-Setup-<versión>.exe y Mito-<versión>.apk, en dist/ (Windows)
//   npm run instalador:linux   el .deb (Ubuntu; se genera en Linux)

const { app, BrowserWindow, Menu, Tray, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, nativeImage, nativeTheme, net, powerMonitor, safeStorage, screen, session, shell } = require("electron");
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { readConfig, writeConfig, normaliseUrl, looksLikeClaudeKey } = require("./lib/config");
const MitoClaude = require("./lib/claude");
const speech = require("./lib/speech");
const linux = require("./lib/linux");
const devices = require("./lib/devices");
const wake = require("./lib/wake");
const media = require("./lib/media");
const notifs = require("./lib/notifs");
const { sameNotice, pickMedia, mediaPosition } = require("./ui/text.js");
const activity = require("./lib/activity");
const vigiaLib = require("./lib/vigia");
const micappsLib = require("./lib/micapps");
const game = require("./lib/game");
const link = require("./lib/link");
const sandbox = require("./lib/sandbox");
const os = require("node:os");
const crypto = require("node:crypto");
const pc = require("./lib/pc");
const callrec = require("./lib/callrec");
const tools = require("./lib/tools");
const apk = require("./lib/apk");
const { createUpdater } = require("./lib/update");
const { createStartupTask } = require("./lib/startuptask");

const LINUX = process.platform === "linux";
const WINDOWS = process.platform === "win32";
/** En Ubuntu con Wayland (lo normal desde 22.04): el atajo va por GNOME, no por Electron. */
const GNOME_KEYS = LINUX && linux.isWayland() && linux.isGnome();
// En Linux, Mito va por XWayland: con Wayland una ventana no puede colocarse ni quedarse encima de las demás.
if (LINUX) app.commandLine.appendSwitch("ozone-platform", "x11");
/** Cómo se llama el sistema en los menús. */
const OS_NAME = WINDOWS ? "Windows" : LINUX ? "Ubuntu" : "el sistema";

/** Cada cuánto se pregunta al Worker. Con la isla abierta, más a menudo. */
const POLL_MS = 20_000;
const POLL_OPEN_MS = 6_000;
/** La ventana es fija y transparente; la isla se dibuja dentro, arriba y en el centro. */
const WIDTH = 460;
const HEIGHT = 600;
/** Los hombros del notch, a cada lado de la isla, y el sitio para su sombra cuando está abierta. */
const EAR = 10;
const SHADOW = 24;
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
  // Con Wayland, una app no puede escuchar teclas cuando está delante otra: el atajo lo pone GNOME (Ajustes →
  // Teclado → Atajos personalizados → «Mito») y lanza Mito otra vez con --alternar, que abre o cierra esta.
  if (GNOME_KEYS) {
    shortcut = order[0];
    linux
      .setGnomeShortcut(shortcut, process.execPath, launchArgs())
      .then(() => log(`atajo de GNOME: ${shortcut}`))
      .catch((err) => ((shortcut = null), log("no he podido poner el atajo en GNOME:", err.message), updateTray()));
    return updateTray();
  }
  shortcut = order.find((k) => globalShortcut.register(k, () => onShortcut(k))) ?? null;
  if (shortcut !== order[0]) log(`atajo ${order[0]} ocupado; uso ${shortcut ?? "ninguno"}`);
  updateTray();
}

// ── Mantener el atajo para hablarle (Windows) ──
// Pulsar y soltar abre o cierra la isla, como siempre. Mantenerlo (más de HOLD_MS) graba; al soltarlo, se lo manda.
// Windows no dice cuándo se suelta un atajo: el vigía mira la tecla y avisa.
const HOLD_MS = 280;
let keyWaiters = [];
let holding = null;

function onShortcut(accel) {
  const toggle = () => (win.showInactive(), send("toggle"));
  const vk = devices.virtualKey(accel);
  if (!vigia || vk === null || readPrefs().holdToTalk === false) return toggle();
  // Con la tecla repitiendo, el atajo llega muchas veces: solo cuenta la primera.
  if (holding) return;
  const h = (holding = { talking: false });
  const timer = setTimeout(() => {
    if (holding !== h) return;
    h.talking = true;
    win.showInactive();
    send("ptt", "start");
  }, HOLD_MS);
  keyWaiters.push(() => {
    clearTimeout(timer);
    holding = null;
    if (h.talking) send("ptt", "stop");
    else toggle();
  });
  vigia.stdin.write(`key ${vk}\n`);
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

/**
 * Los vigilantes de PowerShell que se quedan (lo que suena, las notificaciones) dicen «alive» cada 20 s. Si uno se
 * calla un minuto (Windows o una app que no contesta lo dejaba colgado, vivo pero mudo), se mata y, al salir, se
 * vuelve a lanzar enseguida (`onStale`). Devuelve la función que hay que llamar con cada cosa que dice.
 */
const STALE_MS = 60_000;
function watchdog(p, name, onStale) {
  let last = Date.now();
  const id = setInterval(() => {
    if (Date.now() - last < STALE_MS) return;
    clearInterval(id);
    log(`${name}: sin noticias en ${STALE_MS / 1000} s, lo reinicio`);
    onStale();
    p.kill();
  }, 15_000);
  p.on("exit", () => clearInterval(id));
  return () => (last = Date.now());
}

// ── El vigía (Windows) ──
// Un solo PowerShell que mira por todos lo que Windows no avisa: la pantalla completa, la ventana de delante, quién
// usa el micrófono o la cámara y cuándo se suelta la tecla del atajo (lib/vigia.js). Siempre está; se le dice qué
// mirar según los ajustes, y si se cae o se calla, se vuelve a lanzar.
let vigia = null;
let vigiaRetry = null;
let vigiaFails = 0;
function applyVigia() {
  if (!WINDOWS) return;
  if (!vigia) {
    const p = (vigia = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", vigiaLib.SCRIPT], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }));
    p.stdin.on("error", () => {});
    const alive = watchdog(p, "el vigía", () => {});
    p.stdout.setEncoding("utf8");
    let buf = "";
    p.stdout.on("data", (b) => {
      alive();
      buf += b;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        vigiaFails = 0;
        onVigia(vigiaLib.parse(line, { activity, devices }));
      }
      if (buf.length > 100_000) buf = "";
    });
    p.on("exit", () => {
      if (vigia !== p) return;
      vigia = null;
      keyWaiters.splice(0).forEach((f) => f());
      clearTimeout(vigiaRetry);
      vigiaRetry = setTimeout(applyVigia, Math.min(2_000 * 2 ** vigiaFails++, 60_000));
      log("el vigía ha salido; lo vuelvo a lanzar");
    });
  }
  const p = readPrefs();
  vigia.stdin.write(`on ${[p.hideFullscreen !== false && "fs", p.reactions !== false && "fg", p.detectCalls !== false && "mic"].filter(Boolean).join(" ")}\n`);
}

function onVigia(r) {
  const p = readPrefs();
  // Lo que ya estaba en camino al quitar un ajuste no cuenta.
  if (r?.kind === "up") keyWaiters.shift()?.();
  else if (r?.kind === "fs" && p.hideFullscreen !== false) onFullscreen(r.busy && onMitoDisplay(r.monitor));
  else if (r?.kind === "fg" && p.reactions !== false) onForeground(r.fg);
  else if (r?.kind === "dev" && p.detectCalls !== false) onDevices(r.apps);
  else if (r?.kind === "who") noteMicApp(r);
}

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

/** La pantalla donde vive Mito: la elegida en la bandeja, o la principal. */
function display() {
  const id = readPrefs().display;
  return screen.getAllDisplays().find((d) => d.id === id) ?? screen.getPrimaryDisplay();
}

function place() {
  const { workArea } = display();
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
      // Los avisos suenan sin que se haya tocado la isla antes.
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  win.setAlwaysOnTop(true, "pop-up-menu");
  // En Linux, en todos los escritorios (en Windows ya lo está).
  if (LINUX) win.setVisibleOnAllWorkspaces(true);
  place();
  // La ventana solo existe donde está la isla (la página dice su tamaño): fuera, los clics pasan a lo de debajo, y
  // dentro se puede soltar un fichero arrastrado. Mejor que ignorar el ratón, que no deja soltar nada.
  shape({ w: 80, h: 30, open: false });
  // Que Mito no salga en las capturas ni al compartir pantalla, salvo que lo pida en la bandeja (para un directo).
  applyCapture();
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

function shape({ w, h, open }) {
  if (!win || win.isDestroyed()) return;
  const n = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  const width = Math.min(WIDTH, n(w, 40, WIDTH) + 2 * EAR);
  win.setShape([{ x: Math.floor((WIDTH - width) / 2), y: 0, width, height: Math.min(HEIGHT, n(h, 20, HEIGHT) + (open ? SHADOW : 0)) }]);
}

// ── Hablar con la IA: el conector ──────────────────────────────────────────

const ANSELMO_403 = "La clave no vale. Póngala de nuevo (la del panel de Anselmo, Ajustes → Mito en el escritorio).";
let connector = null;

/**
 * El conector de una configuración: {name, request(ruta, init) → Response, check?()}. Los dos contestan a las mismas
 * rutas (PROTOCOLO.md): Anselmo por la red, con su clave; Claude aquí mismo, llamando a la API de Anthropic.
 */
function makeConnector(c) {
  if (c.connector === "claude") {
    const sdk = require("@anthropic-ai/sdk");
    const claude = MitoClaude.create(
      { key: c.key, model: c.model },
      {
        Anthropic: sdk.default ?? sdk,
        // Con la red de Chromium, como Anselmo (proxy de Windows, IPv4 si IPv6 no llega).
        fetch: (url, init) => net.fetch(url, init),
        storage: speech.folderStorage(path.join(app.getPath("userData"), "claude")),
        speech: speech.windowsSpeech(),
        where: "pc",
      },
    );
    return { config: c, name: "Claude", request: claude.request, check: claude.check };
  }
  return {
    config: c,
    name: "Anselmo",
    // Con la red de Chromium (net.fetch), no la de Node: si IPv6 no llega (pasa con algunas redes y Cloudflare), prueba
    // IPv4 como el navegador, y usa el proxy de Windows. El fetch de Node se quedaba colgado en IPv6 («fetch failed»).
    request: (pathname, init) =>
      net.fetch(`${c.url}${pathname}`, {
        ...init,
        headers: { Authorization: `Bearer ${c.token}`, ...init.headers },
        signal: AbortSignal.timeout(init.timeout ?? 15_000),
      }),
  };
}

async function call(pathname, init = {}) {
  if (!config) throw Object.assign(new Error("Sin configurar"), { setup: true });
  if (connector?.config !== config) connector = makeConnector(config);
  const res = await connector.request(pathname, { ...init, headers: { "Content-Type": "application/json", ...(init.headers || {}) } });
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error(connector.name === "Anselmo" ? ANSELMO_403 : body.error || "La clave no vale."), { setup: true });
  }
  // Un fichero (una foto, un documento): tal cual.
  if (init.raw && res.ok) return { type: res.headers.get("Content-Type") || "application/octet-stream", data: await res.arrayBuffer() };
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `${connector.name} contesta ${res.status}`);
  return body;
}

async function poll() {
  clearTimeout(timer);
  try {
    const q = lastId === null ? "" : `?desde=${lastId}`;
    const state = await call(`/escritorio/estado${q}`);
    if (state.messages.length) lastId = state.messages[state.messages.length - 1].id;
    if (failing || q === "") log(`conectado con ${connector?.name ?? "la IA"}`);
    failing = false;
    lastState = { ...(lastState ?? {}), ...state };
    // Si Mito se reinició en plena llamada, sigue contándola desde que empezó (si sigue el micrófono abierto).
    if (q === "" && state.call && !inCall && readPrefs().detectCalls !== false) {
      const m = devices.meetingFor(state, new Date(), state.call.apps ?? []);
      inCall = { since: state.call.since, title: m ? state.call.title : null, start: m?.start ?? null, end: m?.end ?? null, link: m?.link ?? null, apps: state.call.apps ?? [] };
      send("call", { active: true, ...inCall });
      if (!callApps.length) callTimer = setTimeout(exitCall, CALL_OUT_MS);
    }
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

ipcMain.on("shape", (_e, s) => shape(s ?? {}));
ipcMain.on("refresh", () => poll());

// Contestar una notificación desde la isla estirada: hace falta el foco para escribir (y se devuelve al acabar).
ipcMain.on("focus", (_e, yes) => {
  if (open) return;
  if (yes) win.focus();
  else win.blur();
});

ipcMain.on("open", (_e, isOpen) => {
  const was = open;
  open = Boolean(isOpen);
  // Para escribir hace falta el foco; al cerrarla se devuelve a lo que hubiera.
  if (open && !was) win.focus();
  if (!open && was) win.blur();
  if (open && !was) poll();
});

/** Lo que se le puede mandar de golpe (lo mismo que acepta el Worker). */
const MAX_FILES = 5;
const MAX_FILE = 20 * 1024 * 1024;
const MAX_AUDIO = 10 * 1024 * 1024;

ipcMain.handle("talk", async (_e, msg) => {
  const text = typeof msg?.text === "string" ? msg.text.slice(0, 2000) : "";
  const files = Array.isArray(msg?.files) ? msg.files.filter((f) => f && f.data instanceof ArrayBuffer && f.data.byteLength > 0) : [];
  const audio = msg?.audio?.data instanceof ArrayBuffer && msg.audio.data.byteLength ? msg.audio : null;
  if (!text.trim() && !files.length && !audio) return { error: "Sin texto" };
  if (files.length > MAX_FILES) return { error: `Como mucho ${MAX_FILES} ficheros de una vez.` };
  if (files.some((f) => f.data.byteLength > MAX_FILE)) return { error: "Algún fichero pesa más de 20 MB." };
  if (audio && audio.data.byteLength > MAX_AUDIO) return { error: "El audio es demasiado largo." };
  return hablar(text, files, audio, Boolean(msg.voice));
});

/** Le manda a Anselmo un mensaje (con ficheros o voz, si hay) por la conversación de siempre; devuelve su respuesta. */
async function hablar(text, files = [], audio = null, voice = false) {
  try {
    let init;
    if (files.length || audio) {
      // Con ficheros o voz, un formulario multipart (lo arma Response, como lo haría el navegador).
      const form = new FormData();
      form.append("texto", text);
      if (voice) form.append("voz", "1");
      for (const f of files) {
        const name = String(f.name || "fichero").replace(/[\\/:*?"<>|\r\n]/g, "_").slice(0, 120);
        form.append("archivo", new Blob([f.data], { type: String(f.type || "application/octet-stream") }), name);
        if (f.screenshot) form.append("captura", name);
      }
      if (audio) form.append("audio", new Blob([audio.data], { type: String(audio.type || "audio/webm") }), "voz.webm");
      const packed = new Response(form);
      init = { method: "POST", body: Buffer.from(await packed.arrayBuffer()), headers: { "Content-Type": packed.headers.get("Content-Type") }, timeout: 180_000 };
    } else init = { method: "POST", body: JSON.stringify({ texto: text, voz: voice }), timeout: 120_000 };
    const r = await call("/escritorio/hablar", init);
    return { text: r.text, buttons: r.buttons ?? [], heard: r.heard ?? null, audio: r.audio ?? null, audioType: r.audioType ?? null, actions: Array.isArray(r.actions) ? r.actions.slice(0, 3) : [] };
  } catch (err) {
    return { error: err.message, setup: Boolean(err.setup) };
  } finally {
    // La respuesta ya está en la conversación: que llegue por el camino de siempre.
    poll();
  }
}

// Lo que se pide al cambiar de pestaña o subir en la conversación. Solo números y fechas: nada más pasa al Worker.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
async function ask(pathname, init) {
  try {
    return await call(pathname, init);
  } catch (err) {
    return { error: err.message, setup: Boolean(err.setup) };
  }
}
// Lo próximo del calendario, para el widget de agenda del escritorio (la capa «Nothing OS» de Rainmeter): solo si
// esa carpeta existe en este PC, y solo la hora y el título de lo que queda de hoy y mañana. Cada 5 minutos.
const AGENDA_DIR = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "NothingOS") : null;
const AGENDA_MS = 5 * 60_000;
function agendaLines(cal, now) {
  const t = now.getTime();
  const hm = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });
  const day = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" });
  const todayKey = day.format(now);
  const clean = (s) => String(s ?? "").replace(/[|\s]+/g, " ").trim() || "(sin título)";
  const items = [
    ...(cal.events ?? []).map((e) => ({ allDay: e.allDay, start: e.allDay ? Date.parse(`${e.start.slice(0, 10)}T00:00:00`) : Date.parse(e.start), end: Date.parse(e.end), text: e.title, date: e.allDay ? e.start.slice(0, 10) : day.format(new Date(e.start)) })),
    ...(cal.reminders ?? []).map((r) => ({ allDay: false, start: Date.parse(r.at), end: Date.parse(r.at) + 60_000, text: r.text, date: day.format(new Date(r.at)) })),
  ]
    .filter((i) => i.end > t)
    .sort((a, b) => a.start - b.start)
    .slice(0, 6);
  return items.map((i) => {
    const when = i.allDay ? "DÍA" : i.start <= t ? "AHORA" : hm.format(new Date(i.start));
    return `${i.date === todayKey ? "HOY" : "MAÑ"}|${when}|${clean(i.text)}`;
  });
}
function startAgendaFile() {
  if (!AGENDA_DIR || !fs.existsSync(AGENDA_DIR)) return;
  const file = path.join(AGENDA_DIR, "agenda.txt");
  const tick = async () => {
    if (!config || config.connector === "claude") return;
    const now = new Date();
    const r = await ask(`/escritorio/calendario?desde=${new Intl.DateTimeFormat("sv-SE").format(now)}&dias=2`);
    if (r?.error) return;
    fs.promises.writeFile(file, agendaLines(r, now).join("\n"), "utf8").catch((err) => log("agenda:", err.message));
  };
  tick();
  setInterval(tick, AGENDA_MS);
}

// Captura de la pantalla donde vive Mito (Mito no sale: tiene la protección de contenido puesta).
ipcMain.handle("screenshot", async () => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  // En Ubuntu, por el portal del escritorio (con Wayland, Electron solo vería sus propias ventanas). Ahí no hay
  // protección de contenido: Mito se aparta un momento.
  if (LINUX) {
    const shown = win.isVisible();
    win.hide();
    await new Promise((r) => setTimeout(r, 300));
    const png = await linux.portalScreenshot().catch(() => null);
    if (shown) win.showInactive();
    if (png) return { name: `pantalla-${stamp}.png`, data: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) };
    log("captura por el portal fallida; pruebo con Electron");
  }
  // En las suyas nunca sale, aunque salga en los directos.
  const visibleInCaptures = readPrefs().showInCaptures === true;
  if (visibleInCaptures) win.setContentProtection(true);
  try {
    const d = display();
    const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
    const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
    if (!src || src.thumbnail.isEmpty()) return { error: `${OS_NAME} no me ha dejado hacer la captura.` };
    const png = src.thumbnail.toPNG();
    return { name: `pantalla-${stamp}.png`, data: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) };
  } catch (err) {
    log("captura fallida:", err.message);
    return { error: "No he podido hacer la captura." };
  } finally {
    if (visibleInCaptures) applyCapture();
  }
});

/** Salir o no en las capturas y al compartir pantalla (Discord, Meet, OBS…). Por defecto, no. */
function applyCapture() {
  win?.setContentProtection(readPrefs().showInCaptures !== true);
}

// Los enlaces, al navegador (solo http y https); copiar, al portapapeles.
// Lo que le pidió a Mito y solo puede hacer el proceso principal: esconderse, leer las respuestas en voz alta.
ipcMain.handle("act", (_e, a) => {
  if (a?.kind === "esconder") {
    userHidden = true;
    win.hide();
  } else if (a?.kind === "voz") {
    savePrefs({ voice: a.activar === true });
    sendPrefs();
  } else return { error: "No sé hacer eso" };
  updateTray();
  return { ok: true };
});
// ── Las manos en el PC: programas y juegos, páginas, archivos y órdenes ──
let appsCache = null;
let appsAt = 0;
/** Lo del menú Inicio y los juegos de Steam (Windows); en Ubuntu, los .desktop. Se guarda 10 minutos. */
function installedApps() {
  if (appsCache && Date.now() - appsAt < 10 * 60_000) return Promise.resolve(appsCache);
  return new Promise((resolve) => {
    if (WINDOWS) {
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", pc.APPS_SCRIPT], { windowsHide: true, maxBuffer: 20e6, timeout: 30_000 }, (err, out) => {
        let list = [];
        try {
          list = err ? [] : JSON.parse(out);
        } catch {}
        if (list.length) [appsCache, appsAt] = [list, Date.now()];
        resolve(list);
      });
    } else if (LINUX) {
      const dirs = ["/usr/share/applications", "/var/lib/snapd/desktop/applications", "/var/lib/flatpak/exports/share/applications", path.join(app.getPath("home"), ".local/share/applications")];
      const list = [];
      for (const d of dirs) {
        let files = [];
        try {
          files = fs.readdirSync(d).filter((f) => f.endsWith(".desktop"));
        } catch {}
        for (const f of files) {
          try {
            const text = fs.readFileSync(path.join(d, f), "utf8");
            const name = text.match(/^Name=(.+)$/m)?.[1];
            if (name && !/^NoDisplay=true$/m.test(text)) list.push({ name, id: f.replace(/\.desktop$/, "") });
          } catch {}
        }
      }
      [appsCache, appsAt] = [list, Date.now()];
      resolve(list);
    } else resolve([]);
  });
}

ipcMain.handle("pc", async (_e, a) => {
  try {
    if (a?.kind === "programa") {
      const { app: found, others } = pc.bestApp(await installedApps(), a.nombre);
      if (!found) return { error: `No encuentro «${a.nombre}» entre sus programas.${others.length ? ` ¿${others.join(", ")}?` : ""}` };
      log(`abro el programa: ${found.name}`);
      if (/^steam:\/\//.test(found.id)) await shell.openExternal(found.id);
      else if (WINDOWS) spawn("explorer.exe", [`shell:AppsFolder\\${found.id}`], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      else spawn("gtk-launch", [found.id], { detached: true, stdio: "ignore" }).unref();
      return { ok: true, name: found.name };
    }
    if (a?.kind === "web") {
      if (!/^https?:\/\/\S+$/i.test(String(a.url))) return { error: "Esa dirección no la abro." };
      log(`abro la página: ${new URL(a.url).host}`);
      await shell.openExternal(a.url);
      return { ok: true };
    }
    if (a?.kind === "archivo") {
      const p = pc.resolvePath(a.ruta, (k) => app.getPath(k));
      if (!p || !fs.existsSync(p)) return { error: `No existe: ${a.ruta}` };
      // Lo que se ejecuta al abrirlo, solo si él lo ha confirmado en la isla.
      if (pc.isRunnable(p) && a.confirmado !== true) return { confirm: true, path: p };
      log(`abro: ${p}`);
      const err = await shell.openPath(p);
      return err ? { error: err } : { ok: true, path: p };
    }
    if (a?.kind === "orden") {
      // Solo llega aquí tras pulsar «Ejecutar» en la isla.
      if (a.confirmado !== true || typeof a.orden !== "string" || !a.orden.trim()) return { error: "Sin confirmar" };
      log(`ejecuto una orden confirmada (${a.orden.length} caracteres)`);
      const [cmd, args] = WINDOWS ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", a.orden]] : ["bash", ["-lc", a.orden]];
      return await new Promise((resolve) =>
        execFile(cmd, args, { windowsHide: true, timeout: 120_000, maxBuffer: 5e6 }, (err, out, errOut) => {
          const text = [out, errOut].filter(Boolean).join("\n").trim();
          resolve({ ok: !err, code: err ? (err.code ?? 1) : 0, output: text.length > 6000 ? `${text.slice(0, 6000)}\n…` : text });
        }),
      );
    }
  } catch (err) {
    log("pc fallido:", err.message);
    return { error: "No he podido hacerlo." };
  }
  return { error: "No sé hacer eso" };
});

// ── Grabar la pantalla y el audio (la reunión): la isla graba y manda trozos; aquí se escriben en Vídeos\Mito ──
let recFile = null;
let recPath = null;
let lastRecPath = null;
ipcMain.handle("rec-start", (_e, title) => {
  if (recFile) return { error: "Ya está grabando" };
  const dir = path.join(app.getPath("videos"), "Mito");
  fs.mkdirSync(dir, { recursive: true });
  recPath = path.join(dir, pc.recordingName(title));
  recFile = fs.createWriteStream(recPath);
  log(`grabo en ${recPath}`);
  return { ok: true, path: recPath };
});
ipcMain.handle("rec-chunk", (_e, buf) => {
  if (!recFile || !(buf instanceof ArrayBuffer || ArrayBuffer.isView(buf))) return { error: "No está grabando" };
  recFile.write(Buffer.from(buf instanceof ArrayBuffer ? buf : buf.buffer));
  return { ok: true };
});
ipcMain.handle("rec-stop", async () => {
  if (!recFile) return { error: "No está grabando" };
  const f = recFile;
  recFile = null;
  await new Promise((r) => f.end(r));
  lastRecPath = recPath;
  log("grabación guardada");
  return { ok: true, path: recPath, name: path.basename(recPath) };
});
ipcMain.handle("rec-show", () => {
  if (lastRecPath && fs.existsSync(lastRecPath)) shell.showItemInFolder(lastRecPath);
  else shell.openPath(path.join(app.getPath("videos"), "Mito"));
  return { ok: true };
});

// ── Las llamadas del PC, grabadas y transcritas aquí (lib/callrec.js) ──
// La isla graba su micrófono y el sonido del PC mientras dura la llamada y manda los trozos; al colgar, Whisper (en
// userData/whisper) los transcribe. Nada sale del PC salvo que pregunte a Anselmo por una llamada.
let calls = null;
function callStore() {
  if (!calls) {
    calls = callrec.createStore({
      dir: path.join(app.getPath("userData"), "llamadas"),
      engine: callrec.findEngine(path.join(app.getPath("userData"), "whisper")),
      // La llamada tal cual (MP4), donde se encuentra: Vídeos\Mito\Llamadas.
      videoDir: path.join(app.getPath("videos"), "Mito", "Llamadas"),
      log,
      onChange: () => settingsWin && !settingsWin.isDestroyed() && settingsWin.webContents.send("ajustes-calls"),
      // Recién transcrita: a Anselmo, para que la tenga y apunte lo que se acordó (si así se quiere).
      // Recién transcrita: se espera a que le ponga nombre a cada voz (Ajustes, al guardar); si no, a los 15 min se
      // le manda a Anselmo tal cual.
      onDone: (id) => {
        // Guardada en Anselmo enseguida, para buscar en ella; la conversación, al poner los nombres o a los 15 minutos.
        const c = calls.get(id);
        if (c) storeCall(c).catch(() => {});
        setTimeout(() => {
          const c = calls.get(id);
          if (c && !c.sentAt && readPrefs().callSend !== false) sendCall(id);
        }, SEND_AFTER_MS);
      },
    });
  }
  return calls;
}
const callRecordOn = () => WINDOWS && readPrefs().callRecord !== false;
ipcMain.handle("callrec-start", (e) => {
  if (e.sender !== win?.webContents) return { error: "No" };
  if (!callRecordOn()) return { error: "off" };
  if (!inCall) return { error: "No hay llamada" };
  const r = callStore().start({ title: inCall.title, apps: inCall.apps, since: inCall.since });
  // Con la pantalla o solo el sonido (Ajustes › Llamadas).
  return r.ok ? { ...r, screen: readPrefs().callScreen !== false } : r;
});
ipcMain.handle("callrec-chunk", (_e, me, them) => (calls ? calls.chunk(me, them) : { error: "No está grabando" }));
ipcMain.handle("callrec-video", (_e, data, kind) => (calls ? calls.video(data, kind === "audio" ? "audio" : "video") : { error: "No está grabando" }));
ipcMain.handle("callrec-stop", async () => {
  if (!calls) return { error: "No está grabando" };
  const r = await calls.stop();
  if (r?.ok && !r.discarded) openSettings("llamadas", { llamada: r.id });
  return r;
});

/** Sin ponerle nombres, cuánto se espera para mandársela a Anselmo tal cual. */
const SEND_AFTER_MS = 15 * 60_000;

/** La transcripción de una llamada como fichero de texto, para adjuntarla a un mensaje. */
function callFile(c) {
  const stamp = new Date(c.since).toISOString().slice(0, 16).replace("T", " ").replace(":", "h");
  const data = new TextEncoder().encode(c.text);
  return { name: `Llamada ${stamp}.txt`, type: "text/plain", data: data.buffer };
}
const callWhenText = (c) => new Date(c.since).toLocaleString("es-ES", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

/**
 * Se la guarda a Anselmo (solo el texto, con quién dijo cada cosa), para que la busque desde cualquier sitio: «¿quién
 * dijo…?». Se manda otra vez con los nombres nuevos (la reemplaza).
 */
async function storeCall(c) {
  if (config?.connector !== "anselmo") return { error: "Sin Anselmo" };
  const r = await ask("/escritorio/transcripcion", { method: "POST", body: JSON.stringify(callrec.forAnselmo(c)), timeout: 60_000 });
  if (r?.ok) callStore().mark(c.id, { storedAt: new Date().toISOString() });
  else log(`llamada ${c.id}: Anselmo no la ha guardado: ${r?.error ?? "?"}`);
  return r;
}

/** Las que Anselmo aún no tiene guardadas (se grabaron sin conexión, o antes de que supiera guardarlas). */
async function storePendingCalls() {
  for (const m of callStore().list()) {
    if (m.status !== "done" || m.storedAt) continue;
    const c = callStore().get(m.id);
    if (!c?.lines.length) continue;
    const r = await storeCall(c);
    if (!r?.ok) return;
  }
}

/** Le manda a Anselmo la transcripción entera, para que la tenga y apunte lo que se acordó. Una vez por llamada. */
async function sendCall(id) {
  const c = callStore().get(id);
  if (!c || c.status !== "done" || !c.lines.length) return { error: "No hay transcripción que mandar." };
  const stored = (await storeCall(c))?.ok;
  const mins = c.seconds ? `, ${Math.max(1, Math.round(c.seconds / 60))} min` : "";
  const names = Object.values(callrec.cleanNames(c.names));
  const again = c.sentAt ? " Es la misma de antes, ahora con el nombre de cada uno: quédese con esta." : "";
  const r = await hablar(
    `Le paso la transcripción de la llamada «${c.name}» (${callWhenText(c)}${mins}${names.length ? `, con ${names.join(", ")}` : ""}), grabada en el PC.${again}${stored ? " Ya la tiene guardada entre sus llamadas (search_calls), así que no hace falta que la copie: apunte lo que se acordó (citas, tareas, fechas)." : " Guárdesela por si luego le pregunto por ella (quién dijo qué), y apunte lo que se acordó (citas, tareas, fechas)."} Contésteme en una o dos frases.`,
    [callFile(c)],
  );
  log(r.error ? `llamada ${c.id}: no se la he podido mandar a Anselmo: ${r.error}` : `llamada ${c.id}: mandada a Anselmo`);
  callStore().mark(c.id, r.error ? { sendError: r.error } : { sentAt: new Date().toISOString(), sendError: null });
  return r;
}

// Ajustes › Llamadas: la lista, cada una con su vídeo y lo que se dijo, y preguntarle a Anselmo por ella.
const callId = (id) => (/^[\w-]{1,40}$/.test(String(id)) ? String(id) : null);
ipcMain.handle("ajustes-calls", (e) => (fromSettings(e) ? callStore().list() : null));
ipcMain.handle("ajustes-call", (e, id) => (fromSettings(e) && callId(id) ? (callStore().get(callId(id)) ?? { error: "Esa llamada ya no está." }) : null));
ipcMain.handle("ajustes-call-do", async (e, id, what, text) => {
  if (!fromSettings(e) || !callId(id)) return null;
  const c = callStore().get(callId(id));
  if (!c) return { error: "Esa llamada ya no está." };
  if (what === "remove") {
    const r = callStore().remove(c.id);
    // Y de Anselmo, si la tenía guardada.
    if (r.ok && c.storedAt && config?.connector === "anselmo") ask(`/escritorio/transcripcion?id=${c.id}`, { method: "DELETE" }).catch(() => {});
    return r;
  }
  if (what === "retry") {
    callStore().setEngine(callrec.findEngine(path.join(app.getPath("userData"), "whisper")));
    return callStore().retry(c.id);
  }
  if (what === "copy") {
    clipboard.writeText(c.text || "");
    return { ok: true };
  }
  if (what === "open" || what === "folder") {
    if (!c.video) return { error: "El vídeo ya no está." };
    if (what === "open") await shell.openPath(c.video);
    else shell.showItemInFolder(c.video);
    return { ok: true };
  }
  if (what === "ask") {
    const q = typeof text === "string" ? text.trim().slice(0, 1500) : "";
    if (!q || c.status !== "done") return { error: "Escriba la pregunta." };
    return hablar(`Sobre la llamada «${c.name}» (${callWhenText(c)}), con la transcripción adjunta: ${q}`, [callFile(c)]);
  }
  if (what === "send") return sendCall(c.id);
  // Los nombres de cada voz ({"1": "Marta"…}); con «Mandársela a Anselmo al colgar», van a Anselmo al guardarlos.
  if (what === "names") {
    let raw = null;
    try {
      raw = JSON.parse(String(text ?? "{}"));
    } catch {}
    callStore().mark(c.id, { names: callrec.cleanNames(raw) });
    if (readPrefs().callSend !== false && c.status === "done" && c.lines.length) return { ok: true, sent: await sendCall(c.id) };
    // Sin mandársela por la conversación, se le guarda igual con los nombres (para buscar en ella).
    if (c.status === "done" && c.lines.length) storeCall(callStore().get(c.id));
    return { ok: true };
  }
  return { error: "Eso no vale." };
});

// Posponer lo que termina: los huecos libres y ponerlo en el calendario.
ipcMain.handle("slots", (_e, min) => (Number.isInteger(min) && min >= 5 && min <= 480 ? ask(`/escritorio/huecos?minutos=${min}`) : { error: "Minutos incorrectos" }));
ipcMain.handle("postpone", (_e, p) => {
  if (typeof p?.titulo !== "string" || typeof p?.inicio !== "string" || !Number.isInteger(p?.minutos)) return { error: "Datos incorrectos" };
  return ask("/escritorio/posponer", {
    method: "POST",
    body: JSON.stringify({ titulo: p.titulo.slice(0, 200), inicio: p.inicio, minutos: p.minutos, calendario: typeof p.calendario === "string" ? p.calendario : null }),
  });
});
ipcMain.handle("openLink", (_e, url) => {
  if (typeof url === "string" && /^https?:\/\//i.test(url)) shell.openExternal(url);
});
ipcMain.handle("copy", (_e, text) => {
  if (typeof text === "string") clipboard.writeText(text.slice(0, 20_000));
});

ipcMain.handle("remind", (_e, { id, accion }) =>
  Number.isInteger(id) && (accion === "hecho" || accion === "posponer")
    ? ask("/escritorio/recordatorio", { method: "POST", body: JSON.stringify({ id, accion, minutos: 10 }) })
    : { error: "Eso no vale." },
);
ipcMain.handle("today", () => ask("/escritorio/hoy"));
const TODAY_ACTIONS = new Set(["task.done", "task.focus", "task.later", "slot.book", "journal.save"]);
ipcMain.handle("todayAction", async (_e, body) => {
  if (!body || !TODAY_ACTIONS.has(body.type)) return { ok: false, error: "Eso no vale." };
  const pick = { type: body.type, id: typeof body.id === "string" ? body.id : undefined, from: typeof body.from === "string" ? body.from : undefined, minutes: Number.isInteger(body.minutes) ? body.minutes : undefined, text: typeof body.text === "string" ? body.text.slice(0, 4000) : undefined };
  const r = await ask("/escritorio/hoy", { method: "POST", body: JSON.stringify(pick) });
  return r.error ? { ok: false, error: r.error } : r;
});
ipcMain.handle("search", (_e, q) => (typeof q === "string" && q.trim().length >= 2 ? ask(`/escritorio/buscar?q=${encodeURIComponent(q.trim().slice(0, 100))}`) : { error: "Escriba al menos dos letras." }));

// Las fotos y documentos de la conversación. Las fotos en pequeño se quedan en memoria (las últimas), para no bajarlas
// cada vez que se redibuja el chat.
const thumbs = new Map();
const MAX_THUMBS = 80;
const fileArgs = (a) => Number.isInteger(a?.message) && a.message > 0 && Number.isInteger(a?.index) && a.index >= 0 && a.index < 10;
ipcMain.handle("file", async (_e, a) => {
  if (!fileArgs(a)) return { error: "Eso no vale." };
  const key = `${a.message}:${a.index}:${a.size}`;
  if (thumbs.has(key)) return thumbs.get(key);
  try {
    const r = await call(`/escritorio/archivo?m=${a.message}&i=${a.index}${a.size === "mini" ? "&tam=mini" : ""}`, { raw: true, timeout: 60_000 });
    if (a.size === "mini") {
      thumbs.set(key, r);
      if (thumbs.size > MAX_THUMBS) thumbs.delete(thumbs.keys().next().value);
    }
    return r;
  } catch (err) {
    return { error: err.message };
  }
});
/** Lo que se abre directamente con su programa; lo demás (un .exe, un script…) solo se enseña en su carpeta. */
const OPENABLE = /\.(jpe?g|png|gif|webp|heic|bmp|pdf|txt|md|csv|json|docx?|xlsx?|pptx?|od[tsp]|rtf|mp3|m4a|ogg|wav|mp4|mov|webm|zip)$/i;
ipcMain.handle("openFile", async (_e, a) => {
  if (!fileArgs(a)) return { error: "Eso no vale." };
  try {
    const r = await call(`/escritorio/archivo?m=${a.message}&i=${a.index}`, { raw: true, timeout: 90_000 });
    const name = String(a.name || "fichero").replace(/[\\/:*?"<>|\r\n]/g, "_").slice(0, 120) || "fichero";
    const dir = path.join(app.getPath("temp"), "Mito", `${a.message}-${a.index}`);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    fs.writeFileSync(file, Buffer.from(r.data));
    if (OPENABLE.test(name)) {
      const failed = await shell.openPath(file);
      if (failed) shell.showItemInFolder(file);
    } else shell.showItemInFolder(file);
    return { ok: true };
  } catch (err) {
    log("abrir fichero fallido:", err.message);
    return { error: err.message };
  }
});

ipcMain.handle("older", (_e, before) => (Number.isInteger(before) && before > 0 ? ask(`/escritorio/mensajes?antes=${before}`) : { error: "Sin mensaje" }));
ipcMain.handle("day", (_e, date) => (DATE.test(String(date)) ? ask(`/escritorio/dia?fecha=${date}`) : { error: "Fecha incorrecta" }));
ipcMain.handle("calendar", (_e, { from, days }) =>
  DATE.test(String(from)) && Number.isInteger(days) && days >= 1 && days <= 14 ? ask(`/escritorio/calendario?desde=${from}&dias=${days}`) : { error: "Fechas incorrectas" },
);

ipcMain.handle("setup", (_e, input) => applySetup(input));
/** Guarda la IA (Anselmo o Claude) si la clave vale; la isla y el asistente de primera vez la ponen por aquí. */
async function applySetup({ connector: kind, url, token } = {}) {
  let next;
  if (kind === "claude") {
    const key = typeof token === "string" ? token.trim() : "";
    if (!looksLikeClaudeKey(key)) return { error: "Esa no parece una clave de Claude: empieza por sk-ant- (console.anthropic.com → API Keys)." };
    next = { connector: "claude", key, model: null };
  } else {
    const clean = normaliseUrl(url);
    if (!clean) return { error: "Esa dirección no vale. Es la del Worker, empieza por https://" };
    if (typeof token !== "string" || token.trim().length < 16) return { error: "Esa clave es demasiado corta." };
    next = { connector: "anselmo", url: clean, token: token.trim() };
  }
  if (!crypt.available()) return { error: LINUX ? "No encuentro el llavero (gnome-keyring) para guardar la clave cifrada." : "Windows no deja cifrar la clave en este usuario." };
  const prev = config;
  config = next;
  try {
    // Claude: se prueba la clave sin gastar (la lista de modelos). Anselmo: su estado.
    if (next.connector === "claude") {
      const r = await makeConnector(next).check();
      if (r.error) throw new Error(r.error);
    } else await call("/escritorio/estado");
  } catch (err) {
    config = prev;
    return { error: err.message };
  }
  writeConfig(configPath(), config, crypt);
  rejected = 0;
  lastId = null;
  poll();
  // Ajustes, si está abierta: ya hay clave (la portada y «Anselmo y Claude» lo dicen).
  pushSettings();
  pushWelcome();
  return { ok: true };
}

ipcMain.handle("settings", () => ({ sound: readPrefs().sound !== false, url: config?.url ?? "", connector: config?.connector ?? "anselmo" }));
/** El estilo de la isla: «mito» (el de siempre) o «nothing» (ui/nothing.css). */
const LOOKS = ["mito", "nothing"];
const islandLook = () => (readPrefs().look === "nothing" ? "nothing" : "mito");
const sendPrefs = () => send("prefs", { sound: readPrefs().sound !== false, voice: readPrefs().voice === true, look: islandLook() });

// ── Pantalla completa: con un juego, un vídeo o una presentación, Mito se esconde ──
// Windows lo dice con SHQueryUserNotificationState (lo mismo que usa para no enseñar notificaciones): 3 es un juego
// (Direct3D), 4 una presentación y 2 «ocupado». Ninguno basta: un juego a pantalla completa (Valorant) sigue en 3
// aunque se cambie a otra ventana, y el 2 salta con cosas que no son pantalla completa. Así que además la ventana de
// delante tiene que ocupar su monitor entero (sin ser el escritorio y, con el 2, sin ser una ventana maximizada, que
// algunas dicen ocuparlo todo). Lo mira el vigía.
let fullscreen = false;

/** ¿Ese monitor (x, y, ancho, alto en píxeles de verdad) es el de Mito? Con una sola pantalla, o sin saberlo, sí. */
function onMitoDisplay([x, y, width, height]) {
  if (![x, y, width, height].every(Number.isFinite) || screen.getAllDisplays().length < 2) return true;
  const r = screen.screenToDipRect(null, { x, y, width, height });
  const b = display().bounds;
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  return cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height;
}

function onFullscreen(busy) {
  if (busy === fullscreen) return;
  fullscreen = busy;
  // Si la tiene abierta, no se le quita de delante.
  if (busy && !open) win?.hide();
  if (!busy && !userHidden) win?.showInactive();
  log(busy ? "pantalla completa: me escondo" : "fin de la pantalla completa");
}
function applyFullscreen() {
  if (readPrefs().hideFullscreen === false) onFullscreen(false);
  applyVigia();
}
/** Si la ha escondido usted (en la bandeja), la pantalla completa no la vuelve a enseñar. */
let userHidden = false;

// ── Llamadas: entra cuando otro programa abre el micrófono o la cámara, sale cuando los suelta ──
// Para no confundir un audio suelto con una llamada: dentro tras 4 s seguidos; fuera tras 10 s sin nada (en una llamada
// el micrófono se puede cerrar un momento).
const CALL_IN_MS = 4_000;
const CALL_OUT_MS = 10_000;
// Qué programas son una llamada se elige en Ajustes › Llamadas (lib/micapps.js).
let callTimerPactl = null;
let callApps = [];
let usingMic = [];
let inCall = null;
let callTimer = null;
let lastState = null;

let micAppsStore = null;
const micAppsFile = () => path.join(app.getPath("userData"), "microfono.json");
function micApps() {
  micAppsStore ??= micappsLib.createMicApps({
    load: () => JSON.parse(fs.readFileSync(micAppsFile(), "utf8")),
    save: (data) => {
      clearTimeout(micSave);
      micSave = setTimeout(() => {
        writeAtomic(micAppsFile(), JSON.stringify(data));
        if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send("ajustes-mic");
      }, 400);
    },
    self: process.execPath,
  });
  return micAppsStore;
}
let micSave = null;

/** Un programa que usa el micrófono, visto por primera vez (o de antes, por el registro). */
function noteMicApp(r) {
  const was = micApps().note(r);
  // Se le conocía por el nombre de su paquete: lo elegido, a su nombre de ahora.
  const choice = readPrefs().callApps ?? {};
  if (was && typeof choice[was] === "boolean") {
    const { [was]: on, ...rest } = choice;
    savePrefs({ callApps: { ...rest, [micApps().find(r.exe)]: on } });
  }
}

function onDevices(apps) {
  usingMic = apps;
  micApps().using(apps);
  const choice = readPrefs().callApps ?? {};
  callApps = apps.filter((a) => micApps().counts(a, choice));
  clearTimeout(callTimer);
  if (callApps.length && !inCall) callTimer = setTimeout(enterCall, CALL_IN_MS);
  else if (!callApps.length && inCall) callTimer = setTimeout(exitCall, CALL_OUT_MS);
  else if (callApps.length && inCall) callTimer = setTimeout(updateCall, CALL_IN_MS);
}

/** En Ajustes, un programa pasa a ser una llamada o deja de serlo: se nota ya, sin esperar. */
function chooseMicApp(id, on) {
  savePrefs({ callApps: { ...(readPrefs().callApps ?? {}), [id]: on } });
  log(`${id}: ${on ? "es una llamada" : "no es una llamada"} (elegido en Ajustes)`);
  if (readPrefs().detectCalls === false) return;
  onDevices(usingMic);
  clearTimeout(callTimer);
  if (callApps.length) inCall ? updateCall() : enterCall();
  else if (inCall) exitCall();
}

/** Ya en una llamada, cambian los programas (estaba en Discord y entra al Meet): si ahora encaja una reunión, es esa. */
function updateCall() {
  if (!inCall || !callApps.length) return;
  inCall.apps = callApps;
  const was = inCall.title;
  // Sigue siendo su reunión mientras siga el programa que encaja (aunque se pase de hora); si no, una nueva o ninguna.
  if (!(inCall.link && devices.appFitsLink(callApps, inCall.link))) {
    const m = devices.meetingFor(lastState, new Date(), callApps);
    Object.assign(inCall, { title: m?.title ?? null, start: m?.start ?? null, end: m?.end ?? null, link: m?.link ?? null });
  }
  if (inCall.title !== was) {
    log(inCall.title ? `la llamada es la reunión: ${inCall.title}` : "la llamada ya no es la reunión");
    send("call", { active: true, ...inCall });
  }
  ask("/escritorio/llamada", { method: "POST", body: JSON.stringify({ estado: "dentro", titulo: inCall.title, apps: inCall.apps }) });
}

function enterCall() {
  if (inCall || !callApps.length) return;
  const m = devices.meetingFor(lastState, new Date(), callApps);
  // Con la reunión del calendario, su hora de empezar y acabar: así cuenta cuánto le queda (o cuánto se ha pasado).
  inCall = { since: new Date().toISOString(), title: m?.title ?? null, start: m?.start ?? null, end: m?.end ?? null, link: m?.link ?? null, apps: callApps };
  log(`en llamada (${callApps.join(", ")})${inCall.title ? `: ${inCall.title}` : ""}`);
  applyWake();
  send("call", { active: true, ...inCall });
  ask("/escritorio/llamada", { method: "POST", body: JSON.stringify({ estado: "dentro", titulo: inCall.title, apps: inCall.apps }) });
}

function exitCall() {
  if (!inCall) return;
  const was = inCall;
  inCall = null;
  log("fuera de la llamada");
  applyWake();
  send("call", { active: false, ...was, ended: new Date().toISOString() });
  // El Worker pone la hora de colgar como fin de la reunión en Google Calendar; luego, el estado al día.
  ask("/escritorio/llamada", { method: "POST", body: JSON.stringify({ estado: "fuera" }) }).then((r) => {
    if (r?.meeting) send("meeting-done", { title: r.meeting.title, start: r.meeting.start });
    if (r?.meeting) log(`reunión «${r.meeting.title}»: ${r.meeting.updated ? "fin cambiado en el calendario" : "sin cambiar en el calendario"}`);
    poll();
  });
}

// ── «Hey Mito» (Windows) ──
// El reconocedor de voz de Windows, sin internet, escucha solo «Hey Mito». Al oírlo, Mito abre la conversación y le
// escucha; se lo manda solo cuando se calla. Se para en las llamadas (ahí se habla con otros) y se quita en la bandeja.
let wakeWatcher = null;
let wakeRetry = null;
let lastWake = 0;

function applyWake() {
  const want = WINDOWS && readPrefs().wakeWord === true && !inCall;
  if (want && !wakeWatcher) {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", wake.SCRIPT], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    wakeWatcher = p;
    p.stdout.on("data", (buf) => {
      for (const line of String(buf).split(/\r?\n/)) {
        const w = wake.parse(line);
        if (!w) continue;
        if (w.kind === "ready") log("escucho «Hey Mito»");
        else if (w.kind === "error") log(`«Hey Mito»: ${w.message}`);
        else {
          log(`«Hey Mito» (${w.confidence.toFixed(2)})${w.accepted ? "" : ": no llega"}`);
          if (w.accepted) onWake();
        }
      }
    });
    p.on("exit", () => {
      if (wakeWatcher !== p) return;
      // Se cayó (sin micrófono, el reconocedor…): lo intenta otra vez en un rato.
      wakeWatcher = null;
      clearTimeout(wakeRetry);
      wakeRetry = setTimeout(applyWake, 30_000);
    });
  }
  if (!want && wakeWatcher) {
    const p = wakeWatcher;
    wakeWatcher = null;
    p.kill();
  }
}

function onWake() {
  // Dos veces seguidas (o mientras mantiene el atajo) no cuenta.
  if (holding || Date.now() - lastWake < 4000) return;
  lastWake = Date.now();
  win.showInactive();
  send("wake");
}

// ── Lo que suena: la canción, la carátula y los controles en la isla ──
// Windows: un PowerShell que mira los controles multimedia del sistema; Ubuntu: playerctl cada segundo y medio.
let mediaWatcher = null;
let mediaNow = null;
let mediaArt = null;
let mediaRetry = null;
let mediaFails = 0; // salidas seguidas del vigilante sin haber contado nada

function onMedia(now) {
  const next = now ? { ...now, appName: media.appName(now.app) } : null;
  if (JSON.stringify(next) === JSON.stringify(mediaNow)) return;
  mediaNow = next;
  if (phone?.has("media")) phone.send({ t: "media", now: mediaForPhone() });
  showMedia();
}
function onMediaArt(data) {
  mediaArt = data;
  if (phone?.has("media")) phone.send({ t: "media-art", data: smallArt(mediaArt) });
  showMedia();
}

// Lo que suena en el móvil (por el enlace): sale aquí como lo de Spotify, con sus controles, que se mandan al móvil.
// Si suena aquí también, la isla enseña lo de aquí (pickMedia, ui/text.js).
let phoneMedia = null;
let phoneArt = null;
let shownMedia = null; // lo que tiene la isla ahora (lo de aquí o lo del móvil), para no repetírselo
let shownArt = null;

/** Lo que enseña la isla: lo de aquí o lo del móvil. Solo se le manda si cambia. */
function showMedia(force = false) {
  const m = pickMedia(mediaNow, phoneMedia);
  const there = Boolean(m) && m === phoneMedia;
  const out = m ? (there ? { ...m, from: "móvil" } : m) : null;
  if (force || JSON.stringify(out) !== JSON.stringify(shownMedia)) send("media", out);
  shownMedia = out;
  const art = there ? phoneArt : mediaArt;
  if (force || art !== shownArt) send("media-art", art);
  shownArt = art;
}

/** La carátula, pequeña para el enlace (256 px, JPEG): la de Windows puede ser enorme. */
function smallArt(b64) {
  if (!b64) return null;
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(b64, "base64"));
    if (img.isEmpty()) return null;
    const { width } = img.getSize();
    return (width > 256 ? img.resize({ width: 256, quality: "good" }) : img).toJPEG(82).toString("base64");
  } catch {
    return null;
  }
}

/** Lo que suena en el móvil, como llega por el enlace: solo lo que la isla sabe enseñar, con la hora de aquí. */
function phoneMediaFrom(now) {
  if (!now || typeof now !== "object" || typeof now.title !== "string" || !now.title) return null;
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
  const num = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    title: str(now.title, 200),
    artist: str(now.artist, 200),
    album: str(now.album, 200),
    playing: now.playing === true,
    position: num(now.position),
    duration: num(now.duration),
    updated: Date.now(),
    canPrev: now.canPrev !== false,
    canNext: now.canNext !== false,
    app: str(now.app, 120),
    appName: str(now.appName, 60),
  };
}

const mediaForPhone = () => mediaNow && { ...mediaNow, position: Math.round(mediaPosition(mediaNow, Date.now()) * 10) / 10, updated: Date.now() };

/** Recién conectado el móvil: lo que suena aquí, por si no lo sabe. */
function mediaToPhone() {
  if (!phone?.has("media")) return;
  // Por dónde va ahora: lo apuntado puede ser de hace minutos (Windows solo lo cuenta al cambiar).
  phone.send({ t: "media", now: mediaForPhone() });
  phone.send({ t: "media-art", data: smallArt(mediaArt) });
}

function applyMedia() {
  const want = readPrefs().nowPlaying !== false;
  if (want && !mediaWatcher) {
    if (WINDOWS) {
      const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", media.SCRIPT], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      });
      let buf = "";
      let stale = false;
      const alive = watchdog(p, "lo que suena", () => (stale = true));
      p.stdout.on("data", (b) => {
        alive();
        buf += b;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const r = media.parse(buf.slice(0, i));
          buf = buf.slice(i + 1);
          if (r) mediaFails = 0;
          if (r?.kind === "np") onMedia(r.now);
          else if (r?.kind === "art") onMediaArt(r.data);
        }
        if (buf.length > 4_000_000) buf = "";
      });
      const w = { kill: () => p.kill(), command: (c) => p.stdin.write(`${c}\n`) };
      p.on("exit", () => {
        if (mediaWatcher !== w) return;
        mediaWatcher = null;
        onMedia(null);
        clearTimeout(mediaRetry);
        // Enseguida; si no llega a contar nada varias veces seguidas (PowerShell capado), cada vez más espaciado.
        mediaFails++;
        log(`lo que suena: el vigilante ha salido${stale ? " (callado)" : ""}; lo vuelvo a lanzar`);
        mediaRetry = setTimeout(applyMedia, Math.min(2_000 * 2 ** (mediaFails - 1), 60_000));
      });
      mediaWatcher = w;
    } else if (LINUX) {
      let lastArt = null;
      const tick = () =>
        execFile("playerctl", ["-p", "spotify,%any", "metadata", "--format", media.PLAYERCTL_FORMAT], { timeout: 2000 }, async (err, out) => {
          const r = err ? { now: null, artUrl: null } : media.parsePlayerctl(out, Date.now());
          onMedia(r.now);
          if (r.artUrl && r.artUrl !== lastArt) {
            lastArt = r.artUrl;
            try {
              const res = await net.fetch(r.artUrl);
              if (res.ok) onMediaArt(Buffer.from(await res.arrayBuffer()).toString("base64"));
            } catch {}
          }
        });
      const id = setInterval(tick, 1500);
      tick();
      mediaWatcher = { kill: () => clearInterval(id), command: (c) => execFile("playerctl", ["-p", "spotify,%any", media.PLAYERCTL_CMD[c]], () => {}) };
    }
  }
  if (!want && mediaWatcher) {
    mediaWatcher.kill();
    mediaWatcher = null;
    onMedia(null);
  }
}

ipcMain.handle("media", (_e, cmd) => {
  if (!["toggle", "next", "prev"].includes(cmd)) return { error: "Eso no vale." };
  // Lo que enseña la isla suena en el móvil: allí se pausa o se pasa.
  if (shownMedia?.from) return phone?.has("media") ? phone.request({ t: "media-cmd", cmd }) : { error: "El móvil no está conectado." };
  return localMediaCmd(cmd);
});

function localMediaCmd(cmd) {
  if (!["toggle", "next", "prev"].includes(cmd) || !mediaWatcher) return { error: "No suena nada" };
  mediaWatcher.command(cmd);
  return { ok: true };
}

// ── Las notificaciones de Windows: salen de la isla ─────────────────────────
// Solo en Windows. Lo que dicen va a la isla y a nada más; de qué app es (para abrirla) se queda aquí.
let notifWatcher = null;
let notifRetry = null;
const notifApps = new Map(); // id de la notificación → la app (AppUserModelId), para abrirla

// ── Un aviso atendido en un aparato se cierra en el otro ──
// El mismo aviso puede llegar por dos caminos (un evento de Google Calendar: en el móvil, su app; en el PC, la
// notificación de Windows y el recordatorio de Mito). Al atenderlo en uno (posponer, quitar, abrir), el otro se cierra.
// Qué dice cada uno se guarda aquí (en memoria, unas pocas) para compararlos con sameNotice (ui/text.js).
const pcNotices = new Map(); // id de Windows → {app, title, text, at}
const phoneNotices = new Map(); // clave del móvil → {app, title, text, at}
/** Las de Windows que ha quitado Mito porque se atendieron en el móvil: al irse, no se le vuelve a contar al móvil. */
const closedForPhone = new Set();

function remember(map, key, n) {
  map.set(key, { app: n.app ?? "", title: n.title ?? "", text: n.text ?? "", at: Date.now() });
  if (map.size > 60) map.delete(map.keys().next().value);
}

/** Se ha ido una de Windows: si no la quitó Mito por el móvil, que se vaya también la misma del móvil. */
function pcNoticeGone(id) {
  const n = pcNotices.get(id);
  pcNotices.delete(id);
  if (closedForPhone.delete(id) || !n || !phone?.has("done")) return;
  phone.send({ t: "done", app: n.app, title: n.title, text: n.text });
}

/** Se ha ido una del móvil: las mismas de Windows se quitan, y el recordatorio de la reunión se recoge. */
function phoneNoticeGone(key) {
  const n = phoneNotices.get(key);
  phoneNotices.delete(key);
  if (!n) return;
  for (const [id, w] of pcNotices) {
    if (!sameNotice(n, w)) continue;
    closedForPhone.add(id);
    if (closedForPhone.size > 60) closedForPhone.delete(closedForPhone.values().next().value);
    notifWatcher?.stdin.write(`rm ${id}\n`);
    send("notification-gone", id);
  }
  send("notice-done", { app: n.app, title: n.title, text: n.text });
}

function applyNotifs() {
  const want = WINDOWS && readPrefs().notifications !== false;
  if (want && !notifWatcher) {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", notifs.SCRIPT], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let buf = "";
    let denied = false;
    let stale = false;
    const alive = watchdog(p, "notificaciones", () => (stale = true));
    p.stdout.on("data", (b) => {
      alive();
      buf += b;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const r = notifs.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (r?.kind === "n") {
          const { aumid, ...n } = r.notif;
          notifApps.set(n.key, aumid);
          if (notifApps.size > 50) notifApps.delete(notifApps.keys().next().value);
          remember(pcNotices, n.key, n);
          send("notification", n);
        } else if (r?.kind === "gone") {
          notifApps.delete(r.key);
          send("notification-gone", r.key);
          pcNoticeGone(r.key);
        } else if (r?.kind === "denied") denied = true;
      }
      if (buf.length > 4_000_000) buf = "";
    });
    p.on("exit", () => {
      if (notifWatcher !== p) return;
      notifWatcher = null;
      clearTimeout(notifRetry);
      // Si Windows no le deja leerlas (Privacidad → Notificaciones), no insiste hasta que se vuelva a pedir.
      if (!denied) notifRetry = setTimeout(applyNotifs, stale ? 2_000 : 30_000);
    });
    notifWatcher = p;
  }
  if (!want && notifWatcher) {
    const p = notifWatcher;
    notifWatcher = null;
    p.kill();
    notifApps.clear();
  }
}

ipcMain.handle("notification", async (_e, { action, key, text } = {}) => {
  // Una del móvil («m:<clave>»): descartarla allí, pulsar uno de sus botones o contestarla (abrirla, no: está en el
  // móvil). Descartarla espera en cola si se ha cortado; lo demás, no (contestar tarde a una llamada no sirve).
  if (/^m:/.test(String(key))) {
    const k = String(key).slice(2);
    if (action === "dismiss") return phone?.send({ t: "dismiss", key: k }, { queue: true }) ? { ok: true } : { ok: true, queued: true };
    const m = /^(act|reply):(\d)$/.exec(String(action));
    if (!m || !phone) return { error: "Esa se abre en el móvil." };
    if (m[1] === "reply") {
      const said = typeof text === "string" ? text.trim().slice(0, 2000) : "";
      if (!said) return { error: "Sin texto" };
      return phone.request({ t: "reply", key: k, i: Number(m[2]), text: said });
    }
    return phone.request({ t: "act", key: k, i: Number(m[2]) });
  }
  // Un archivo que ha llegado del móvil («f:<id>»): abrirlo o enseñarlo en su carpeta.
  if (/^f:/.test(String(key))) {
    const f = received.get(String(key).slice(2));
    if (action === "dismiss") return { ok: true };
    if (!f) return { error: "Ya no lo encuentro." };
    if (action === "show") return shell.showItemInFolder(f.path), { ok: true };
    if (action === "open" && !RISKY.test(f.path)) {
      const err = await shell.openPath(f.path);
      return err ? { error: err } : { ok: true };
    }
    return { error: "Eso no vale." };
  }
  if (!/^\d+$/.test(String(key))) return { error: "Eso no vale." };
  if (action === "open") {
    const aumid = notifApps.get(key);
    if (!aumid) return { error: "Esa no se abre." };
    spawn("explorer.exe", [`shell:AppsFolder\\${aumid}`], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } else if (action !== "dismiss") return { error: "Eso no vale." };
  // Abierta o descartada, se quita del centro de notificaciones (como al pulsarla allí).
  notifWatcher?.stdin.write(`rm ${key}\n`);
  return { ok: true };
});

// ── El enlace con el móvil (lib/link.js): sus notificaciones aquí y el portapapeles compartido ──
// Los móviles enlazados se guardan en enlace.json, con la llave cifrada (safeStorage, como la clave de Anselmo).
const PHONE_CLIP_MS = 1200;
const CLIP_MAX = 20_000;
let phone = null;
/** Si el móvil estaba conectado (para avisar a la isla solo al cambiar) y el último que se conectó (su nombre, al cortarse). */
let phoneWasLinked = false;
let lastPhone = null;
/** El código que enseña la isla mientras pregunta si enlazar ({name, code}); también lo enseña Ajustes. */
let pairCode = null;
let pairAnswer = null;
let lastClip = null;
let clipTimer = null;
/**
 * El paquete de otra app (MSIX) en el que se ha abierto este Mito, o null (lib/sandbox.js). Ahí Windows le da otra
 * carpeta de datos, con otra copia de enlace.json: si enlazara el móvil, el Mito normal se quedaría con la llave vieja y
 * los dos dirían que el otro se ha enlazado con otro aparato. Así que ese Mito no toca el enlace (MITO_ENLACE_EN_PAQUETE=1
 * para probarlo a propósito). La versión de la Store va en su propio paquete y es normal (process.windowsStore).
 */
let linkHostPackage = null;

const linkFile = () => path.join(app.getPath("userData"), "enlace.json");
// Una llave que no se puede abrir ahora (el llavero cerrado) no borra el móvil: se queda con `key: null` y su llave
// cifrada en `enc`, y se guarda tal cual. Solo un archivo que no existe es «ningún móvil».
function linkDevices() {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(linkFile(), "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") log(`enlace: no puedo leer enlace.json: ${e.message}`);
    return [];
  }
  return list.map((d) => {
    let key = null;
    try {
      key = crypt.decrypt(d.key);
    } catch {}
    return { ...d, enc: d.key, key };
  });
}
function saveLinkDevices(list) {
  const data = list.map(({ enc, ...d }) => ({ ...d, key: d.key ? crypt.encrypt(d.key) : enc }));
  writeAtomic(linkFile(), JSON.stringify(data, null, 2));
}
/** El id del PC para el enlace: el móvil lo busca por él. Se guarda también aparte, por si se pierden las preferencias. */
const linkIdFile = () => path.join(app.getPath("userData"), "enlace-id");
function linkId() {
  let id = readPrefs().linkId;
  if (!id) {
    try {
      id = fs.readFileSync(linkIdFile(), "utf8").trim();
    } catch {}
  }
  id ||= crypto.randomUUID();
  if (readPrefs().linkId !== id) savePrefs({ linkId: id });
  try {
    if (fs.readFileSync(linkIdFile(), "utf8").trim() === id) return id;
  } catch {}
  writeAtomic(linkIdFile(), id);
  return id;
}

function setupLink() {
  if (WINDOWS && !process.windowsStore && process.env.MITO_ENLACE_EN_PAQUETE !== "1") {
    linkHostPackage = sandbox.hostPackage({ userData: app.getPath("userData"), roaming: app.getPath("appData"), localAppData: process.env.LOCALAPPDATA });
    if (linkHostPackage) log(`enlace: este Mito se ha abierto dentro del paquete ${linkHostPackage} (otra carpeta de datos): no toco el enlace con el móvil; ábralo desde el menú Inicio`);
  }
  phone = link.createLink({
    id: linkId(),
    name: os.hostname(),
    devices: linkDevices,
    saveDevices: saveLinkDevices,
    log,
    caps: ["files", "presence", "reply", "call", "media"],
    files: {
      dir: () => app.getPath("downloads"),
      onStart: (f) => transfer({ ...f, dir: "in", got: 0 }),
      onProgress: (f) => transfer({ ...f, dir: "in" }),
      onDone: (f) => fileArrived(f),
      onFail: (f) => transfer({ ...f, dir: "in", failed: f.error }),
    },
    onMessage: onPhone,
    // ¿Enlazar? Solo llega si se ha pulsado «Enlazar con el móvil» en el PC (link.js no deja enlazarse sin eso): sí,
    // sin preguntar ni enseñar el código. La isla lo dice al conectarse el móvil, con la animación del enlace.
    onPair: async ({ name }) => {
      log(`enlace: acepto a ${name} (el PC estaba esperando un móvil)`);
      return true;
    },
    onChange: () => {
      const d = phone.connected();
      // Solo al cambiar (no al cambiar de llave o de móvil sin cortarse): la isla lo enseña con su animación.
      if (Boolean(d) !== phoneWasLinked) {
        phoneWasLinked = Boolean(d);
        send("linked", { connected: phoneWasLinked, name: (d ?? lastPhone)?.name ?? "el móvil" });
      }
      if (d) lastPhone = d;
      if (d) clipText().then((t) => (lastClip = t));
      applyPhoneClip();
      applyPresence();
      if (!d) phoneCall({ state: "none" });
      // Lo que suena: el móvil sabe lo de aquí; sin móvil, lo suyo deja de salir.
      if (d) mediaToPhone();
      else if (phoneMedia || phoneArt) {
        phoneMedia = phoneArt = null;
        showMedia();
      }
      send("phone-link", { connected: Boolean(d), files: phone.has("files") });
      updateTray();
      // Conectado, desconectado o con otra llave: Ajustes, si está abierta, se pone al día (y el asistente).
      pushSettings();
      pushWelcome();
    },
  });
  if (linkDevices().length && !linkHostPackage) phone.start();
  applyPhoneClip();
  // Al volver de estar suspendido, lo de antes parece vivo y no lo está: el enlace y el que mira lo que suena, de nuevo.
  powerMonitor.on("resume", () => {
    log("el PC vuelve de estar suspendido");
    phone.restart();
    if (mediaWatcher && WINDOWS) mediaWatcher.kill();
  });
}

function answerPair(yes) {
  const r = pairAnswer;
  pairAnswer = null;
  pairCode = null;
  r?.(yes === true);
  if (yes !== true) phone?.stopPairing();
  updateTray();
}
ipcMain.handle("link-answer", (_e, yes) => {
  answerPair(yes);
  return { ok: true };
});

/** Empieza a esperar un móvil (2 minutos): Ajustes enseña qué hacer; la isla no dice nada hasta que se conecta. */
function startPairing() {
  if (!phone || phone.pairing() || linkHostPackage) return;
  phone.allowPairing();
  // Pasados los 2 minutos sin móvil, Ajustes deja de decir «Esperando al móvil».
  setTimeout(() => {
    updateTray();
    pushSettings();
  }, 120_500);
  updateTray();
}

/** Los botones de una notificación del móvil (como mucho 3): [{label, action: "act:<i>" | "reply:<i>", reply}]. */
function phoneButtons(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((a) => Number.isInteger(a?.i) && a.i >= 0 && a.i < 10 && typeof a.label === "string" && a.label.trim())
    .slice(0, 3)
    .map((a) => ({ label: a.label.trim().slice(0, 24), action: `${a.reply ? "reply" : "act"}:${a.i}`, reply: a.reply === true }));
}

/** Lo que manda el móvil: una notificación, que se ha ido, lo que ha copiado, una llamada o si lo está usando. */
function onPhone(msg, device) {
  const prefs = readPrefs();
  if (msg.t === "notif" && msg.n?.key) remember(phoneNotices, String(msg.n.key), msg.n);
  if (msg.t === "notif" && msg.n?.key && prefs.phoneNotifs !== false) {
    const n = msg.n;
    // Con el móvil en la mano y el PC quieto (y «Avisos solo donde está»), solo el saltito: lo está viendo allí.
    const there = prefs.phoneRoute !== false && phonePresence.active && !pcActive();
    // Mito escondido (un vídeo o un juego a pantalla completa, la bandeja): aquí no se ve.
    const unseen = fullscreen || userHidden || !win?.isVisible();
    send("notification", {
      key: `m:${String(n.key)}`,
      app: String(n.app ?? device.name).slice(0, 60),
      title: String(n.title ?? "").slice(0, 120),
      text: String(n.text ?? "").slice(0, 600),
      icon: typeof n.icon === "string" && n.icon.length < 400_000 ? n.icon : null,
      canOpen: false,
      phone: true,
      buttons: phoneButtons(n.actions),
      soft: there,
      // Con Mito escondido (un juego, un vídeo a pantalla completa o desde la bandeja), sin campanita.
      quiet: there || unseen,
    });
    // El móvil lo pregunta (rid) antes de callarse él: si aquí no se ve, que salga allí.
    return { ok: true, shown: !unseen };
  } else if (msg.t === "gone" && msg.key) {
    send("notification-gone", `m:${String(msg.key)}`);
    phoneNoticeGone(String(msg.key));
  } else if (msg.t === "media") {
    phoneMedia = phoneMediaFrom(msg.now);
    showMedia();
  } else if (msg.t === "media-art") {
    phoneArt = typeof msg.data === "string" && msg.data.length < 400_000 ? msg.data : null;
    showMedia();
  } else if (msg.t === "media-cmd") return localMediaCmd(msg.cmd);
  else if (msg.t === "clip" && typeof msg.text === "string" && msg.text && prefs.sharedClip !== false) {
    const text = msg.text.slice(0, CLIP_MAX);
    lastClip = text;
    clipboard.writeText(text);
    send("clip", { from: "móvil", text });
    log(`enlace: copiado del móvil (${text.length} letras)`);
  } else if (msg.t === "call") phoneCall(msg);
  else if (msg.t === "presence") phonePresence = { active: msg.active === true, at: Date.now() };
  else if (msg.rid !== undefined) return { error: "Eso no lo sé hacer." };
}

// ── Lo que hace con el móvil y con el PC: los avisos salen donde está ──
// El PC le dice al móvil si se está usando (teclado o ratón en los últimos 2 minutos y sin bloquear); el móvil, si
// tiene la pantalla encendida y desbloqueada. Con el PC en uso, el móvil no estira su isla; con el móvil en la mano y
// el PC quieto, el PC solo da el saltito. Se quita en Ajustes → Enlace con el móvil («Avisos solo donde está»).
const PRESENCE_MS = 10_000;
const PC_IDLE_S = 120;
let phonePresence = { active: false, at: 0 };
let presenceTimer = null;
let presenceSent = null;

const pcActive = () => {
  try {
    return powerMonitor.getSystemIdleState(PC_IDLE_S) === "active";
  } catch {
    return true;
  }
};

function tellPresence(force = false) {
  if (!phone?.connected()) return;
  const now = { active: pcActive(), route: readPrefs().phoneRoute !== false };
  if (!force && presenceSent && now.active === presenceSent.active && now.route === presenceSent.route) return;
  presenceSent = now;
  phone.send({ t: "presence", ...now });
}

function applyPresence() {
  const want = Boolean(phone?.connected());
  if (want && !presenceTimer) presenceTimer = setInterval(() => tellPresence(), PRESENCE_MS);
  // Siempre que se conecta (también si llega antes de haberse cortado la de antes): el móvil empieza sin saberlo.
  if (want) tellPresence(true);
  if (!want && presenceTimer) {
    clearInterval(presenceTimer);
    presenceTimer = null;
    presenceSent = null;
    phonePresence = { active: false, at: 0 };
  }
}

// ── Llamadas al móvil: quién llama sale en la isla, con sus botones; lo que suena aquí se pausa ──
// El móvil manda {t: "call", state: "ringing" | "active" | "none", key, who, app, actions, since}. Sonando, como una
// notificación (con «Rechazar», «Contestar»… que se pulsan en el móvil); hablando, una actividad en directo con lo que
// lleva. La música del PC se pausa al sonar y, al colgar, sigue (solo si la pausó Mito).
let callNow = { state: "none" };
let callPaused = false;
let callAct = null;

function phoneCall(msg) {
  const state = ["ringing", "active"].includes(msg.state) ? msg.state : "none";
  const key = typeof msg.key === "string" ? msg.key.slice(0, 300) : callNow.key;
  const before = callNow;
  callNow = { state, key, who: String(msg.who ?? "").slice(0, 80), app: String(msg.app ?? "Teléfono").slice(0, 40) };
  if (before.state === "ringing" && before.key && (state !== "ringing" || key !== before.key)) send("notification-gone", `m:${before.key}`);
  if (state === "ringing" && readPrefs().phoneNotifs !== false) {
    send("notification", {
      key: `m:${key}`,
      app: callNow.app,
      title: callNow.who,
      text: callNow.who ? `${callNow.who} te llama` : "Te llaman",
      icon: typeof msg.icon === "string" && msg.icon.length < 400_000 ? msg.icon : null,
      canOpen: false,
      phone: true,
      call: true,
      buttons: phoneButtons(msg.actions),
      quiet: fullscreen || userHidden || !win?.isVisible(),
    });
  }
  // La música: al empezar a sonar (o descolgar), pausa; al terminar, sigue.
  if (state !== "none" && mediaNow?.playing && mediaWatcher && readPrefs().callPause !== false) {
    mediaWatcher.command("toggle");
    callPaused = true;
    log("enlace: llamada en el móvil, pauso la música");
  }
  if (state === "none" && callPaused) {
    callPaused = false;
    if (mediaNow && !mediaNow.playing && mediaWatcher) setTimeout(() => mediaWatcher?.command("toggle"), 800);
  }
  const since = Date.parse(msg.since);
  callAct =
    state === "active"
      ? { id: "phone-call", kind: "call", app: callNow.app, title: callNow.who, text: callNow.who || "En una llamada", base: Number.isFinite(since) ? since : Date.now(), canOpen: false, sub: "En el móvil" }
      : null;
  pushLive();
}

// ── Archivos entre el PC y el móvil ──
// Del móvil llegan a Descargas (lib/link.js los guarda con un nombre limpio, sin pisar nada); al PC, con «Mandar
// archivos al móvil…» en la bandeja o arrastrándolos a la isla, a «Al móvil». Mientras van, una actividad en directo
// con lo que llevan; al llegar, un aviso con «Abrir» y «Mostrar en la carpeta». Lo que se ejecuta (un .exe, un .bat…)
// no se abre desde la isla: solo se enseña en su carpeta.
const RISKY = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|pif|lnk|url|reg|hta|cpl|jar|appref-ms)$/i;
/** Lo que ha llegado: fid → {name, path} (para abrirlo desde el aviso). */
const received = new Map();
/** Lo que está yendo o viniendo: fid → la actividad en directo. */
const transfers = new Map();

function transfer({ fid, name, got = 0, size = 0, dir, failed = null }) {
  if (failed) {
    transfers.delete(fid);
    pushLive();
    log(`enlace: ${name} no ha ${dir === "in" ? "llegado" : "ido"} (${failed})`);
    send("clip", { from: dir === "in" ? "móvil" : "PC", text: `${name}: ${failed}`, kind: "file-fail" });
    return;
  }
  const pct = size ? got / size : 1;
  transfers.set(fid, {
    id: `xfer-${fid}`,
    kind: "transfer",
    app: dir === "in" ? "Del móvil" : "Al móvil",
    title: name,
    text: name,
    trail: `${Math.floor(pct * 100)} %`,
    progress: pct,
    sub: `${mb(got)} de ${mb(size)}`,
    canOpen: false,
  });
  pushLive();
}
const mb = (n) => (n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function fileArrived(f) {
  transfers.delete(f.fid);
  pushLive();
  received.set(f.fid, { name: f.name, path: f.path });
  if (received.size > 30) received.delete(received.keys().next().value);
  log(`enlace: ha llegado ${f.name} (${mb(f.size)})`);
  send("notification", {
    key: `f:${f.fid}`,
    app: "Del móvil",
    title: "",
    text: f.name,
    icon: null,
    canOpen: !RISKY.test(f.path),
    phone: true,
    buttons: [{ label: "Mostrar en la carpeta", action: "show" }],
    quiet: fullscreen || userHidden || !win?.isVisible(),
  });
}

/** Manda archivos al móvil, uno detrás de otro. Devuelve cuántos han llegado. */
async function filesToPhone(paths) {
  const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === "string" && p).slice(0, 20);
  if (!list.length) return { error: "No hay archivos." };
  if (!phone?.connected()) return { error: "El móvil no está conectado." };
  let ok = 0;
  let error = null;
  for (const file of list) {
    const r = await phone.sendFile(file, {
      onStart: (f) => transfer({ ...f, dir: "out", got: 0 }),
      onProgress: (f) => transfer({ ...f, dir: "out" }),
    });
    if (r.fid) transfers.delete(r.fid);
    pushLive();
    if (r.ok) ok++;
    else {
      error = r.error;
      log(`enlace: ${path.basename(file)} no ha ido al móvil (${r.error})`);
    }
  }
  if (ok) send("clip", { from: "PC", text: ok === 1 ? `${path.basename(list[0])} ya está en el móvil (Descargas/Mito)` : `${ok} archivos ya están en el móvil (Descargas/Mito)`, kind: "file-sent" });
  return error && !ok ? { error } : { ok: true, sent: ok, error };
}

ipcMain.handle("to-phone", (_e, paths) => filesToPhone(paths));

async function pickFilesForPhone() {
  const r = await dialog.showOpenDialog({ title: "Mandar al móvil", properties: ["openFile", "multiSelections"] });
  if (!r.canceled && r.filePaths.length) filesToPhone(r.filePaths);
}

/**
 * Lo que se copia en el PC va al móvil (si está conectado y no se ha quitado en la bandeja). Lo que copian los gestores
 * de contraseñas (KeePass, 1Password, Bitwarden…) lleva una marca para que nadie lo mire: eso no se manda.
 */
/**
 * Lo copiado en el PC. Desde Electron 45 el portapapeles contesta con una promesa (antes, al momento): una promesa
 * siempre es «verdad», así que «¿es una contraseña?» decía siempre que sí y no se mandaba nada al móvil. Con await
 * vale para las dos formas.
 */
async function clipText() {
  try {
    return String((await clipboard.readText()) ?? "");
  } catch {
    return "";
  }
}
async function clipHas(format) {
  try {
    return (await clipboard.has(format)) === true;
  } catch {
    return false;
  }
}

let clipBusy = false;
function applyPhoneClip() {
  // También sin conexión, si hay un móvil enlazado: lo copiado mientras tanto espera en la cola (solo lo último).
  const want = Boolean(phone?.connected() || phone?.listening()) && readPrefs().sharedClip !== false;
  if (want && !clipTimer) {
    clipTimer = setInterval(async () => {
      if (clipBusy) return;
      clipBusy = true;
      let text;
      try {
        // Lo que los gestores de contraseñas marcan para que nadie lo lea, no sale del PC.
        if ((await clipHas("ExcludeClipboardContentFromMonitorProcessing")) || (await clipHas("Clipboard Viewer Ignore"))) return;
        text = await clipText();
      } finally {
        clipBusy = false;
      }
      if (lastClip === null) return void (lastClip = text);
      if (!text || text === lastClip || text.length > CLIP_MAX) return;
      lastClip = text;
      const sent = phone.send({ t: "clip", text }, { queue: true, replace: true });
      log(`enlace: copiado al móvil (${text.length} letras)${sent ? "" : ", en cola hasta que se conecte"}`);
    }, PHONE_CLIP_MS);
  }
  if (!want && clipTimer) {
    clearInterval(clipTimer);
    clipTimer = null;
  }
}

// ── Lo que hace en el PC: para que Mito reaccione (juega, ve un vídeo, programa, trabaja, chatea, se ha ido) ──
// Solo en Windows (en Ubuntu, con Wayland, una app no sabe qué ventana hay delante). El título y el programa se quedan
// aquí: a la isla solo le llega la categoría.
let fgNow = { fg: null, away: false };

let fgLast = null;
let openApps = [];

/** Una línea del vigilante: la ventana de delante o los programas abiertos (para los juegos que no están delante). */
function onForeground(r) {
  if (r.apps) openApps = r.apps;
  else fgLast = r;
  if (!fgLast) return;
  const c = activity.doing(fgLast, openApps);
  // Con Mito delante (escribiéndole), sigue con lo de antes.
  const next = { fg: c === "self" ? fgNow.fg : c, away: fgLast.away };
  if (next.fg === fgNow.fg && next.away === fgNow.away) return;
  fgNow = next;
  send("activity", fgNow);
  applyGame();
}

// ── Jugando: cómo va el PC y, en Valorant, la partida (lib/game.js), como una actividad en directo ──
// Cada 4 segundos mientras haya un juego abierto. Al acabar una partida de Valorant, el resultado, un rato.
const GAME_MS = 4_000;
const GAME_ENDED_MS = 15_000;
let gameTimer = null;
let gameCpu = null;
let gameVal = null;
let gameEnded = null;
let liveNow = [];
let gameActs = [];

/** Las actividades en directo, la que más importa primero: la llamada del móvil, lo que va o viene, el juego. */
function pushLive() {
  const list = [...(callAct ? [callAct] : []), ...transfers.values(), ...gameActs];
  if (JSON.stringify(list) === JSON.stringify(liveNow)) return;
  liveNow = list;
  send("live", list);
}

function sendLive(list) {
  gameActs = list;
  pushLive();
}

async function gameTick() {
  const app = activity.gameOpen(openApps) ?? fgLast ?? {};
  const name = game.gameName(app);
  const [g, val] = await Promise.all([game.gpu(), name === "Valorant" ? game.valorant() : null]);
  if (!gameTimer) return;
  const cpus = os.cpus();
  const cpu = gameCpu ? game.cpuUse(gameCpu, cpus) : null;
  gameCpu = cpus;
  // De estar en partida a no estarlo: ha terminado (con el último marcador que vio).
  if (gameVal?.loop === "INGAME" && val && val.loop !== "INGAME" && gameVal.ally != null) {
    gameEnded = { ...gameVal, at: Date.now() };
    log(`partida terminada: ${game.score(gameVal)}`);
  }
  if (val) gameVal = val;
  const ended = gameEnded && Date.now() - gameEnded.at < GAME_ENDED_MS ? gameEnded : null;
  sendLive([game.gameAct({ name, gpu: g, cpu, val, ended })]);
}

function applyGame() {
  const on = fgNow.fg === "game";
  if (on && !gameTimer) {
    gameTimer = setInterval(gameTick, GAME_MS);
    gameTick();
  }
  if (!on && gameTimer) {
    clearInterval(gameTimer);
    gameTimer = null;
    gameCpu = gameVal = gameEnded = null;
    sendLive([]);
  }
}

function applyActivity() {
  if (readPrefs().reactions === false && (fgLast || fgNow.fg || fgNow.away)) {
    fgLast = null;
    openApps = [];
    fgNow = { fg: null, away: false };
    send("activity", fgNow);
    applyGame();
  }
  applyVigia();
}

function applyCalls() {
  const want = readPrefs().detectCalls !== false;
  if (LINUX && want && !callTimerPactl) {
    const tick = () =>
      execFile("pactl", ["list", "source-outputs"], { timeout: 3000 }, (err, out) => {
        if (!err) onDevices(devices.parsePactl(out));
      });
    callTimerPactl = setInterval(tick, 3000);
    tick();
  }
  if (!want) {
    clearInterval(callTimerPactl);
    callTimerPactl = null;
    clearTimeout(callTimer);
    onDevices([]);
    clearTimeout(callTimer);
    if (inCall) exitCall();
  }
  applyVigia();
}

// ── Preferencias pequeñas (el sonido) ───────────────────────────────────────

const prefsPath = () => path.join(app.getPath("userData"), "prefs.json");
function readPrefs() {
  try {
    return JSON.parse(fs.readFileSync(prefsPath(), "utf8").replace(/^﻿/, ""));
  } catch {
    return {};
  }
}
function savePrefs(patch) {
  writeAtomic(prefsPath(), JSON.stringify({ ...readPrefs(), ...patch }, null, 2));
}
/** Escribir entero o nada: a un archivo al lado y luego cambiarlo por el bueno (apagar a medias no lo deja vacío). */
function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

// ── La bandeja ──────────────────────────────────────────────────────────────

/** Lo lleva el arranque al entrar en Windows: así se sabe en el registro, y otra copia que llega con él no abre la isla. */
const AT_LOGIN = "--al-entrar";
function loginArgs() {
  // Con «npm start» el ejecutable es electron.exe y hay que decirle qué app abrir.
  return app.isPackaged ? (WINDOWS ? [AT_LOGIN] : []) : [path.resolve(__dirname), ...(WINDOWS ? [AT_LOGIN] : [])];
}

/**
 * En Windows, arrancar al entrar va por dos sitios: la entrada «Run» del registro (lo de Electron) y un acceso directo
 * en la carpeta Inicio. Windows a veces se salta la del registro sin decir nada; los dos juntos no abren dos Mitos (la
 * segunda copia se cierra sola).
 */
const startupLink = () => path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Mito.lnk");
function setStartupLink(on) {
  try {
    if (on) {
      const args = loginArgs().map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
      shell.writeShortcutLink(startupLink(), fs.existsSync(startupLink()) ? "replace" : "create", { target: process.execPath, args, appUserModelId: "Anselmo.Mito", description: "Mito" });
    } else fs.rmSync(startupLink(), { force: true });
  } catch (err) {
    log(`acceso directo de Inicio: ${err.message}`);
  }
}
/** Para lanzarla desde fuera (al entrar, el atajo de GNOME): en Linux, además, por XWayland. */
const launchArgs = () => (LINUX ? [linux.X11, ...loginArgs()] : loginArgs());

/** La versión de la Microsoft Store (paquete MSIX): se arranca y se actualiza a su manera. */
const STORE = WINDOWS && process.windowsStore === true;
let storeTask = null;
function startupTask() {
  storeTask ??= createStartupTask({ log, onChange: () => (updateTray(), pushWelcome()) });
  return storeTask;
}

/**
 * Arrancar al entrar: en Windows, lo de Electron (en la de la Store, la tarea de inicio del paquete); en Linux, un
 * .desktop en ~/.config/autostart.
 */
const atLogin = {
  get: () => (STORE ? startupTask().get() : LINUX ? linux.autostart.enabled() : app.getLoginItemSettings({ path: process.execPath, args: loginArgs() }).openAtLogin),
  set: (on) => {
    if (STORE) return void startupTask().set(on);
    if (LINUX) return linux.autostart.set(on, process.execPath, launchArgs());
    app.setLoginItemSettings({ openAtLogin: on, path: process.execPath, args: loginArgs() });
    if (WINDOWS) setStartupLink(on);
  },
};

/**
 * Instalado (con el instalador), si «Arrancar con Windows» apuntaba a otra copia de Mito (la de «npm start»), pasa a
 * apuntar a esta. Se reconoce por el nombre de la entrada (el AppUserModelId).
 */
function migrateLoginItem() {
  if (STORE) return void startupTask().refresh();
  // Solo la copia instalada (no la de prueba que deja el instalador en dist\win-unpacked o dist/linux-unpacked).
  if (!app.isPackaged || /[\\/](win|linux)-unpacked[\\/]/i.test(process.execPath)) return;
  if (LINUX) {
    if (linux.autostart.refresh(process.execPath, launchArgs())) log(`arranque al entrar: ahora ${process.execPath}`);
    return;
  }
  const items = app.getLoginItemSettings().launchItems ?? [];
  const mine = items.find((i) => i.name === "Anselmo.Mito");
  if (!mine) return;
  // Otra copia, o la entrada de antes (sin el acceso directo ni --al-entrar): a esta, por los dos sitios.
  const ok = app.getLoginItemSettings({ path: process.execPath, args: loginArgs() }).openAtLogin && fs.existsSync(startupLink());
  if (!ok) {
    atLogin.set(true);
    log(`arranque con Windows: ahora ${process.execPath} (registro y carpeta Inicio)`);
  }
}

// ── Actualizaciones: solo la copia instalada en Windows (lib/update.js) ─────────────────────────────────────
let updater = null;
/** Diez minutos sin tocar el PC y ninguna llamada a medias: se puede reiniciar Mito sin que se note. */
const UPDATE_IDLE_S = 600;
function setupUpdates() {
  // La de la Store la actualiza la Store.
  if (!WINDOWS || STORE || !app.isPackaged || /[\\/]win-unpacked[\\/]/i.test(process.execPath)) return;
  updater = createUpdater({ log, onChange: () => updateTray(), quiet: () => !inCall && !calls && powerMonitor.getSystemIdleTime() >= UPDATE_IDLE_S });
  updater.start();
}

function updateTray() {
  if (!tray) return;
  const ready = updater?.state().state === "ready" ? updater.state().version : null;
  const visible = win && win.isVisible();
  tray.setToolTip(failing ? `Mito · sin conexión con ${config?.connector === "claude" ? "Claude" : "Anselmo"}` : "Mito");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(ready ? [{ label: `Reiniciar para actualizar a la ${ready}`, click: () => updater.install() }, { type: "separator" }] : []),
      { label: "Abrir a Mito", ...(shortcut ? { accelerator: shortcut } : {}), click: () => (win.showInactive(), send("toggle", true)) },
      { label: visible ? "Esconder a Mito" : "Mostrar a Mito", click: () => ((userHidden = visible), visible ? win.hide() : win.showInactive(), updateTray()) },
      { label: "Mandarle una captura de pantalla", click: () => (win.showInactive(), send("screenshot")) },
      ...(phone?.connected() ? [{ label: "Mandar archivos al móvil…", click: () => pickFilesForPhone() }] : []),
      { type: "separator" },
      { label: "Ajustes…", click: () => openSettings() },
      { type: "separator" },
      { label: "Salir", click: () => app.quit() },
    ]),
  );
  pushSettings();
}

// ── Ajustes: una ventana normal, con el mismo diseño de Nothing que la app del móvil (ui/settings.*) ──────────

let settingsWin = null;
const SETTINGS_ARG = "--ajustes";

/** El tema de Ajustes (Apariencia): «system», «dark» o «light», como en la app del móvil. */
const THEMES = ["system", "dark", "light"];
const settingsTheme = () => (THEMES.includes(readPrefs().theme) ? readPrefs().theme : "system");
const settingsDark = () => (settingsTheme() === "system" ? nativeTheme.shouldUseDarkColors : settingsTheme() === "dark");
/** Los colores de la barra de título (los botones de Windows van encima del contenido, del color del fondo). */
const settingsOverlay = () => (settingsDark() ? { color: "#000000", symbolColor: "#ffffff", height: 44 } : { color: "#f2f2f2", symbolColor: "#0a0a0a", height: 44 });
function paintSettingsFrame() {
  if (!settingsWin || settingsWin.isDestroyed()) return;
  settingsWin.setBackgroundColor(settingsOverlay().color);
  if (WINDOWS) settingsWin.setTitleBarOverlay(settingsOverlay());
}

function openSettings(section, extra = null) {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (section) settingsWin.webContents.send("ajustes-go", section);
    if (extra?.llamada) settingsWin.webContents.send("ajustes-open-call", String(extra.llamada));
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    // Ancha, de escritorio: la barra de secciones a la izquierda y la sección elegida a la derecha.
    width: 960,
    height: 660,
    minWidth: 780,
    minHeight: 540,
    show: false,
    title: "Ajustes de Mito",
    icon: path.join(__dirname, "assets", "icon.png"),
    autoHideMenuBar: true,
    backgroundColor: settingsOverlay().color,
    ...(WINDOWS ? { titleBarStyle: "hidden", titleBarOverlay: settingsOverlay() } : {}),
    webPreferences: {
      preload: path.join(__dirname, "settings-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  settingsWin.setMenu(null);
  settingsWin.loadFile(path.join(__dirname, "ui", "settings.html"), section ? { query: { s: section, ...(extra?.llamada ? { llamada: String(extra.llamada) } : {}) } } : undefined);
  settingsWin.once("ready-to-show", () => settingsWin.show());
  settingsWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  settingsWin.webContents.on("will-navigate", (e) => e.preventDefault());
  settingsWin.on("closed", () => (settingsWin = null));
  // La pantalla completa del vídeo de una llamada: la ventana entera (la de HTML no llega a entrar con esta barra de
  // título). Al salir por su cuenta (Esc, Windows), se le dice a la página.
  settingsWin.on("leave-full-screen", () => settingsWin?.webContents.send("ajustes-fullscreen", false));
}

nativeTheme.on("updated", () => {
  paintSettingsFrame();
  pushSettings();
});

/** Todo lo que enseña Ajustes. Los valores por defecto, los mismos que usa cada parte de Mito. */
function settingsState() {
  const p = readPrefs();
  const devs = phone ? linkDevices() : [];
  return {
    windows: WINDOWS,
    osName: OS_NAME,
    version: app.getVersion(),
    update: updater ? updater.state() : STORE ? { state: "store" } : null,
    theme: settingsTheme(),
    dark: settingsDark(),
    configured: Boolean(config),
    prefs: {
      atLogin: atLogin.get(),
      shortcut,
      display: display().id,
      sound: p.sound !== false,
      showInCaptures: p.showInCaptures === true,
      nowPlaying: p.nowPlaying !== false,
      notifications: p.notifications !== false,
      detectCalls: p.detectCalls !== false,
      hideFullscreen: p.hideFullscreen !== false,
      reactions: p.reactions !== false,
      voice: p.voice === true,
      holdToTalk: p.holdToTalk !== false,
      wakeWord: p.wakeWord === true,
      phoneNotifs: p.phoneNotifs !== false,
      sharedClip: p.sharedClip !== false,
      phoneRoute: p.phoneRoute !== false,
      callPause: p.callPause !== false,
      callRecord: p.callRecord !== false,
      callScreen: p.callScreen !== false,
      callSend: p.callSend !== false,
      look: islandLook(),
    },
    shortcutLabel: shortcut ? shortcutLabel(shortcut) : "",
    shortcuts: [...(shortcut ? [] : [{ value: "", label: "Ninguno libre" }]), ...SHORTCUTS.map((k) => ({ value: k, label: shortcutLabel(k) }))],
    displays: screen.getAllDisplays().map((d, i) => ({
      value: d.id,
      label: `Pantalla ${i + 1}${d.id === screen.getPrimaryDisplay().id ? " (principal)" : ""} · ${d.size.width}×${d.size.height}`,
    })),
    phone: phone
      ? {
          pairing: phone.pairing(),
          code: pairCode,
          device: devs[0] ? { id: devs[0].id, name: devs[0].name } : null,
          connected: Boolean(phone.connected()),
          mismatch: Boolean(devs[0] && phone.mismatch?.() === devs[0].id),
          hostPackage: linkHostPackage,
        }
      : null,
    account: { connector: config?.connector ?? "anselmo", url: config?.url ?? "" },
  };
}

function pushSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send("ajustes-state", settingsState());
}

/** Lo que cambia cada ajuste además de guardarse. */
const SETTERS = {
  sound: sendPrefs,
  voice: sendPrefs,
  showInCaptures: () => applyCapture(),
  nowPlaying: () => applyMedia(),
  notifications: () => applyNotifs(),
  detectCalls: () => applyCalls(),
  holdToTalk: () => {},
  wakeWord: () => applyWake(),
  hideFullscreen: () => applyFullscreen(),
  reactions: () => applyActivity(),
  phoneNotifs: () => {},
  sharedClip: () => applyPhoneClip(),
  phoneRoute: () => tellPresence(true),
  callPause: () => {},
  callRecord: () => {},
  callScreen: () => {},
  callSend: () => {},
};

const fromSettings = (e) => settingsWin && e.sender === settingsWin.webContents;
ipcMain.handle("ajustes-fullscreen", (e, on) => {
  if (!fromSettings(e)) return null;
  settingsWin.setFullScreen(Boolean(on));
  return Boolean(on);
});

ipcMain.handle("ajustes-mic", (e) => (fromSettings(e) ? micApps().list(readPrefs().callApps) : null));
ipcMain.handle("ajustes-mic-set", (e, id, on) => {
  if (!fromSettings(e) || typeof id !== "string" || !micApps().list().some((a) => a.id === id)) return null;
  chooseMicApp(id, on === true);
  return micApps().list(readPrefs().callApps);
});

ipcMain.handle("ajustes-get", (e) => (fromSettings(e) ? settingsState() : null));
ipcMain.handle("ajustes-set", (e, key, value) => {
  if (!fromSettings(e)) return null;
  if (key === "atLogin") atLogin.set(value === true);
  else if (key === "theme") {
    if (!THEMES.includes(value)) return settingsState();
    savePrefs({ theme: value });
    paintSettingsFrame();
  } else if (key === "look") {
    if (!LOOKS.includes(value)) return settingsState();
    savePrefs({ look: value });
    sendPrefs();
  } else if (key === "shortcut") {
    if (!SHORTCUTS.includes(value)) return settingsState();
    savePrefs({ shortcut: value });
    registerShortcut();
  } else if (key === "display") {
    const d = screen.getAllDisplays().find((x) => String(x.id) === String(value));
    if (!d) return settingsState();
    savePrefs({ display: d.id });
    place();
  } else if (Object.hasOwn(SETTERS, key) && typeof value === "boolean") {
    savePrefs({ [key]: value });
    SETTERS[key]();
  } else return settingsState();
  updateTray();
  return settingsState();
});
ipcMain.handle("ajustes-action", (e, name) => {
  if (!fromSettings(e)) return null;
  if (name === "pair") startPairing();
  else if (name === "pair-yes" || name === "pair-no") answerPair(name === "pair-yes");
  else if (name === "forget") {
    const d = phone && !linkHostPackage && linkDevices()[0];
    if (d) phone.forget(d.id);
  } else if (name === "update-check") updater?.check();
  else if (name === "update-install") updater?.install();
  else if (name === "change-key") {
    win.showInactive();
    send("setup", { url: config?.url ?? "" });
  }
  return settingsState();
});

// ── El asistente de primera vez: una ventana sin marco (ui/welcome.*) que deja a Mito listo ─────────────────
// La IA, las herramientas para transcribir llamadas (las descarga), el arranque y el aspecto de la isla, y el móvil
// (sirve su app por la Wi-Fi con un QR y espera a que se enlace). Sale sola la primera vez; luego, con --bienvenida.

let welcomeWin = null;
const WELCOME_ARG = "--bienvenida";
/** ¿Hay gráfica NVIDIA? null mientras no se sabe. `useGpu`: lo que se va a bajar (se puede elegir el de procesador). */
let gpuFound = null;
let useGpu = false;
let downloader = null;
let apkServer = null;
let apkInfo = null;
let pairTimer = null;

const toolsPlan = () => tools.plan(useGpu);
function toolsDownloader() {
  downloader ??= tools.createDownloader({
    root: app.getPath("userData"),
    fetch: (url, opts) => net.fetch(url, opts),
    log,
    onProgress: (st) => {
      // Ya está todo: las llamadas que esperaban se transcriben.
      if (st.state === "done" && WINDOWS) callStore().setEngine(callrec.findEngine(path.join(app.getPath("userData"), "whisper")));
      pushWelcome();
    },
  });
  return downloader;
}

/** La app del móvil: la que lleva el instalador; con «npm start», la que haya compilada. */
function apkFile() {
  if (app.isPackaged) return path.join(process.resourcesPath, "mito.apk");
  return [path.join(__dirname, "build", "mito.apk"), path.join(__dirname, "..", "movil", "app", "build", "outputs", "apk", "debug", "app-debug.apk")].find((f) => fs.existsSync(f)) ?? null;
}

function welcomeState() {
  const p = readPrefs();
  const left = WINDOWS ? tools.missing(app.getPath("userData"), toolsPlan()) : [];
  const d = downloader?.status() ?? { state: "idle", done: 0, total: 0, piece: null, error: null };
  const linked = phone?.connected();
  return {
    version: app.getVersion(),
    windows: WINDOWS,
    osName: OS_NAME,
    connector: config?.connector ?? null,
    url: config?.connector === "anselmo" ? config.url : "",
    prefs: { atLogin: atLogin.get(), look: islandLook(), callRecord: p.callRecord !== false, notifications: p.notifications !== false },
    tools: { found: gpuFound, gpu: useGpu, ready: left.length === 0, need: tools.sizeLabel(tools.bytes(left)), ...d },
    phone: { linked: Boolean(linked), name: linked?.name ?? lastPhone?.name ?? null, paired: linkDevices().length > 0, apk: apkInfo },
  };
}
function pushWelcome() {
  if (welcomeWin && !welcomeWin.isDestroyed()) welcomeWin.webContents.send("welcome-state", welcomeState());
}

/** El paso del móvil: la app por la Wi-Fi y el PC esperando un móvil (2 minutos, y otra vez mientras siga ahí). */
async function startPhoneStep() {
  startPairing();
  clearInterval(pairTimer);
  pairTimer = setInterval(() => phone && !phone.pairing() && !phone.connected() && startPairing(), 30_000);
  apkServer ??= apk.createApkServer({ file: apkFile(), log });
  apkInfo = await apkServer.start();
  pushWelcome();
}
function stopPhoneStep() {
  clearInterval(pairTimer);
  pairTimer = null;
  apkServer?.stop();
  apkInfo = null;
}

function openWelcome() {
  if (welcomeWin && !welcomeWin.isDestroyed()) {
    welcomeWin.show();
    welcomeWin.focus();
    return;
  }
  welcomeWin = new BrowserWindow({
    width: 760,
    height: 520,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    show: false,
    center: true,
    title: "Mito",
    icon: path.join(__dirname, "assets", "icon.png"),
    backgroundColor: "#000000",
    webPreferences: {
      preload: path.join(__dirname, "welcome-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  welcomeWin.setMenu(null);
  welcomeWin.loadFile(path.join(__dirname, "ui", "welcome.html"));
  welcomeWin.once("ready-to-show", () => welcomeWin.show());
  welcomeWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  welcomeWin.webContents.on("will-navigate", (e) => e.preventDefault());
  welcomeWin.on("closed", () => {
    welcomeWin = null;
    stopPhoneStep();
    // Con la IA puesta, ya no vuelve a salir; sin ella, la isla pide la clave como siempre.
    if (config) savePrefs({ welcomed: true });
    else if (win && !win.isDestroyed()) win.showInactive(), send("setup", { url: "", first: true });
  });
  if (WINDOWS && gpuFound === null) {
    tools.detectGpu().then((yes) => {
      if (gpuFound !== null) return;
      gpuFound = yes;
      useGpu = yes;
      pushWelcome();
    });
  }
}

const fromWelcome = (e) => welcomeWin && !welcomeWin.isDestroyed() && e.sender === welcomeWin.webContents;
ipcMain.handle("welcome-get", (e) => (fromWelcome(e) ? welcomeState() : null));
ipcMain.handle("welcome-setup", async (e, input) => (fromWelcome(e) ? applySetup(input && typeof input === "object" ? input : {}) : null));
ipcMain.handle("welcome-set", (e, key, value) => {
  if (!fromWelcome(e)) return null;
  if (key === "atLogin" && typeof value === "boolean") atLogin.set(value);
  else if (key === "look" && LOOKS.includes(value)) savePrefs({ look: value }), sendPrefs();
  else if ((key === "callRecord" || key === "notifications") && typeof value === "boolean") savePrefs({ [key]: value }), SETTERS[key]();
  updateTray();
  return welcomeState();
});
ipcMain.handle("welcome-tools", (e, what) => {
  if (!fromWelcome(e) || !WINDOWS) return null;
  if (what === "start") toolsDownloader().run(toolsPlan());
  else if (what === "cancel") downloader?.cancel();
  else if ((what === "gpu" || what === "cpu") && downloader?.status().state !== "running") useGpu = what === "gpu" && gpuFound === true;
  return welcomeState();
});
ipcMain.handle("welcome-phone", async (e, what) => {
  if (!fromWelcome(e)) return null;
  if (what === "start") await startPhoneStep();
  else stopPhoneStep();
  return welcomeState();
});
ipcMain.handle("welcome-window", (e, what) => {
  if (!fromWelcome(e)) return null;
  if (what === "min") welcomeWin.minimize();
  else if (what === "keys") shell.openExternal("https://console.anthropic.com/settings/keys");
  else welcomeWin.close();
  return null;
});
ipcMain.handle("welcome-finish", (e) => {
  if (!fromWelcome(e)) return null;
  if (config) savePrefs({ welcomed: true });
  welcomeWin.close();
  // Mito se presenta: la isla se abre un momento.
  if (config && win && !win.isDestroyed()) win.showInactive(), send("toggle", true);
  return null;
});

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "assets", "mito.png")).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.on("click", () => (win.showInactive(), send("toggle", true)));
  updateTray();
}

// ── Arranque ────────────────────────────────────────────────────────────────

// Lo que falle sin que nadie lo recoja, al registro: si no, Mito se queda a medias sin decir por qué.
process.on("uncaughtException", (err) => log("error:", err?.stack ?? String(err)));
process.on("unhandledRejection", (err) => log("error:", err?.stack ?? String(err)));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Otra copia: abre la isla; con --alternar (el atajo de GNOME), la abre o la cierra.
  app.on("second-instance", (_e, argv) => {
    // La otra entrada del arranque al entrar (registro y carpeta Inicio): ya está abierto, no hace nada.
    if (argv.includes(AT_LOGIN)) return;
    // Con --ajustes (el acceso del menú Inicio «Ajustes de Mito»), la ventana de Ajustes.
    if (argv.includes(SETTINGS_ARG)) return openSettings();
    if (argv.includes(WELCOME_ARG)) return openWelcome();
    if (win) win.showInactive(), send("toggle", argv.includes(linux.TOGGLE) ? undefined : true);
  });
  app.whenReady().then(() => {
    // En la de la Store, el del paquete.
    if (!STORE) app.setAppUserModelId("Anselmo.Mito");
    config = readConfig(configPath(), crypt);
    // Lo que se quedó grabando o sin transcribir (Mito se cerró en plena llamada): a terminarlo.
    if (WINDOWS) setTimeout(() => (callStore().recover(), storePendingCalls().catch(() => {})), 5000);
    // Para probarla sin tocar la configuración guardada: ANSELMO_URL y ANSELMO_TOKEN (solo con «npm start»).
    if (!app.isPackaged && process.env.ANSELMO_URL && process.env.ANSELMO_TOKEN) {
      const url = normaliseUrl(process.env.ANSELMO_URL);
      if (url) config = { connector: "anselmo", url, token: process.env.ANSELMO_TOKEN };
      // Con ANSELMO_GUARDAR=1 se queda guardada (cifrada) y Mito arranca con Windows: así se instala sin teclear la clave.
      if (url && process.env.ANSELMO_GUARDAR === "1" && crypt.available()) {
        writeConfig(configPath(), config, crypt);
        atLogin.set(true);
      }
    }
    // El micrófono (para hablarle) y grabar la pantalla (la reunión), y nada más: ni cámara, ni ubicación, ni
    // notificaciones del sistema.
    session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) =>
      done(wc === win?.webContents && ((permission === "media" && (details.mediaTypes ?? []).every((t) => t === "audio")) || permission === "display-capture")),
    );
    session.defaultSession.setPermissionCheckHandler((wc, permission) => wc === win?.webContents && (permission === "media" || permission === "display-capture"));
    // Grabar la pantalla: la de Mito, con todo el sonido del PC (loopback); sin elegir nada en un diálogo.
    session.defaultSession.setDisplayMediaRequestHandler(
      (req, done) => {
        if (req.frame !== win?.webContents.mainFrame) return done({});
        desktopCapturer
          .getSources({ types: ["screen"] })
          .then((sources) => {
            const d = display();
            const src = sources.find((s) => s.display_id === String(d.id)) ?? sources[0];
            done(src ? { video: src, ...(WINDOWS ? { audio: "loopback" } : {}) } : {});
          })
          .catch(() => done({}));
      },
      { useSystemPicker: false },
    );
    createWindow();
    // Antes de la bandeja, para que «Arrancar con Windows» salga ya marcado.
    migrateLoginItem();
    createTray();
    if (process.argv.includes(SETTINGS_ARG)) openSettings();
    if (process.argv.includes(WELCOME_ARG)) openWelcome();
    applyFullscreen();
    applyCalls();
    applyWake();
    applyMedia();
    applyActivity();
    applyNotifs();
    startAgendaFile();
    setupLink();
    registerShortcut();
    setupUpdates();
    log(`arranco ${app.getVersion()} en ${process.platform}${process.argv.includes(AT_LOGIN) ? " al entrar en Windows" : ""}: ${config ? (config.connector === "claude" ? "con Claude" : `con Anselmo en ${config.url}`) : "sin configuración"}; cifrado ${crypt.available() ? "sí" : "no"}`);
    // En Linux, sin llavero Chromium cifra con una clave fija: se avisa en el registro.
    if (LINUX && safeStorage.getSelectedStorageBackend?.() === "basic_text") log("aviso: sin llavero (gnome-keyring), la clave queda poco protegida");
    // Lo que suena, también si la página se recarga.
    win.webContents.on("did-finish-load", () => {
      if (shownMedia || shownArt) showMedia(true);
      send("activity", fgNow);
      if (liveNow.length) send("live", liveNow);
      if (phone) send("phone-link", { connected: Boolean(phone.connected()), files: phone.has("files") });
    });
    win.webContents.once("did-finish-load", () => {
      sendPrefs();
      // Con la clave guardada, a preguntar; sin ella, la primera vez el asistente y luego el formulario de la isla.
      if (config) poll();
      else if (process.argv.includes(WELCOME_ARG)) {
        // Ya abierto por --bienvenida.
      } else if (readPrefs().welcomed) send("setup", { url: "", first: true });
      else openWelcome();
      // Para probarla: ANSELMO_CAPTURA=<carpeta> guarda cómo se ve la ventana en cada modo (solo con «npm start»).
      if (!app.isPackaged && process.env.ANSELMO_CAPTURA) require("./dev/captura").run(win, send, process.env.ANSELMO_CAPTURA);
    });
  });
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    updater?.stop();
    clearTimeout(vigiaRetry);
    const v = vigia;
    vigia = null;
    v?.kill();
    if (micSave) try { writeAtomic(micAppsFile(), JSON.stringify(micApps().data())); } catch {}
    mediaWatcher?.kill();
    clearTimeout(wakeRetry);
    const w = wakeWatcher;
    wakeWatcher = null;
    w?.kill();
    // Si se cierra en plena llamada, que conste que salió (no se sabe cuándo; mejor ahora que nunca).
    if (inCall && config?.connector === "anselmo") net.fetch(`${config.url}/escritorio/llamada`, { method: "POST", headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ estado: "fuera" }) }).catch(() => {});
  });
  // Sin ventanas no se cierra: vive en la bandeja.
  app.on("window-all-closed", (e) => e.preventDefault());
}
