const { test } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const dgram = require("node:dgram");
const crypto = require("node:crypto");
const link = require("../lib/link.js");

const PORT = 47920 + Math.floor(Math.random() * 50);
const DISC = PORT + 100;

/** Un «móvil» de prueba: una conexión que lee líneas. */
function phone() {
  const s = net.connect(PORT, "127.0.0.1");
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
