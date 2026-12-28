const { test } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const dgram = require("node:dgram");
const crypto = require("node:crypto");
const link = require("../lib/link.js");

const PORT = 47920 + Math.floor(Math.random() * 50);
const DISC = PORT + 100;

/** Un «móvil» de prueba: una conexión que lee líneas. */
function phone(port = PORT) {
  const s = net.connect(port, "127.0.0.1");
  let buf = "";
  const waiting = [];
  const got = [];
  s.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (waiting.length) waiting.shift()(l);
      else got.push(l);
    }
  });
  const closed = new Promise((r) => s.on("close", r));
  return {
    s,
    closed,
    line: () => (got.length ? Promise.resolve(got.shift()) : new Promise((r) => waiting.push(r))),
    write: (x) => s.write(`${typeof x === "string" ? x : JSON.stringify(x)}\n`),
  };
}

test("las cuentas: el código sale igual a los dos lados y lo cifrado solo lo abre quien tiene la llave", () => {
  const a = crypto.createECDH("prime256v1");
  const b = crypto.createECDH("prime256v1");
  a.generateKeys();
  b.generateKeys();
  const sa = a.computeSecret(b.getPublicKey());
  const sb = b.computeSecret(a.getPublicKey());
  assert.match(link.pairCode(sa), /^\d{6}$/);
  assert.equal(link.pairCode(sa), link.pairCode(sb));
  const k = link.sessionKey(link.linkKey(sa), crypto.randomBytes(16), crypto.randomBytes(16));
  const line = link.seal(k, { t: "clip", text: "hola ñ 🐣" });
  assert.deepEqual(link.unseal(k, line), { t: "clip", text: "hola ñ 🐣" });
  assert.equal(link.unseal(crypto.randomBytes(32), line), null);
  assert.equal(link.unseal(k, `${line.slice(0, -4)}AAAA`), null);
});

test("enlazarse, conectarse y hablar; y sin enlazar o con otra llave, nada", async () => {
  let saved = [];
  const msgs = [];
  let asked = null;
  const pc = link.createLink({
    id: "pc-1",
    name: "PC de prueba",
    port: PORT,
    discovery: DISC,
    devices: () => saved,
    saveDevices: (l) => (saved = l),
    onMessage: (m) => msgs.push(m),
    onPair: (p) => ((asked = p), Promise.resolve(true)),
    onChange: () => {},
  });

  // Sin estar esperando, no deja enlazarse.
  pc.start();
  await new Promise((r) => setTimeout(r, 50));
  let p = phone();
  p.write({ t: "pair", id: "movil-1", name: "Pixel", pub: "x", nonce: "x" });
  assert.equal(JSON.parse(await p.line()).t, "error");
  await p.closed;

  // Esperando: se encuentran por UDP…
  pc.allowPairing(10_000);
  const udp = dgram.createSocket("udp4");
  const reply = new Promise((r) => udp.on("message", (m) => r(JSON.parse(String(m)))));
  udp.send("MITO?", DISC, "127.0.0.1");
  const found = await reply;
  udp.close();
  assert.equal(found.id, "pc-1");
  assert.equal(found.port, PORT);

  // … se enlazan (el código del PC es el mismo que el del móvil) y los dos tienen la misma llave.
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  p = phone();
  p.write({ t: "pair", v: 1, id: "movil-1", name: "Pixel", pub: ecdh.getPublicKey("base64"), nonce: crypto.randomBytes(16).toString("base64") });
  const r = JSON.parse(await p.line());
  const secret = ecdh.computeSecret(Buffer.from(r.pub, "base64"));
  const paired = link.unseal(link.linkKey(secret), await p.line());
  assert.equal(paired.t, "paired");
  assert.equal(asked.code, link.pairCode(secret));
  assert.equal(asked.name, "Pixel");
  assert.equal(saved.length, 1);
  assert.equal(pc.pairing(), false);
  await p.closed;

  // Conectarse con la llave: auth y luego lo que manda llega; lo que manda el PC, también.
  const lk = link.linkKey(secret);
  const nm = crypto.randomBytes(16);
  p = phone();
  p.write({ t: "hello", v: 1, id: "movil-1", name: "Pixel", nonce: nm.toString("base64") });
  const h = JSON.parse(await p.line());
  const sk = link.sessionKey(lk, nm, Buffer.from(h.nonce, "base64"));
  p.write(link.seal(sk, { t: "auth" }));
  assert.equal(link.unseal(sk, await p.line()).t, "auth");
  assert.equal(pc.connected().name, "Pixel");
  p.write(link.seal(sk, { t: "notif", n: { key: "k1", app: "WhatsApp", title: "Ana", text: "¿Vienes?" } }));
  p.write(link.seal(sk, { t: "ping" }));
  assert.equal(link.unseal(sk, await p.line()).t, "pong");
  assert.equal(msgs[0].n.text, "¿Vienes?");
  assert.ok(pc.send({ t: "clip", text: "copiado en el PC" }));
  assert.equal(link.unseal(sk, await p.line()).text, "copiado en el PC");

  // Alguien con otra llave: le corta sin decir nada.
  const q = phone();
  q.write({ t: "hello", v: 1, id: "movil-1", name: "Pixel", nonce: crypto.randomBytes(16).toString("base64") });
  await q.line();
  q.write(link.seal(crypto.randomBytes(32), { t: "auth" }));
  await q.closed;
  assert.equal(pc.connected().name, "Pixel");

  // Uno que no está enlazado: «unknown» (y el móvil se olvida del PC).
  const u = phone();
  u.write({ t: "hello", v: 1, id: "otro", name: "X", nonce: crypto.randomBytes(16).toString("base64") });
  assert.equal(JSON.parse(await u.line()).error, "unknown");

  // Olvidarlo: se corta la conexión y deja de escuchar.
  pc.forget("movil-1");
  await p.closed;
  assert.equal(saved.length, 0);
  assert.equal(pc.listening(), false);
});

test("safeName: sin carpetas, sin caracteres raros y sin nombres reservados", () => {
  assert.equal(link.safeName("..\\..\\Windows\\system32\\x.dll"), "x.dll");
  assert.equal(link.safeName("../../etc/passwd"), "passwd");
  assert.equal(link.safeName('a<b>c:"d|e?f*.txt'), "a_b_c__d_e_f_.txt");
  assert.equal(link.safeName("CON.txt"), "_CON.txt");
  assert.equal(link.safeName("..."), "archivo");
  assert.equal(link.safeName(".bashrc"), "bashrc");
});

/** Un móvil de la versión 2, ya conectado: manda y lee con sus llaves y sus números. */
async function phone2(lk, { port = PORT, id = "movil-1", caps = ["files"] } = {}) {
  const p = phone(port);
  const nm = crypto.randomBytes(16);
  const eph = crypto.createECDH("prime256v1");
  eph.generateKeys();
  p.write({ t: "hello", v: 2, id, name: "Pixel", nonce: nm.toString("base64"), eph: eph.getPublicKey("base64") });
  const h = JSON.parse(await p.line());
  assert.equal(h.v, 2);
  const k = link.sessionKeys(lk, nm, Buffer.from(h.nonce, "base64"), eph.computeSecret(Buffer.from(h.eph, "base64")));
  let tx = 0;
  let rx = 0;
  const me = {
    ...p,
    k,
    sealed: [],
    send(m) {
      const line = link.seal(k.up, { ...m, seq: ++tx });
      me.sealed.push(line);
      p.write(line);
    },
    async recv() {
      const m = link.unseal(k.down, await p.line());
      assert.ok(m, "se abre con la llave de bajada");
      assert.equal(m.seq, ++rx);
      delete m.seq;
      return m;
    },
  };
  me.send({ t: "auth", caps });
  const a = await me.recv();
  assert.equal(a.t, "auth");
  me.pcCaps = a.caps;
  return me;
}


function pc2(port, saved, extra = {}) {
  const msgs = [];
  const pc = link.createLink({
    id: "pc-1",
    name: "PC",
    port,
    discovery: port + 100,
    caps: ["files", "presence"],
    devices: () => saved.list,
    saveDevices: (l) => (saved.list = l),
    onMessage: (m) => {
      msgs.push(m);
      if (m.t === "sum") return { ok: true, total: m.a + m.b };
      if (m.t === "slow") return new Promise((r) => setTimeout(() => r({ ok: true, slow: 1 }), 20));
      if (m.t === "bad") throw new Error("mal");
    },
    onPair: () => Promise.resolve(false),
    onChange: () => {},
    ...extra,
  });
  return { pc, msgs };
}

test("versión 2: llaves por sentido, números de línea, preguntas, cola y sin volver a la 1", async () => {
  const port = PORT + 1;
  const lk = crypto.randomBytes(32);
  const saved = { list: [{ id: "movil-1", name: "Pixel", key: lk.toString("base64") }] };
  const { pc, msgs } = pc2(port, saved);
  pc.start();
  await new Promise((r) => setTimeout(r, 50));

  // Lo que se manda sin conexión espera (si se pide) y sale al conectarse; lo demás se pierde.
  assert.equal(pc.send({ t: "clip", text: "en cola" }, { queue: true }), false);
  assert.equal(pc.send({ t: "clip", text: "esto se pierde" }), false);
  // Con replace, solo lo último de su tipo: de lo copiado, solo sale lo más nuevo (y lo demás de la cola, igual).
  pc.send({ t: "dismiss", key: "k1" }, { queue: true });
  pc.send({ t: "clip", text: "viejo" }, { queue: true, replace: true });
  pc.send({ t: "clip", text: "nuevo" }, { queue: true, replace: true });

  const p = await phone2(lk, { port });
  assert.deepEqual(p.pcCaps, ["files", "presence"]);
  assert.ok(pc.has("files"));
  assert.equal(saved.list[0].v, 2, "apunta que ya habla la 2");
  assert.deepEqual(await p.recv(), { t: "dismiss", key: "k1" });
  assert.equal((await p.recv()).text, "nuevo");

  // Una línea con la llave del otro sentido no vale.
  // (Se comprueba aparte, con otra conexión, porque corta.)

  // Preguntas del móvil: la respuesta lleva su rid.
  p.send({ t: "sum", a: 2, b: 3, rid: 7 });
  assert.deepEqual(await p.recv(), { t: "res", rid: 7, ok: true, total: 5 });
  p.send({ t: "slow", rid: 8 });
  assert.deepEqual(await p.recv(), { t: "res", rid: 8, ok: true, slow: 1 });
  p.send({ t: "bad", rid: 9 });
  assert.deepEqual(await p.recv(), { t: "res", rid: 9, error: "mal" });
  p.send({ t: "nada", rid: 10 });
  assert.deepEqual(await p.recv(), { t: "res", rid: 10, ok: true });

  // Preguntas del PC: el móvil contesta con el mismo rid.
  const asked = pc.request({ t: "ring" });
  const q = await p.recv();
  assert.equal(q.t, "ring");
  p.send({ t: "res", rid: q.rid, ok: true, rang: true });
  assert.deepEqual(await asked, { ok: true, rang: true });

  // Una línea repetida (la misma, con su número viejo): corta.
  p.write(p.sealed[1]);
  await p.closed;
  assert.equal(pc.connected(), null);
  const lost = await pc.request({ t: "ring" });
  assert.ok(lost.error);
  assert.ok(msgs.length >= 4);

  // Con la llave de bajada (la del PC) devuelta al PC: no se abre, corta.
  const p2 = await phone2(lk, { port });
  p2.write(link.seal(p2.k.down, { t: "clip", text: "x", seq: 2 }));
  await p2.closed;

  // Ya habló la 2: un saludo de la 1 (sin clave de usar y tirar) no vale.
  const old = phone(port);
  old.write({ t: "hello", v: 1, id: "movil-1", name: "Pixel", nonce: crypto.randomBytes(16).toString("base64") });
  assert.equal(JSON.parse(await old.line()).error, "old");
  pc.stop();
});

test("archivos: del móvil al PC enteros, mal o cancelados; y del PC al móvil", async () => {
  const os = require("node:os");
  const fs = require("node:fs");
  const path = require("node:path");
  const port = PORT + 2;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mito-enlace-"));
  const lk = crypto.randomBytes(32);
  const saved = { list: [{ id: "movil-1", name: "Pixel", key: lk.toString("base64") }] };
  const events = [];
  const { pc } = pc2(port, saved, {
    files: {
      dir: () => dir,
      onStart: (f) => events.push(["start", f.name]),
      onProgress: (f) => events.push(["progress", f.got]),
      onDone: (f) => events.push(["done", f.name, f.path]),
      onFail: (f) => events.push(["fail", f.name, f.error]),
    },
  });
  pc.start();
  await new Promise((r) => setTimeout(r, 50));
  const p = await phone2(lk, { port });
  let rid = 100;
  const ask = async (m) => {
    p.send({ ...m, rid: ++rid });
    const r = await p.recv();
    assert.equal(r.rid, rid);
    return r;
  };

  // Entero: llega con su nombre limpio, sin pisar otro.
  fs.writeFileSync(path.join(dir, "foto.jpg"), "ya estaba");
  const body = crypto.randomBytes(300_000);
  assert.ok((await ask({ t: "file", fid: "aa11bb22", name: "../foto.jpg", size: body.length })).ok);
  assert.ok((await ask({ t: "chunk", fid: "aa11bb22", data: body.subarray(0, 200_000).toString("base64") })).ok);
  assert.ok((await ask({ t: "chunk", fid: "aa11bb22", data: body.subarray(200_000).toString("base64") })).ok);
  const sha = crypto.createHash("sha256").update(body).digest("hex");
  assert.ok((await ask({ t: "file-end", fid: "aa11bb22", sha256: sha })).ok);
  const done = events.find((e) => e[0] === "done");
  assert.equal(done[1], "foto (2).jpg");
  assert.deepEqual(fs.readFileSync(done[2]), body);
  assert.equal(fs.readFileSync(path.join(dir, "foto.jpg"), "utf8"), "ya estaba");

  // Con el resumen que no es: no se queda nada.
  assert.ok((await ask({ t: "file", fid: "cc33dd44", name: "x.bin", size: 3 })).ok);
  assert.ok((await ask({ t: "chunk", fid: "cc33dd44", data: Buffer.from("abc").toString("base64") })).ok);
  assert.ok((await ask({ t: "file-end", fid: "cc33dd44", sha256: "00" })).error);
  assert.ok(!fs.existsSync(path.join(dir, "x.bin")));

  // Más grande que lo dicho, o demasiado grande: no.
  assert.ok((await ask({ t: "file", fid: "ee55ff66", name: "y", size: 3 * 1024 ** 3 })).error);
  // Cancelado por el móvil a medias: se borra lo que había.
  assert.ok((await ask({ t: "file", fid: "1122aabb", name: "z.bin", size: 10 })).ok);
  assert.ok((await ask({ t: "chunk", fid: "1122aabb", data: Buffer.from("abc").toString("base64") })).ok);
  assert.ok((await ask({ t: "file-cancel", fid: "1122aabb" })).ok);
  assert.ok(events.some((e) => e[0] === "fail" && e[1] === "z.bin"));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["foto (2).jpg", "foto.jpg"]);

  // Del PC al móvil: el móvil contesta cada trozo y al final está entero.
  const src = path.join(dir, "para el móvil.bin");
  const out = crypto.randomBytes(link.CHUNK * 2 + 10);
  fs.writeFileSync(src, out);
  const sending = pc.sendFile(src);
  const got = [];
  for (;;) {
    const m = await p.recv();
    if (m.t === "file") assert.equal(m.name, "para el móvil.bin");
    if (m.t === "chunk") got.push(Buffer.from(m.data, "base64"));
    p.send({ t: "res", rid: m.rid, ok: true });
    if (m.t === "file-end") {
      assert.equal(m.sha256, crypto.createHash("sha256").update(Buffer.concat(got)).digest("hex"));
      break;
    }
  }
  assert.ok((await sending).ok);
  assert.deepEqual(Buffer.concat(got), out);
  pc.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Un PC de prueba con un móvil ya enlazado, y cómo conectarse a él (versión 1, que basta para esto). */
function linked(port, more = {}) {
  const key = crypto.randomBytes(32);
  let saved = [{ id: "m", name: "Pixel", key: key.toString("base64") }];
  const pc = link.createLink({ id: "pc", name: "PC", port, discovery: port + 100, devices: () => saved, saveDevices: (l) => (saved = l), onMessage: () => {}, onPair: async () => false, onChange: () => {}, ...more });
  const connect = async () => {
    const p = phone(port);
    const nm = crypto.randomBytes(16);
    p.write({ t: "hello", v: 1, id: "m", name: "Pixel", nonce: nm.toString("base64") });
    const h = JSON.parse(await p.line());
    const sk = link.sessionKey(key, nm, Buffer.from(h.nonce, "base64"));
    p.write(link.seal(sk, { t: "auth" }));
    assert.equal(link.unseal(sk, await p.line()).t, "auth");
    return { ...p, sk };
  };
  return { pc, connect };
}
const until = async (ok, ms = 3000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  assert.ok(ok());
};

test("el PC también manda su ping (el móvil dormido no manda el suyo) y el pong no llega a nadie", async () => {
  const msgs = [];
  const { pc, connect } = linked(PORT + 200, { pingMs: 60, onMessage: (m) => msgs.push(m) });
  pc.start();
  await new Promise((r) => setTimeout(r, 50));
  const p = await connect();
  assert.equal(link.unseal(p.sk, await p.line()).t, "ping");
  p.write(link.seal(p.sk, { t: "pong" }));
  assert.equal(link.unseal(p.sk, await p.line()).t, "ping");
  assert.equal(msgs.length, 0);
  pc.stop();
  await p.closed;
});

test("con el puerto ocupado lo vuelve a probar, y al volver de suspensión corta lo de antes y escucha de nuevo", async () => {
  const port = PORT + 400;
  const other = net.createServer();
  await new Promise((r) => other.listen(port, "0.0.0.0", r));
  const { pc, connect } = linked(port, { relistenMs: 80 });
  pc.start();
  await until(() => !pc.listening());
  await new Promise((r) => other.close(r));
  await until(() => pc.listening());
  await new Promise((r) => setTimeout(r, 80));
  const p = await connect();
  pc.restart();
  await p.closed;
  await until(() => !pc.connected());
  await new Promise((r) => setTimeout(r, 50));
  await connect();
  assert.equal(pc.connected().name, "Pixel");
  pc.stop();
});
