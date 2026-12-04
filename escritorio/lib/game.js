// Jugando: lo que cuenta la isla mientras hay un juego abierto (una actividad en directo, como la ruta o el
// temporizador en el móvil). De cualquier juego, cómo va el PC: la temperatura y el uso de la gráfica (nvidia-smi, si
// es NVIDIA) y el uso del procesador. De Valorant, además, la partida: el mapa, el modo y el marcador, de la API local
// del cliente de Riot (la que usan las apps de estadísticas; solo escucha en este PC). Al acabar una partida, si ha
// ganado o perdido.
//
// Todo se queda en el PC: a la isla le llega solo lo que enseña.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const https = require("node:https");
const { execFile } = require("node:child_process");

/** Los nombres bonitos de los juegos conocidos (por el programa, en minúsculas y sin .exe). */
const NAMES = {
  "valorant-win64-shipping": "Valorant", valorant: "Valorant", "league of legends": "League of Legends", leagueoflegends: "League of Legends",
  "fortniteclient-win64-shipping": "Fortnite", cs2: "Counter-Strike 2", csgo: "Counter-Strike", dota2: "Dota 2", rocketleague: "Rocket League",
  overwatch: "Overwatch", r5apex: "Apex Legends", r5apex_dx12: "Apex Legends", genshinimpact: "Genshin Impact", zenlesszonezero: "Zenless Zone Zero",
  starrail: "Honkai: Star Rail", minecraft: "Minecraft", javaw: "Minecraft", robloxplayerbeta: "Roblox", eldenring: "Elden Ring", gta5: "GTA V",
  gta5_enhanced: "GTA V", rdr2: "Red Dead Redemption 2", cyberpunk2077: "Cyberpunk 2077", witcher3: "The Witcher 3", bg3: "Baldur's Gate 3",
  bg3_dx11: "Baldur's Gate 3", "marvel-win64-shipping": "Marvel Rivals", deadlock: "Deadlock", destiny2: "Destiny 2", rainbowsix: "Rainbow Six Siege",
};

/** El nombre del juego: el conocido; si no, la carpeta del juego (Steam y compañía) o el programa. */
function gameName({ proc = "", path: where = "" } = {}) {
  const p = proc.toLowerCase().replace(/\.exe$/, "");
  if (NAMES[p]) return NAMES[p];
  const m = where.replace(/\//g, "\\").match(/\\(?:steamapps\\common|epic games|xboxgames|games)\\([^\\]+)/i);
  if (m) return m[1];
  return proc.replace(/-win(64|gdk)-shipping$/i, "").replace(/[_-]+/g, " ").trim() || "Juego";
}

/** «35, 31» (nvidia-smi: temperatura, uso) → {temp, use}, o null. */
function parseGpu(out) {
  const [t, u] = String(out).trim().split(/\r?\n/)[0]?.split(",").map((x) => Number.parseInt(x, 10)) ?? [];
  return Number.isFinite(t) && Number.isFinite(u) ? { temp: t, use: u } : null;
}

/** La gráfica (NVIDIA): {temp, use}, o null si no hay nvidia-smi. */
function gpu() {
  return new Promise((resolve) => {
    execFile("nvidia-smi", ["--query-gpu=temperature.gpu,utilization.gpu", "--format=csv,noheader,nounits"], { windowsHide: true, timeout: 3000 }, (err, out) =>
      resolve(err ? null : parseGpu(out)),
    );
  });
}

/** El uso del procesador entre dos lecturas de os.cpus() (0-100). */
function cpuUse(a, b) {
  let idle = 0, total = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i].times, y = b[i].times;
    const t = (k) => y[k] - x[k];
    idle += t("idle");
    total += t("user") + t("nice") + t("sys") + t("idle") + t("irq");
  }
  return total > 0 ? Math.round(100 * (1 - idle / total)) : null;
}

// ── Valorant ──────────────────────────────────────────────────────────────────

/** Los mapas por su nombre en el juego (el de la ruta, «/Game/Maps/Bonsai/Bonsai» → Split). */
const MAPS = {
  ascent: "Ascent", bonsai: "Split", triad: "Haven", duality: "Bind", port: "Icebox", foxtrot: "Breeze", canyon: "Fracture", pitt: "Pearl",
  jam: "Lotus", juliett: "Sunset", infinity: "Abyss", rook: "Corrode", range: "Campo de tiro", poveglia: "Campo de tiro",
  hurm_alley: "District", hurm_bowl: "Kasbah", hurm_yard: "Piazza", hurm_helix: "Drift", hurm_highrise: "Glitch",
};
const QUEUES = {
  competitive: "Competitiva", unrated: "Normal", swiftplay: "Partida rápida", spikerush: "Fiebre de la Spike", deathmatch: "Duelo a muerte",
  ggteam: "Escalada", hurm: "Duelo por equipos", onefa: "Réplica", premier: "Premier", newmap: "Mapa nuevo", snowball: "Guerra de bolas de nieve",
};

const mapName = (p) => {
  const k = String(p ?? "").split("/").filter(Boolean).pop()?.toLowerCase() ?? "";
  return MAPS[k] ?? (k ? k[0].toUpperCase() + k.slice(1) : "");
};

/** Busca una clave en el JSON de la presencia, esté donde esté (Riot la ha cambiado de sitio más de una vez). */
function pick(o, key, depth = 0) {
  if (!o || typeof o !== "object" || depth > 4) return undefined;
  if (key in o) return o[key];
  for (const v of Object.values(o)) {
    const r = pick(v, key, depth + 1);
    if (r !== undefined) return r;
  }
  return undefined;
}

/**
 * La presencia de Valorant (el «private» en base64 de /chat/v4/presences) → {loop, map, queue, ally, enemy}: «MENUS»,
 * «PREGAME» (eligiendo agente) o «INGAME»; el mapa y el modo; el marcador de su equipo y del otro.
 */
function valorantState(priv) {
  let o = priv;
  if (typeof priv === "string") {
    try {
      o = JSON.parse(Buffer.from(priv, "base64").toString("utf8"));
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== "object") return null;
  const loop = String(pick(o, "sessionLoopState") ?? "").toUpperCase();
  if (!loop) return null;
  const num = (k) => (Number.isFinite(Number(pick(o, k))) ? Number(pick(o, k)) : null);
  return {
    loop,
    map: mapName(pick(o, "matchMap")),
    queue: QUEUES[String(pick(o, "queueId") ?? "").toLowerCase()] ?? "",
    custom: String(pick(o, "provisioningFlow") ?? "") === "CustomGame",
    ally: num("partyOwnerMatchScoreAllyTeam"),
    enemy: num("partyOwnerMatchScoreEnemyTeam"),
  };
}

/** El lockfile del cliente de Riot (nombre:pid:puerto:clave:protocolo), o null si no está abierto. */
function riotLock() {
  const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
  try {
    const [, , port, password, protocol] = fs.readFileSync(path.join(base, "Riot Games", "Riot Client", "Config", "lockfile"), "utf8").trim().split(":");
    return port && password ? { port: Number(port), password, protocol } : null;
  } catch {
    return null;
  }
}

/** Una pregunta a la API local de Riot (127.0.0.1, con su certificado propio: solo vale ese). */
function riot(lock, route) {
  return new Promise((resolve) => {
    const req = https.get(
      { host: "127.0.0.1", port: lock.port, path: route, rejectUnauthorized: false, timeout: 2500, headers: { Authorization: `Basic ${Buffer.from(`riot:${lock.password}`).toString("base64")}` } },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (body += c));
        res.on("end", () => {
          try {
            resolve(res.statusCode === 200 ? JSON.parse(body) : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

/** Cómo va su partida de Valorant, o null (sin el cliente abierto o sin poder saberlo). */
async function valorant() {
  const lock = riotLock();
  if (!lock) return null;
  const session = await riot(lock, "/chat/v1/session");
  const presences = await riot(lock, "/chat/v4/presences");
  const me = presences?.presences?.find((p) => p.puuid === session?.puuid && p.product === "valorant");
  return me?.private ? valorantState(me.private) : null;
}

// ── Lo que enseña la isla ─────────────────────────────────────────────────────

/** «7–5» (su equipo primero). */
const score = (v) => (v && v.ally != null && v.enemy != null ? `${v.ally}–${v.enemy}` : "");

/**
 * La actividad del juego para la isla: {id, kind: "game", app, title, text, trail, sub, result?}. `ended` es el
 * resultado de la partida que acaba de terminar ({ally, enemy}), un momento.
 */
function gameAct({ name, gpu: g = null, cpu = null, val = null, ended = null }) {
  const pc = [g ? `Gráfica ${g.temp} °C · ${g.use} %` : "", cpu != null ? `Procesador ${cpu} %` : ""].filter(Boolean).join(" · ");
  const hot = g ? `${g.temp}°` : cpu != null ? `${cpu} %` : "";
  const act = { id: "game", kind: "game", app: name, title: "", text: "", trail: hot, sub: pc || null, canOpen: false };
  if (ended && ended.ally != null && ended.enemy != null) {
    // Con lo último que vio empatado (la última ronda puede no haberse visto), no se sabe quién ganó.
    const r = ended.ally > ended.enemy ? "win" : ended.ally < ended.enemy ? "loss" : null;
    const title = [ended.map, ended.queue].filter(Boolean).join(" · ");
    if (!r) return { ...act, title, text: "Partida terminada", trail: score(ended) };
    return { ...act, title, text: r === "win" ? "¡Victoria!" : "Derrota", trail: score(ended), result: r };
  }
  if (val) {
    const where = [val.map, val.custom ? "Personalizada" : val.queue].filter(Boolean).join(" · ");
    if (val.loop === "INGAME") return { ...act, title: where, text: score(val) ? `${score(val)} en rondas` : "En partida", trail: score(val) || hot };
    if (val.loop === "PREGAME") return { ...act, title: where, text: "Eligiendo agente" };
    return { ...act, text: "En el menú" };
  }
  return { ...act, text: "Jugando" };
}

module.exports = { gameName, parseGpu, gpu, cpuUse, valorantState, valorant, mapName, gameAct, score };
