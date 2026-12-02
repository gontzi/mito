const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Tracked, closeCurve, CLOSE_MS } = require("../ui/anim.js");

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

test("al crecer va con muelle: se pasa un poco y vuelve", () => {
  const v = new Tracked(220);
  v.to(440, 0);
  const { seen, ms } = run(v);
  assert.equal(v.value, 440);
  assert.ok(Math.max(...seen) > 440, "un pelín de rebote");
  assert.ok(Math.max(...seen) < 460, "pero poco");
  assert.ok(ms < 1500, `se asienta en menos de 1,5 s (${ms} ms)`);
});

test("al encoger va con la curva: 340 ms y sin pasarse", () => {
  const v = new Tracked(440);
  v.to(220, 0);
  const { seen, ms } = run(v);
  assert.equal(v.value, 220);
  assert.ok(Math.min(...seen) >= 220, "sin rebote");
  assert.ok(Math.abs(ms - CLOSE_MS) < 40, `${ms} ms`);
});

test("la curva de cierre empieza despacio y acaba suave", () => {
  assert.equal(closeCurve(0), 0);
  assert.ok(Math.abs(closeCurve(1) - 1) < 1e-3);
  assert.ok(closeCurve(0.2) < 0.2);
  assert.ok(closeCurve(0.8) > 0.8);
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
