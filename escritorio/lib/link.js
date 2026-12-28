// El enlace con el móvil, por la Wi-Fi de casa (sin pasar por internet ni por Anselmo): el móvil le manda sus
// notificaciones, sus llamadas y lo que copia; los dos se mandan archivos; el PC le dice si se está usando. Como KDE
// Connect.
//
// - **Encontrarse**: el móvil grita «MITO?» por UDP (difusión, puerto 47821) y el PC contesta quién es y en qué puerto
//   escucha (TCP 47820). El PC solo escucha si tiene un móvil enlazado o si le han dado a «Enlazar con el móvil».
// - **Enlazarse** (una vez): los dos se dan una clave pública (ECDH P-256) y sacan el mismo secreto. Del secreto sale
//   un código de 6 cifras que enseñan los dos: si es el mismo y le dan a «Enlazar» en el PC, nadie se ha metido en
//   medio. Del secreto sale también la llave del enlace, que guardan los dos.
// - **Hablar**: cada vez que se conectan, los dos ponen algo al azar y una clave de usar y tirar (ECDH otra vez): con
//   eso y la llave del enlace sacan dos llaves de esa conexión, una para cada sentido. Si algún día se supiera la llave
//   del enlace, lo grabado antes seguiría sin poder leerse. Todo va en líneas de JSON cifrado (AES-256-GCM) y cada una
//   lleva su número, que solo puede crecer: una línea repetida o cambiada de sitio corta la conexión.
//
// Encima de eso: lo que sabe hacer cada uno (`caps`), preguntas con respuesta (`rid` → `res`), una cola para lo que se
// manda sin conexión y los archivos, a trozos. El protocolo entero está en PROTOCOLO.md («El enlace con el móvil»).

const net = require("node:net");
const dgram = require("node:dgram");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const PORT = 47820;
const DISCOVERY = 47821;
/** La versión del protocolo: 2 con llaves de usar y tirar, números de línea y lo demás; 1, la primera. */
const VERSION = 2;
/** Lo más largo que puede ser una línea (una notificación con su icono, o un trozo de archivo, caben de sobra). */
const MAX_LINE = 2_000_000;
/** Sin saber nada del móvil en este rato (manda un «ping» cada minuto), la conexión está muerta. */
const IDLE_MS = 150_000;
/**
 * El PC también manda su «ping»: con la pantalla apagada, Android duerme los temporizadores del móvil y el suyo no sale
 * a tiempo (el PC cortaba cada poco una conexión que estaba bien); lo que llega por la Wi-Fi sí lo despierta y contesta.
 */
const PING_MS = 45_000;
/** Si no se puede escuchar (el puerto aún ocupado por el Mito de antes, la red que cambia), se vuelve a probar. */
const RELISTEN_MS = 10_000;
/** Lo que se manda sin conexión espera como mucho esto (y como mucho tantos mensajes). */
const QUEUE_MS = 10 * 60_000;
const QUEUE_MAX = 50;
/** Una pregunta sin respuesta en este rato se da por perdida. */
const REQUEST_MS = 20_000;
/** Los archivos van en trozos de este tamaño, y como mucho de este tamaño entero. */
const CHUNK = 256 * 1024;
const FILE_MAX = 2 * 1024 ** 3;

// ── Las cuentas (iguales en el móvil: Link.kt) ────────────────────────────────

const sha256 = (...parts) => crypto.createHash("sha256").update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();
const hmac = (key, ...parts) => crypto.createHmac("sha256", key).update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();

/** El código de 6 cifras que enseñan los dos al enlazarse. */
function pairCode(secret) {
  const n = sha256("mito-code", secret).readUInt32BE(0) % 1_000_000;
  return String(n).padStart(6, "0");
}

/** La llave del enlace, que guardan los dos. */
const linkKey = (secret) => sha256("mito-link-key", secret);

/** La llave de una conexión de la versión 1: de la del enlace y lo que pone cada uno al azar. */
const sessionKey = (key, phoneNonce, pcNonce) => hmac(key, "mito-session", phoneNonce, pcNonce);

/**
 * Las llaves de una conexión de la versión 2: de la del enlace, lo que pone cada uno al azar y el secreto de las
 * claves de usar y tirar. Una para lo que manda el móvil (`up`) y otra para lo que manda el PC (`down`): así una línea
 * de un lado no vale devuelta al otro.
 */
function sessionKeys(key, phoneNonce, pcNonce, shared) {
  const base = hmac(key, "mito-session-2", phoneNonce, pcNonce, shared);
  return { up: hmac(base, "mito-up"), down: hmac(base, "mito-down") };
}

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

/**
 * El nombre de un archivo que llega del otro lado, para guardarlo sin que salga de su carpeta ni choque con Windows:
 * sin carpetas, sin caracteres que no valen, sin puntos delante ni detrás, sin los nombres reservados (CON, NUL…).
 */
function safeName(name) {
  let n = String(name ?? "")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f<>:"|?*\u007f]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(-120);
  if (!n) n = "archivo";
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = `_${n}`;
  return n;
}

/** Un nombre libre en la carpeta: «foto.jpg», «foto (2).jpg»… */
function freeName(dir, name) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 1000; i++) {
    const p = path.join(dir, i === 1 ? name : `${stem} (${i})${ext}`);
    if (!fs.existsSync(p)) return p;
  }
  return path.join(dir, `${stem} ${Date.now()}${ext}`);
}

// ── El servidor ───────────────────────────────────────────────────────────────

/**
 * El enlace del PC.
 *
 * - `devices()` / `saveDevices(list)` leen y guardan los móviles enlazados ([{id, name, key, v}] con la llave en base64;
 *   `v: 2` si ya habló la versión 2, y entonces nunca acepta la 1, para que nadie le obligue a bajar).
 * - `onMessage(msg, device)` recibe lo que manda el móvil. Si es una pregunta (lleva `rid`), lo que devuelva (o la
 *   promesa) es la respuesta: `{error}` si no se pudo, o lo que sea (sin nada, `{ok: true}`).
 * - `onPair({name, code})` pregunta si enlazar (devuelve una promesa con true o false); `onChange()` avisa de que se ha
 *   conectado, desconectado o enlazado.
 * - `caps`: lo que sabe hacer el PC (se lo dice al móvil al conectarse).
 * - `files`: dónde y cómo recibe archivos: `{dir(), onStart({fid, name, size}), onProgress({fid, got, size}),
 *   onDone({fid, name, path}), onFail({fid, name, error})}`. Sin `files`, no los acepta.
 */
function createLink({
  id,
  name,
  devices,
  saveDevices,
  onMessage,
  onPair,
  onChange,
  caps = [],
  files = null,
  log = () => {},
  port = PORT,
  discovery = DISCOVERY,
  pingMs = PING_MS,
  relistenMs = RELISTEN_MS,
}) {
  let server = null;
  let udp = null;
  let retryTimer = null;
  let pingTimer = null;
  let pairingUntil = 0;
  /** La conexión con el móvil: {socket, write(msg), device, caps}. Solo una (si llega otra del mismo, sustituye a la de antes). */
  let conn = null;
  /**
   * Un móvil enlazado que llega con otra llave (se volvió a enlazar con otro PC, o se perdió aquí): {id, at}. Se dice
   * en Ajustes y al móvil, para que se vuelva a enlazar; antes los dos se quedaban en «sin conexión» sin saber por qué.
   */
  let mismatch = null;
  /** Lo mandado sin conexión: [{msg, at}]. */
  let queue = [];
  /** Las preguntas sin contestar: rid → {resolve, timer}. */
  const pending = new Map();
  let nextRid = 1;
  /** Los archivos que están llegando: fid → {name, size, got, part, fd, hash}. */
  const incoming = new Map();
  /** Los archivos que se están mandando y se pueden cancelar: fid → {cancelled}. */
  const outgoing = new Map();

  const listening = () => Boolean(server);
  const pairing = () => Date.now() < pairingUntil;

  function start() {
    clearTimeout(retryTimer);
    if (server) return;
    const srv = net.createServer(accept);
    server = srv;
    srv.on("error", (e) => {
      if (server !== srv) return;
      log(`enlace: no puedo escuchar en ${port} (${e.code ?? e.message}); lo vuelvo a probar`);
      stop();
      retryTimer = setTimeout(start, relistenMs);
    });
    srv.on("listening", () => log(`enlace: escucho en ${port}`));
    srv.listen(port, "0.0.0.0");
    listenUdp();
    pingTimer = setInterval(() => conn?.write({ t: "ping" }), pingMs);
  }

  /** El que contesta a «MITO?». Si falla, otro al rato: sin él, el móvil no encuentra el PC cuando cambia de dirección. */
  function listenUdp() {
    const u = dgram.createSocket({ type: "udp4", reuseAddr: true });
    udp = u;
    u.on("message", (msg, from) => {
      if (String(msg).trim() !== "MITO?") return;
      // Solo contesta si tiene a quién (un móvil enlazado) o le han dicho que enlace uno.
      if (!devices().length && !pairing()) return;
      // Que no se pueda contestar a uno (se ha ido de la red) no es un fallo del que escucha.
      u.send(JSON.stringify({ mito: VERSION, id, name, port }), from.port, from.address, () => {});
    });
    u.on("error", (e) => {
      log(`enlace: el UDP falla (${e.code ?? e.message})`);
      if (udp !== u) return;
      udp = null;
      try {
        u.close();
      } catch {}
      setTimeout(() => server && !udp && listenUdp(), relistenMs);
    });
    u.bind(discovery);
  }

  function stop() {
    clearTimeout(retryTimer);
    clearInterval(pingTimer);
    conn?.socket.destroy();
    server?.close();
    server = null;
    const u = udp;
    udp = null;
    try {
      u?.close();
    } catch {}
  }

  /** El PC vuelve de estar suspendido: la conexión de antes ya no vale (aunque lo parezca) y se escucha de nuevo. */
  function restart() {
    if (!server) return;
    stop();
    start();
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

  /**
   * Manda algo al móvil. Sin conexión, false; con `{queue: true}`, se queda esperando (un rato) y sale al conectarse.
   * Con `{replace: true}` además, solo vale lo último de su tipo (lo copiado: el móvil solo quiere lo más nuevo).
   */
  function send(msg, { queue: keep = false, replace = false } = {}) {
    if (conn) {
      conn.write(msg);
      return true;
    }
    if (keep) {
      if (replace) queue = queue.filter((q) => q.msg.t !== msg.t);
      queue.push({ msg, at: Date.now() });
      if (queue.length > QUEUE_MAX) queue.shift();
    }
    return false;
  }

  /** Una pregunta al móvil: la promesa da su respuesta, o `{error}` si no contesta o no está. */
  function request(msg, ms = REQUEST_MS) {
    if (!conn) return Promise.resolve({ error: "El móvil no está conectado." });
    const rid = nextRid++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(rid);
        resolve({ error: "El móvil no contesta." });
      }, ms);
      pending.set(rid, { resolve, timer });
      conn.write({ ...msg, rid });
    });
  }

  function dropPending() {
    for (const [rid, p] of pending) {
      clearTimeout(p.timer);
      p.resolve({ error: "El móvil se ha desconectado." });
      pending.delete(rid);
    }
    for (const fid of [...incoming.keys()]) failIncoming(fid, "Se ha cortado la conexión.");
    for (const o of outgoing.values()) o.cancelled = true;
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
        dropPending();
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

  /** Hablar: las llaves de esta conexión y, si el móvil demuestra tenerlas, ya está. */
  function session(hello, socket, plain, lines) {
    const device = devices().find((d) => d.id === hello.id);
    if (!device) {
      plain({ t: "error", error: "unknown", id });
      return socket.end();
    }
    // Está enlazado, pero ahora no se puede abrir su llave (el llavero aún cerrado al arrancar): que vuelva luego.
    if (!device.key) {
      log(`enlace: no puedo abrir la llave de ${device.name ?? "el móvil"} ahora`);
      plain({ t: "error", error: "locked", id });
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
    const linkK = Buffer.from(device.key, "base64");
    const v2 = Number(hello.v) >= 2 && typeof hello.eph === "string";
    // Un móvil que ya habló la versión 2 no vuelve a la 1: si llega así, es que alguien ha tocado el saludo.
    if (!v2 && device.v >= 2) {
      log(`enlace: ${device.name} llega con la versión 1 y ya hablaba la 2: corto`);
      plain({ t: "error", error: "old" });
      return socket.end();
    }
    let rx, tx;
    if (v2) {
      const ecdh = crypto.createECDH("prime256v1");
      ecdh.generateKeys();
      let shared;
      try {
        shared = ecdh.computeSecret(Buffer.from(hello.eph, "base64"));
      } catch {
        return socket.destroy();
      }
      const k = sessionKeys(linkK, phoneNonce, pcNonce, shared);
      rx = k.up;
      tx = k.down;
      plain({ t: "hello", v: VERSION, id, name, nonce: pcNonce.toString("base64"), eph: ecdh.getPublicKey().toString("base64") });
    } else {
      rx = tx = sessionKey(linkK, phoneNonce, pcNonce);
      plain({ t: "hello", v: 1, id, name, nonce: pcNonce.toString("base64") });
    }
    let rxSeq = 0;
    let txSeq = 0;
    const write = (msg) => {
      if (socket.destroyed) return;
      socket.write(`${seal(tx, v2 ? { ...msg, seq: ++txSeq } : msg)}\n`);
    };
    let authed = false;
    lines((line) => {
      const msg = unseal(rx, line);
      // Por qué se corta, en el registro (sin nada secreto): si no, el móvil solo ve que el PC cuelga.
      const cut = (why) => (log(`enlace: corto con ${device.name ?? "el móvil"}: ${why}`), socket.destroy());
      if (!msg && !authed) {
        // Su primera línea no se abre con la llave de este móvil: tiene otra. Se le dice (sin nada secreto: solo que
        // no coincide) para que lo cuente, y aquí sale en Ajustes. Nada más: ni se olvida ni se cambia la llave.
        if (mismatch?.id !== device.id) log(`enlace: ${device.name ?? "el móvil"} llega con otra llave: hay que volver a enlazar`);
        mismatch = { id: device.id, at: Date.now() };
        plain({ t: "error", error: "key", id });
        onChange();
        return socket.end();
      }
      if (!msg) return cut("una línea que no se abre");
      if (v2) {
        // Cada línea con su número, uno más que la anterior: ni repetidas ni cambiadas de sitio.
        if (msg.seq !== rxSeq + 1) return cut(`número ${msg.seq} y esperaba ${rxSeq + 1}`);
        rxSeq++;
        delete msg.seq;
      }
      if (!authed) {
        if (msg.t !== "auth") return cut(`empieza con «${String(msg.t).slice(0, 20)}» en vez de auth`);
        authed = true;
        if (mismatch?.id === device.id) mismatch = null;
        if (conn) conn.socket.destroy();
        conn = { socket, write, device, caps: Array.isArray(msg.caps) ? msg.caps.filter((c) => typeof c === "string").slice(0, 50) : [] };
        if (v2 && device.v !== 2) saveDevices(devices().map((d) => (d.id === device.id ? { ...d, v: 2 } : d)));
        write({ t: "auth", caps });
        log(`enlace: conectado con ${device.name} (versión ${v2 ? 2 : 1})`);
        // Lo que esperaba a que se conectara.
        const waiting = queue.filter((q) => Date.now() - q.at < QUEUE_MS);
        queue = [];
        for (const q of waiting) write(q.msg);
        onChange();
        return;
      }
      receive(msg, device, write);
    });
  }

  /** Lo que llega, ya autenticado. */
  function receive(msg, device, write) {
    if (msg.t === "ping") return write({ t: "pong" });
    if (msg.t === "pong") return;
    if (msg.t === "res") {
      const p = pending.get(msg.rid);
      if (!p) return;
      pending.delete(msg.rid);
      clearTimeout(p.timer);
      const { t, rid, ...rest } = msg;
      return p.resolve(rest);
    }
    const answer = (r) => {
      if (msg.rid === undefined) return;
      const body = r && typeof r === "object" ? r : { ok: true };
      write({ ...body, t: "res", rid: msg.rid });
    };
    if (["file", "chunk", "file-end"].includes(msg.t)) return answer(fileIn(msg));
    if (msg.t === "file-cancel") {
      if (incoming.has(msg.fid)) failIncoming(msg.fid, "Lo ha cancelado el móvil.");
      const o = outgoing.get(msg.fid);
      if (o) o.cancelled = true;
      return answer({ ok: true });
    }
    let r;
    try {
      r = onMessage(msg, device);
    } catch (e) {
      r = { error: e.message };
    }
    if (r && typeof r.then === "function") r.then(answer, (e) => answer({ error: e.message }));
    else answer(r);
  }

  // ── Archivos que llegan del móvil ──

  function fileIn(msg) {
    if (msg.t === "file") {
      if (!files) return { error: "El PC no acepta archivos." };
      const size = Number(msg.size);
      if (typeof msg.fid !== "string" || !/^[a-f0-9]{8,32}$/.test(msg.fid) || incoming.has(msg.fid)) return { error: "Eso no vale." };
      if (!Number.isSafeInteger(size) || size < 0 || size > FILE_MAX) return { error: "Es demasiado grande (como mucho 2 GB)." };
      const fname = safeName(msg.name);
      let dir;
      try {
        dir = files.dir();
        fs.mkdirSync(dir, { recursive: true });
      } catch {
        return { error: "No hay dónde guardarlo." };
      }
      const part = path.join(dir, `.${msg.fid}.mito-parte`);
      let fd;
      try {
        fd = fs.openSync(part, "w");
      } catch {
        return { error: "No se puede guardar." };
      }
      incoming.set(msg.fid, { name: fname, size, got: 0, part, dir, fd, hash: crypto.createHash("sha256"), last: 0 });
      files.onStart?.({ fid: msg.fid, name: fname, size });
      return { ok: true };
    }
    const f = incoming.get(msg.fid);
    if (!f) return { error: "Ese archivo no está llegando." };
    if (msg.t === "chunk") {
      const data = Buffer.from(String(msg.data ?? ""), "base64");
      if (f.got + data.length > f.size) {
        failIncoming(msg.fid, "Ha llegado más de lo que decía.");
        return { error: "Sobra." };
      }
      try {
        fs.writeSync(f.fd, data);
      } catch {
        failIncoming(msg.fid, "No se puede guardar (¿disco lleno?).");
        return { error: "No se puede guardar." };
      }
      f.hash.update(data);
      f.got += data.length;
      if (Date.now() - f.last > 250 || f.got === f.size) {
        f.last = Date.now();
        files.onProgress?.({ fid: msg.fid, name: f.name, got: f.got, size: f.size });
      }
      return { ok: true };
    }
    // file-end: entero y sin tocar, o nada.
    incoming.delete(msg.fid);
    try {
      fs.closeSync(f.fd);
    } catch {}
    if (f.got !== f.size || f.hash.digest("hex") !== String(msg.sha256 ?? "")) {
      fs.rmSync(f.part, { force: true });
      files.onFail?.({ fid: msg.fid, name: f.name, error: "Ha llegado mal." });
      return { error: "Ha llegado mal." };
    }
    const to = freeName(f.dir, f.name);
    try {
      fs.renameSync(f.part, to);
    } catch {
      fs.rmSync(f.part, { force: true });
      files.onFail?.({ fid: msg.fid, name: f.name, error: "No se puede guardar." });
      return { error: "No se puede guardar." };
    }
    files.onDone?.({ fid: msg.fid, name: path.basename(to), path: to, size: f.size });
    return { ok: true };
  }

  function failIncoming(fid, error) {
    const f = incoming.get(fid);
    if (!f) return;
    incoming.delete(fid);
    try {
      fs.closeSync(f.fd);
    } catch {}
    fs.rmSync(f.part, { force: true });
    files?.onFail?.({ fid, name: f.name, error });
  }

  // ── Archivos al móvil ──

  /**
   * Manda un archivo del PC al móvil, a trozos: cada trozo espera a que el móvil diga que lo tiene (así no se llena
   * nada y se puede cancelar a medias). `onProgress({fid, got, size})`. Devuelve `{ok}` o `{error}`.
   */
  async function sendFile(file, { onProgress, onStart } = {}) {
    if (!conn) return { error: "El móvil no está conectado." };
    if (!conn.caps.includes("files")) return { error: "La app del móvil no sabe recibir archivos: actualícela." };
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      return { error: "No encuentro ese archivo." };
    }
    if (!st.isFile()) return { error: "Eso no es un archivo." };
    if (st.size > FILE_MAX) return { error: "Es demasiado grande (como mucho 2 GB)." };
    const fid = crypto.randomBytes(8).toString("hex");
    const fname = path.basename(file);
    const state = { cancelled: false };
    outgoing.set(fid, state);
    onStart?.({ fid, name: fname, size: st.size });
    const fail = (error) => {
      outgoing.delete(fid);
      return { error, fid };
    };
    let r = await request({ t: "file", fid, name: fname, size: st.size, mime: mimeOf(fname) });
    if (r.error) return fail(r.error);
    const hash = crypto.createHash("sha256");
    let fd;
    try {
      fd = fs.openSync(file, "r");
    } catch {
      send({ t: "file-cancel", fid });
      return fail("No se puede leer.");
    }
    try {
      const buf = Buffer.alloc(CHUNK);
      let got = 0;
      let last = 0;
      while (got < st.size) {
        if (state.cancelled) {
          send({ t: "file-cancel", fid });
          return fail("Cancelado.");
        }
        const n = fs.readSync(fd, buf, 0, CHUNK, got);
        if (n <= 0) break;
        const data = buf.subarray(0, n);
        hash.update(data);
        r = await request({ t: "chunk", fid, data: data.toString("base64") }, 60_000);
        if (r.error) return fail(r.error);
        got += n;
        if (Date.now() - last > 250 || got === st.size) {
          last = Date.now();
          onProgress?.({ fid, name: fname, got, size: st.size });
        }
      }
      r = await request({ t: "file-end", fid, sha256: hash.digest("hex") }, 60_000);
      if (r.error) return fail(r.error);
    } finally {
      fs.closeSync(fd);
    }
    outgoing.delete(fid);
    return { ok: true, fid, name: fname };
  }

  /** Cancela un archivo a medias, vaya hacia donde vaya. */
  function cancelFile(fid) {
    const o = outgoing.get(fid);
    if (o) o.cancelled = true;
    if (incoming.has(fid)) {
      failIncoming(fid, "Cancelado.");
      send({ t: "file-cancel", fid });
    }
  }

  return {
    start,
    stop,
    restart,
    allowPairing,
    stopPairing,
    send,
    request,
    sendFile,
    cancelFile,
    forget,
    listening,
    pairing,
    connected: () => (conn ? conn.device : null),
    /** Si el móvil enlazado ha llegado hace poco con otra llave (hay que volver a enlazar). */
    mismatch: () => (mismatch && !conn && Date.now() - mismatch.at < 10 * 60_000 ? mismatch.id : null),
    has: (cap) => Boolean(conn?.caps.includes(cap)),
  };
}

const MIMES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", heic: "image/heic", mp4: "video/mp4", mov: "video/quicktime", mp3: "audio/mpeg", pdf: "application/pdf", txt: "text/plain", zip: "application/zip", apk: "application/vnd.android.package-archive" };
const mimeOf = (name) => MIMES[path.extname(name).slice(1).toLowerCase()] ?? "application/octet-stream";

module.exports = { createLink, pairCode, linkKey, sessionKey, sessionKeys, seal, unseal, safeName, PORT, DISCOVERY, CHUNK };
