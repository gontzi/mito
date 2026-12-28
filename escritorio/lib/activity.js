// Lo que está haciendo Anselmo en el PC, para que Mito reaccione: juega, ve un vídeo, programa, trabaja, chatea o se
// ha ido. Windows dice qué ventana tiene delante (el programa y su título) y cuánto lleva sin tocar el teclado ni el
// ratón. Todo se queda aquí: a la isla solo le llega la categoría («game», «video»…), nunca el título ni el programa.

/**
 * Una línea del vigía (vigia.js): «fg <programa>\t<ruta>\t<título>\t<1 si lleva 10 min sin tocar nada>\t<1 si es un
 * juego a pantalla completa>», o «ps <programa>|<ruta><<programa>|<ruta>…», los programas con ventana (también los de
 * detrás y los minimizados), para saber si hay un juego abierto aunque no esté delante → {proc, path, title, away,
 * fullGame} (la ventana de delante), {apps: [{proc, path}]} (los programas con ventana) o null.
 */
function parse(line) {
  const l = String(line).replace(/\r$/, "");
  if (l.startsWith("ps ")) {
    const apps = l.slice(3).split("<").filter(Boolean).map((a) => {
      const [proc = "", path = ""] = a.split("|");
      return { proc: proc.trim(), path: path.trim() };
    });
    return { apps };
  }
  if (!l.startsWith("fg ")) return null;
  const [proc = "", path = "", title = "", away = "0", full = "0"] = l.slice(3).split("\t");
  return { proc: proc.trim(), path: path.trim(), title: title.trim(), away: away.trim() === "1", fullGame: full.trim() === "1" };
}

const BROWSERS = new Set(["chrome", "msedge", "firefox", "brave", "opera", "opera_gx", "vivaldi", "arc", "zen", "librewolf", "waterfox", "thorium"]);
const GAMES = new Set([
  "valorant", "valorant-win64-shipping", "leagueoflegends", "league of legends", "fortniteclient-win64-shipping", "cs2", "csgo", "dota2",
  "rocketleague", "overwatch", "r5apex", "r5apex_dx12", "genshinimpact", "zenlesszonezero", "starrail", "minecraft", "javaw", "robloxplayerbeta",
  "eldenring", "gta5", "gta5_enhanced", "rdr2", "cyberpunk2077", "witcher3", "bg3", "bg3_dx11", "hollow_knight", "stardew valley", "terraria",
  "fc25", "fc26", "eafc25", "eafc26", "rainbowsix", "destiny2", "pathofexile", "pathofexile_x64", "diablo iv", "wow", "hearthstone", "deadlock", "marvel-win64-shipping",
]);
/** Unreal Engine (Valorant, Fortnite, Marvel Rivals y casi todos los de ese motor): «<juego>-Win64-Shipping». */
const UNREAL = /-win(64|gdk)-shipping$/;
/** Lanzadores y lo que va con ellos (muchos están abiertos siempre): no son el juego. */
const LAUNCHERS = /launcher|crashhandler|crashreport|unitycrash|easyanticheat|battleye|steamwebhelper|^steam$|steamservice|riotclient|riot client|vanguard|vgtray|epicwebhelper|epiconlineservices|ubisoftconnect|^upc$|uplaywebcore|eadesktop|eabackgroundservice|galaxyclient|overwolf|battle\.net|socialclub|rockstarservice|^playrdr2$|^playgtav$|^agent$|setup|install|update|redist|dxsetup|uninst/;
const VIDEO = new Set(["vlc", "mpc-hc", "mpc-hc64", "mpc-be", "mpc-be64", "potplayermini", "potplayermini64", "mpv", "wmplayer", "video.ui", "netflix", "disneyplus", "primevideo", "plex", "stremio", "kodi", "jellyfin media player"]);
const CODE = new Set([
  "code", "code - insiders", "cursor", "windsurf", "zed", "devenv", "idea64", "pycharm64", "webstorm64", "rider64", "clion64", "goland64", "phpstorm64",
  "studio64", "sublime_text", "notepad++", "windowsterminal", "wt", "powershell", "pwsh", "cmd", "wezterm-gui", "alacritty", "githubdesktop", "gitkraken", "claude", "postman",
]);
const WORK = new Set(["winword", "excel", "powerpnt", "onenote", "notion", "obsidian", "acrobat", "acrord32", "figma", "affinity", "photoshop", "illustrator", "lightroom", "blender", "logseq", "anytype"]);
const CHAT = new Set(["whatsapp", "whatsapp.root", "telegram", "discord", "signal", "slack", "messenger", "ms-teams", "teams", "element", "beeper"]);

const VIDEO_TITLE = /youtube(?! music)|netflix|twitch|prime video|disney\+|\bhbo\b|\bmax\b|crunchyroll|filmin|movistar plus|atresplayer|rtve play|mitele|vimeo|skyshowtime|apple tv/i;
const CODE_TITLE = /github|gitlab|stack overflow|localhost:|127\.0\.0\.1|codesandbox|stackblitz|vercel|cloudflare dashboard|supabase/i;
const WORK_TITLE = /google docs|documentos de google|hojas de cálculo|google sheets|presentaciones de google|google slides|notion|figma|canva|miro|overleaf/i;
const CHAT_TITLE = /whatsapp|telegram web|discord|slack|messenger|instagram/i;

/**
 * La ventana de delante → lo que hace: «game», «video», «code», «work», «chat», «self» (Mito mismo: no cambia nada) o
 * null (el escritorio, el explorador, una web cualquiera).
 */
function classify({ proc = "", path = "", title = "" } = {}) {
  const p = proc.toLowerCase().replace(/\.exe$/, "");
  const where = path.toLowerCase().replace(/\//g, "\\");
  if (!p) return null;
  if (p === "mito" || (p === "electron" && /\\escritorio\\/.test(where))) return "self";
  if (GAMES.has(p) || UNREAL.test(p) || /\\steamapps\\common\\|\\epic games\\|\\riot games\\|\\gog galaxy\\games\\|\\xboxgames\\|\\ubisoft game launcher\\games\\|\\ea games\\|\\rockstar games\\|\\amazon games\\library\\|\\itch\\apps\\/.test(where)) {
    if (!LAUNCHERS.test(p)) return "game";
  }
  if (VIDEO.has(p)) return "video";
  if (CODE.has(p)) return "code";
  if (WORK.has(p)) return "work";
  if (CHAT.has(p)) return "chat";
  if (BROWSERS.has(p)) {
    if (VIDEO_TITLE.test(title)) return "video";
    if (WORK_TITLE.test(title)) return "work";
    if (CHAT_TITLE.test(title)) return "chat";
    if (CODE_TITLE.test(title)) return "code";
  }
  return null;
}

/** Entre los programas con ventana (delante, detrás o minimizados), el primer juego, o null. */
const gameOpen = (apps) => (apps ?? []).find((a) => classify(a) === "game") ?? null;

/**
 * Lo que hace, de la ventana de delante y los programas abiertos. Con un juego abierto (aunque mire otra cosa en la
 * otra pantalla o esté entre partidas) o un juego a pantalla completa delante, juega; salvo que tenga un vídeo
 * delante. Si no, lo de la ventana de delante («self», Mito mismo: lo decide quien llama).
 */
function doing(fg, apps) {
  const c = classify(fg ?? {});
  if (c === "video" || c === "self") return c;
  if (gameOpen(apps) || fg?.fullGame) return "game";
  return c;
}

module.exports = { parse, classify, gameOpen, doing, GAMES, UNREAL };
