const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createMicApps } = require("../lib/micapps");
const vigia = require("../lib/vigia");
const devices = require("../lib/devices");
const activity = require("../lib/activity");

const SELF = "C:\\Programs\\Mito\\Mito.exe";
const DAY = 86_400_000;
function store(data = null, now = () => 100 * DAY) {
  const saved = [];
  return Object.assign(createMicApps({ load: () => data, save: (d) => saved.push(structuredClone(d)), self: SELF, now }), { saved });
}

test("un grabador de clips no es una llamada; una app que no se conoce, sí", () => {
  const s = store();
  s.note({ exe: "gz-replay.exe", name: "GZ Replay", path: "C:\\x\\gz-replay.exe" });
  s.note({ exe: "raro.exe", name: "Super Screen Recorder", path: "C:\\x\\raro.exe" });
  s.note({ exe: "Zoom.exe", name: "Zoom Meetings", path: "C:\\x\\Zoom.exe" });
  s.note({ exe: "gmod.exe", name: "Garry's Mod", path: "D:\\SteamLibrary\\steamapps\\common\\GarrysMod\\gmod.exe" });
  assert.deepEqual(["gz-replay.exe", "raro.exe", "Zoom.exe", "gmod.exe", "nueva.exe"].filter((a) => s.counts(a)), ["Zoom.exe", "nueva.exe"]);
});

test("lo que se elige en Ajustes manda, en los dos sentidos", () => {
  const s = store();
  const choice = { "gz-replay": true, zoom: false, discord: true, mito: true };
  assert.equal(s.counts("GZ-Replay.exe", choice), true);
  assert.equal(s.counts("Zoom.exe", choice), false);
  assert.equal(s.counts("Discord.exe", choice), true);
  // Mito mismo, nunca.
  assert.equal(s.counts("Mito.exe", choice), false);
});

test("la lista: primero los que lo usan ahora, luego los últimos; sin Mito ni «Hey Mito»", () => {
  const s = store();
  s.note({ exe: "obs64.exe", name: "OBS Studio", path: "C:\\o\\obs64.exe", at: 10 * DAY });
  s.note({ exe: "brave.exe", name: "Brave Browser", path: "C:\\b\\brave.exe", at: 90 * DAY });
  s.note({ exe: "powershell.exe", name: "Windows PowerShell", path: "C:\\w\\powershell.exe" });
  s.note({ exe: "gz-replay.exe", name: "GZ Replay", path: "C:\\g\\gz-replay.exe", at: 5 * DAY });
  s.using(["gz-replay.exe", "powershell.exe"]);
  assert.deepEqual(s.list({ brave: false }).map((a) => [a.name, a.live, a.on, a.chosen]), [
    ["GZ Replay", true, false, false],
    ["Brave", false, false, true],
    ["OBS Studio", false, false, false],
  ]);
  assert.equal(s.using(["gz-replay.exe", "powershell.exe"]), false, "nada nuevo: ni se guarda");
  s.using([]);
  assert.equal(s.list()[0].live, false);
  assert.equal(s.list()[0].at, 100 * DAY, "al soltarlo, su última vez es ahora");
});

test("una app de la tienda: primero por su paquete y luego por su programa, una sola fila", () => {
  const s = store();
  s.note({ exe: "MSTeams_8wekyb3d8bbwe", pkg: "MSTeams", at: 50 * DAY });
  assert.deepEqual(s.list().map((a) => a.name), ["Microsoft Teams"]);
  assert.equal(s.note({ exe: "ms-teams.exe", name: "Microsoft Teams", path: "C:\\Program Files\\WindowsApps\\MSTeams_1_x64__8wekyb3d8bbwe\\ms-teams.exe", pkg: "MSTeams" }), "msteams");
  // El micrófono llega con el programa y la cámara con el paquete: es la misma.
  s.using(["ms-teams.exe", "MSTeams"]);
  assert.deepEqual(s.list().map((a) => [a.id, a.live]), [["ms-teams", true]]);
  assert.equal(s.counts("MSTeams", { "ms-teams": false }), false);
});

test("lo que escribe el vigía", () => {
  const p = (l) => vigia.parse(l, { activity, devices });
  assert.deepEqual(p("up\r"), { kind: "up" });
  assert.deepEqual(p("fs 1 1920 0 1080 1920"), { kind: "fs", busy: true, monitor: [1920, 0, 1080, 1920] });
  assert.equal(p("fs 0").busy, false);
  assert.deepEqual(p("mic=gz-replay.exe;cam="), { kind: "dev", apps: ["gz-replay.exe"] });
  assert.deepEqual(p("who gz-replay.exe\tGZ Replay\tC:\\g\\gz-replay.exe\t\t0"), { kind: "who", exe: "gz-replay.exe", name: "GZ Replay", path: "C:\\g\\gz-replay.exe", pkg: "", at: 0 });
  assert.equal(p("fg Code\tC:\\c\\Code.exe\tmain.js\t0\t0").fg.proc, "Code");
  assert.equal(p("ps a|C:\\a.exe<b|").fg.apps.length, 2);
  assert.equal(p("ok"), null);
});
