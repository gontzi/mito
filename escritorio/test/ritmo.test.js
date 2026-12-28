const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRitmo, untilRest } = require("../ui/ritmo.js");

/** Una animación CSS de mentira y un reloj que avanza a mano. */
function anim(animationName, duration, { iterations = Infinity, delay = 0 } = {}) {
  return { animationName, currentTime: 0, playState: "running", writes: 0, pause() { this.playState = "paused"; }, effect: { getComputedTiming: () => ({ iterations, duration, delay }) } };
}
function bench(...list) {
  const hidden = new Set();
  let t = 0;
  let jobs = [];
  let ticks = 0;
  const r = createRitmo({ list: () => list, seen: (a) => !hidden.has(a), now: () => t, later: (f, ms) => (jobs.push({ at: t + ms, f }), jobs.length) });
  const go = (ms) => {
    const end = t + ms;
    for (let j; (j = jobs.sort((a, b) => a.at - b.at)[0]) && j.at <= end; ) {
      jobs.shift();
      t = j.at;
      ticks++;
      j.f();
    }
    t = end;
  };
  return { r, go, ticks: () => ticks, list, hidden };
}

test("las que no paran van a los fotogramas justos, y a su velocidad", () => {
  const a = anim("breath", 3400);
  const b = bench(a);
  b.r.pace(20);
  b.r.adopt();
  b.go(5000);
  assert.equal(a.playState, "paused", "el navegador ya no la mueve");
  assert.ok(b.ticks() >= 98 && b.ticks() <= 101, `${b.ticks()} en 5 s`);
  assert.ok(Math.abs(a.currentTime - 5000) < 60, `${a.currentTime}`);
});

test("las que tienen fin no se tocan", () => {
  const a = anim("hop", 620, { iterations: 1 });
  const b = bench(a);
  b.r.adopt();
  assert.equal(a.playState, "running");
  assert.equal(b.r.busy, false);
});

test("a descansar: terminan su ciclo, se quedan en su pose y deja de pintarse", () => {
  const a = anim("breath", 3400);
  const p = anim("pulse", 1600);
  const b = bench(a, p);
  b.r.pace(20);
  b.r.adopt();
  b.go(1000);
  b.r.rest();
  b.go(6000);
  assert.equal(a.currentTime, 3400, "respirar, al principio del ciclo");
  assert.equal(p.currentTime % 1600, 800, "el punto, encendido");
  const n = b.ticks();
  b.go(60_000);
  assert.equal(b.ticks(), n, "ni un fotograma en un minuto");
});

test("una vuelta suelta: un ciclo y otra vez quieta", () => {
  const a = anim("breath", 3400);
  const b = bench(a);
  b.r.rest(20);
  b.r.adopt();
  b.go(10_000);
  assert.equal(a.currentTime, 3400);
  b.r.burst();
  b.go(10_000);
  assert.equal(a.currentTime, 6800);
  assert.equal(b.r.busy, false);
});

test("lo que se quita se olvida", () => {
  const a = anim("dance", 920);
  const b = bench(a);
  b.r.adopt();
  b.go(500);
  a.playState = "idle";
  b.list.length = 0;
  b.go(500);
  assert.equal(b.r.size, 0);
  assert.equal(b.r.busy, false);
});

test("lo que no se ve no se mueve, y al verse sigue", () => {
  const a = anim("eq", 900);
  const b = bench(a);
  b.hidden.add(a);
  a.playState = "paused"; // la isla cerrada para lo de dentro (island.css)
  b.r.adopt();
  b.go(3000);
  assert.equal(b.ticks(), 0);
  b.hidden.clear();
  b.r.adopt();
  b.go(3000);
  assert.ok(a.currentTime > 2800);
  b.hidden.add(a);
  b.r.adopt();
  const at = a.currentTime;
  b.go(3000);
  assert.equal(a.currentTime, at);
});

test("untilRest: lo que falta hasta la próxima pose, dando la vuelta", () => {
  assert.equal(untilRest(0, [0]), 1);
  assert.ok(Math.abs(untilRest(0.75, [0.25]) - 0.5) < 1e-9);
  assert.ok(Math.abs(untilRest(0.3, [0, 0.5]) - 0.2) < 1e-9);
});
