const test = require("node:test");
const assert = require("node:assert/strict");
const devices = require("../lib/devices");
const { createMicApps } = require("../lib/micapps");

/** De los programas con el micrófono abierto, los que son una llamada (sin haber elegido nada en Ajustes). */
const calls = (apps, self) => apps.filter((a) => createMicApps({ load: () => null, save() {}, self }).counts(a));

test("Windows: qué programas tienen el micrófono o la cámara", () => {
  assert.deepEqual(devices.parseWindows("mic=chrome.exe,Teams.exe;cam=chrome.exe"), ["chrome.exe", "Teams.exe"]);
  assert.deepEqual(devices.parseWindows("mic=MSTeams_8wekyb3d8bbwe;cam="), ["MSTeams"]);
  assert.deepEqual(devices.parseWindows("mic=;cam="), []);
});

test("Ubuntu: quién graba, según pactl", () => {
  const out = `Source Output #12
\tDriver: protocol-native.c
\tProperties:
\t\tapplication.name = "Google Chrome"
\t\tapplication.process.binary = "chrome"

Source Output #13
\tProperties:
\t\tapplication.name = "Zoom"
`;
  assert.deepEqual(devices.parsePactl(out), ["chrome", "Zoom"]);
  assert.deepEqual(devices.parsePactl(""), []);
});

test("el micrófono de Mito (cuando le habla) no es una llamada", () => {
  assert.deepEqual(calls(["electron.exe", "chrome.exe"], "C:\\x\\node_modules\\electron\\dist\\electron.exe"), ["chrome.exe"]);
  assert.deepEqual(calls(["Mito.exe", "Zoom.exe"], "C:\\Programs\\Mito\\Mito.exe"), ["Zoom.exe"]);
  assert.deepEqual(calls(["mito", "chrome"], "/opt/Mito/mito"), ["chrome"]);
  // Discord, tampoco: sus canales de voz no son llamadas.
  assert.deepEqual(calls(["Discord.exe", "DiscordPTB.exe", "discord", "yapfast.exe", "Vesktop.exe", "brave.exe"], "C:\Programs\Mito\Mito.exe"), ["brave.exe"]);
  // El chat de voz de los juegos no es una llamada.
  assert.deepEqual(calls(["VALORANT-Win64-Shipping.exe", "cs2.exe", "OtroJuego-Win64-Shipping.exe", "Zoom.exe"], "C:\Programs\Mito\Mito.exe"), ["Zoom.exe"]);
});

test("la reunión del calendario que encaja con la llamada", () => {
  const now = new Date("2026-11-09T10:00:00Z");
  const meet = "https://meet.google.com/abc-defg-hij";
  const cur = { text: "Daily", start: "2026-11-09T09:45:00Z", end: "2026-11-09T10:15:00Z", link: meet };
  const browser = ["brave.exe"];
  assert.deepEqual(devices.meetingFor({ current: cur, next: [] }, now, browser), { title: "Daily", start: cur.start, end: cur.end, link: meet });
  const soon = { kind: "event", text: "Marcos", at: "2026-11-09T10:08:00Z", end: "2026-11-09T10:40:00Z", link: meet };
  assert.deepEqual(devices.meetingFor({ current: null, next: [soon] }, now, browser), { title: "Marcos", start: soon.at, end: soon.end, link: meet });
  assert.equal(devices.meetingFor({ current: null, next: [{ ...soon, at: "2026-11-09T10:30:00Z" }] }, now, browser), null);
  assert.equal(devices.meetingFor(null, now, browser), null);
  // Una llamada de Discord no es el Meet; un bloque de trabajo (sin enlace) no es una reunión.
  assert.equal(devices.meetingFor({ current: cur, next: [soon] }, now, ["Discord.exe"]), null);
  assert.equal(devices.meetingFor({ current: { ...cur, link: undefined }, next: [] }, now, browser), null);
  // Con Discord y el navegador a la vez, sí.
  assert.equal(devices.meetingFor({ current: cur, next: [] }, now, ["Discord.exe", "chrome.exe"]).title, "Daily");
});

test("qué programa puede ser cada videollamada", () => {
  assert.equal(devices.appFitsLink(["Zoom.exe"], "https://us02web.zoom.us/j/123"), true);
  assert.equal(devices.appFitsLink(["Zoom.exe"], "https://meet.google.com/x"), false);
  assert.equal(devices.appFitsLink(["ms-teams.exe"], "https://teams.microsoft.com/l/meetup-join/x"), true);
  assert.equal(devices.appFitsLink(["firefox"], "https://teams.microsoft.com/l/x"), true);
  assert.equal(devices.appFitsLink(["Discord.exe"], "https://meet.google.com/x"), false);
});

test("la tecla del atajo, para saber cuándo se suelta", () => {
  assert.equal(devices.virtualKey("Alt+M"), 0x4d);
  assert.equal(devices.virtualKey("Control+Shift+Space"), 0x20);
  assert.equal(devices.virtualKey("Alt+Shift+A"), 0x41);
});

test("hablarle a otra IA, dictar o grabar un directo no es una llamada", () => {
  const exe = "C:\Programs\Mito\Mito.exe";
  assert.deepEqual(calls(["claude.exe", "ChatGPT.exe", "Wispr Flow.exe", "TextInputHost.exe", "obs64.exe", "gz-replay.exe", "nvcontainer.exe", "Teams.exe"], exe), ["Teams.exe"]);
});
