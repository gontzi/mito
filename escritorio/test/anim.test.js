const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Tracked, SHRINK, lerp, ramp } = require("../ui/anim.js");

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

test("al crecer va con muelle: se pasa apenas un pelo y se asienta enseguida", () => {
  const v = new Tracked(220);
  v.to(440);
  const { seen, ms } = run(v);
  assert.equal(v.value, 440);
  assert.ok(Math.max(...seen) > 440.5, "tiene vida");
  assert.ok(Math.max(...seen) < 445, "sin bambolearse (2 % como mucho)");
  assert.ok(ms < 900, `se asienta en menos de 0,9 s (${ms} ms)`);
});

test("al encoger, también muelle: rápido y sin pasarse", () => {
  const v = new Tracked(440);
  v.to(220);
  const { seen, ms } = run(v);
  assert.equal(v.value, 220);
  assert.ok(Math.min(...seen) > 219.9, `sin rebote (${Math.min(...seen)})`);
  assert.ok(ms < 900, `${ms} ms`);
  // A mitad de camino en poco más de un décimo de segundo: se nota que responde.
  const w = new Tracked(440);
  w.to(220);
  let t = 0;
  while (w.value > 330) (t += 1000 / 60), w.step(1 / 60, t);
  assert.ok(t < 180, `${t} ms`);
});

test("al darse la vuelta a mitad conserva la velocidad (sin frenazo)", () => {
  const v = new Tracked(220);
  v.to(440);
  for (let i = 1; i <= 6; i++) v.step(1 / 60, (i * 1000) / 60);
  const speed = v.velocity;
  v.to(220);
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
  v.to(440);
  for (let i = 1; i <= 6; i++) v.step(1 / 60, (i * 1000) / 60);
  const mid = v.value;
  v.to(300);
  v.step(1 / 60, 100 + 1000 / 60);
  assert.ok(Math.abs(v.value - mid) < 30, `${mid} → ${v.value}`);
});

test("con un muelle dado, todo va a una aunque unos valores crezcan y otros encojan", () => {
  const [a, b] = [new Tracked(0), new Tracked(100)];
  a.to(100, SHRINK);
  b.to(0, SHRINK);
  for (let i = 0; i < 12; i++) a.step(1 / 60), b.step(1 / 60);
  assert.ok(a.value > 20 && Math.abs(a.value + b.value - 100) < 1e-6, `${a.value} y ${b.value}`);
});

test("lo que aparece por el camino: nada antes de su tramo, entero después, y suave en medio", () => {
  assert.deepEqual([ramp(0.1, 0.4, 0.9), ramp(0.95, 0.4, 0.9), ramp(1.02, 0.4, 0.9)], [0, 1, 1]);
  assert.ok(Math.abs(ramp(0.65, 0.4, 0.9) - 0.5) < 1e-9);
  assert.equal(lerp(10, 20, 0.5), 15);
});

test("un fotograma con hora anterior al arranque no lo lanza (en el móvil, la isla salía un instante más grande)", () => {
  const v = new Tracked(180);
  v.to(373);
  v.step(-0.074);
  assert.equal(v.value, 180);
  const { seen } = run(v);
  assert.ok(Math.max(...seen) < 378);
});
