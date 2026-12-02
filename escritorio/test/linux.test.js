const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const linux = require("../lib/linux");

test("los atajos, como los quiere GNOME", () => {
  assert.equal(linux.gnomeAccel("Alt+M"), "<Alt>m");
  assert.equal(linux.gnomeAccel("Control+Shift+M"), "<Control><Shift>m");
  assert.equal(linux.gnomeAccel("Control+Shift+Space"), "<Control><Shift>space");
  assert.equal(linux.gnomeAccel("Alt+Shift+A"), "<Alt><Shift>a");
});

test("la lista de atajos de gsettings: se lee y se escribe sin perder los que hay", () => {
  assert.deepEqual(linux.parseList("@as []"), []);
  const list = linux.parseList("['/org/gnome/a/', '/org/gnome/b/']");
  assert.deepEqual(list, ["/org/gnome/a/", "/org/gnome/b/"]);
  assert.equal(linux.formatList([...list, "/m/"]), "['/org/gnome/a/', '/org/gnome/b/', '/m/']");
});

test("Exec= con comillas solo cuando hace falta", () => {
  assert.equal(linux.execLine("/opt/Mito/mito", ["--ozone-platform=x11"]), "/opt/Mito/mito --ozone-platform=x11");
  assert.equal(linux.quoteExec("/home/ana/mis cosas/app"), '"/home/ana/mis cosas/app"');
  assert.equal(linux.quoteExec('a"b$c'), '"a\\"b\\$c"');
});

test("arrancar al entrar: crea, reconoce, actualiza y quita el .desktop", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mito-")), "autostart", "mito.desktop");
  assert.equal(linux.autostart.enabled(file), false);
  linux.autostart.set(true, "/home/a/node_modules/electron/dist/electron", ["--ozone-platform=x11", "/home/a/escritorio"], file);
  assert.equal(linux.autostart.enabled(file), true);
  assert.match(fs.readFileSync(file, "utf8"), /^Exec=\/home\/a\/node_modules\/electron\/dist\/electron --ozone-platform=x11 \/home\/a\/escritorio$/m);
  // Instalado: pasa a arrancar el de /opt.
  assert.equal(linux.autostart.refresh("/opt/Mito/mito", ["--ozone-platform=x11"], file), true);
  assert.match(fs.readFileSync(file, "utf8"), /^Exec=\/opt\/Mito\/mito --ozone-platform=x11$/m);
  assert.equal(linux.autostart.refresh("/opt/Mito/mito", ["--ozone-platform=x11"], file), false);
  linux.autostart.set(false, "", [], file);
  assert.equal(linux.autostart.enabled(file), false);
  // Si no arrancaba al entrar, no se pone solo.
  assert.equal(linux.autostart.refresh("/opt/Mito/mito", [], file), false);
  assert.equal(linux.autostart.enabled(file), false);
});

test("Wayland y GNOME, por las variables de la sesión", () => {
  assert.equal(linux.isWayland({ XDG_SESSION_TYPE: "wayland" }), true);
  assert.equal(linux.isWayland({ XDG_SESSION_TYPE: "x11" }), false);
  assert.equal(linux.isGnome({ XDG_CURRENT_DESKTOP: "ubuntu:GNOME" }), true);
  assert.equal(linux.isGnome({ XDG_CURRENT_DESKTOP: "KDE" }), false);
});
