// La ventana de Ajustes, con el mismo diseño que la app del móvil (movil/…/MainActivity.kt y Nothing.kt) pero hecha
// para el escritorio: a la izquierda, la barra con las secciones; a la derecha, la elegida («Inicio» dice cómo está
// todo). Pinta lo que dice el proceso principal (window.ajustes.get) y le manda cada cambio. Todo con textContent; los
// dibujos son matrices de puntos.

const api = window.ajustes;
const RED = "#d71921";

// ── Los dibujos en puntos (Dots en Nothing.kt) ──────────────────────────────

/** Los iconos de las secciones, 7×7: «#» encendido, «r» rojo, «.» apagado (se ve poco) y « » nada. */
const ICONS = {
  inicio: ["...#...", "..###..", ".#####.", "#######", ".#...#.", ".#...#.", ".#####."],
  isla: [".......", ".......", ".#####.", "#####r#", ".#####.", ".......", "......."],
  notificaciones: ["...#...", "..###..", ".#####.", ".#####.", ".#####.", "#######", "...#..."],
  voz: ["...#...", "...#.#.", ".#.#.#.", ".#.#.#.", ".#.#.#.", "...#.#.", "...#..."],
  conexion: ["#..#..#", ".#.#.#.", "..###..", "#######", "..###..", ".#.#.#.", "#..#..#"],
  pc: ["#######", "#.....#", "#.....#", "#######", "...#...", "..###..", "......."],
  // El otro lado del enlace, en el PC: el móvil (en el móvil, el PC).
  movil: [".#####.", ".#...#.", ".#...#.", ".#...#.", ".#...#.", ".##.##.", ".#####."],
  // Las llamadas grabadas: el auricular, con el punto rojo de grabar.
  llamadas: ["##....r", "###....", "##.....", ".##....", "..##.##", "...####", "....###"],
  apariencia: ["..###..", ".#.###.", "#..####", "#..####", "#..####", ".#.###.", "..###.."],
  acerca: ["...#...", ".......", "..##...", "...#...", "...#...", "...#...", "..###.."],
};
const CHEVRON = ["#..", ".#.", "..#", ".#.", "#.."];

/** La isla vista en puntos: una píldora, con la cámara en medio (hueco si está en marcha, roja si falta algo). */
function islandArt(on, warn) {
  const w = 27;
  const h = 9;
  const cx = Math.floor(w / 2);
  const cy = Math.floor(h / 2);
  const rows = [];
  for (let y = 0; y < h; y++) {
    let r = "";
    for (let x = 0; x < w; x++) {
      const nx = Math.min(Math.max(x, 4), w - 5);
      const d = Math.hypot(x - nx, y - cy);
      r += d > 4.4 ? " " : x === cx && y === cy ? (warn ? "r" : " ") : on ? "#" : ".";
    }
    rows.push(r);
  }
  return rows;
}

/** El PC y el móvil, con los puntos que van de uno a otro (encendidos si están conectados). */
function linkArt(on) {
  const b = on ? "#" : ".";
  return [
    "###########       #####",
    "#.........#       #...#",
    "#.........#       #...#",
    `#.........# ${b} ${b} ${b} #...#`,
    "#.........#       #...#",
    "###########       #...#",
    "     #            #...#",
    "   #####          #####",
  ];
}

/** La curva de todas las animaciones (EASE en Nothing.kt): cubic-bezier(0.2, 0, 0, 1). */
function ease(t) {
  // Bézier de x(s)=t por Newton; y(s) después.
  const [x1, y1, x2, y2] = [0.2, 0, 0, 1];
  const bx = (s) => 3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s ** 2 * x2 + s ** 3;
  const by = (s) => 3 * (1 - s) ** 2 * s * y1 + 3 * (1 - s) * s ** 2 * y2 + s ** 3;
  let s = t;
  for (let i = 0; i < 8; i++) {
    const dx = (bx(s + 1e-4) - bx(s)) / 1e-4 || 1;
    s = Math.min(1, Math.max(0, s - (bx(s) - t) / dx));
  }
  return by(s);
}
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * Una matriz de puntos en un canvas: cada fila una cadena. Con reveal, aparece de izquierda a derecha (cada columna se
 * enciende un poco después que la anterior), como en el móvil.
 */
function dots(rows, pitch, ink = "--text", { dim = 0.13, reveal = false, delay = 0 } = {}) {
  const cols = Math.max(...rows.map((r) => r.length));
  const c = document.createElement("canvas");
  const dpr = window.devicePixelRatio || 1;
  const w = Math.ceil(cols * pitch) + 1;
  const h = Math.ceil(rows.length * pitch) + 1;
  c.width = w * dpr;
  c.height = h * dpr;
  c.style.width = `${w}px`;
  c.style.height = `${h}px`;
  c.setAttribute("aria-hidden", "true");
  const ctx = c.getContext("2d");
  ctx.scale(dpr, dpr);
  const color = ink.startsWith("--") ? css(ink) : ink;
  const draw = (rv) => {
    ctx.clearRect(0, 0, w, h);
    const span = cols + 6;
    rows.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === " ") return;
        const t = Math.min(1, Math.max(0, (rv * span - x) / 6));
        ctx.fillStyle = ch === "r" ? RED : color;
        ctx.globalAlpha = ch === "r" ? t : ch === "." ? dim : dim + (1 - dim) * t;
        ctx.beginPath();
        ctx.arc(x * pitch + pitch / 2, y * pitch + pitch / 2, pitch * 0.36, 0, Math.PI * 2);
        ctx.fill();
      }),
    );
    ctx.globalAlpha = 1;
  };
  if (!reveal || reduced.matches) draw(1);
  else {
    draw(0);
    const start = performance.now() + delay;
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / 650));
      draw(ease(t));
      if (t < 1 && c.isConnected !== false) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  return c;
}

/** Tres puntos que se encienden por turnos (DotsLoader): buscando, esperando… */
function loader() {
  const c = document.createElement("canvas");
  const dpr = window.devicePixelRatio || 1;
  c.width = 30 * dpr;
  c.height = 10 * dpr;
  c.style.width = "30px";
  c.style.height = "10px";
  c.setAttribute("aria-hidden", "true");
  const ctx = c.getContext("2d");
  ctx.scale(dpr, dpr);
  const ink = css("--text");
  const t0 = performance.now();
  const step = (now) => {
    if (!c.isConnected && now - t0 > 100) return;
    const t = (((now - t0) / 1100) * 3) % 3;
    ctx.clearRect(0, 0, 30, 10);
    for (let i = 0; i < 3; i++) {
      const d = Math.abs(((t - i + 3) % 3) - 0.5);
      ctx.fillStyle = i === 2 && t > 2 ? RED : ink;
      ctx.globalAlpha = 1 - Math.min(0.85, Math.max(0, d / 1.5));
      ctx.beginPath();
      ctx.arc(i * 10 + 5, 5, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return c;
}

// ── Piezas ───────────────────────────────────────────────────────────────────

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k === "style") e.style.cssText = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k) e.append(k);
  return e;
}

/** Texto en la tipografía de puntos. */
const dot = (text, size, color = "var(--text)") => el("div", { class: "doto", text, style: `font-size:${size}px;color:${color}` });
const mono = (text, color) => el("span", { class: "mono", text, style: color ? `color:${color}` : null });
const body = (text, color) => el("p", { class: "body", text, style: `margin:0;${color ? `color:${color}` : ""}` });

let list;
const add = (...nodes) => list.append(...nodes.filter(Boolean));
/** Lo que pinta fn (con add, section, note…), dentro de node en vez de en la sección. */
function into(node, fn) {
  const prev = list;
  list = node;
  try {
    fn();
  } finally {
    list = prev;
  }
  return node;
}
const section = (title) => add(el("div", { class: title ? "label mono" : "label bare mono", text: title }));
const note = (text, warn = false) => add(el("p", { class: "note", text, style: warn ? "margin:0;color:var(--red)" : "margin:0" }));
const space = (h) => el("div", { style: `height:${h}px;flex:none` });
const card = (cls = "") => el("div", { class: `card ${cls}` });

/** Una tarjeta con filas separadas por una línea fina. */
function group(...rows) {
  const g = card();
  rows.filter(Boolean).forEach((r, i) => {
    if (i) g.append(el("div", { class: "sep" }));
    g.append(r);
  });
  return g;
}

/** La fila: icono de puntos (si hay), título y línea gris, y lo de la derecha. */
function row({ icon, title, sub, right, danger, onClick, tag }) {
  const r = el(onClick ? "button" : "div", { class: `row${danger ? " danger" : ""}`, type: onClick ? "button" : null, onclick: onClick });
  if (icon) r.append(dots(ICONS[icon], 3.4, "--text", { dim: 0.18 }));
  r.append(el("span", { class: "texts" }, el("span", { class: "title", text: title }), sub && el("span", { class: "sub", text: sub })));
  if (right) r.append(el("span", { class: "right" }, right));
  if (tag) r.dataset.tag = tag;
  return r;
}

const chevron = () => dots(CHEVRON, 2.6, "--text2", { dim: 0 });

function nav(icon, title, sub, warn, to) {
  return row({ icon, title, sub, right: [warn && el("i", { class: "warn", "aria-label": "Falta algo" }), chevron()], onClick: () => go(to), tag: `nav-${to}` });
}

/** Una fila con su interruptor. */
function switchRow({ title, sub, on, onChange, enabled = true, tag }) {
  const sw = el("span", { class: `switch${on ? " on" : ""}` });
  const r = row({ title, sub, right: sw, onClick: () => {}, tag });
  r.setAttribute("role", "switch");
  r.setAttribute("aria-checked", String(on));
  if (!enabled) {
    r.classList.add("off");
    r.setAttribute("aria-disabled", "true");
  }
  r.onclick = () => {
    if (!enabled) return;
    const next = r.getAttribute("aria-checked") !== "true";
    sw.classList.toggle("on", next);
    r.setAttribute("aria-checked", String(next));
    onChange(next);
  };
  return r;
}

/** Un ajuste con su interruptor; al cambiarlo se guarda, y lo que depende de él se repinta cuando la bola ya ha llegado. */
const toggle = (key, title, sub, enabled = true) =>
  switchRow({
    title,
    sub,
    enabled,
    on: state.prefs[key] === true,
    onChange: (next) => {
      state.prefs[key] = next;
      set(key, next, 240);
    },
  });

/** Elegir uno de una lista: una fila por opción y el punto rojo en la elegida. */
function choices(key, options, selected) {
  return group(
    ...options.map((o) => {
      const on = String(o.value) === String(selected);
      const r = row({ title: o.label, right: el("span", { class: `radio${on ? " on" : ""}` }), onClick: on ? null : () => set(key, o.value) });
      r.setAttribute("role", "radio");
      r.setAttribute("aria-checked", String(on));
      if (on) r.setAttribute("tabindex", "0");
      return r;
    }),
  );
}

const action = (title, sub, onClick, danger = false) => row({ title, sub, right: danger ? null : chevron(), danger, onClick });
const info = (title, sub, value) => row({ title, sub, right: value != null && el("span", { class: "value", text: value, title: value }) });

/** Estado: el punto y la palabra. */
const stateTag = (text, color) => el("span", { class: "state mono", style: `color:${color}` }, el("i"), text);

function tile(name, value, warn, to) {
  // 40 como en el móvil; un atajo largo («CTRL+MAYÚS+M»), más pequeño para que quepa en la tarjeta.
  const size = Math.max(18, Math.min(40, Math.floor(160 / (value.length * 0.62))));
  return el("button", { class: "card tile", type: "button", onclick: () => go(to), "data-tag": `tile-${to}` }, mono(name), dot(value, size, warn ? RED : "var(--text)"));
}

/** Elegir una de varias: una píldora gris con la elegida en blanco (o negro). */
function segmented(options, selected, onPick) {
  return el(
    "div",
    { class: "seg", role: "group" },
    options.map(([key, name]) => el("button", { type: "button", "aria-pressed": String(key === selected), text: name, onclick: () => key !== selected && onPick(key) })),
  );
}

const pill = (label, cls, onClick) => el("button", { class: `pill ${cls}`, type: "button", text: label, onclick: onClick });
const primary = (label, onClick) => pill(label, "primary", onClick);
const secondary = (label, onClick) => pill(label, "secondary", onClick);

const loading = (text) => el("div", { class: "loading", role: "status" }, loader(), mono(text));

/** Encabezado de una sección: el título en puntos y una línea. */
function header(title, sub) {
  add(el("h1", { class: "doto head", text: title, style: "margin:0" }));
  if (sub) add(el("p", { class: "body lead", text: sub, style: "margin:0" }));
}

// ── Estado ──────────────────────────────────────────────────────────────────

const HOME = "inicio";
/** Los nombres de antes de las secciones, por si alguien los pide (la bandeja, avisos viejos). */
const ALIASES = { general: "pc", cuenta: "conexion", home: HOME };
/** La barra de secciones, en dos grupos: lo de Mito y lo de este PC. */
const NAV = [
  ["", [["inicio", "Inicio"], ["isla", "La isla"], ["notificaciones", "Notificaciones"], ["llamadas", "Llamadas"], ["voz", "Voz y sonido"], ["conexion", "Anselmo y Claude"], ["movil", "Enlace con el móvil"]]],
  ["MÁS", [["pc", "Este PC"], ["apariencia", "Apariencia"], ["acerca", "Acerca de Mito"]]],
];
const PAGES = NAV.flatMap(([, items]) => items.map(([id]) => id));

let state = null;
let page = HOME;
let forgetArmed = false;
let forgetTimer = 0;

const fromQuery = new URLSearchParams(location.search).get("s");
if (fromQuery) page = pageFor(fromQuery);
const callFromQuery = new URLSearchParams(location.search).get("llamada");

function pageFor(id) {
  const p = ALIASES[id] ?? id;
  return PAGES.includes(p) ? p : HOME;
}

const yes = (b) => (b ? "sí" : "no");
const connectorName = (s) => (s.account.connector === "claude" ? "Claude" : "Anselmo");
const themeName = (t) => ({ dark: "Oscuro", light: "Claro" })[t] ?? "Como el sistema";

// ── La barra de secciones ───────────────────────────────────────────────────

/** Las secciones que hay en este PC (sin enlace con el móvil o fuera de Windows, alguna menos). */
const shown = (s, id) => !((id === "movil" && !s.phone) || ((id === "notificaciones" || id === "llamadas") && !s.windows));
const visiblePages = (s) => PAGES.filter((id) => shown(s, id));
const missing = (s, id) => (id === "conexion" && !s.configured) || (id === "pc" && !s.shortcutLabel);

function sidebar(s) {
  const side = document.getElementById("side");
  const focused = side.contains(document.activeElement) ? document.activeElement.dataset.tag : null;
  side.replaceChildren(el("div", { class: "brand" }, dot("MITO", 44), mono(`v${s.version}`)));
  for (const [title, items] of NAV) {
    side.append(el("div", { class: "label mono", text: title || "AJUSTES" }));
    for (const [id, name] of items) {
      if (!shown(s, id)) continue;
      const here = id === page;
      side.append(
        el(
          "button",
          { class: "item", type: "button", "data-tag": `nav-${id}`, "aria-current": here ? "page" : null, onclick: () => go(id) },
          dots(ICONS[id], 2.8, here ? "--bg" : "--text", { dim: here ? 0.3 : 0.18 }),
          el("span", { text: name }),
          missing(s, id) && el("i", { class: "warn", "aria-label": "Falta algo" }),
        ),
      );
    }
  }
  side.append(el("div", { class: "side-foot" }, s.configured ? stateTag("EN MARCHA", "var(--text2)") : stateTag("SIN CLAVE", RED)));
  if (focused) side.querySelector(`[data-tag="${focused}"]`)?.focus({ preventScroll: true });
}

// ── Las secciones ───────────────────────────────────────────────────────────

const PANES = {
  /** Cómo está todo: la isla y su estado, tres cifras y lo que más se toca. */
  inicio(s) {
    header("INICIO", null);
    const hero = card("hero split");
    const [status, sub, target] = s.configured
      ? ["EN MARCHA", `La isla está conectada con ${connectorName(s)}. Púlsela${s.shortcutLabel ? ` o use ${s.shortcutLabel}` : ""} para abrirla.`, null]
      : ["SIN CLAVE", "La isla está encendida, pero falta decirle con quién habla.", "conexion"];
    const st = dot(status, 36, target ? RED : "var(--text)");
    st.classList.add("status");
    hero.append(
      dots(islandArt(true, !s.configured), 7, "--text", { reveal: true, delay: 80 }),
      el("div", { class: "texts" }, mono("ESTADO"), st, body(sub), target && primary("Poner la clave", () => go(target))),
    );
    add(hero);

    const d = s.phone?.device;
    add(
      el(
        "div",
        { class: "tiles" },
        tile("ATAJO", s.shortcutLabel ? s.shortcutLabel.toUpperCase().replace(/\s/g, "") : "NO", !s.shortcutLabel, "pc"),
        s.phone && tile("MÓVIL", !d ? "NO" : s.phone.connected ? "ON" : "OFF", false, "movil"),
        tile("SONIDO", s.prefs.sound ? "ON" : "OFF", false, "voz"),
      ),
    );

    section("A MANO");
    add(
      group(
        toggle("nowPlaying", "Lo que suena", "Spotify y los demás reproductores"),
        s.windows && toggle("notifications", "Notificaciones en la isla", "WhatsApp, Outlook, Discord y las webs"),
        toggle("voice", "Leer las respuestas en voz alta", "Mito contesta hablando, además de escribirlo"),
        toggle("atLogin", `Arrancar con ${s.osName}`, "Al entrar, la isla ya está arriba"),
      ),
    );
  },

  isla(s) {
    header("ISLA", "Mito vive en una isla negra arriba, en el centro de la pantalla, encima de todas las ventanas.");
    const art = card("art");
    art.append(dots(islandArt(true, !s.configured), 9, "--text", { reveal: true }));
    add(art);
    section("LO QUE ENSEÑA");
    add(
      group(
        toggle("nowPlaying", "Lo que suena", "Spotify y los demás reproductores"),
        toggle("detectCalls", "Llamadas", "Se da cuenta por el micrófono y la cámara; qué programas cuentan, en Llamadas"),
        s.windows && nav("llamadas", "Grabar las llamadas", s.prefs.callRecord ? "Se graban y se transcriben aquí" : "No se graban", false, "llamadas"),
        s.windows && nav("notificaciones", "Notificaciones", s.prefs.notifications ? "Salen de la isla" : "No salen en la isla", false, "notificaciones"),
      ),
    );
    if (s.windows) {
      section("CÓMO SE PORTA");
      add(
        group(
          toggle("hideFullscreen", "Esconderse a pantalla completa", "Con juegos, vídeos y presentaciones"),
          toggle("reactions", "Reaccionar a lo que hace", "Juega, ve un vídeo, programa, se ha ido…"),
        ),
      );
    }
    section("PRIVACIDAD");
    add(group(toggle("showInCaptures", "Salir en capturas", "Y al compartir pantalla o en directo")));
    note("Por defecto Mito no sale en capturas, llamadas ni directos de Discord u OBS. Actívelo para un directo; en las capturas que le pide a Mito sigue sin salir.");
  },

  notificaciones(s) {
    header("NOTIFICACIONES", "WhatsApp, Outlook, Discord y las webs salen de la isla, con Mito reaccionando.");
    section("EN LA ISLA");
    add(group(toggle("notifications", "Notificaciones en la isla", "Púlsela para abrir la notificación")));
    note("Para que no salgan dos veces, quite los banners de cada app en Configuración → Sistema → Notificaciones.");
    const d = s.phone?.device;
    if (d) {
      section("MÁS");
      add(group(nav("movil", "También las del móvil", s.prefs.phoneNotifs ? `Las de ${d.name} salen aquí` : "No se enseñan aquí", false, "movil")));
    }
  },

  voz(s) {
    header("VOZ Y SONIDO", "Cómo le avisa Mito y cómo se le habla.");
    section("AVISOS");
    add(
      group(
        toggle("sound", "Sonido al avisar", "Un toque suave cuando Mito se estira para contarle algo"),
        toggle("voice", "Leer las respuestas en voz alta", "Mito contesta hablando, además de escribirlo"),
      ),
    );
    if (s.windows) {
      section("HABLARLE");
      add(
        group(
          toggle("holdToTalk", "Mantener el atajo para hablarle", s.shortcutLabel ? `Mantenga ${s.shortcutLabel} y hable; al soltar, se lo manda` : "Primero elija un atajo (en Este PC)", Boolean(s.shortcutLabel)),
          toggle("wakeWord", "Despertarlo con «Hey Mito»", "«Oye Mito» también vale"),
        ),
      );
      note("«Hey Mito» lo escucha el reconocedor de voz de Windows, sin internet: el audio no sale del PC hasta que le habla de verdad. Se para durante las llamadas.");
    }
  },

  conexion(s) {
    header("CONEXIÓN", "Con quién habla Mito: Anselmo (su Worker) o Claude (con su clave de la API).");
    if (s.configured) {
      section("AHORA");
      add(
        group(
          info("Habla con", null, connectorName(s)),
          s.account.connector !== "claude" && s.account.url && info("Dirección", null, s.account.url.replace(/^https?:\/\//, "")),
          info("Clave", null, "Guardada, cifrada"),
          action("Cambiar la dirección o la clave", "Se escribe en la isla", () => act("change-key")),
        ),
      );
      note("La clave se guarda cifrada en este PC y solo la ve el proceso principal de Mito, nunca la isla.");
      return;
    }
    const c = card("hero");
    c.append(mono("ESTADO"));
    const st = dot("SIN CLAVE", 36, RED);
    st.classList.add("status");
    c.append(st, body("Con Anselmo: la dirección del Worker y la clave de Mito (en el panel de Anselmo, Ajustes → Mito en el escritorio). Con Claude: su clave de la API de Anthropic."));
    c.append(primary("Poner la clave", () => act("change-key")));
    add(c);
    note("Se escribe en la isla, que se abre al pulsar. Se guarda cifrada en este PC y la isla no la ve.");
  },

  /** El móvil: enlazarlo (con el código que sale en los dos) o, enlazado, lo que se comparte y olvidarlo. */
  movil(s) {
    header("ENLACE CON EL MÓVIL", "Por la Wi-Fi de casa, cifrado, sin pasar por internet.");
    const p = s.phone;
    const d = p.device;
    const on = Boolean(d && p.connected);
    // Abierto desde otra app (su paquete de Windows le da otra carpeta): el enlace es cosa del Mito normal.
    if (p.hostPackage) {
      note("Este Mito se ha abierto desde otra app y Windows le da otra carpeta de datos, así que no toca el enlace con el móvil (si enlazara aquí, el Mito de siempre se quedaría con la llave vieja). Ciérrelo y ábralo desde el menú Inicio.", true);
      return;
    }
    const art = card("art");
    art.append(dots(linkArt(on), 8, "--text", { reveal: true }));
    if (!d) {
      if (p.pairing) {
        art.append(space(22), loading("ESPERANDO AL MÓVIL…"));
        art.append(el("p", { class: "body center", style: "margin:0", text: "En el móvil: app Mito → Enlace con el PC → «Enlazar con el PC» (da igual cuál pulse antes). Se enlazan solos." }));
      } else {
        art.append(el("div", { class: "doto center", text: "SIN ENLAZAR", style: "font-size:30px;padding:20px 0 6px" }));
        art.append(el("p", { class: "body center", style: "margin:0", text: "Las notificaciones del móvil salen también en la isla, y lo que copia en uno se puede pegar en el otro." }));
      }
      add(art);
      if (p.pairing) add(el("div", { class: "mt" }, secondary("Cancelar", () => act("pair-no"))));
      else add(el("div", { class: "mt" }, primary("Enlazar con el móvil", () => act("pair"))));
      note("La primera vez, Windows pregunta si Mito puede usar la red: hace falta que sí (si la red es pública, también en redes públicas).");
      return;
    }
    art.append(el("div", { class: "doto center", text: on ? "CONECTADO" : "SIN CONEXIÓN", style: `font-size:30px;padding:20px 0 4px;color:${on ? "var(--text)" : "var(--text2)"}` }));
    art.append(el("div", { class: "mono center", text: d.name.toUpperCase() }));
    add(art);
    if (!on && p.mismatch) note("El móvil se conecta con otra llave (se ha vuelto a enlazar con otro PC, o con otra copia de Mito en este). Pulse «Olvidar el móvil» y vuelva a enlazarlos: en el móvil, «Enlace con el PC».", true);
    note(on ? "Lo que copia en uno se pega en el otro. Los archivos se mandan desde la bandeja («Mandar archivos al móvil…») o arrastrándolos a la isla; los del móvil llegan a Descargas." : "Se conecta solo cuando los dos están en la misma Wi-Fi y la app Mito del móvil está activa.");
    section("LO QUE SE COMPARTE");
    add(
      group(
        toggle("phoneNotifs", "Sus notificaciones en la isla", "Descartarlas aquí las quita en el móvil"),
        toggle("sharedClip", "Portapapeles compartido", "Lo copiado en uno se pega en el otro"),
        toggle("phoneRoute", "Avisos solo donde está", "Usando el PC, el móvil no estira su isla; con el móvil en la mano, aquí solo un saltito"),
        toggle("callPause", "Pausar la música con una llamada", "Al sonar el móvil se pausa lo que suena aquí, y sigue al colgar"),
      ),
    );
    note("Las contraseñas de los gestores de contraseñas no se pasan.");
    section("");
    add(
      group(
        action(forgetArmed ? "Pulse otra vez para olvidarlo" : "Olvidar el móvil", null, () => {
          if (!forgetArmed) {
            forgetArmed = true;
            render();
            clearTimeout(forgetTimer);
            forgetTimer = setTimeout(() => {
              forgetArmed = false;
              if (page === "movil") render();
            }, 3500);
          } else {
            forgetArmed = false;
            act("forget");
          }
        }, true),
      ),
    );
  },

  /** Lo de este PC: arrancar con el sistema, el atajo y la pantalla (en el móvil, sus permisos). */
  pc(s) {
    header("ESTE PC", "Cómo arranca Mito, cómo se abre y en qué pantalla está.");
    section("ARRANQUE");
    add(group(toggle("atLogin", `Arrancar con ${s.osName}`, "Al entrar, la isla ya está arriba")));
    section("ATAJO PARA ABRIR");
    add(choices("shortcut", s.shortcuts.filter((o) => o.value !== ""), s.prefs.shortcut ?? ""));
    note(s.prefs.shortcut ? "Abre y cierra la isla desde cualquier sitio. Si otra app tiene el elegido, Mito coge el siguiente libre." : "Todos los atajos los está usando otra app: elija otro cuando se libere.");
    if (s.displays.length > 1) {
      section("PANTALLA");
      add(choices("display", s.displays, s.prefs.display));
    }
  },

  apariencia(s) {
    header("APARIENCIA", "Cómo se ven la isla y esta ventana.");
    section("ESTILO DE LA ISLA");
    add(segmented([["mito", "Mito"], ["nothing", "Nothing"]], s.prefs.look, (v) => set("look", v)));
    note(
      s.prefs.look === "nothing"
        ? "Como esta ventana: negro y blanco, el rojo para lo que está pasando, las cifras en puntos y Mito hecho de puntos."
        : "La de siempre: como la Dynamic Island, con los colores de Apple y Mito en crema.",
    );
    section("ESTA VENTANA");
    add(
      segmented([["system", "Sistema"], ["dark", "Oscuro"], ["light", "Claro"]], s.theme, (t) => {
        // El cambio de tema, de un golpe suave.
        list.classList.add("fade");
        setTimeout(() => set("theme", t).finally(() => list.classList.remove("fade")), 120);
      }),
    );
  },

  /** Las llamadas grabadas: la lista o, si se ha abierta una, su vídeo y lo que se dijo. */
  llamadas(s) {
    if (callView) return callPane(callView);
    header("LLAMADAS", "Cuando está en una llamada en este PC (Teams, Meet, WhatsApp…), Mito la graba y, al colgar, la transcribe aquí mismo, sin nube. Nada sale del PC salvo lo que le pregunte a Anselmo.");
    add(
      group(
        toggle("callRecord", "Grabar y transcribir las llamadas", "Su voz y la del otro lado, cada una por su lado"),
        toggle("callScreen", "Grabar también la pantalla", s.prefs.callScreen ? "La llamada en vídeo (MP4)" : "Solo el sonido (MP4)", s.prefs.callRecord),
        toggle("callSend", "Mandársela a Anselmo", "Al guardar los nombres (o a los 15 min): la tiene para responder «¿quién dijo…?» y apunta lo acordado", s.prefs.callRecord),
      ),
    );
    note("Graba todo lo que suena en el PC, no solo la llamada: mejor sin música ni vídeos a la vez. Los vídeos van a Vídeos › Mito › Llamadas.");
    section("QUÉ CUENTA COMO LLAMADA");
    const apps = el("div", { class: "calls-box" });
    add(apps);
    paintMicApps(apps, s.prefs.detectCalls);
    api.mic().then((l) => {
      micList = l ?? [];
      paintMicApps(apps, s.prefs.detectCalls);
    });
    section("GRABADAS");
    const box = el("div", { class: "calls-box" }, loading("CARGANDO"));
    add(box);
    api.calls().then((list) => {
      if (!box.isConnected) return;
      if (!list?.length) return box.replaceChildren(card("empty").appendChild(body("Aún no hay ninguna. La próxima llamada del PC saldrá aquí al colgar.")).parentNode);
      box.replaceChildren(
        group(
          ...list.map((c) =>
            row({
              title: c.name,
              sub: [callWhen(c.since), callMins(c), c.status === "done" ? c.preview || "Sin nada que transcribir" : CALL_STATE[c.status]].filter(Boolean).join(" · "),
              right: [c.status !== "done" && el("i", { class: c.status === "error" ? "warn" : "warn busy", "aria-label": CALL_STATE[c.status] }), chevron()],
              onClick: () => openCall(c.id),
              tag: `call-${c.id}`,
            }),
          ),
        ),
      );
    });
  },

  acerca(s) {
    header("ACERCA DE", null);
    const c = card("art");
    c.style.padding = "30px 20px 26px";
    c.append(dots(islandArt(true, false), 6, "--text", { reveal: true }));
    c.append(el("div", { class: "doto center", text: "MITO", style: "font-size:52px;padding-top:16px" }));
    c.append(el("div", { class: "mono center", text: `VERSIÓN ${s.version}` }));
    add(c);
    section("");
    add(group(updateRow(s.update)));
    section("");
    add(
      group(
        info("Habla con", null, s.configured ? connectorName(s) : "Nadie aún"),
        info("La clave", "Cifrada en este PC; la isla nunca la ve"),
        info("La isla", "La misma que en el móvil"),
      ),
    );
    section("TIPOGRAFÍA");
    add(group(info("Doto", "Tipografía de puntos de The Doto Project Authors, con licencia SIL Open Font License 1.1")));
  },
};

// ── Los programas que usan el micrófono o la cámara, y cuáles cuentan como llamada ──
let micList = null;
let micAll = false;
let micSaved = 0;
const MIC_FEW = 6;
/** Por qué uno viene apagado (o qué es, si se enciende). */
const MIC_KIND = { recorder: "graba la pantalla o el sonido", game: "juego", ai: "se habla con una IA", dictation: "dictado", sound: "arregla el sonido del micrófono", windows: "de Windows", discord: "canales de voz" };

function micWhen(at) {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return "Hoy";
  if (days === 1) return "Ayer";
  if (days < 7) return `Hace ${days} días`;
  const d = new Date(at);
  return d.toLocaleDateString("es-ES", { day: "numeric", month: "long", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}

function paintMicApps(box, detect) {
  if (!box.isConnected || !micList) return;
  if (!detect) return box.replaceChildren(group(info("Mito no está atento a las llamadas", "Se enciende en La isla › Llamadas")));
  if (!micList.length) return box.replaceChildren(group(info("Aún ninguno", "Los programas salen aquí solos en cuanto usan el micrófono o la cámara")));
  // Lo que está en uso y lo elegido a mano, siempre a la vista.
  const few = micList.filter((a, i) => micAll || i < MIC_FEW || a.live || a.chosen);
  const more = micList.length - few.length;
  const keep = box.contains(document.activeElement) ? document.activeElement.dataset.tag : null;
  box.replaceChildren(
    group(
      ...few.map((a) => {
        const kind = MIC_KIND[a.kind];
        const when = a.live ? "Usándolo ahora" : micWhen(a.at);
        return switchRow({
          title: a.name,
          sub: kind ? `${when} · ${kind}` : when,
          on: a.on,
          tag: `mic-${a.id}`,
          onChange: async (on) => {
            a.on = on;
            micSaved = Date.now();
            micList = (await api.micSet(a.id, on)) ?? micList;
          },
        });
      }),
      more > 0 && action(`Ver ${more} más`, "Todos los que han usado el micrófono o la cámara en este PC", () => ((micAll = true), paintMicApps(box, detect))),
    ),
    el("p", { class: "note", text: "Lo encendido sale en la isla y se graba. Lo apagado, ni una cosa ni la otra. Los programas nuevos salen aquí solos." }),
  );
  if (keep) box.querySelector(`[data-tag="${CSS.escape(keep)}"]`)?.focus({ preventScroll: true });
}

/** La fila de las actualizaciones: lo que está haciendo y, si toca, el botón (buscar otra vez o reiniciar). */
function updateRow(u) {
  const value = (text) => el("span", { class: "value", text });
  if (!u) return info("Actualizaciones", "Solo en la versión instalada");
  switch (u.state) {
    case "ready":
      return row({ title: `La ${u.version} está lista`, sub: "Se instala sola cuando deje el PC un rato, o ahora", right: value("Reiniciar"), onClick: () => act("update-install"), tag: "update-install" });
    case "downloading":
      return info(`Bajando la ${u.version}`, "Por detrás, sin cortar nada", `${u.percent ?? 0} %`);
    case "store":
      return info("Actualizaciones", "Las trae la Microsoft Store");
    case "checking":
      return info("Actualizaciones", "Mirando si hay una nueva…");
    case "error":
      return row({ title: "No se pudo mirar si hay una nueva", sub: "Sin internet o GitHub no responde; lo vuelve a intentar solo", right: value("Reintentar"), onClick: () => act("update-check"), tag: "update-check" });
    case "current":
      return row({ title: "Está al día", sub: "Mira solo si hay una nueva cada pocas horas", right: value("Buscar"), onClick: () => act("update-check"), tag: "update-check" });
    default:
      return row({ title: "Actualizaciones", sub: "Mira solo si hay una nueva cada pocas horas", right: value("Buscar"), onClick: () => act("update-check"), tag: "update-check" });
  }
}

// ── Una llamada: el vídeo y, al lado, lo que se dijo; lo que se dice ahora, marcado ──

const CALL_STATE = { recording: "Grabando…", pending: "Esperando para transcribir", transcribing: "Transcribiendo…", error: "No se pudo transcribir" };
/** La llamada abierta (lo que devuelve api.call), o null en la lista. */
let callView = null;
let askBusy = false;
let removeArmed = false;

function callWhen(iso) {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Hoy, ${time}`;
  if (d.toDateString() === new Date(now.getTime() - 86_400_000).toDateString()) return `Ayer, ${time}`;
  return `${d.toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}
const callMins = (c) => (c.seconds ? `${Math.max(1, Math.round(c.seconds / 60))} min` : "");
const speakerLabel = (l, names = {}) => (l.who === "me" ? "YO" : l.speaker ? (names?.[l.speaker] || `PERSONA ${l.speaker}`).toUpperCase() : "ELLOS");
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const fileUrl = (p) => `file:///${p.replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/").replace(/^([A-Za-z])%3A/, "$1:")}`;

/** El vídeo de la llamada abierta a pantalla completa, o no (lo pone callPane), y sus controles. */
let setTheater = () => {};
let callPlayer = null;
// Con una llamada abierta: F, pantalla completa; Esc, salir; espacio o K, reproducir o parar; ← →, 5 s; M, silencio.
document.addEventListener("keydown", (e) => {
  if (!callView || e.ctrlKey || e.altKey || e.metaKey || e.target.matches?.("input, textarea")) return;
  const on = document.body.classList.contains("theater");
  const media = document.querySelector(".media video, .media audio");
  const onControl = e.target.matches?.("button, [role=button], [role=slider]");
  if (e.key === "Escape" && on) (e.preventDefault(), setTheater(false));
  else if (e.key === "f" || e.key === "F") (e.preventDefault(), setTheater(!on));
  else if (!media) return;
  else if ((e.key === " " && !onControl) || e.key === "k" || e.key === "K") (e.preventDefault(), callPlayer?.toggle());
  else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !onControl) {
    e.preventDefault();
    media.currentTime = Math.max(0, media.currentTime + (e.key === "ArrowLeft" ? -5 : 5));
  } else if (e.key === "m" || e.key === "M") (e.preventDefault(), (media.muted = !media.muted));
});
api.onFullScreen((on) => !on && document.body.classList.contains("theater") && setTheater(false));

async function openCall(id) {
  const c = await api.call(id);
  if (!c || c.error) return render();
  callView = c;
  removeArmed = false;
  document.getElementById("scroll").scrollTop = 0;
  render(true);
}

function closeCall() {
  setTheater(false);
  setTheater = () => {};
  callPlayer = null;
  callView = null;
  render(true);
}

function callPane(c) {
  add(el("button", { class: "back mono", type: "button", text: "‹ LLAMADAS", onclick: closeCall, "data-tag": "call-back" }));
  header(c.name.toUpperCase(), [callWhen(c.since), callMins(c), (c.apps ?? []).map((a) => a.replace(/\.exe$/i, "")).join(", ")].filter(Boolean).join(" · "));

  // El vídeo (o el sonido) y, debajo, lo que se dijo; lo que suena ahora, marcado, y al tocar una frase se va a ella.
  // Con sitio, en dos columnas: a la izquierda el vídeo, los nombres y lo demás; a la derecha, lo que se dijo.
  const grid = el("div", { class: "call-grid" });
  add(grid);
  const block = (name) => {
    const b = el("div", { class: `call-block call-${name}` });
    grid.append(b);
    return b;
  };
  const mediaBlock = block("media");
  const namesBlock = block("names");
  const linesBlock = block("lines");
  const askBlock = block("ask");
  const actionsBlock = block("actions");

  let media = null;
  let subs = null;
  const video = c.video && c.videoKind !== "audio";
  if (c.video) {
    media = el(video ? "video" : "audio", { class: video ? "call-video" : "call-audio", preload: "metadata", src: fileUrl(c.video), disablePictureInPicture: video || null });
    const theater = el("div", { class: `card media ${video ? "" : "sound"}` }, video ? el("div", { class: "screen" }, media) : media);
    // La pantalla completa es la del «teatro» entero, no solo la del vídeo: así cabe lo que se dijo debajo.
    const isOn = () => theater.classList.contains("on");
    const controls = player(media, { lines: c.lines ?? [], who: (l) => speakerLabel(l, c.names), seconds: c.seconds, onFull: video ? () => setTheater(!isOn()) : null });
    callPlayer = controls;
    theater.append(controls.bar);
    if (video) {
      const show = (on) => {
        theater.classList.toggle("on", on);
        document.body.classList.toggle("theater", on);
        controls.full(on);
        if (on) requestAnimationFrame(() => subs?.querySelector(".now")?.scrollIntoView({ block: "center" }));
      };
      setTheater = (on) => {
        if (!theater.isConnected) return;
        show(on);
        api.fullScreen(on);
      };
      media.addEventListener("dblclick", (e) => (e.preventDefault(), setTheater(!isOn())));
      subs = el("ol", { class: "subs", "aria-label": "Lo que se dijo" });
      theater.append(subs);
    }
    mediaBlock.append(theater);
  } else into(mediaBlock, () => note("El vídeo de esta llamada ya no está (se borró o se movió de Vídeos › Mito › Llamadas)."));

  if (c.status !== "done") into(linesBlock, () => {
    section("LO QUE SE DIJO");
    const busy = c.status === "transcribing" || c.status === "pending";
    const k = card("hero");
    k.append(mono(CALL_STATE[c.status] ?? c.status), body(c.status === "error" ? c.error || "Whisper no ha podido." : "Sale aquí en cuanto termine; con la gráfica, unos minutos por hora de llamada."));
    if (busy) k.append(loader());
    if (c.status === "error") k.append(el("div", { class: "mt" }, primary("Reintentar", () => api.callDo(c.id, "retry").then(() => openCall(c.id)))));
    add(k);
  });
  else {
    const speakers = [...new Set(c.lines.filter((l) => l.speaker).map((l) => l.speaker))].sort((a, b) => a - b);
    if (speakers.length) into(namesBlock, () => {
      section("QUIÉN ES QUIÉN");
      const inputs = {};
      const card2 = el("div", { class: "card names" });
      for (const n of speakers) {
        const first = c.lines.find((l) => l.speaker === n);
        const input = el("input", { class: "field name", type: "text", maxlength: "60", placeholder: `Persona ${n}`, value: c.names?.[n] ?? "", "aria-label": `Nombre de la persona ${n}`, spellcheck: "false" });
        inputs[n] = input;
        const hear = el("button", {
          class: "hear mono",
          type: "button",
          text: `▶ ${clock(first.from)}`,
          title: "Oír cómo habla",
          onclick: () => {
            if (!media) return;
            media.currentTime = first.from / 1000;
            media.play().catch(() => {});
          },
        });
        card2.append(
          el(
            "div",
            { class: "name-row" },
            el("span", { class: `mono sp sp-${n}`, text: `PERSONA ${n}` }),
            input,
            media && hear,
            el("span", { class: "sample", text: `«${first.text.slice(0, 70)}${first.text.length > 70 ? "…" : ""}»` }),
          ),
        );
      }
      const status = el("p", { class: "note names-status", style: "margin:0;padding:10px 2px 0" });
      const save = primary(state.prefs.callSend ? "Guardar y mandársela a Anselmo" : "Guardar los nombres", async () => {
        const names = {};
        for (const [n, i] of Object.entries(inputs)) if (i.value.trim()) names[n] = i.value.trim();
        save.disabled = true;
        status.replaceChildren(loading(state.prefs.callSend ? "GUARDANDO Y MANDÁNDOSELA" : "GUARDANDO"));
        const r = await api.callDo(c.id, "names", JSON.stringify(names));
        save.disabled = false;
        c.names = names;
        // Las etiquetas de lo que se dijo, con los nombres nuevos (sin repintar: el vídeo sigue donde estaba).
        callPlayer?.relabel();
        for (const ol of [lines, subs].filter(Boolean))
          ol.querySelectorAll("li").forEach((li, i) => {
            const b = li.querySelector(".when b");
            if (b && c.lines[i]) b.textContent = speakerLabel(c.lines[i], names);
          });
        const sent = r?.sent;
        status.textContent = r?.error ? r.error : sent?.error ? `Guardados; Anselmo no la ha recibido: ${sent.error}` : sent ? `Guardados. Anselmo: ${sent.text ?? "la tiene."}` : "Guardados.";
        if (sent && !sent.error) c.sentAt = new Date().toISOString();
      });
      card2.addEventListener("keydown", (e) => e.key === "Enter" && e.target.matches("input") && (e.preventDefault(), save.click()));
      card2.append(el("div", { class: "mt" }, save), status);
      add(card2);
      // Recién colgada, el primer nombre ya listo para escribir.
      if (!Object.keys(c.names ?? {}).length) requestAnimationFrame(() => inputs[speakers[0]]?.focus({ preventScroll: true }));
    });
    into(linesBlock, () => section("LO QUE SE DIJO"));
    const lines = el("ol", { class: "card transcript", "aria-label": "Transcripción" });
    if (!c.lines.length) lines.append(el("li", { class: "empty" }, body("No se entendió nada en esta llamada.")));
    const line = (l) => {
      const li = el(
        "li",
        { class: l.who === "me" ? "me" : "them", tabindex: media ? "0" : null, role: media ? "button" : null, "aria-label": media ? `Ir al ${clock(l.from)}` : null },
        el("span", { class: "when mono" }, el("b", { class: l.speaker ? `sp sp-${l.speaker}` : null, text: speakerLabel(l, c.names) }), ` ${clock(l.from)}`),
        el("p", { class: "said", text: l.text }),
      );
      if (media) {
        const jump = () => {
          media.currentTime = l.from / 1000;
          media.play().catch(() => {});
        };
        li.addEventListener("click", jump);
        li.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), jump()));
      }
      return li;
    };
    const items = c.lines.map(line);
    lines.append(...items);
    linesBlock.append(lines);
    if (media && items.length) followMedia(media, c.lines, items, () => (lines.scrollHeight > lines.clientHeight + 1 ? lines : null));
    if (subs && c.lines.length) {
      const sub = c.lines.map(line);
      subs.append(...sub);
      followMedia(media, c.lines, sub, () => (document.body.classList.contains("theater") ? subs : undefined));
    }

    // Preguntarle a Anselmo: la pregunta, con la transcripción entera adjunta; su respuesta, aquí.
    into(askBlock, () => {
    section("PREGÚNTELE A ANSELMO");
    const q = el("textarea", { class: "field", rows: "2", placeholder: "¿Qué quedamos? ¿Qué me pidió? Resúmamela…", "aria-label": "Pregunta sobre la llamada" });
    const answer = el("div", { class: "answer" });
    const send = primary("Preguntar", async () => {
      const text = q.value.trim();
      if (!text || askBusy) return;
      askBusy = true;
      send.disabled = true;
      answer.replaceChildren(loading("ANSELMO ESTÁ LEYENDO LA LLAMADA"));
      const r = await api.callDo(c.id, "ask", text);
      askBusy = false;
      send.disabled = false;
      if (r?.error) answer.replaceChildren(body(r.error, "var(--red)"));
      else {
        q.value = "";
        answer.replaceChildren(mono("ANSELMO"), el("p", { class: "body said-answer", text: r?.text || "(Sin respuesta.)" }));
      }
    });
    q.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || !e.shiftKey)) {
        e.preventDefault();
        send.click();
      }
    });
    add(el("div", { class: "card ask" }, q, el("div", { class: "mt" }, send), answer));
    note("Va a la conversación de siempre (también la ve en Telegram), con la transcripción adjunta. Si en la llamada se quedó en algo, Anselmo puede apuntarlo.");
    });
  }

  into(actionsBlock, () => section(""));
  const del = action(removeArmed ? "Pulse otra vez para borrarla" : "Borrar la llamada", "El vídeo y la transcripción; no se puede deshacer", async () => {
    if (!removeArmed) {
      removeArmed = true;
      del.querySelector(".title").textContent = "Pulse otra vez para borrarla";
      setTimeout(() => {
        removeArmed = false;
        if (del.isConnected) del.querySelector(".title").textContent = "Borrar la llamada";
      }, 4000);
      return;
    }
    media?.pause();
    await api.callDo(c.id, "remove");
    closeCall();
  }, true);
  const copied = action("Copiar la transcripción", "Con la hora y quién habla", async () => {
    await api.callDo(c.id, "copy");
    copied.querySelector(".sub").textContent = "Copiada";
  });
  // Mandársela a Anselmo (si no se mandó al colgar, o para mandarla otra vez).
  const sentSub = () =>
    c.sentAt ? `Ya la tiene (${new Date(c.sentAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}); pulse para mandarla otra vez` : c.sendError ? `No se pudo: ${c.sendError}` : "La transcripción, a la conversación de siempre";
  const sendRow =
    c.status === "done" &&
    c.lines.length &&
    action(c.sentAt ? "Anselmo ya la tiene" : "Mandársela a Anselmo", sentSub(), async () => {
      const sub = sendRow.querySelector(".sub");
      sub.textContent = "Mandándosela…";
      const r = await api.callDo(c.id, "send");
      if (r?.error) sub.textContent = `No se pudo: ${r.error}`;
      else {
        c.sentAt = new Date().toISOString();
        sendRow.querySelector(".title").textContent = "Anselmo ya la tiene";
        sub.textContent = r.text ? `Anselmo: ${r.text}` : sentSub();
      }
    });
  actionsBlock.append(
    group(
      sendRow,
      c.video && action("Abrir el vídeo", "En el reproductor de Windows", () => api.callDo(c.id, "open")),
      c.video && action("Mostrar en la carpeta", "Vídeos › Mito › Llamadas", () => api.callDo(c.id, "folder")),
      c.status === "done" && copied,
      del,
    ),
  );
}

// ── El reproductor ──────────────────────────────────────────────────────────
// Los controles del vídeo, propios y con el diseño de Nothing (los del navegador, fuera): el botón redondo invertido,
// la hora en mono, la barra con un punto por frase (rojo lo suyo) y, al pasar por encima, cuándo y quién habla.

const SVG = "http://www.w3.org/2000/svg";
/** Un icono de 24×24: cada trozo, relleno (f:) o en trazo (s:). */
function icon(...parts) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const p of parts) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", p.slice(2));
    if (p.startsWith("s:")) {
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "2");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
    } else path.setAttribute("fill", "currentColor");
    svg.append(path);
  }
  return svg;
}
const PICONS = {
  play: () => icon("f:M8.5 5.8v12.4a.8.8 0 0 0 1.2.7l10-6.2a.8.8 0 0 0 0-1.4l-10-6.2a.8.8 0 0 0-1.2.7z"),
  pause: () => icon("f:M7 5.5h3.4v13H7zM13.6 5.5H17v13h-3.4z"),
  sound: () => icon("f:M3.5 9.2h3.6L11.5 5v14l-4.4-4.2H3.5z", "s:M15 9a4.2 4.2 0 0 1 0 6", "s:M17.6 6.4a8 8 0 0 1 0 11.2"),
  mute: () => icon("f:M3.5 9.2h3.6L11.5 5v14l-4.4-4.2H3.5z", "s:M15.5 9.5l5 5M20.5 9.5l-5 5"),
  full: () => icon("s:M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"),
  exit: () => icon("s:M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"),
};
const SPEEDS = [1, 1.25, 1.5, 2, 0.75];
const prefsGet = (k, d) => {
  try {
    const v = JSON.parse(localStorage.getItem(`player.${k}`));
    return v ?? d;
  } catch {
    return d;
  }
};
const prefsSet = (k, v) => {
  try {
    localStorage.setItem(`player.${k}`, JSON.stringify(v));
  } catch {}
};

/**
 * Una barra que se arrastra (el tiempo, el volumen): role=slider, con el teclado y el ratón. onSeek(0..1, final).
 * Devuelve el elemento y set(0..1) para moverla desde fuera.
 */
function slider(cls, label, onSeek, { step = 0.05, text = (v) => `${Math.round(v * 100)} %` } = {}) {
  const fill = el("i", { class: "fill" });
  const knob = el("i", { class: "knob" });
  const bar = el("div", { class: `slider ${cls}`, role: "slider", tabindex: "0", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100" }, el("i", { class: "track" }), fill, knob);
  let value = 0;
  const set = (v) => {
    value = Math.min(1, Math.max(0, v || 0));
    fill.style.width = `${value * 100}%`;
    knob.style.left = `${value * 100}%`;
    bar.setAttribute("aria-valuenow", String(Math.round(value * 100)));
    bar.setAttribute("aria-valuetext", text(value));
  };
  const at = (e) => {
    const r = bar.getBoundingClientRect();
    return (e.clientX - r.left) / r.width;
  };
  // Al arrastrar se sigue el ratón por toda la ventana (aunque se salga de la barra) hasta soltarlo.
  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    bar.focus({ preventScroll: true });
    bar.classList.add("drag");
    set(at(e));
    onSeek(value, false);
    const move = (ev) => {
      set(at(ev));
      onSeek(value, false);
    };
    const end = (ev) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      bar.classList.remove("drag");
      if (ev.type === "pointerup") set(at(ev));
      onSeek(value, true);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  });
  bar.addEventListener("keydown", (e) => {
    const d = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, Home: -1, End: 1 }[e.key];
    if (d === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    set(value + d);
    onSeek(value, true);
  });
  return { bar, set, get: () => value };
}

/**
 * Los controles de media (vídeo o sonido) de una llamada: reproducir, la hora, la barra con las frases, la velocidad,
 * el volumen y la pantalla completa (si la hay). lines y who: para los puntos y para decir quién habla en cada sitio.
 */
function player(media, { lines = [], who = () => "", seconds = 0, onFull = null } = {}) {
  const duration = () => (Number.isFinite(media.duration) && media.duration > 0 ? media.duration : seconds || 0);

  const play = el("button", { class: "pc-play", type: "button", "aria-label": "Reproducir" }, PICONS.play());
  const toggle = () => (media.paused || media.ended ? media.play().catch(() => {}) : media.pause());
  play.addEventListener("click", toggle);

  const time = el("span", { class: "pc-time mono" });
  const paintTime = () => (time.textContent = `${clock(media.currentTime * 1000)} / ${clock(duration() * 1000)}`);

  // La barra del tiempo, con un punto por frase y, encima, cuándo y quién al pasar por ella.
  let wasPlaying = false;
  const seek = slider("pc-seek", "Tiempo", (v, final) => {
    if (!duration()) return;
    if (!final && !seek.bar.classList.contains("busy")) {
      seek.bar.classList.add("busy");
      wasPlaying = !media.paused;
      media.pause();
    }
    media.currentTime = v * duration();
    paintTime();
    if (final) {
      seek.bar.classList.remove("busy");
      if (wasPlaying) media.play().catch(() => {});
      wasPlaying = false;
    }
  }, { step: 0.02, text: (v) => clock(v * duration() * 1000) });
  const ticks = el("div", { class: "pc-ticks", "aria-hidden": "true" });
  const tip = el("span", { class: "pc-tip mono", "aria-hidden": "true" });
  seek.bar.append(ticks, tip);
  const paintTicks = () => {
    const d = duration();
    if (!d) return;
    ticks.replaceChildren(...lines.map((l) => el("i", { class: l.who === "me" ? "me" : "", style: `left:${Math.min(100, (l.from / 1000 / d) * 100)}%` })));
  };
  seek.bar.addEventListener("pointermove", (e) => {
    const d = duration();
    if (!d) return;
    const r = seek.bar.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const t = x * d * 1000;
    let line = null;
    for (const l of lines) if (l.from <= t + 150) line = l;
    tip.textContent = line && t <= (line.to ?? line.from) + 4000 ? `${clock(t)} · ${who(line)}` : clock(t);
    tip.style.left = `${x * 100}%`;
  });

  // La velocidad: 1×, 1,25×, 1,5×, 2×, 0,75×.
  const speed = el("button", { class: "pc-speed mono", type: "button", title: "Velocidad" });
  const paintSpeed = () => (speed.textContent = `${String(media.playbackRate).replace(".", ",")}×`);
  speed.addEventListener("click", () => {
    media.playbackRate = SPEEDS[(SPEEDS.indexOf(media.playbackRate) + 1) % SPEEDS.length];
    prefsSet("rate", media.playbackRate);
  });

  // El volumen: el altavoz (silenciar) y su barra, que se abre al pasar por encima.
  const mute = el("button", { class: "pc-mute", type: "button" });
  const volume = slider("pc-vol", "Volumen", (v) => {
    media.volume = v;
    media.muted = v === 0;
    prefsSet("volume", v);
  });
  mute.addEventListener("click", () => {
    media.muted = !media.muted;
    if (!media.muted && media.volume === 0) media.volume = 0.6;
  });
  const paintVolume = () => {
    const off = media.muted || media.volume === 0;
    mute.replaceChildren(off ? PICONS.mute() : PICONS.sound());
    mute.setAttribute("aria-label", off ? "Quitar el silencio" : "Silenciar");
    volume.set(media.muted ? 0 : media.volume);
  };

  const full = onFull && el("button", { class: "pc-full", type: "button", "aria-label": "Pantalla completa", title: "Pantalla completa (F)" }, PICONS.full());
  full?.addEventListener("click", () => onFull());

  const bar = el("div", { class: "pc", role: "group", "aria-label": "Controles" }, play, time, seek.bar, speed, el("div", { class: "pc-volume" }, mute, volume.bar), full);

  const paintPlay = () => {
    const playing = !media.paused && !media.ended;
    play.replaceChildren(playing ? PICONS.pause() : PICONS.play());
    play.setAttribute("aria-label", playing ? "Pausa" : "Reproducir");
    bar.classList.toggle("playing", playing);
  };
  const tick = () => {
    paintTime();
    if (!seek.bar.classList.contains("drag") && duration()) seek.set(media.currentTime / duration());
  };
  media.addEventListener("play", paintPlay);
  media.addEventListener("pause", paintPlay);
  media.addEventListener("ended", paintPlay);
  media.addEventListener("timeupdate", tick);
  media.addEventListener("seeked", tick);
  media.addEventListener("loadedmetadata", () => (tick(), paintTicks()));
  media.addEventListener("durationchange", () => (tick(), paintTicks()));
  media.addEventListener("volumechange", paintVolume);
  media.addEventListener("ratechange", paintSpeed);
  // Al tocar el vídeo, reproducir o parar (el doble clic, a pantalla completa).
  if (media.tagName === "VIDEO") media.addEventListener("click", toggle);

  media.volume = prefsGet("volume", 1);
  media.playbackRate = SPEEDS.includes(prefsGet("rate", 1)) ? prefsGet("rate", 1) : 1;
  paintPlay();
  paintVolume();
  paintSpeed();
  tick();
  paintTicks();
  return {
    bar,
    toggle,
    /** Cuando cambia lo de la pantalla completa (el icono). */
    full: (on) => {
      if (!full) return;
      full.replaceChildren(on ? PICONS.exit() : PICONS.full());
      full.setAttribute("aria-label", on ? "Salir de la pantalla completa" : "Pantalla completa");
      full.title = on ? "Salir (Esc)" : "Pantalla completa (F)";
    },
    /** Los nombres de las voces cambiaron. */
    relabel: () => paintTicks(),
  };
}

/** Mientras suena, marca la frase de ese momento y la deja a la vista (salvo si está leyendo más arriba o abajo). */
function followMedia(media, lines, items, boxOf = () => null) {
  let at = -1;
  let userScroll = 0;
  const scroller = document.getElementById("scroll");
  const touched = () => (userScroll = Date.now());
  const mark = () => {
    if (!media.isConnected) return;
    const t = media.currentTime * 1000;
    let i = -1;
    for (let k = 0; k < lines.length; k++) if (lines[k].from <= t + 150) i = k;
    if (i === at) return;
    items[at]?.classList.remove("now");
    at = i;
    const li = items[at];
    if (!li) return;
    li.classList.add("now");
    if (!media.paused && Date.now() - userScroll > 4000) {
      // undefined: esta lista no se ve ahora (la de la pantalla completa, fuera de ella).
      const box = boxOf();
      if (box === undefined) return;
      const behavior = reduced.matches ? "auto" : "smooth";
      if (box) {
        // Solo su caja, sin mover la página.
        const b = box.getBoundingClientRect();
        const r = li.getBoundingClientRect();
        box.scrollTo({ top: box.scrollTop + (r.top - b.top) - (box.clientHeight - r.height) / 2, behavior });
      } else {
        const r = li.getBoundingClientRect();
        if (r.top < 60 || r.bottom > innerHeight - 20) li.scrollIntoView({ block: "center", behavior });
      }
    }
  };
  media.addEventListener("timeupdate", mark);
  media.addEventListener("seeked", mark);
  scroller.addEventListener("wheel", touched, { passive: true });
  items[0]?.parentElement?.addEventListener("wheel", touched, { passive: true });
}

// ── Pintar ───────────────────────────────────────────────────────────────────

function render(anim) {
  if (!state) return;
  document.documentElement.dataset.theme = state.dark ? "dark" : "light";
  if (!shown(state, page)) page = HOME;
  sidebar(state);
  if (!anim && page === "llamadas" && callView && list?.childElementCount) return;
  list = document.getElementById("list");
  // Conservar el foco al repintar (al cambiar un interruptor con el teclado).
  const focusables = () => [...list.querySelectorAll("button, [tabindex]")];
  const keep = !anim && list.contains(document.activeElement) ? focusables().indexOf(document.activeElement) : -1;
  list.replaceChildren();
  list.classList.remove("fade");
  list.classList.toggle("wide", page === "llamadas" && Boolean(callView));
  PANES[page](state);
  if (keep >= 0) focusables()[keep]?.focus({ preventScroll: true });
  if (anim) {
    list.classList.remove("in");
    void list.offsetWidth;
    list.classList.add("in");
  }
}

function go(to) {
  if (to === page) return;
  page = to;
  forgetArmed = false;
  callView = null;
  document.getElementById("scroll").scrollTop = 0;
  render(true);
  // Si se iba desde la sección (una fila, una cifra), el foco pasa a la barra, a la sección nueva.
  if (list.contains(document.activeElement) || document.activeElement === document.body)
    document.querySelector(`#side [data-tag="nav-${to}"]`)?.focus({ preventScroll: true });
}

/** Pinta un estado nuevo solo si cambia algo (los avisos del proceso principal llegan también tras cada cambio). */
let renderTimer = 0;
function apply(s, delay = 0) {
  if (!s || JSON.stringify(s) === JSON.stringify(state)) return;
  state = s;
  clearTimeout(renderTimer);
  if (delay) renderTimer = setTimeout(() => render(), delay);
  else render();
}
const set = async (key, value, delay = 0) => apply(await api.set(key, value), delay);
const act = async (name) => apply(await api.action(name));

/** De sección en sección: las flechas en la barra, Ctrl+1…9 y Ctrl+Tab desde cualquier sitio. */
document.addEventListener("keydown", (e) => {
  if (!state) return;
  const pages = visiblePages(state);
  const at = pages.indexOf(page);
  const inSide = document.getElementById("side").contains(document.activeElement);
  let to = null;
  if (inSide && (e.key === "ArrowDown" || e.key === "ArrowUp")) to = pages[(at + (e.key === "ArrowDown" ? 1 : pages.length - 1)) % pages.length];
  else if (inSide && (e.key === "Home" || e.key === "End")) to = e.key === "Home" ? pages[0] : pages.at(-1);
  else if (e.ctrlKey && /^[1-9]$/.test(e.key)) to = pages[Number(e.key) - 1];
  else if (e.ctrlKey && e.key === "Tab") to = pages[(at + (e.shiftKey ? pages.length - 1 : 1)) % pages.length];
  // Esc cierra Ajustes, salvo si ya lo ha usado otro (salir de la pantalla completa del vídeo).
  else if ((e.key === "Escape" && !e.defaultPrevented) || (e.ctrlKey && e.key.toLowerCase() === "w")) return window.close();
  if (!to) return;
  e.preventDefault();
  go(to);
  if (inSide) document.querySelector(`#side [data-tag="nav-${to}"]`)?.focus({ preventScroll: true });
});

api.onState((s) => apply(s));
// Al colgar, la llamada recién grabada (Mito abre Ajustes en ella).
api.onOpenCall((id) => {
  page = "llamadas";
  openCall(id);
});
// Una llamada nueva o ya transcrita: la lista, al día; la abierta, solo si aún no estaba transcrita.
api.onCalls(() => {
  if (page !== "llamadas") return;
  if (!callView) render();
  else if (callView.status !== "done") openCall(callView.id);
});
// Un programa abre o suelta el micrófono: la lista, al día (sin pisar la bola de un interruptor recién tocado).
api.onMic(() => {
  if (page !== "llamadas" || callView) return;
  setTimeout(() => page === "llamadas" && !callView && render(), Math.max(0, 300 - (Date.now() - micSaved)));
});
api.onGo((id) => go(pageFor(id)));
api.get().then((s) => {
  apply(s);
  if (callFromQuery && page === "llamadas") openCall(callFromQuery);
});
