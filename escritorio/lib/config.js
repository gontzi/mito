// La configuración de la isla: con quién habla Mito (su conector) y su clave. Con Anselmo, la dirección del Worker y
// la clave de Mito; con Claude, la clave de la API de Anthropic (y el modelo, si se elige otro). La clave se guarda
// cifrada (DPAPI, por safeStorage de Electron: solo la descifra este usuario de Windows). Sin Electron aquí, para
// poder probarlo.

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

/** Una clave de la API de Anthropic: sk-ant-…, sin espacios. */
const looksLikeClaudeKey = (k) => typeof k === "string" && /^sk-ant-[\w-]{20,}$/.test(k.trim());

/**
 * {connector: "anselmo", url, token} o {connector: "claude", key, model}; null si no hay, está roto o no se puede
 * descifrar. Las de antes de los conectores (solo url y token) son de Anselmo.
 */
function readConfig(file, crypt) {
  try {
    const c = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!crypt.available()) return null;
    if (c.connector === "claude") {
      const key = typeof c.key === "string" ? crypt.decrypt(c.key) : null;
      return key ? { connector: "claude", key, model: typeof c.model === "string" ? c.model : null } : null;
    }
    const url = normaliseUrl(c.url);
    if (!url || typeof c.token !== "string") return null;
    const token = crypt.decrypt(c.token);
    return token ? { connector: "anselmo", url, token } : null;
  } catch {
    return null;
  }
}

function writeConfig(file, c, crypt) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const stored = c.connector === "claude" ? { connector: "claude", key: crypt.encrypt(c.key), ...(c.model ? { model: c.model } : {}) } : { connector: "anselmo", url: c.url, token: crypt.encrypt(c.token) };
  fs.writeFileSync(file, JSON.stringify(stored, null, 2));
}

module.exports = { normaliseUrl, readConfig, writeConfig, looksLikeClaudeKey };
