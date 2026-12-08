const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const callrec = require("../lib/callrec");

test("la cabecera del WAV: 16 kHz, mono, 16 bits, con el tamaño de los datos", () => {
  const h = callrec.wavHeader(32000);
  assert.equal(h.length, 44);
  assert.equal(h.toString("ascii", 0, 4), "RIFF");
  assert.equal(h.readUInt32LE(24), 16000);
  assert.equal(h.readUInt16LE(22), 1);
  assert.equal(h.readUInt32LE(40), 32000);
});

test("se juntan las dos pistas por tiempo, y lo de la misma persona seguido va en un párrafo", () => {
  const me = [{ from: 0, to: 2000, text: " Hola, ¿qué tal?" }, { from: 9000, to: 11000, text: " Perfecto, a las cinco." }];
  const them = [{ from: 2500, to: 5000, text: " Bien. Te llamo por lo del jueves." }, { from: 5500, to: 8000, text: " ¿Quedamos a las cinco?" }];
  const out = callrec.merge(me, them);
  assert.deepEqual(out.map((l) => l.who), ["me", "them", "me"]);
  assert.equal(out[1].text, "Bien. Te llamo por lo del jueves. ¿Quedamos a las cinco?");
});

test("el eco de los altavoces en el micrófono no sale dos veces", () => {
  const them = [{ from: 1000, to: 4000, text: " Mañana te mando el presupuesto revisado." }];
  const me = [{ from: 1300, to: 4200, text: " mañana te mando el presupuesto revisado" }, { from: 5000, to: 6000, text: " Vale, gracias, perfecto." }];
  const out = callrec.merge(me, them);
  assert.equal(out.length, 2);
  assert.equal(out[0].who, "them");
  assert.equal(out[1].who, "me");
});

test("lo que Whisper se inventa en el silencio, fuera", () => {
  const out = callrec.merge([{ from: 0, to: 1000, text: " Gracias por ver el video." }], [{ from: 0, to: 1000, text: " Subtítulos realizados por la comunidad de Amara.org" }]);
  assert.deepEqual(out, []);
});

test("el texto para Anselmo dice quién es quién y cuándo", () => {
  const meta = { title: null, apps: ["discord"], since: "2026-12-07T21:00:00.000Z", ended: "2026-12-07T21:12:00.000Z" };
  const t = callrec.toText(meta, [{ who: "me", from: 65000, to: 66000, text: "Hola" }]);
  assert.match(t, /^Llamada en Discord — /);
  assert.match(t, /\(12 min\)/);
  assert.match(t, /\[1:05\] Yo: Hola/);
});

test("grabar, colgar y transcribir: las dos pistas a Whisper, los WAV fuera y la transcripción guardada", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mito-calls-"));
  const calls = [];
  // Un Whisper de mentira: escribe el JSON que escribiría el de verdad.
  const spawnFn = (exe, args) => {
    const p = new EventEmitter();
    p.stderr = new EventEmitter();
    const base = args[args.indexOf("-of") + 1];
    calls.push(path.basename(args[args.indexOf("-f") + 1]));
    const text = base.endsWith("me") ? " Hola, soy yo." : " Hola, somos ellos.";
    setImmediate(() => {
      fs.writeFileSync(`${base}.json`, JSON.stringify({ transcription: [{ offsets: { from: base.endsWith("me") ? 0 : 3000, to: 2500 }, text }] }));
      p.emit("close", 0);
    });
    return p;
  };
  let changes = 0;
  const store = callrec.createStore({ dir, engine: { exe: "whisper-cli.exe", model: "m.bin", vad: null }, spawnFn, onChange: () => changes++ });
  const r = store.start({ apps: ["teams"] });
  assert.ok(r.ok);
  // 4 s de un tono (no es silencio) en cada pista.
  const pcm = new Int16Array(16000 * 4).map((_, i) => Math.round(Math.sin(i / 8) * 8000));
  store.chunk(pcm.buffer, pcm.buffer);
  await store.stop();
  for (let i = 0; i < 50 && store.get(r.id)?.status !== "done"; i++) await new Promise((ok) => setTimeout(ok, 10));
  const got = store.get(r.id);
  assert.equal(got.status, "done");
  assert.deepEqual(calls, ["me.wav", "them.wav"]);
  assert.deepEqual(got.lines.map((l) => l.who), ["me", "them"]);
  assert.equal(got.seconds, 4);
  assert.ok(!fs.existsSync(path.join(dir, r.id, "me.wav")));
  assert.match(got.text, /Ellos: Hola, somos ellos\./);
  assert.equal(store.list()[0].name, "Llamada en Teams");
  assert.ok(changes > 0);
  assert.ok(store.remove(r.id).ok);
  assert.deepEqual(store.list(), []);
});

test("menos de 3 s no es una llamada; y lo que se quedó grabando al cerrarse Mito se recupera", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mito-calls-"));
  const store = callrec.createStore({ dir, engine: null });
  store.start({});
  store.chunk(new Int16Array(16000).buffer, new Int16Array(16000).buffer);
  assert.ok((await store.stop()).discarded);
  assert.deepEqual(fs.readdirSync(dir), []);

  // Mito se cerró grabando: meta en «recording» y 5 s en el WAV.
  const id = "20261207-210000";
  fs.mkdirSync(path.join(dir, id));
  fs.writeFileSync(path.join(dir, id, "meta.json"), JSON.stringify({ id, since: "2026-12-07T21:00:00.000Z", status: "recording", apps: [] }));
  fs.writeFileSync(path.join(dir, id, "me.wav"), Buffer.concat([callrec.wavHeader(0), Buffer.alloc(16000 * 2 * 5, 1)]));
  const again = callrec.createStore({ dir, engine: null });
  again.recover();
  await new Promise((ok) => setTimeout(ok, 20));
  const m = again.get(id);
  assert.equal(m.seconds, 5);
  assert.equal(m.ended, "2026-12-07T21:00:05.000Z");
  assert.equal(m.status, "error"); // sin Whisper
  assert.equal(fs.readFileSync(path.join(dir, id, "me.wav")).readUInt32LE(40), 16000 * 2 * 5);
});

test("la llamada tal cual va a su MP4 en la carpeta de vídeos, y se borra con la llamada", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mito-calls-"));
  const videoDir = path.join(dir, "videos");
  const store = callrec.createStore({ dir: path.join(dir, "datos"), videoDir, engine: null });
  const r = store.start({ apps: ["Teams.exe"], since: "2026-12-07T21:05:00.000Z" });
  store.chunk(new Int16Array(16000 * 4).fill(500).buffer, new Int16Array(16000 * 4).fill(500).buffer);
  store.video(new Uint8Array([1, 2, 3]).buffer);
  store.video(new Uint8Array([4, 5]).buffer);
  await store.stop();
  const got = store.get(r.id);
  assert.ok(got.video.endsWith(".mp4"));
  assert.match(path.basename(got.video), /Llamada en Teams\.mp4$/);
  assert.deepEqual([...fs.readFileSync(got.video)], [1, 2, 3, 4, 5]);
  assert.equal(got.videoKind, "video");
  store.remove(r.id);
  assert.ok(!fs.existsSync(got.video));
});

test("las voces del otro lado: Persona 1, Persona 2… por orden de aparición, y no se juntan en un párrafo", () => {
  const turns = callrec.parseDiarization("Started\n0.031 -- 4.537 speaker_01\n5.347 -- 8.114 speaker_00\n9.6 -- 12 speaker_01\n");
  assert.deepEqual(turns, [{ from: 31, to: 4537, id: 1 }, { from: 5347, to: 8114, id: 0 }, { from: 9600, to: 12000, id: 1 }]);
  const them = callrec.assignSpeakers(
    [{ from: 0, to: 4500, text: " Hola, soy Marta." }, { from: 5400, to: 8000, text: " Y yo Pedro." }, { from: 9700, to: 11000, text: " Seguimos." }, { from: 30000, to: 31000, text: " Adiós." }],
    turns,
  );
  assert.deepEqual(them.map((s) => s.speaker), [1, 2, 1, 1]);
  const lines = callrec.merge([{ from: 12500, to: 13000, text: " Vale." }], them);
  assert.deepEqual(lines.map((l) => (l.who === "me" ? "yo" : l.speaker)), [1, 2, 1, "yo", 1]);
  const t = callrec.toText({ since: "2026-12-07T21:00:00.000Z", apps: [] }, lines);
  assert.match(t, /Persona 2: Y yo Pedro\./);
  assert.match(t, /Yo: Vale\./);
});

test("recién transcrita, avisa (para mandársela a Anselmo); y se puede apuntar que ya la tiene", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mito-calls-"));
  const spawnFn = (exe, args) => {
    const p = new EventEmitter();
    p.stderr = new EventEmitter();
    const base = args[args.indexOf("-of") + 1];
    setImmediate(() => {
      fs.writeFileSync(`${base}.json`, JSON.stringify({ transcription: [{ offsets: { from: 0, to: 2000 }, text: " Hola." }] }));
      p.emit("close", 0);
    });
    return p;
  };
  const done = [];
  const store = callrec.createStore({ dir, engine: { exe: "w.exe", model: "m.bin" }, spawnFn, onDone: (id) => done.push(id) });
  const r = store.start({});
  const pcm = new Int16Array(16000 * 4).map((_, i) => Math.round(Math.sin(i / 8) * 8000));
  store.chunk(pcm.buffer, pcm.buffer);
  await store.stop();
  for (let i = 0; i < 50 && !done.length; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(done, [r.id]);
  store.mark(r.id, { sentAt: "2026-12-08T00:00:00.000Z" });
  assert.equal(store.get(r.id).sentAt, "2026-12-08T00:00:00.000Z");
});

test("con nombres: la transcripción dice quién es cada uno, y lo raro de los nombres se limpia", () => {
  assert.deepEqual(callrec.cleanNames({ 1: "  Marta\n", 2: "", x: "Nadie", 3: "P".repeat(80) }), { 1: "Marta", 3: "P".repeat(60) });
  const lines = [
    { who: "them", speaker: 1, from: 0, to: 1000, text: "Hola, soy Marta." },
    { who: "them", speaker: 2, from: 2000, to: 3000, text: "Y yo, Pedro." },
    { who: "me", from: 4000, to: 5000, text: "Encantado." },
  ];
  const t = callrec.toText({ since: "2026-12-07T21:00:00.000Z", apps: [], names: { 1: "Marta" } }, lines);
  assert.match(t, /\[0:00\] Marta: Hola, soy Marta\./);
  assert.match(t, /\[0:02\] Persona 2: Y yo, Pedro\./);
  assert.match(t, /«Marta» \(la persona 1, nombre puesto por él\), «Persona 2»/);
});

test("a Anselmo: solo el texto, en segundos y con el nombre de cada voz", () => {
  const c = {
    id: "20261207-232019",
    since: "2026-12-07T22:20:19.000Z",
    seconds: 56,
    apps: ["Teams.exe"],
    names: { 1: "Marta", x: "nada" },
    video: "C:/Videos/no-va.mp4",
    lines: [
      { who: "me", from: 0, to: 1500, text: "Hola." },
      { who: "them", speaker: 1, from: 2400, to: 4000, text: "Hola, soy Marta." },
      { who: "them", speaker: 2, from: 65_600, to: 70_000, text: "Y yo, Pedro." },
    ],
  };
  const p = callrec.forAnselmo(c);
  assert.deepEqual(p, {
    id: "20261207-232019",
    titulo: callrec.callName(c),
    inicio: "2026-12-07T22:20:19.000Z",
    segundos: 56,
    lineas: [
      { t: 0, quien: "Yo", texto: "Hola." },
      { t: 2, quien: "Marta", texto: "Hola, soy Marta." },
      { t: 66, quien: "Persona 2", texto: "Y yo, Pedro." },
    ],
  });
  assert.ok(!JSON.stringify(p).includes("mp4"));
});
