// Lo que hace falta para transcribir las llamadas en el PC (Windows): Whisper (el programa, el modelo y el VAD) y
// sherpa-onnx para separar las voces. El asistente de primera vez (y Ajustes) lo descarga en userData, en las mismas
// carpetas donde lo busca callrec.findEngine: whisper/ y diarizacion/.
//
// Cada pieza se baja a descargas/<nombre>.part (si se corta, sigue donde iba), se comprueba su tamaño y se deja en su
// sitio: los .zip y .tar.bz2 se abren con el tar de Windows (bsdtar, en System32 desde Windows 10).

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const WHISPER = "https://github.com/ggml-org/whisper.cpp/releases/download/b5907";
const SHERPA = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
const SHERPA_DIR = "sherpa-onnx-v2.0.3-win-x64-shared-MT-Release-no-tts";

/** Las piezas: de dónde, cuánto pesa, dónde va (en userData) y qué archivo dice que ya está. */
const PIECES = {
  whisperGpu: {
    label: "Whisper para la gráfica (NVIDIA)",
    url: `${WHISPER}/whisper-bin-win-cuda-12.4.0-x64.zip`,
    size: 735571214,
    unpack: "whisper/bin",
    check: "whisper/bin/Release/ggml-cuda.dll",
  },
  whisperCpu: {
    label: "Whisper",
    url: `${WHISPER}/whisper-bin-x64.zip`,
    size: 9168428,
    unpack: "whisper/bin",
    check: "whisper/bin/Release/whisper-cli.exe",
  },
  model: {
    label: "el modelo de Whisper",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
    size: 574041195,
    file: "whisper/ggml-large-v3-turbo-q5_0.bin",
  },
  vad: {
    label: "el detector de voz",
    url: "https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin",
    size: 885098,
    file: "whisper/ggml-silero-v5.1.2.bin",
  },
  sherpa: {
    label: "el separador de voces",
    url: `${SHERPA}/v2.0.3/${SHERPA_DIR}.tar.bz2`,
    size: 30850705,
    unpack: "diarizacion",
    check: `diarizacion/${SHERPA_DIR}/bin/sherpa-onnx-offline-speaker-diarization.exe`,
  },
  turns: {
    label: "el modelo de los turnos",
    url: `${SHERPA}/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2`,
    size: 6958444,
    unpack: "diarizacion",
    check: "diarizacion/sherpa-onnx-pyannote-segmentation-3-0/model.onnx",
  },
  voices: {
    label: "el modelo de las voces",
    url: `${SHERPA}/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx`,
    size: 28281165,
    file: "diarizacion/voz.onnx",
  },
};

/** Lo que hace falta, en orden (lo pequeño primero: así se ve avanzar enseguida). Con gráfica NVIDIA, Whisper con CUDA. */
function plan(gpu) {
  return [gpu ? "whisperGpu" : "whisperCpu", "vad", "turns", "voices", "sherpa", "model"].map((id) => ({ id, ...PIECES[id] }));
}

/** El archivo que dice que una pieza ya está. */
const doneFile = (p) => p.check ?? p.file;

/** Lo que falta de un plan, mirando en `root` (userData). `exists` se puede cambiar en las pruebas. */
function missing(root, items, exists = fs.existsSync) {
  return items.filter((p) => !exists(path.join(root, doneFile(p))));
}

/** Lo que pesa una lista de piezas. */
const bytes = (items) => items.reduce((n, p) => n + p.size, 0);

/** «1,3 GB», «575 MB», «900 KB». */
function sizeLabel(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(".", ",")} GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
  return `${Math.max(1, Math.round(n / 1e3))} KB`;
}

/** ¿Alguna gráfica NVIDIA? (los nombres de Win32_VideoController, uno por línea). */
const hasNvidia = (names) => /\bnvidia\b/i.test(String(names ?? ""));

/** Pregunta a Windows qué gráficas hay. Sin respuesta en 8 s, ninguna. */
function detectGpu() {
  return new Promise((resolve) => {
    let out = "";
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_VideoController).Name"], { windowsHide: true });
    const t = setTimeout(() => (p.kill(), resolve(false)), 8000);
    p.stdout.on("data", (d) => (out += d));
    p.on("error", () => (clearTimeout(t), resolve(false)));
    p.on("close", () => (clearTimeout(t), resolve(hasNvidia(out))));
  });
}

/** Abre un .zip o .tar.bz2 en `dir` con el tar de Windows. */
function unpack(file, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  return new Promise((resolve, reject) => {
    let err = "";
    const p = spawn(tar, ["-xf", file, "-C", dir], { windowsHide: true });
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`no se pudo abrir ${path.basename(file)} (${err.trim().split("\n").pop() || code})`))));
  });
}

/**
 * Descarga lo que falte de un plan. `fetch` es el de Electron (net.fetch: el proxy de Windows y los certificados del
 * sistema). `onProgress({state, done, total, piece, error})`, a menudo; state: idle, running, done, error.
 */
function createDownloader({ root, fetch, log = () => {}, onProgress = () => {} }) {
  let status = { state: "idle", done: 0, total: 0, piece: null, error: null };
  let abort = null;
  const set = (patch) => onProgress((status = { ...status, ...patch }));

  async function getOne(p, base) {
    const dir = path.join(root, "descargas");
    fs.mkdirSync(dir, { recursive: true });
    const part = path.join(dir, `${p.id}.part`);
    let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    if (have > p.size) fs.rmSync(part), (have = 0);
    if (have < p.size) {
      const res = await fetch(p.url, { signal: abort.signal, headers: have ? { Range: `bytes=${have}-` } : {} });
      // Sin el trozo pedido (el servidor no sabe seguir): desde el principio.
      if (have && res.status !== 206) have = 0;
      if (!res.ok) throw new Error(`${p.label}: el servidor contesta ${res.status}`);
      const out = fs.createWriteStream(part, { flags: have ? "a" : "w" });
      try {
        const reader = res.body.getReader();
        let last = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!out.write(value)) await new Promise((r) => out.once("drain", r));
          have += value.length;
          if (Date.now() - last > 200) (last = Date.now()), set({ done: base + have });
        }
      } finally {
        await new Promise((r) => out.end(r));
      }
    }
    if (fs.statSync(part).size !== p.size) {
      fs.rmSync(part, { force: true });
      throw new Error(`${p.label}: ha llegado incompleto`);
    }
    if (p.unpack) {
      await unpack(part, path.join(root, p.unpack));
      fs.rmSync(part, { force: true });
    } else {
      fs.mkdirSync(path.dirname(path.join(root, p.file)), { recursive: true });
      fs.renameSync(part, path.join(root, p.file));
    }
    if (!fs.existsSync(path.join(root, doneFile(p)))) throw new Error(`${p.label}: no está donde debería`);
  }

  /** Baja lo que falte de `items`. Si ya está bajando, no hace nada. */
  async function run(items) {
    if (status.state === "running") return status;
    const todo = missing(root, items);
    const total = bytes(todo);
    abort = new AbortController();
    set({ state: "running", done: 0, total, piece: null, error: null });
    let base = 0;
    try {
      for (const p of todo) {
        set({ piece: p.label, done: base });
        log(`herramientas: bajo ${p.label} (${sizeLabel(p.size)})`);
        await getOne(p, base);
        base += p.size;
      }
      set({ state: "done", done: total, piece: null });
      log("herramientas: todo listo");
    } catch (err) {
      const cancelled = abort.signal.aborted;
      log(`herramientas: ${cancelled ? "cancelado" : `falla: ${err.message}`}`);
      set({ state: cancelled ? "idle" : "error", error: cancelled ? null : err.message || "No se pudo descargar" });
    }
    return status;
  }

  return { run, cancel: () => abort?.abort(), status: () => status };
}

module.exports = { PIECES, plan, missing, bytes, sizeLabel, hasNvidia, detectGpu, createDownloader };
