// Escuchar y hablar sin nube, con la voz de Windows (System.Speech: el reconocedor y las voces que trae Windows en
// español). Lo usa el conector de Claude, que no tiene quien le transcriba ni le ponga voz. Solo en Windows.

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"];

/** Lee el WAV de $env:MITO_IN con el reconocedor en español (o el que haya) y escribe lo que entiende. */
const LISTEN = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$all = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$info = $all | Where-Object { $_.Culture.Name -like 'es-*' } | Select-Object -First 1
if (-not $info) { $info = $all | Select-Object -First 1 }
if (-not $info) { exit 3 }
$r = New-Object System.Speech.Recognition.SpeechRecognitionEngine($info)
$r.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$r.SetInputToWaveFile($env:MITO_IN)
$out = @()
# Al acabarse el fichero, Recognize devuelve null o se queja de que no hay audio: se acabó.
while ($true) { try { $res = $r.Recognize() } catch { break }; if (-not $res) { break }; $out += $res.Text }
$r.Dispose()
[Console]::Out.Write(($out -join ' '))`;

/** Dice el texto de $env:MITO_IN (UTF-8) con una voz en español y lo deja en el WAV de $env:MITO_OUT. */
const SPEAK = `Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'es-*' } | Select-Object -First 1
if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }
$s.Rate = 1
$s.SetOutputToWaveFile($env:MITO_OUT)
$s.Speak([IO.File]::ReadAllText($env:MITO_IN, [Text.Encoding]::UTF8))
$s.Dispose()`;

function run(script, env, timeout) {
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", [...PS, script], { windowsHide: true, timeout, env: { ...process.env, ...env }, maxBuffer: 1 << 20 }, (err, stdout) =>
      err ? reject(err) : resolve(String(stdout)),
    );
  });
}

function tmp(ext) {
  return path.join(os.tmpdir(), `mito-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`);
}

/** {transcribe(wav: Uint8Array) → texto | null, speak(texto) → {b64, type} | null}, o null fuera de Windows. */
function windowsSpeech(platform = process.platform) {
  if (platform !== "win32") return null;
  return {
    async transcribe(wav) {
      const file = tmp("wav");
      fs.writeFileSync(file, wav);
      try {
        const text = (await run(LISTEN, { MITO_IN: file }, 60_000)).trim();
        return text || null;
      } finally {
        fs.rmSync(file, { force: true });
      }
    },
    async speak(text) {
      if (!text) return null;
      const input = tmp("txt");
      const out = tmp("wav");
      fs.writeFileSync(input, text, "utf8");
      try {
        await run(SPEAK, { MITO_IN: input, MITO_OUT: out }, 60_000);
        return { b64: fs.readFileSync(out).toString("base64"), type: "audio/wav" };
      } finally {
        fs.rmSync(input, { force: true });
        fs.rmSync(out, { force: true });
      }
    },
  };
}

/** Lo que guarda el conector de Claude (la conversación y sus ficheros), en una carpeta. */
function folderStorage(dir) {
  const at = (name) => {
    if (!/^[\w.-]+(\/[\w.-]+)?$/.test(name) || name.includes("..")) throw new Error(`nombre raro: ${name}`);
    return path.join(dir, name);
  };
  const write = (name, data) => {
    const file = at(name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, data);
    fs.renameSync(`${file}.tmp`, file);
  };
  const read = (name, enc) => {
    try {
      return fs.readFileSync(at(name), enc);
    } catch {
      return null;
    }
  };
  return {
    readText: (name) => read(name, "utf8"),
    writeText: (name, text) => write(name, text),
    readBytes: (name) => {
      const b = read(name);
      return b ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : null;
    },
    writeBytes: (name, bytes) => write(name, bytes),
    remove: (name) => fs.rmSync(at(name), { force: true }),
  };
}

module.exports = { windowsSpeech, folderStorage, LISTEN, SPEAK };
