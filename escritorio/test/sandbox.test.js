const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { hostPackage, PROBE } = require("../lib/sandbox.js");

function tree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mito-sandbox-"));
  const roaming = path.join(root, "Roaming");
  const localAppData = path.join(root, "Local");
  fs.mkdirSync(path.join(localAppData, "Packages", "Otra_123", "LocalCache", "Roaming", "Mito"), { recursive: true });
  return { root, roaming, localAppData };
}

test("un Mito normal no está en ningún paquete, y no deja la marca", () => {
  const { roaming, localAppData } = tree();
  const userData = path.join(roaming, "Mito");
  assert.equal(hostPackage({ userData, roaming, localAppData }), null);
  assert.equal(fs.existsSync(path.join(userData, PROBE)), false);
});

test("si su carpeta de datos es la de un paquete, dice cuál", () => {
  const { roaming, localAppData } = tree();
  // Así lo ve Windows con la redirección: la carpeta «de Mito» es la del paquete.
  const userData = path.join(localAppData, "Packages", "Claude_abc", "LocalCache", "Roaming", "Mito");
  fs.mkdirSync(userData, { recursive: true });
  // Se le pasa %APPDATA% como lo vería él: la redirección se imita apuntando roaming a la carpeta del paquete.
  const fakeRoaming = path.join(localAppData, "Packages", "Claude_abc", "LocalCache", "Roaming");
  assert.equal(hostPackage({ userData, roaming: fakeRoaming, localAppData }), "Claude_abc");
  assert.equal(fs.existsSync(path.join(userData, PROBE)), false);
});

test("sin carpetas que mirar, no sabe", () => {
  assert.equal(hostPackage({ userData: null, roaming: "x", localAppData: "y" }), null);
  const { roaming } = tree();
  assert.equal(hostPackage({ userData: path.join(os.tmpdir(), "fuera"), roaming, localAppData: path.join(roaming, "nada") }), null);
});
