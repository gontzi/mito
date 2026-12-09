const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createStartupTask, isOn } = require("../lib/startuptask");

/** Un mito-arranque.exe de mentira: contesta con el estado que toca y apunta con qué se le llamó. */
function fake(states) {
  const calls = [];
  const exec = (_file, args, _opts, done) => {
    calls.push(args);
    const next = states.shift();
    setImmediate(() => (next instanceof Error ? done(next, "", next.message) : done(null, `${next}\r\n`, "")));
  };
  return { exec, calls };
}

test("encendido solo con Enabled o EnabledByPolicy", () => {
  assert.equal(isOn("Enabled"), true);
  assert.equal(isOn("EnabledByPolicy"), true);
  assert.equal(isOn("Disabled"), false);
  assert.equal(isOn("DisabledByUser"), false);
  assert.equal(isOn(null), false);
});

test("mira el estado, lo enciende y lo apaga, y avisa cada vez", async () => {
  const { exec, calls } = fake(["Disabled", "Enabled", "Disabled"]);
  let changes = 0;
  const t = createStartupTask({ log: () => {}, onChange: () => changes++, exec });
  assert.equal(t.get(), false);
  await t.refresh();
  assert.equal(t.get(), false);
  await t.set(true);
  assert.equal(t.get(), true);
  await t.set(false);
  assert.equal(t.get(), false);
  assert.deepEqual(calls, [[], ["on"], ["off"]]);
  assert.equal(changes, 3);
});

test("apagado por el usuario en Windows: se sabe, y encender no lo enciende", async () => {
  const { exec } = fake(["DisabledByUser"]);
  const t = createStartupTask({ log: () => {}, onChange: () => {}, exec });
  await t.set(true);
  assert.equal(t.get(), false);
  assert.equal(t.blockedByUser(), true);
});

test("si el ayudante falla, se queda como estaba y lo apunta", async () => {
  const { exec } = fake(["Enabled", new Error("sin identidad")]);
  const logs = [];
  const t = createStartupTask({ log: (m) => logs.push(m), onChange: () => {}, exec });
  await t.refresh();
  await t.set(false);
  assert.equal(t.get(), true);
  assert.match(logs.at(-1), /sin identidad/);
});
