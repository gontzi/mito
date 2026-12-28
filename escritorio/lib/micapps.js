// Los programas que usan (o han usado) el micrófono o la cámara, y cuáles son una llamada: lo que se elige en
// Ajustes › Llamadas. Los apunta el vigía (vigia.js, «who») según los ve, y los de antes salen del registro de Windows.
// Sin elegir nada, cada uno va por lo que es (devices.js, kindOf): un grabador de clips, un juego u otra IA no son una
// llamada; el resto, sí. La lista se queda en este PC. Sin Electron, para poder probarlo.
const { kindOf, isMine, idOf } = require("./devices");

/** Los de la tienda que solo se conocen por su paquete («MSTeams», «WhatsAppDesktop»), con su nombre de verdad. */
const NAMES = { msteams: "Microsoft Teams", "ms-teams": "Microsoft Teams", whatsappdesktop: "WhatsApp", "whatsapp.root": "WhatsApp", windowscamera: "Cámara", windowssoundrecorder: "Grabadora de sonidos", cbs: "Dictado de Windows", immersivecontrolpanel: "Configuración de Windows", chrome: "Google Chrome", msedge: "Microsoft Edge", brave: "Brave", nvcontainer: "NVIDIA", discord: "Discord", zoom: "Zoom" };
const MAX = 80;

function prettyName({ exe, name }) {
  const short = idOf(exe).split(".").pop();
  return NAMES[idOf(exe)] ?? NAMES[short] ?? (String(name ?? "").trim() || String(exe).replace(/(-win(64|gdk)-shipping)?\.exe$/i, "").split(".").pop());
}

/** load(): lo guardado ({id: {exe, name, path, pkg, at}}); save(datos). */
function createMicApps({ load, save, self, now = Date.now }) {
  let apps = {};
  try {
    apps = load() ?? {};
  } catch {}
  let live = new Set();

  /** El id de un programa: por su ejecutable, o por su paquete si es de la tienda y ya se sabe cuál es. */
  function find(raw) {
    const id = idOf(raw);
    if (apps[id]) return id;
    return Object.keys(apps).find((k) => apps[k].pkg && apps[k].pkg.toLowerCase() === id) ?? id;
  }

  /** Lo que el vigía cuenta de un programa. Devuelve el id que tenía antes si ahora se sabe que es otro (paquete → ejecutable). */
  function note({ exe, name = "", path = "", pkg = "", at = 0 }) {
    if (!exe || isMine(exe, self)) return null;
    const id = idOf(exe);
    // Del registro llega el paquete entero («MSTeams_8wekyb…»); ya visto con su ejecutable, es ese.
    const known = find(id);
    let was = null;
    if (path && pkg && known === id && apps[pkg.toLowerCase()] && pkg.toLowerCase() !== id) {
      was = pkg.toLowerCase();
      at = Math.max(at, apps[was].at);
      delete apps[was];
    }
    const old = apps[known];
    apps[known] = { exe: old?.path ? old.exe : exe, name: name || old?.name || "", path: path || old?.path || "", pkg: pkg || old?.pkg || "", at: Math.max(at || now(), old?.at ?? 0) };
    const ids = Object.keys(apps);
    if (ids.length > MAX) for (const k of ids.sort((a, b) => apps[a].at - apps[b].at).slice(0, ids.length - MAX)) if (!live.has(k)) delete apps[k];
    save(apps);
    return was;
  }

  /** Quién lo tiene ahora (los nombres del vigía). Los que se van se quedan con la hora de ahora. */
  function using(raw) {
    const next = new Set(raw.filter((r) => !isMine(r, self)).map(find));
    let changed = false;
    for (const id of new Set([...next, ...live])) {
      if (next.has(id) && live.has(id)) continue;
      changed = true;
      apps[id] = { ...(apps[id] ?? { exe: raw.find((r) => find(r) === id) ?? id, name: "", path: "", pkg: "" }), at: now() };
    }
    live = next;
    if (changed) save(apps);
    return changed;
  }

  /** ¿Es una llamada? Lo que se haya elegido o, si no, por lo que es. */
  function counts(raw, choice = {}) {
    if (isMine(raw, self)) return false;
    const id = find(raw);
    return typeof choice[id] === "boolean" ? choice[id] : kindOf(raw, apps[id]) === "call";
  }

  /** Para Ajustes: primero los que lo tienen abierto, luego por cuándo lo usaron. */
  const list = (choice = {}) =>
    Object.entries(apps)
      .map(([id, a]) => ({ id, name: prettyName(a), kind: kindOf(a.exe, a), live: live.has(id), at: a.at, on: counts(id, choice), chosen: typeof choice[id] === "boolean" }))
      .sort((a, b) => b.live - a.live || b.at - a.at);

  return { note, using, counts, list, find, data: () => apps };
}

module.exports = { createMicApps, prettyName };
