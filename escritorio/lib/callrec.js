// Las llamadas del PC, grabadas y transcritas aquí mismo (sin nube).
// La isla graba dos pistas a 16 kHz: su micrófono («Usted») y el sonido del PC («Ellos»: lo que llega de la llamada).
// Cada una va a su WAV; al colgar, Whisper (whisper.cpp, en la gráfica si la hay) las transcribe por separado y se
// juntan por tiempo. Así se sabe quién dijo qué sin adivinarlo. Con altavoces, el micrófono oye también a los demás:
// lo que dice «Usted» a la vez y casi igual que «Ellos» es ese eco, y se quita.
//
// Cada llamada, en su carpeta (userData/llamadas/<id>): meta.json, me.wav y them.wav mientras hacen falta, y
// transcript.json. Los WAV se borran al transcribirse bien (una hora son ~230 MB); si falla, se quedan para reintentar.
// Y la llamada tal cual (la pantalla y el sonido, o solo el sonido), en un MP4 en Vídeos\Mito\Llamadas: es lo que se ve
// en Ajustes › Llamadas con la transcripción al lado.

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const RATE = 16000;
/** Lo distinta que tiene que ser una voz para contar como otra persona (más bajo, más personas). */
const DIAR_THRESHOLD = 0.6;
const HEADER = 44;

/** La cabecera de un WAV PCM de 16 bits, mono, con `bytes` de datos. */
function wavHeader(bytes, rate = RATE) {
  const h = Buffer.alloc(HEADER);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + bytes, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(bytes, 40);
  return h;
}

/** Pone en la cabecera el tamaño de verdad (se escribe al empezar sin saberlo). */
function fixWav(file) {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, "r+");
  try {
    fs.writeSync(fd, wavHeader(Math.max(0, size - HEADER)), 0, HEADER, 0);
  } finally {
    fs.closeSync(fd);
  }
  return Math.max(0, size - HEADER) / 2 / RATE;
}

const words = (t) =>
  String(t)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .match(/[a-z0-9ñ]+/g) ?? [];

/** Cuánto se parecen dos frases (palabras en común sobre las de la más corta), de 0 a 1. */
function similar(a, b) {
  // Sin las palabras cortas («a», «la», «de»…), que casan en cualquier frase.
  const A = new Set(words(a).filter((w) => w.length > 2));
  const B = new Set(words(b).filter((w) => w.length > 2));
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.min(A.size, B.size);
}

/** Frases que Whisper se inventa en el silencio (créditos de vídeos con los que aprendió). */
const HALLUCINATIONS = [/^(\W*)(gracias|gracias por ver( el video)?|subt[ií]tulos.*|amara\.org.*|suscr[ií]bete.*)\W*$/i];
const junk = (t) => !t.trim() || HALLUCINATIONS.some((r) => r.test(t.trim()));

/**
 * Junta lo de las dos pistas por tiempo: [{who: "me" | "them", from, to (ms), text}].
 * Lo de «me» que se solapa con algo casi igual de «them» es eco de los altavoces: fuera.
 */
function merge(me, them) {
  const clean = (list, who) => list.filter((s) => !junk(s.text)).map((s) => ({ who, ...(s.speaker ? { speaker: s.speaker } : {}), from: s.from, to: s.to, text: s.text.trim() }));
  const T = clean(them, "them");
  const M = clean(me, "me").filter((m) => !T.some((t) => m.from < t.to + 700 && t.from < m.to + 700 && similar(m.text, t.text) >= 0.6));
  const all = [...M, ...T].sort((a, b) => a.from - b.from || (a.who === "me" ? -1 : 1));
  // Las frases seguidas de la misma persona, en un solo párrafo (si no hay más de 2 s entre ellas y el párrafo no
  // pasa de medio minuto: así se lee, y cada uno lleva su hora).
  const out = [];
  for (const s of all) {
    const last = out[out.length - 1];
    if (last && last.who === s.who && last.speaker === s.speaker && s.from - last.to < 2000 && s.to - last.from <= 30_000) {
      last.text += ` ${s.text}`;
      last.to = Math.max(last.to, s.to);
    } else out.push({ ...s });
  }
  return out;
}

/**
 * Lo que dice sherpa-onnx-offline-speaker-diarization: «0.031 -- 4.537 speaker_00» por línea → [{from, to (ms), id}].
 */
function parseDiarization(out) {
  const turns = [];
  for (const m of String(out).matchAll(/(\d+(?:\.\d+)?)\s+--\s+(\d+(?:\.\d+)?)\s+speaker_(\d+)/g))
    turns.push({ from: Math.round(Number(m[1]) * 1000), to: Math.round(Number(m[2]) * 1000), id: Number(m[3]) });
  return turns;
}

/**
 * A cada frase del otro lado, la voz que más suena mientras se dice (o la más cercana). Las voces se numeran por orden
 * de aparición: la primera que habla es la Persona 1.
 */
function assignSpeakers(segments, turns) {
  if (!turns.length) return segments;
  const order = new Map();
  const nameOf = (id) => {
    if (!order.has(id)) order.set(id, order.size + 1);
    return order.get(id);
  };
  return segments.map((seg) => {
    const talk = new Map();
    for (const t of turns) {
      const o = Math.min(seg.to, t.to) - Math.max(seg.from, t.from);
      if (o > 0) talk.set(t.id, (talk.get(t.id) ?? 0) + o);
    }
    let id;
    if (talk.size) id = [...talk].sort((a, b) => b[1] - a[1])[0][0];
    else {
      const mid = (seg.from + seg.to) / 2;
      id = turns.reduce((best, t) => (Math.abs((t.from + t.to) / 2 - mid) < Math.abs((best.from + best.to) / 2 - mid) ? t : best)).id;
    }
    return { ...seg, speaker: nameOf(id) };
  });
}

/** Cómo se llama en la transcripción quien habla: «Yo», su nombre si se lo ha puesto, «Persona 2» o «Ellos». */
const who = (l, names = {}) => (l.who === "me" ? "Yo" : l.speaker ? names[l.speaker] || `Persona ${l.speaker}` : "Ellos");

/** Lo que se le manda a Anselmo para que la guarde y busque en ella (/escritorio/transcripcion): solo el texto. */
function forAnselmo(c) {
  const names = cleanNames(c.names);
  return {
    id: c.id,
    titulo: callName(c),
    inicio: new Date(c.since).toISOString(),
    segundos: c.seconds ?? null,
    lineas: (c.lines ?? []).map((l) => ({ t: Math.round((l.from ?? 0) / 1000), quien: who(l, names), texto: l.text })),
  };
}

/** Los nombres que se le ponen a cada voz: {"1": "Marta", …}, limpios. */
function cleanNames(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    const name = String(v ?? "").replace(/[\r\n\t]/g, " ").trim().slice(0, 60);
    if (/^\d{1,2}$/.test(k) && name) out[k] = name;
  }
  return out;
}

/** «12:05» o «1:02:05» desde el principio de la llamada. */
function stamp(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** El nombre de una llamada: su reunión, o con qué programa. */
function callName(meta) {
  if (meta.title) return meta.title;
  const app = String((meta.apps ?? [])[0] ?? "").replace(/\.exe$/i, "");
  return app ? `Llamada en ${app[0].toUpperCase()}${app.slice(1)}` : "Llamada";
}

/** La transcripción en texto, para leerla fuera o pasársela a Anselmo. */
function toText(meta, lines) {
  const since = new Date(meta.since);
  const when = since.toLocaleString("es-ES", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const mins = meta.ended ? Math.max(1, Math.round((Date.parse(meta.ended) - since.getTime()) / 60000)) : null;
  const head = `${callName(meta)} — ${when}${mins ? ` (${mins} min)` : ""}${meta.apps?.length ? ` · ${meta.apps.join(", ")}` : ""}`;
  const names = cleanNames(meta.names);
  const body = lines.map((l) => `[${stamp(l.from)}] ${who(l, names)}: ${l.text}`).join("\n");
  const speakers = [...new Set(lines.filter((l) => l.speaker).map((l) => l.speaker))].sort((a, b) => a - b);
  const cast = speakers.length
    ? `Quién habla: «Yo» es el dueño del PC; ${speakers.map((n) => (names[n] ? `«${names[n]}» (la persona ${n}, nombre puesto por él)` : `«Persona ${n}»`)).join(", ")}, distinguidos por la voz (puede equivocarse).`
    : "«Yo» es el dueño del PC; «Ellos», los demás de la llamada.";
  return `${head}\nTranscripción automática (Whisper). ${cast}\n\n${body || "(No se entendió nada.)"}\n`;
}

/** Lo que devuelve whisper-cli -oj: los trozos con su tiempo en ms. */
function parseWhisper(json) {
  return (json?.transcription ?? []).map((s) => ({ from: s.offsets?.from ?? 0, to: s.offsets?.to ?? 0, text: String(s.text ?? "") }));
}

/**
 * El almacén de llamadas. `engine`: {exe, model, vad} de Whisper (o null si no está). `onChange()` al cambiar algo.
 */
function createStore({ dir, videoDir = null, engine, log = () => {}, onChange = () => {}, onDone = () => {}, spawnFn = spawn }) {
  fs.mkdirSync(dir, { recursive: true });
  let rec = null; // {id, folder, me, them, video} grabando
  const queue = [];
  let working = false;

  const folderOf = (id) => path.join(dir, id);
  const readJson = (f) => {
    try {
      return JSON.parse(fs.readFileSync(f, "utf8"));
    } catch {
      return null;
    }
  };
  const meta = (id) => readJson(path.join(folderOf(id), "meta.json"));
  const writeMeta = (id, m) => fs.writeFileSync(path.join(folderOf(id), "meta.json"), JSON.stringify(m));
  const patch = (id, p) => {
    const m = meta(id);
    if (!m) return null;
    Object.assign(m, p);
    writeMeta(id, m);
    onChange();
    return m;
  };

  function start({ title = null, apps = [], since = new Date().toISOString() } = {}) {
    if (rec) return { error: "Ya está grabando una llamada" };
    const id = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
    const folder = folderOf(id);
    fs.mkdirSync(folder, { recursive: true });
    const open = (name) => {
      const f = path.join(folder, name);
      fs.writeFileSync(f, wavHeader(0));
      return fs.createWriteStream(f, { flags: "a" });
    };
    rec = { id, folder, me: open("me.wav"), them: open("them.wav"), video: null, videoPath: null };
    writeMeta(id, { id, title, apps, since, ended: null, status: "recording", video: null });
    log(`llamada: grabo en ${folder}`);
    onChange();
    return { ok: true, id };
  }

  function chunk(me, them) {
    if (!rec) return { error: "No está grabando" };
    const buf = (b) => (b instanceof ArrayBuffer ? Buffer.from(b) : ArrayBuffer.isView(b) ? Buffer.from(b.buffer, b.byteOffset, b.byteLength) : null);
    const a = buf(me);
    const b = buf(them);
    if (a?.length) rec.me.write(a);
    if (b?.length) rec.them.write(b);
    return { ok: true };
  }

  /** La llamada tal cual (MP4): el primer trozo dice si es vídeo o solo sonido y abre el fichero. */
  function video(data, kind = "video") {
    if (!rec || !videoDir) return { error: "No está grabando" };
    const b = data instanceof ArrayBuffer ? Buffer.from(data) : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
    if (!b?.length) return { ok: true };
    if (!rec.video) {
      fs.mkdirSync(videoDir, { recursive: true });
      const m = meta(rec.id) ?? {};
      const d = new Date(m.since ?? Date.now());
      const p2 = (n) => String(n).padStart(2, "0");
      const name = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}.${p2(d.getMinutes())} ${callName(m)}`.replace(/[\\/:*?"<>|\r\n]/g, "_").slice(0, 120);
      let file = path.join(videoDir, `${name}.mp4`);
      for (let i = 2; fs.existsSync(file); i++) file = path.join(videoDir, `${name} (${i}).mp4`);
      rec.videoPath = file;
      rec.video = fs.createWriteStream(file);
      patch(rec.id, { video: file, videoKind: kind === "audio" ? "audio" : "video" });
    }
    rec.video.write(b);
    return { ok: true };
  }

  async function stop({ title } = {}) {
    if (!rec) return { error: "No está grabando" };
    const r = rec;
    rec = null;
    await Promise.all([new Promise((ok) => r.me.end(ok)), new Promise((ok) => r.them.end(ok)), r.video ? new Promise((ok) => r.video.end(ok)) : null]);
    const seconds = Math.max(fixWav(path.join(r.folder, "me.wav")), fixWav(path.join(r.folder, "them.wav")));
    const m = meta(r.id);
    // Menos de 3 s no es una llamada: fuera.
    if (seconds < 3) {
      fs.rmSync(r.folder, { recursive: true, force: true });
      if (r.videoPath) fs.rmSync(r.videoPath, { force: true });
      onChange();
      return { ok: true, discarded: true };
    }
    patch(r.id, { ended: new Date().toISOString(), seconds: Math.round(seconds), status: "pending", ...(title !== undefined && title !== null && !m?.title ? { title } : {}) });
    log(`llamada: grabados ${Math.round(seconds)} s`);
    enqueue(r.id);
    return { ok: true, id: r.id };
  }

  function enqueue(id) {
    if (!queue.includes(id)) queue.push(id);
    work();
  }

  function runWhisper(wav) {
    return new Promise((resolve, reject) => {
      if (!engine) return reject(new Error("Falta Whisper"));
      const base = wav.replace(/\.wav$/, "");
      const args = ["-m", engine.model, "-l", "es", "-f", wav, "-oj", "-of", base, "-np"];
      if (engine.vad) args.push("--vad", "-vm", engine.vad);
      const p = spawnFn(engine.exe, args, { cwd: path.dirname(engine.exe), windowsHide: true });
      let err = "";
      p.stderr?.on("data", (d) => (err = (err + d).slice(-2000)));
      p.on("error", reject);
      p.on("close", (code) => {
        const json = readJson(`${base}.json`);
        fs.rmSync(`${base}.json`, { force: true });
        if (code === 0 && json) resolve(parseWhisper(json));
        else reject(new Error(`Whisper falló (${code}): ${err.split("\n").filter(Boolean).slice(-1)[0] ?? ""}`));
      });
    });
  }

  /** Las voces del otro lado (sherpa-onnx, en la CPU): los turnos de cada una. */
  function runDiarization(wav) {
    return new Promise((resolve, reject) => {
      const d = engine.diar;
      const args = [`--clustering.cluster-threshold=${DIAR_THRESHOLD}`, "--min-duration-off=0.3", `--segmentation.pyannote-model=${d.seg}`, `--embedding.model=${d.emb}`, "--segmentation.num-threads=2", "--embedding.num-threads=2", wav];
      const p = spawnFn(d.exe, args, { cwd: path.dirname(d.exe), windowsHide: true });
      let out = "";
      p.stdout?.on("data", (b) => (out += b));
      p.stderr?.on("data", (b) => (out += b));
      p.on("error", reject);
      p.on("close", (code) => (code === 0 ? resolve(parseDiarization(out)) : reject(new Error(`sherpa-onnx salió con ${code}`))));
    });
  }

  /** Una pista casi muda (el micrófono silenciado toda la llamada) no se transcribe: Whisper inventaría. */
  function silent(wav) {
    try {
      const data = fs.readFileSync(wav).subarray(HEADER);
      let peak = 0;
      for (let i = 0; i + 1 < data.length; i += 64) peak = Math.max(peak, Math.abs(data.readInt16LE(i)));
      return peak < 300;
    } catch {
      return true;
    }
  }

  async function work() {
    if (working) return;
    working = true;
    try {
      while (queue.length) {
        const id = queue.shift();
        const folder = folderOf(id);
        if (!meta(id)) continue;
        if (!engine) {
          patch(id, { status: "error", error: "Falta Whisper para transcribir" });
          continue;
        }
        patch(id, { status: "transcribing" });
        const t0 = Date.now();
        try {
          const track = async (name) => {
            const f = path.join(folder, name);
            return fs.existsSync(f) && !silent(f) ? runWhisper(f) : [];
          };
          const me = await track("me.wav");
          let them = await track("them.wav");
          // Al otro lado puede haber varios: quién dijo cada cosa, por la voz (si está el programa para eso).
          if (them.length && engine.diar) {
            const turns = await runDiarization(path.join(folder, "them.wav")).catch((err) => (log(`llamada ${id}: sin distinguir voces: ${err.message}`), []));
            them = assignSpeakers(them, turns);
          }
          const lines = merge(me, them);
          fs.writeFileSync(path.join(folder, "transcript.json"), JSON.stringify(lines));
          for (const f of ["me.wav", "them.wav"]) fs.rmSync(path.join(folder, f), { force: true });
          patch(id, { status: "done", error: null, words: lines.reduce((n, l) => n + words(l.text).length, 0) });
          log(`llamada ${id}: transcrita en ${Math.round((Date.now() - t0) / 1000)} s (${lines.length} párrafos)`);
          if (lines.length) Promise.resolve().then(() => onDone(id)).catch(() => {});
        } catch (err) {
          patch(id, { status: "error", error: err.message });
          log(`llamada ${id}: ${err.message}`);
        }
      }
    } finally {
      working = false;
    }
  }

  /** Al arrancar: lo que se quedó grabando (Mito se cerró en plena llamada) o a medias, a transcribir. */
  function recover() {
    for (const id of fs.readdirSync(dir)) {
      const m = meta(id);
      if (!m) continue;
      if (m.status === "recording") {
        const folder = folderOf(id);
        let seconds = 0;
        for (const f of ["me.wav", "them.wav"]) if (fs.existsSync(path.join(folder, f))) seconds = Math.max(seconds, fixWav(path.join(folder, f)));
        if (seconds < 3) {
          fs.rmSync(folder, { recursive: true, force: true });
          continue;
        }
        const ended = new Date(Date.parse(m.since) + seconds * 1000).toISOString();
        writeMeta(id, { ...m, ended, seconds: Math.round(seconds), status: "pending" });
        queue.push(id);
      } else if (m.status === "pending" || m.status === "transcribing") queue.push(id);
    }
    work();
  }

  function list() {
    return fs
      .readdirSync(dir)
      .map(meta)
      .filter(Boolean)
      .sort((a, b) => Date.parse(b.since) - Date.parse(a.since))
      .map((m) => {
        let preview = "";
        if (m.status === "done") {
          const lines = readJson(path.join(folderOf(m.id), "transcript.json")) ?? [];
          preview = lines.map((l) => l.text).join(" ").slice(0, 140);
        }
        return { ...m, name: callName(m), preview, video: m.video && fs.existsSync(m.video) ? m.video : null };
      });
  }

  function get(id) {
    if (!/^[\w-]+$/.test(String(id))) return null;
    const m = meta(id);
    if (!m) return null;
    const lines = readJson(path.join(folderOf(id), "transcript.json")) ?? [];
    return { ...m, name: callName(m), lines, text: m.status === "done" ? toText(m, lines) : "", video: m.video && fs.existsSync(m.video) ? m.video : null };
  }

  function remove(id) {
    if (!/^[\w-]+$/.test(String(id)) || rec?.id === id) return { error: "No se puede borrar" };
    const i = queue.indexOf(id);
    if (i >= 0) queue.splice(i, 1);
    const m = meta(id);
    // El MP4 también (solo si es uno de los suyos, en su carpeta de llamadas).
    if (m?.video && videoDir && path.dirname(path.resolve(m.video)) === path.resolve(videoDir)) fs.rmSync(m.video, { force: true });
    fs.rmSync(folderOf(id), { recursive: true, force: true });
    onChange();
    return { ok: true };
  }

  function retry(id) {
    const m = meta(id);
    if (!m || m.status !== "error") return { error: "No hay nada que reintentar" };
    enqueue(id);
    return { ok: true };
  }

  /** Apunta algo en la llamada (si ya se mandó a Anselmo…). */
  const mark = (id, p) => (/^[\w-]+$/.test(String(id)) ? patch(String(id), p) : null);

  return { start, chunk, video, stop, mark, list, get, remove, retry, recover, recording: () => rec?.id ?? null, setEngine: (e) => (engine = e) };
}

/** Whisper en userData/whisper: el programa, el modelo y el VAD, si están. */
function findEngine(root) {
  const exe = path.join(root, "bin", "Release", "whisper-cli.exe");
  const model = fs.existsSync(root) ? fs.readdirSync(root).find((f) => /^ggml-.*\.bin$/.test(f) && !/silero/.test(f)) : null;
  const vad = path.join(root, "ggml-silero-v5.1.2.bin");
  if (!fs.existsSync(exe) || !model) return null;
  return { exe, model: path.join(root, model), vad: fs.existsSync(vad) ? vad : null, diar: findDiarization(path.join(path.dirname(root), "diarizacion")) };
}

/** sherpa-onnx en userData/diarizacion: el programa, el modelo que corta los turnos y el de las voces. */
function findDiarization(root) {
  if (!fs.existsSync(root)) return null;
  const engineDir = fs.readdirSync(root).find((f) => /^sherpa-onnx-v[\d.]+-win-x64/.test(f));
  const exe = engineDir && path.join(root, engineDir, "bin", "sherpa-onnx-offline-speaker-diarization.exe");
  const seg = path.join(root, "sherpa-onnx-pyannote-segmentation-3-0", "model.onnx");
  const emb = path.join(root, "voz.onnx");
  return exe && [exe, seg, emb].every((f) => fs.existsSync(f)) ? { exe, seg, emb } : null;
}

module.exports = { wavHeader, fixWav, similar, merge, stamp, callName, toText, cleanNames, who, forAnselmo, parseWhisper, parseDiarization, assignSpeakers, createStore, findEngine, findDiarization, RATE };
