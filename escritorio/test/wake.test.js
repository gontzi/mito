const test = require("node:test");
const assert = require("node:assert/strict");
const wake = require("../lib/wake");
const devices = require("../lib/devices");
const { voiceGate } = require("../ui/text.js");

test("«Hey Mito»: lo que escribe el reconocedor", () => {
  assert.deepEqual(wake.parse("ready\r"), { kind: "ready" });
  assert.deepEqual(wake.parse("wake 0.83"), { kind: "wake", confidence: 0.83, accepted: true });
  assert.deepEqual(wake.parse("wake 0.31"), { kind: "wake", confidence: 0.31, accepted: false });
  assert.deepEqual(wake.parse("error: sin micrófono"), { kind: "error", message: "sin micrófono" });
  assert.equal(wake.parse("cualquier otra cosa"), null);
  // Las frases van dentro del script, y el script no escribe lo que oye (solo «wake»).
  for (const p of wake.PHRASES) assert.ok(wake.SCRIPT.includes(`'${p}'`));
  assert.ok(!/\$res\.Text/.test(wake.SCRIPT));
});

test("el micrófono de «Hey Mito» (PowerShell) no es una llamada", () => {
  const exe = "C:\\Programs\\Mito\\Mito.exe";
  assert.deepEqual(["powershell.exe", "Mito.exe", "chrome.exe"].filter((a) => !devices.isMine(a, exe)), ["chrome.exe"]);
});

/** Pasa niveles cada 100 ms y devuelve lo que dice al final y cuándo. */
function run(levels, opts) {
  const gate = voiceGate(opts);
  for (let i = 0; i < levels.length; i++) {
    const v = gate(levels[i], i * 100);
    if (v !== "wait") return { verdict: v, at: i * 100 };
  }
  return { verdict: "wait", at: null };
}
const quiet = (ms) => Array(ms / 100).fill(0.004);
const talk = (ms) => Array(ms / 100).fill(0.08);

test("se manda solo tras segundo y medio callado", () => {
  const r = run([...quiet(800), ...talk(2000), ...quiet(3000)]);
  assert.equal(r.verdict, "send");
  // Lo último que dijo, a los 2,7 s; se manda 1,5 s después.
  assert.equal(r.at, 4200);
});

test("una pausa corta al hablar no lo corta", () => {
  const r = run([...quiet(800), ...talk(1000), ...quiet(1000), ...talk(1000), ...quiet(2000)]);
  assert.equal(r.verdict, "send");
  assert.ok(r.at >= 3800 + 1400, `se mandó a los ${r.at} ms`);
});

test("hablando mucho rato no se cree que el ruido de fondo ha subido", () => {
  const r = run([...quiet(800), ...talk(20_000), ...quiet(2000)]);
  assert.equal(r.at >= 20_800, true);
});

test("si no dice nada, no manda nada", () => {
  assert.deepEqual(run(quiet(9000)), { verdict: "none", at: 7000 });
  // Lo que suena justo al empezar (el final de «Mito», el toque) no cuenta.
  assert.equal(run([...talk(500), ...quiet(9000)]).verdict, "none");
});

test("con ruido de fondo, cuenta la voz por encima del ruido", () => {
  const noisy = (ms) => Array(ms / 100).fill(0.03);
  const r = run([...noisy(800), ...Array(15).fill(0.15), ...noisy(3000)]);
  assert.equal(r.verdict, "send");
});
