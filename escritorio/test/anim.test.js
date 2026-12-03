const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Tracked } = require("../ui/anim.js");

/** Hace avanzar un valor a 60 fps hasta que se para; devuelve lo que pasó por el camino. */
function run(v, start = 0) {
  const seen = [];
  let now = start;
  for (let i = 0; i < 600 && v.animating; i++) {
    now += 1000 / 60;
    v.step(1 / 60, now);
    seen.push(v.value);
  }
  return { seen, ms: now - start };
}

test("al crecer va con muelle: se pasa un poco y vuelve, como la Dynamic Island", () => {
  const v = new Tracked(220);
  v.to(440, 0);
  const { seen, ms } = run(v);
  assert.equal(v.value, 440);
  assert.ok(Math.max(...seen) > 443, "un rebote que se ve");
  assert.ok(Math.max(...seen) < 460, "pero poco");
  assert.ok(ms < 1500, `se asienta en menos de 1,5 s (${ms} ms)`);
});

test("al encoger, también muelle: rápido y casi sin pasarse", () => {
  const v = new Tracked(440);
  v.to(220, 0);
  const { seen, ms } = run(v);
  assert.equal(v.value, 220);
  assert.ok(Math.min(...seen) > 218, `casi sin rebote (${Math.min(...seen)})`);
  assert.ok(ms < 900, `${ms} ms`);
  // A mitad de camino en poco más de un décimo de segundo: se nota que responde.
  const w = new Tracked(440);
  w.to(220, 0);
  let t = 0;
  while (w.value > 330) (t += 1000 / 60), w.step(1 / 60, t);
  assert.ok(t < 180, `${t} ms`);
});

test("al darse la vuelta a mitad conserva la velocidad (sin frenazo)", () => {
  const v = new Tracked(220);
  v.to(440, 0);
  for (let i = 1; i <= 6; i++) v.step(1 / 60, (i * 1000) / 60);
  const speed = v.velocity;
  v.to(220, 100);
  assert.equal(v.velocity, speed);
  v.step(1 / 60, 100 + 1000 / 60);
  assert.ok(v.value > 220 && v.velocity < speed);
});

test("un empujón lo hace rebotar y vuelve a su sitio", () => {
  const v = new Tracked(1, { grow: { response: 0.35, damping: 0.5 }, eps: 0.0005 });
  v.kick(-2);
  const { seen } = run(v);
  assert.equal(v.value, 1);
  assert.ok(Math.min(...seen) < 1 && Math.max(...seen) > 1, "se hunde y rebota");
});

test("cambiar de idea a mitad no da saltos", () => {
  const v = new Tracked(220);
  v.to(440, 0);
  for (let i = 1; i <= 6; i++) v.step(1 / 60, (i * 1000) / 60);
  const mid = v.value;
  v.to(300, 100);
  v.step(1 / 60, 100 + 1000 / 60);
  assert.ok(Math.abs(v.value - mid) < 30, `${mid} → ${v.value}`);
});
