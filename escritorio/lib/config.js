// La configuración de la isla: la dirección del Worker y su clave. La clave se guarda cifrada (DPAPI, por
// safeStorage de Electron: solo la descifra este usuario de Windows). Sin Electron aquí, para poder probarlo.

const fs = require("node:fs");
const path = require("node:path");

/** https://loquesea.workers.dev sin barra final; null si no es una dirección https (o http a este mismo PC). */
function normaliseUrl(raw) {
  if (typeof raw !== "string") return null;
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password) return null;
  return u.origin;
}

/** { url, token } o null si no hay, está roto o no se puede descifrar. */
function readConfig(file, crypt) {
  try {
    const c = JSON.parse(fs.readFileSync(file, "utf8"));
    const url = normaliseUrl(c.url);
    if (!url || typeof c.token !== "string" || !crypt.available()) return null;
    const token = crypt.decrypt(c.token);
    return token ? { url, token } : null;
  } catch {
    return null;
  }
}

function writeConfig(file, { url, token }, crypt) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ url, token: crypt.encrypt(token) }, null, 2));
}

module.exports = { normaliseUrl, readConfig, writeConfig };
