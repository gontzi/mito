// Lo que Mito necesita en Ubuntu (GNOME), aparte de Windows: arrancar al entrar (~/.config/autostart), el atajo
// (un atajo propio de GNOME, porque con Wayland una app no puede coger teclas globales) y la captura (el portal del
// escritorio). Sin Electron aquí, para poder probarlo.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFile } = require("node:child_process");

/** Mito va por XWayland: con Wayland una ventana no puede ponerse arriba en el centro ni quedarse encima. */
const X11 = "--ozone-platform=x11";
/** Lo que se le pasa a una segunda copia para que abra o cierre la isla (lo usa el atajo de GNOME). */
const TOGGLE = "--alternar";

const isWayland = (env = process.env) => env.XDG_SESSION_TYPE === "wayland" || Boolean(env.WAYLAND_DISPLAY);
const isGnome = (env = process.env) => /gnome|unity/i.test(env.XDG_CURRENT_DESKTOP ?? "");

/** Para una línea Exec= de un .desktop: entre comillas lo que lleve espacios o caracteres raros. */
function quoteExec(arg) {
  const s = String(arg);
  if (/^[\w@%+=:,./-]+$/.test(s)) return s;
  return `"${s.replace(/(["`$\\])/g, "\\$1")}"`;
}

const execLine = (exe, args) => [exe, ...args].map(quoteExec).join(" ");

/** «Alt+M» → «<Alt>m», como los quiere GNOME. */
function gnomeAccel(accel) {
  const parts = accel.split("+");
  const key = parts.pop();
  const mods = { Alt: "<Alt>", Control: "<Control>", Shift: "<Shift>", Super: "<Super>" };
  return parts.map((m) => mods[m] ?? "").join("") + (key === "Space" ? "space" : key.toLowerCase());
}

// ── Arrancar al entrar ──
const autostartFile = (home = os.homedir()) => path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "autostart", "mito.desktop");

function desktopEntry(exe, args) {
  return ["[Desktop Entry]", "Type=Application", "Name=Mito", "Comment=Anselmo en el escritorio", `Exec=${execLine(exe, args)}`, "Icon=mito", "Terminal=false", "X-GNOME-Autostart-enabled=true", ""].join("\n");
}

const autostart = {
  enabled: (file = autostartFile()) => fs.existsSync(file),
  set(on, exe, args, file = autostartFile()) {
    if (!on) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, desktopEntry(exe, args));
  },
  /** Si ya arranca al entrar pero con otro programa (la copia de «npm start»), que arranque este. */
  refresh(exe, args, file = autostartFile()) {
    if (!fs.existsSync(file)) return false;
    const want = desktopEntry(exe, args);
    if (fs.readFileSync(file, "utf8") === want) return false;
    fs.writeFileSync(file, want);
    return true;
  },
};

// ── El atajo, como atajo personalizado de GNOME (Ajustes → Teclado → Atajos personalizados → «Mito») ──
const KEYS = "org.gnome.settings-daemon.plugins.media-keys";
const KEY_PATH = "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/mito/";

const run = (cmd, args, timeout = 5000) => new Promise((ok, fail) => execFile(cmd, args, { timeout }, (err, out) => (err ? fail(err) : ok(String(out).trim()))));

/** La lista de GVariant de gsettings («@as []» o «['/a/', '/b/']») a un array. */
function parseList(s) {
  return [...String(s).matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
}
const formatList = (items) => `[${items.map((i) => `'${i.replace(/'/g, "\\'")}'`).join(", ")}]`;

async function setGnomeShortcut(accel, exe, args) {
  const list = parseList(await run("gsettings", ["get", KEYS, "custom-keybindings"]));
  if (!list.includes(KEY_PATH)) await run("gsettings", ["set", KEYS, "custom-keybindings", formatList([...list, KEY_PATH])]);
  const schema = `${KEYS}.custom-keybinding:${KEY_PATH}`;
  await run("gsettings", ["set", schema, "name", "Mito"]);
  await run("gsettings", ["set", schema, "command", execLine(exe, [...args, TOGGLE])]);
  await run("gsettings", ["set", schema, "binding", gnomeAccel(accel)]);
}

// ── La captura: el portal del escritorio (org.freedesktop.portal.Screenshot), con el Python de Ubuntu ──
// Sin preguntar qué capturar (la primera vez, GNOME pregunta si Mito puede hacer capturas). Escribe la ruta del
// fichero que ha guardado el portal; se lee y se borra.
const PORTAL_PY = `
import os, sys
from urllib.parse import unquote, urlparse
from gi.repository import Gio, GLib
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
token = "mito%d" % os.getpid()
sender = bus.get_unique_name()[1:].replace(".", "_")
handle = "/org/freedesktop/portal/desktop/request/%s/%s" % (sender, token)
loop = GLib.MainLoop()
out = {}
def done(conn, name, path, iface, signal, params):
    code, res = params.unpack()
    out["code"] = code
    out["uri"] = res.get("uri", "")
    loop.quit()
bus.signal_subscribe("org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request", "Response", handle, None, Gio.DBusSignalFlags.NO_MATCH_RULE, done)
bus.call_sync("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.portal.Screenshot", "Screenshot",
    GLib.Variant("(sa{sv})", ("", {"handle_token": GLib.Variant("s", token), "interactive": GLib.Variant("b", False)})),
    GLib.VariantType("(o)"), Gio.DBusCallFlags.NONE, -1, None)
GLib.timeout_add_seconds(60, loop.quit)
loop.run()
if out.get("code") != 0 or not out.get("uri"):
    sys.exit(2)
print(unquote(urlparse(out["uri"]).path))
`;

async function portalScreenshot() {
  const file = await run("python3", ["-c", PORTAL_PY], 70_000).catch(() => "");
  if (!file || !fs.existsSync(file)) return null;
  const png = fs.readFileSync(file);
  fs.rmSync(file, { force: true });
  return png;
}

module.exports = { X11, TOGGLE, isWayland, isGnome, quoteExec, execLine, gnomeAccel, desktopEntry, autostart, autostartFile, parseList, formatList, setGnomeShortcut, portalScreenshot };
