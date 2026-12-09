const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createUpdater } = require("../lib/update");

/** Un autoUpdater de mentira: se le dice qué pasa con emit. */
function fake() {
  const au = new EventEmitter();
  au.checks = 0;
  au.installs = [];
  au.checkForUpdates = async () => (au.checks++, au.emit("checking-for-update"));
  au.quitAndInstall = (...args) => au.installs.push(args);
  return au;
}

function make(quiet = () => false) {
  const au = fake();
  const seen = [];
  const u = createUpdater({ log: () => {}, onChange: (st) => seen.push(st), quiet, updater: au });
  return { au, u, seen };
}

test("baja la nueva y queda lista; se instala callado y vuelve a abrirse", () => {
  const { au, u } = make();
  assert.equal(au.autoDownload, true);
  assert.equal(au.autoInstallOnAppQuit, true);
  au.emit("update-available", { version: "0.5.3" });
  assert.deepEqual(u.state(), { state: "downloading", version: "0.5.3", percent: 0 });
  au.emit("download-progress", { percent: 41.7 });
  assert.equal(u.state().percent, 41);
  assert.equal(u.install(), false, "sin bajar no se instala");
  au.emit("update-downloaded", { version: "0.5.3" });
  assert.deepEqual(u.state(), { state: "ready", version: "0.5.3" });
  assert.equal(u.install(), true);
  assert.deepEqual(au.installs, [[true, true]]);
});

test("el progreso solo avisa cuando cambia el número entero", () => {
  const { au, seen } = make();
  au.emit("update-available", { version: "0.5.3" });
  const before = seen.length;
  au.emit("download-progress", { percent: 10.1 });
  au.emit("download-progress", { percent: 10.9 });
  au.emit("download-progress", { percent: 11.2 });
  assert.equal(seen.length - before, 2);
});

test("un error no borra la que ya estaba lista", () => {
  const { au, u } = make();
  au.emit("update-downloaded", { version: "0.5.3" });
  au.emit("error", new Error("sin red"));
  assert.equal(u.state().state, "ready");
});

test("sin red queda en error y se puede volver a mirar", async () => {
  const { au, u } = make();
  au.emit("error", new Error("sin red"));
  assert.equal(u.state().state, "error");
  u.check();
  await new Promise((r) => setImmediate(r));
  assert.equal(au.checks, 1);
  assert.equal(u.state().state, "checking");
  au.emit("update-not-available", {});
  assert.equal(u.state().state, "current");
});

test("con una lista, no vuelve a mirar", async () => {
  const { au, u } = make();
  au.emit("update-downloaded", { version: "0.5.3" });
  u.check();
  await new Promise((r) => setImmediate(r));
  assert.equal(au.checks, 0);
});

test("lista y sin nadie delante, se instala sola; con alguien, espera", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let quiet = false;
  const { au, u } = make(() => quiet);
  u.start();
  au.emit("update-downloaded", { version: "0.5.3" });
  t.mock.timers.tick(5 * 60_000);
  assert.equal(au.installs.length, 0);
  quiet = true;
  t.mock.timers.tick(5 * 60_000);
  assert.equal(au.installs.length, 1);
  u.stop();
});
