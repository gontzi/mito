// ¿Está este Mito metido en el paquete de otra app de Windows (MSIX)?
//
// Un programa que se abre desde una app empaquetada (p. ej. la app de Claude, al probar Mito desde allí) hereda su
// paquete, y Windows le cambia la carpeta de datos sin decir nada: lo que escribe en %APPDATA%\Mito va a
// %LOCALAPPDATA%\Packages\<paquete>\LocalCache\Roaming\Mito, y ahí se queda. Si ese Mito vuelve a enlazar el móvil, la
// llave nueva solo la tiene esa copia; el Mito normal (el que arranca con Windows) sigue con la vieja, y el móvil y el
// PC dicen los dos que el otro se ha enlazado con otro aparato.
//
// Para saberlo: se escribe una marca de usar y tirar en la carpeta de datos y se busca en las de los paquetes. Si
// aparece en una, la carpeta de datos de este Mito es en realidad la de ese paquete.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PROBE = ".mito-donde-estoy";

/**
 * El nombre del paquete que redirige `userData`, o null si nadie (o no se puede saber). `localAppData` es
 * %LOCALAPPDATA%; `roaming`, %APPDATA% (la carpeta de datos tiene que estar dentro, como la de Mito).
 */
function hostPackage({ userData, roaming, localAppData }) {
  if (!userData || !roaming || !localAppData) return null;
  const rel = path.relative(roaming, userData);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  const nonce = crypto.randomBytes(12).toString("hex");
  const probe = path.join(userData, PROBE);
  try {
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(probe, nonce);
  } catch {
    return null;
  }
  try {
    const packages = path.join(localAppData, "Packages");
    let names;
    try {
      names = fs.readdirSync(packages);
    } catch {
      return null;
    }
    for (const name of names) {
      try {
        if (fs.readFileSync(path.join(packages, name, "LocalCache", "Roaming", rel, PROBE), "utf8") === nonce) return name;
      } catch {}
    }
    return null;
  } finally {
    try {
      fs.rmSync(probe, { force: true });
    } catch {}
  }
}

module.exports = { hostPackage, PROBE };
