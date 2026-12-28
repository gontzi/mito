// Si está en una llamada: otro programa usa el micrófono o la cámara. En Windows lo dice el vigía (vigia.js); en
// Ubuntu, PulseAudio/PipeWire (pactl). Qué programas son una llamada y cuáles no se elige en Ajustes (micapps.js);
// aquí está lo que se supone de cada uno. Sin Electron, para poder probarlo.
const path = require("node:path");
const { classify, GAMES, UNREAL } = require("./activity");

/** «mic=a.exe,b.exe;cam=» → los programas. Los de la tienda llegan como «Paquete_abc123»: se queda el nombre. */
function parseWindows(line) {
  const out = new Set();
  for (const part of String(line).trim().split(";")) {
    const [, list = ""] = part.split("=");
    for (const raw of list.split(",")) {
      const name = raw.trim().replace(/_[a-z0-9]{10,}$/i, "");
      if (name) out.add(name);
    }
  }
  return [...out];
}

/** Ubuntu: `pactl list source-outputs` (quién está grabando) → los programas. */
function parsePactl(text) {
  const out = new Set();
  for (const block of String(text).split(/\n(?=Source Output #)/)) {
    const bin = block.match(/application\.process\.binary = "([^"]+)"/)?.[1];
    const name = block.match(/application\.name = "([^"]+)"/)?.[1];
    if (bin || name) out.add(bin || name);
  }
  return [...out];
}

/**
 * Lo que abre el micrófono sin ser una llamada, por lo que es: hablarle a otra IA (el modo de voz de Claude, ChatGPT…),
 * dictar, grabar (clips de juegos, directos, un audio), los que arreglan el sonido del micrófono (están siempre) y
 * cosas de Windows. Nombre del programa en minúsculas y sin «.exe».
 */
const KINDS = {
  ai: ["claude", "chatgpt", "copilot", "m365copilot", "microsoft.copilot", "gemini", "perplexity"],
  dictation: ["wispr flow", "wisprflow", "superwhisper", "voiceaccess", "voiceaccessapp", "microsoftwindows.client.cbs", "speechruntime", "textinputhost"],
  recorder: [
    "gz-replay", "obs64", "obs32", "obs", "streamlabs obs", "streamlabs desktop", "ascent-obs", "ow-obs", "overwolf", "medal", "medalencoder", "outplayed", "steelseriesgg", "steelseriesmoments",
    "nvidia overlay", "nvidia share", "nvsphelper64", "nvcontainer", "radeonsoftware", "amdrssrcext", "gamebar", "gamebarftserver", "bcastdvrserver", "bandicam", "action", "dxtory", "fraps", "sharex",
    "camtasia", "camtasiastudio", "camrecorder", "snagit32", "loom", "screentogif", "audacity", "reaper", "fl64", "ableton live", "adobe audition", "resolve", "adobe premiere pro",
    "soundrecorder", "microsoft.windowssoundrecorder", "voicerecorder", "windowscamera", "microsoft.windowscamera", "steam", "steamwebhelper", "gameoverlayui", "elgato video capture", "4kcaptureutility", "xsplit.core",
  ],
  sound: ["nvidia broadcast", "nvidia broadcast ui", "rtx voice", "krisp", "voicemeeter", "voicemeeterpro", "voicemeeter8x64", "voicemeeter8", "steelseriessonar", "wavelink", "audiodg", "sndvol", "rtkuwp"],
  windows: ["windows.immersivecontrolpanel", "systemsettings", "rundll32", "svchost", "explorer"],
};
const KIND = new Map(Object.entries(KINDS).flatMap(([k, list]) => list.map((n) => [n, k])));
/** Los grabadores que no están en la lista se conocen por el nombre: «… Replay», «Screen Recorder», «… Clips». */
const RECORDER = /\b(instant ?)?(replay|recorder|recording|grabador\w*|clips?|clipper|screen ?(capture|rec)|captur(e|a))\b/i;

/** «GZ-Replay.exe», «MSTeams_8wekyb3d8bbwe» → el nombre en minúsculas, sin «.exe» ni el sufijo de la tienda. */
const idOf = (raw) => String(raw).trim().replace(/_[a-z0-9]{10,}$/i, "").toLowerCase().replace(/\.exe$/, "");

/** Qué es un programa que usa el micrófono: «call» (lo que no se conoce, también), «discord», «game», «ai», «dictation», «recorder», «sound» o «windows». */
function kindOf(raw, { name = "", path: where = "" } = {}) {
  const id = idOf(raw);
  // Discord (y sus otros clientes) no cuenta: está en canales de voz mucho rato y no son reuniones. Los juegos tampoco: su chat de voz
  // (Valorant, el del equipo) tiene el micrófono abierto toda la partida.
  if (/^(discord(ptb|canary|development)?|yapfast|vesktop|webcord|legcord|armcord|equibop|goofcord|ripcord)$/.test(id)) return "discord";
  if (KIND.has(id)) return KIND.get(id);
  if (GAMES.has(id) || UNREAL.test(id) || classify({ proc: id, path: where }) === "game") return "game";
  // «gz-replay» → «gz replay», para que cuente la palabra entera.
  if (RECORDER.test(id.replace(/[-_.]+/g, " ")) || RECORDER.test(name)) return "recorder";
  return "call";
}

/** Mito mismo: su micrófono (cuando le habla) no es una llamada. PowerShell: el que escucha «Hey Mito». */
function isMine(raw, execPath) {
  const id = idOf(raw);
  return id === idOf(path.basename(String(execPath ?? "").replace(/\\/g, "/"))) || ["mito", "electron", "powershell"].includes(id);
}

/** Los navegadores (Meet, y Zoom o Teams desde la web). Nombre del programa en minúsculas y sin «.exe». */
const BROWSERS = new Set(["chrome", "google-chrome", "google chrome", "chromium", "msedge", "microsoft edge", "brave", "brave-browser", "firefox", "opera", "vivaldi", "arc", "comet", "zen", "librewolf", "waterfox", "thorium", "safari"]);

/** Si una llamada de estos programas puede ser la videollamada de este enlace (Discord no es un Meet). */
function appFitsLink(apps, link) {
  const names = (apps ?? []).map((a) => String(a).toLowerCase().replace(/\.exe$/, ""));
  if (names.some((n) => BROWSERS.has(n))) return true;
  if (/zoom\.us/i.test(link)) return names.some((n) => n === "zoom" || n === "cpthost");
  if (/teams\.(microsoft|live)\.com/i.test(link)) return names.some((n) => n === "ms-teams" || n === "teams" || n === "msteams");
  return false;
}

/**
 * La reunión del calendario que encaja con una llamada que empieza ahora: una con enlace de videollamada (los bloques
 * de trabajo no son reuniones) del programa de la llamada, que está en curso o empieza o acaba de terminar a 10
 * minutos o menos.
 */
function meetingFor(state, now, apps) {
  const t = now.getTime();
  const c = state?.current;
  if (c && Date.parse(c.end) > t && c.link && appFitsLink(apps, c.link)) return { title: c.text, start: c.start, end: c.end, link: c.link };
  const n = (state?.next ?? []).find((x) => x.kind === "event" && x.link && appFitsLink(apps, x.link) && Math.abs(Date.parse(x.at) - t) <= 10 * 60_000);
  return n ? { title: n.text, start: n.at, end: n.end ?? null, link: n.link } : null;
}

/** La tecla de un atajo («Alt+M» → la M), como código de Windows. */
function virtualKey(accel) {
  const key = String(accel).split("+").pop();
  if (key === "Space") return 0x20;
  if (/^[A-Z0-9]$/i.test(key)) return key.toUpperCase().charCodeAt(0);
  return null;
}

module.exports = { parseWindows, parsePactl, idOf, kindOf, isMine, meetingFor, appFitsLink, virtualKey };
