// El enlace con el móvil, por la Wi-Fi de casa (sin pasar por internet ni por Anselmo): el móvil le manda sus
// notificaciones y lo que copia, y el PC le manda lo que copia aquí. Como KDE Connect.
//
// - **Encontrarse**: el móvil grita «MITO?» por UDP (difusión, puerto 47821) y el PC contesta quién es y en qué puerto
//   escucha (TCP 47820). El PC solo escucha si tiene un móvil enlazado o si le han dado a «Enlazar con el móvil».
// - **Enlazarse** (una vez): los dos se dan una clave pública (ECDH P-256) y sacan el mismo secreto. Del secreto sale
//   un código de 6 cifras que enseñan los dos: si es el mismo y le dan a «Enlazar» en el PC, nadie se ha metido en
//   medio. Del secreto sale también la llave del enlace, que guardan los dos.
// - **Hablar**: cada vez que se conectan, los dos ponen algo al azar y, con la llave del enlace, sacan la de esa
//   conexión. Todo va en líneas de JSON cifrado (AES-256-GCM): quien no tenga la llave no lee nada ni puede mandar nada.
//
// El protocolo, con lo que se mandan, está en PROTOCOLO.md («El enlace con el móvil»).

const net = require("node:net");
const dgram = require("node:dgram");
const crypto = require("node:crypto");

const PORT = 47820;
const DISCOVERY = 47821;
const VERSION = 1;
/** Lo más largo que puede ser una línea (una notificación con su icono cabe de sobra). */
const MAX_LINE = 2_000_000;
/** Sin saber nada del móvil en este rato (manda un «ping» cada minuto), la conexión está muerta. */
const IDLE_MS = 150_000;

// ── Las cuentas (iguales en el móvil: Link.kt) ────────────────────────────────

const sha256 = (...parts) => crypto.createHash("sha256").update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();

/** El código de 6 cifras que enseñan los dos al enlazarse. */
function pairCode(secret) {
  const n = sha256("mito-code", secret).readUInt32BE(0) % 1_000_000;
  return String(n).padStart(6, "0");
}

/** La llave del enlace, que guardan los dos. */
const linkKey = (secret) => sha256("mito-link-key", secret);

/** La llave de una conexión: de la del enlace y lo que pone cada uno al azar. */
const sessionKey = (key, phoneNonce, pcNonce) =>
  crypto.createHmac("sha256", key).update(Buffer.concat([Buffer.from("mito-session"), phoneNonce, pcNonce])).digest();

/** Un mensaje cifrado, en una línea: base64(iv ‖ cifrado ‖ etiqueta). */
function seal(key, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]).toString("base64");
}

/** Una línea cifrada → el mensaje, o null si no es de quien tiene la llave. */
function unseal(key, line) {
  try {
    const b = Buffer.from(String(line).trim(), "base64");
    if (b.length < 29) return null;
    const d = crypto.createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(b.length - 16));
    return JSON.parse(Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]).toString("utf8"));
  } catch {
    return null;
  }
}

// ── El servidor ───────────────────────────────────────────────────────────────

/**
 * El enlace del PC. `devices()` / `saveDevices(list)` leen y guardan los móviles enlazados ([{id, name, key}] con la
 * llave en base64); `onMessage(msg, device)` recibe lo que manda el móvil; `onPair({name, code})` pregunta si enlazar
 * (devuelve una promesa con true o false); `onChange()` avisa de que se ha conectado, desconectado o enlazado.
 */
function createLink({ id, name, devices, saveDevices, onMessage, onPair, onChange, log = () => {}, port = PORT, discovery = DISCOVERY }) {
  let server = null;
  let udp = null;
  let pairingUntil = 0;
  /** La conexión con el móvil: {socket, key, device}. Solo una (si llega otra del mismo, sustituye a la de antes). */
  let conn = null;

  const listening = () => Boolean(server);
  const pairing = () => Date.now() < pairingUntil;

  function start() {
    if (server) return;
    server = net.createServer(accept);
    server.on("error", (e) => {
      log(`enlace: no puedo escuchar en ${port} (${e.code ?? e.message})`);
      stop();
    });
    server.listen(port, "0.0.0.0");
    udp = dgram.createSocket({ type: "udp4", reuseAddr: true });
    udp.on("message", (msg, from) => {
      if (String(msg).trim() !== "MITO?") return;
      // Solo contesta si tiene a quién (un móvil enlazado) o le han dicho que enlace uno.
      if (!devices().length && !pairing()) return;
      udp.send(JSON.stringify({ mito: VERSION, id, name, port }), from.port, from.address);
    });
    udp.on("error", (e) => log(`enlace: el UDP falla (${e.code ?? e.message})`));
    udp.bind(discovery);
    log(`enlace: escucho en ${port}`);
  }

  function stop() {
    conn?.socket.destroy();
    conn = null;
    server?.close();
    server = null;
    try {
      udp?.close();
    } catch {}
    udp = null;
  }

  /** Abre el enlace un rato (2 minutos) para que se enlace un móvil. */
  function allowPairing(ms = 120_000) {
    pairingUntil = Date.now() + ms;
    start();
  }

  function stopPairing() {
    pairingUntil = 0;
    if (!devices().length) stop();
  }

  function send(msg) {
    if (!conn) return false;
    conn.socket.write(`${seal(conn.key, msg)}\n`);
    return true;
  }

  function forget(deviceId) {
    saveDevices(devices().filter((d) => d.id !== deviceId));
    if (conn?.device.id === deviceId) conn.socket.destroy();
    if (!devices().length && !pairing()) stop();
    onChange();
  }

  /** Una conexión nueva: la primera línea (en claro) dice si viene a enlazarse o a hablar. */
  function accept(socket) {
    socket.setNoDelay(true);
    socket.setTimeout(IDLE_MS, () => socket.destroy());
    let buf = "";
    let step = null; // qué hacer con cada línea: primero el saludo; luego, lo cifrado
    const lines = (fn) => (step = fn);
    socket.on("data", (d) => {
      buf += d;
      if (buf.length > MAX_LINE) return socket.destroy();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line.trim()) step(line);
      }
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      if (conn?.socket === socket) {
        conn = null;
        log("enlace: el móvil se ha desconectado");
        onChange();
      }
    });
    const plain = (o) => socket.write(`${JSON.stringify(o)}\n`);

    lines((line) => {
      let hello;
      try {
        hello = JSON.parse(line);
      } catch {
        return socket.destroy();
      }
      if (hello?.t === "pair") return pair(hello, socket, plain);
      if (hello?.t === "hello") return session(hello, socket, plain, lines);
      socket.destroy();
    });
  }

  /** Enlazarse: las claves públicas, el código y, si dice que sí en el PC, la llave para los dos. */
  async function pair(hello, socket, plain) {
    if (!pairing()) {
      plain({ t: "error", error: "El PC no está esperando: en los Ajustes de Mito, «Móvil» → «Enlazar…»." });
      return socket.end();
    }
    if (typeof hello.id !== "string" || typeof hello.pub !== "string") return socket.destroy();
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.generateKeys();
    let secret;
    try {
      secret = ecdh.computeSecret(Buffer.from(hello.pub, "base64"));
    } catch {
      return socket.destroy();
    }
    plain({ t: "pair", v: VERSION, id, name, pub: ecdh.getPublicKey().toString("base64") });
    const code = pairCode(secret);
    const phone = String(hello.name ?? "El móvil").slice(0, 60);
    log(`enlace: ${phone} quiere enlazarse`);
    const ok = await onPair({ name: phone, code });
    if (!ok || socket.destroyed) return socket.destroy();
    const key = linkKey(secret);
    saveDevices([...devices().filter((d) => d.id !== hello.id), { id: hello.id, name: phone, key: key.toString("base64") }]);
    pairingUntil = 0;
    socket.write(`${seal(key, { t: "paired", id, name })}\n`);
    socket.end();
    log(`enlace: enlazado con ${phone}`);
    onChange();
  }

  /** Hablar: la llave de esta conexión y, si el móvil demuestra tenerla, ya está. */
  function session(hello, socket, plain, lines) {
    const device = devices().find((d) => d.id === hello.id);
    if (!device) {
      plain({ t: "error", error: "unknown" });
      return socket.end();
    }
    let phoneNonce;
    try {
      phoneNonce = Buffer.from(String(hello.nonce), "base64");
    } catch {
      return socket.destroy();
    }
    if (phoneNonce.length !== 16) return socket.destroy();
    const pcNonce = crypto.randomBytes(16);
    const key = sessionKey(Buffer.from(device.key, "base64"), phoneNonce, pcNonce);
    plain({ t: "hello", v: VERSION, id, name, nonce: pcNonce.toString("base64") });
    let authed = false;
    lines((line) => {
      const msg = unseal(key, line);
      if (!msg) return socket.destroy();
      if (!authed) {
        if (msg.t !== "auth") return socket.destroy();
        authed = true;
        if (conn) conn.socket.destroy();
        conn = { socket, key, device };
        socket.write(`${seal(key, { t: "auth" })}\n`);
        log(`enlace: conectado con ${device.name}`);
        onChange();
        return;
      }
      if (msg.t === "ping") return socket.write(`${seal(key, { t: "pong" })}\n`);
      onMessage(msg, device);
    });
  }

  return {
    start,
    stop,
    allowPairing,
    stopPairing,
    send,
    forget,
    listening,
    pairing,
    connected: () => (conn ? conn.device : null),
  };
}

module.exports = { createLink, pairCode, linkKey, sessionKey, seal, unseal, PORT, DISCOVERY };
