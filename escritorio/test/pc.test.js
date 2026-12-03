const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const pc = require("../lib/pc");

const apps = [
  { name: "Obsidian", id: "md.obsidian" },
  { name: "OBS Studio", id: "obs" },
  { name: "Steam", id: "steam" },
  { name: "Uninstall Steam", id: "x" },
  { name: "Project Zomboid", id: "steam://rungameid/108600" },
  { name: "Visual Studio Code", id: "code" },
  { name: "Bloc de notas", id: "notepad" },
  { name: "Música", id: "music" },
];

test("el programa que encaja con lo que pide", () => {
  assert.equal(pc.bestApp(apps, "steam").app.id, "steam");
  assert.equal(pc.bestApp(apps, "obs").app.id, "obs");
  assert.equal(pc.bestApp(apps, "obsidian").app.id, "md.obsidian");
  assert.equal(pc.bestApp(apps, "zomboid").app.id, "steam://rungameid/108600");
  assert.equal(pc.bestApp(apps, "vs code").app, null);
  assert.equal(pc.bestApp(apps, "visual code").app.id, "code");
  assert.equal(pc.bestApp(apps, "musica").app.id, "music");
  assert.equal(pc.bestApp(apps, "  ").app, null);
  assert.equal(pc.bestApp(apps, "fortnite").app, null);
});

test("lo que al abrirlo se ejecuta", () => {
  assert.equal(pc.isRunnable(String.raw`C:\Users\a\Downloads\setup.EXE`), true);
  assert.equal(pc.isRunnable("script.ps1"), true);
  assert.equal(pc.isRunnable("acceso.lnk"), true);
  assert.equal(pc.isRunnable("informe.pdf"), false);
  assert.equal(pc.isRunnable(String.raw`C:\Users\a\Downloads`), false);
});

test("la ruta de lo que pide", () => {
  const home = path.resolve("/U");
  const getPath = (k) => ({ downloads: path.join(home, "Downloads"), home })[k];
  assert.equal(pc.resolvePath("Descargas", getPath), path.join(home, "Downloads"));
  assert.equal(pc.resolvePath("%USERPROFILE%/Docs", getPath, { USERPROFILE: home }), path.join(home, "Docs"));
  assert.equal(pc.resolvePath("~/x", getPath), path.join(home, "x"));
  assert.equal(pc.resolvePath("", getPath), null);
});

test("el nombre de la grabación", () => {
  const now = new Date(2026, 11, 3, 12, 5);
  assert.equal(pc.recordingName("Reunión: Marcos / Ana?", now), "2026-12-03 12.05 Reunión Marcos Ana.webm");
  assert.equal(pc.recordingName(null, now), "2026-12-03 12.05 Grabación.webm");
});
