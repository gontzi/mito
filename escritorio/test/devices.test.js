const test = require("node:test");
const assert = require("node:assert/strict");
const devices = require("../lib/devices");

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
  assert.deepEqual(devices.others(["electron.exe", "chrome.exe"], "C:\\x\\node_modules\\electron\\dist\\electron.exe"), ["chrome.exe"]);
  assert.deepEqual(devices.others(["Mito.exe", "Zoom.exe"], "C:\\Programs\\Mito\\Mito.exe"), ["Zoom.exe"]);
  assert.deepEqual(devices.others(["mito", "chrome"], "/opt/Mito/mito"), ["chrome"]);
});

test("la reunión del calendario que encaja con la llamada", () => {
  const now = new Date("2026-11-09T10:00:00Z");
  const cur = { text: "Daily", start: "2026-11-09T09:45:00Z", end: "2026-11-09T10:15:00Z" };
  assert.deepEqual(devices.meetingFor({ current: cur, next: [] }, now), { title: "Daily", start: cur.start, end: cur.end });
  const soon = { kind: "event", text: "Marcos", at: "2026-11-09T10:08:00Z", end: "2026-11-09T10:40:00Z" };
  assert.deepEqual(devices.meetingFor({ current: null, next: [soon] }, now), { title: "Marcos", start: soon.at, end: soon.end });
  assert.equal(devices.meetingFor({ current: null, next: [{ ...soon, at: "2026-11-09T10:30:00Z" }] }, now), null);
  assert.equal(devices.meetingFor(null, now), null);
});

test("la tecla del atajo, para saber cuándo se suelta", () => {
  assert.equal(devices.virtualKey("Alt+M"), 0x4d);
  assert.equal(devices.virtualKey("Control+Shift+Space"), 0x20);
  assert.equal(devices.virtualKey("Alt+Shift+A"), 0x41);
});
