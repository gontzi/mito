// La ventana de Ajustes: pinta lo que dice el proceso principal (window.ajustes.get) y le manda cada cambio. Todo con
// textContent; los dibujos de las secciones son SVG fijos de aquí.

const api = window.ajustes;

const ICONS = {
  general: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9" stroke-linecap="round"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  isla: '<rect x="3" y="8.5" width="18" height="7" rx="3.5" fill="currentColor" stroke="none"/>',
  voz: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3" stroke-linecap="round"/>',
  movil: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2" stroke-linecap="round"/>',
  cuenta: '<circle cx="12" cy="9" r="3.5"/><path d="M5 20c1.4-3.3 4-5 7-5s5.6 1.7 7 5" stroke-linecap="round"/>',
};
const SECTIONS = [
  { id: "general", title: "General", color: "#8e8e93" },
  { id: "isla", title: "La isla", color: "#5e5ce6" },
  { id: "voz", title: "Voz", color: "#ff2d55" },
  { id: "movil", title: "Móvil", color: "#34c759", when: (s) => Boolean(s.phone) },
  { id: "cuenta", title: "Cuenta", color: "#0a84ff" },
];

let state = null;
let current = new URLSearchParams(location.search).get("s") || "general";

// ── Piezas ───────────────────────────────────────────────────────────────────

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k) e.append(k);
  return e;
}

function glyph(id, color) {
  const g = el("span", { class: "glyph", "aria-hidden": "true" });
  g.style.setProperty("--c", color);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.innerHTML = ICONS[id];
  g.append(svg);
  return g;
}

/** Un grupo: {title?, rows: [...], note?}. */
const group = ({ title, rows, note }) =>
  el("div", { class: "group" }, title && el("h2", { text: title }), el("div", { class: "box" }, rows.filter(Boolean)), note && el("p", { class: "note", text: note }));

let uid = 0;
/** Una fila con nombre (y una línea gris debajo) y lo que vaya a la derecha. */
function row(label, sub, right, extra = {}) {
  const id = `l${++uid}`;
  const r = el("div", { class: "row", ...extra }, el("span", { class: "text" }, el("span", { class: "label", id, text: label }), sub && el("span", { class: "sub", text: sub })), right);
  if (right && right.nodeType === 1) right.setAttribute("aria-labelledby", id);
  return r;
}

/** Una fila con interruptor; al cambiarlo se guarda y se pinta lo que devuelva el proceso principal. */
function toggle(key, label, sub) {
  const on = state.prefs[key] === true;
  const sw = el("button", { class: "switch", role: "switch", "aria-checked": String(on) });
  sw.addEventListener("click", () => {
    const next = sw.getAttribute("aria-checked") !== "true";
    // Al instante, y sin repintar (así la bola se desliza); si el proceso principal dice otra cosa, se repinta.
    sw.setAttribute("aria-checked", String(next));
    state.prefs[key] = next;
    set(key, next);
  });
  return row(label, sub, sw);
}

/** Una fila con un desplegable: options [{value, label}]. */
function popup(key, label, options, value, sub) {
  const s = el("select", { class: "popup" }, options.map((o) => el("option", { value: String(o.value), text: o.label, selected: String(o.value) === String(value) })));
  s.addEventListener("change", () => set(key, s.value));
  return row(label, sub, s);
}

// ── Las secciones ───────────────────────────────────────────────────────────

const PANES = {
  general: (s) => [
    group({
      rows: [
        toggle("atLogin", `Arrancar con ${s.osName}`),
        popup("shortcut", "Atajo para abrir", s.shortcuts, s.prefs.shortcut ?? ""),
        s.displays.length > 1 && popup("display", "Pantalla", s.displays, s.prefs.display),
      ],
      note: s.prefs.shortcut ? null : "Todos los atajos los está usando otra app: elija otro cuando se libere.",
    }),
    group({ title: "Avisos", rows: [toggle("sound", "Sonido al avisar", "Un toque suave cuando Mito se estira para contarle algo")] }),
    group({
      title: "Privacidad",
      rows: [toggle("showInCaptures", "Salir en capturas y al compartir pantalla")],
      note: "Por defecto Mito no sale en capturas, llamadas ni directos de Discord u OBS. Actívelo para un directo; en las capturas que le pide a Mito sigue sin salir.",
    }),
  ],

  isla: (s) => [
    group({
      title: "Lo que enseña",
      rows: [
        toggle("nowPlaying", "Lo que suena", "Spotify y los demás reproductores"),
        s.windows && toggle("notifications", "Notificaciones", "WhatsApp, Outlook, Discord, las webs…"),
        toggle("detectCalls", "Llamadas", "Se da cuenta por el micrófono y la cámara"),
      ],
      note: s.windows ? "Para que las notificaciones no salgan dos veces, quite los banners de cada app en Configuración → Sistema → Notificaciones." : null,
    }),
    s.windows &&
      group({
        title: "Cómo se porta",
        rows: [
          toggle("hideFullscreen", "Esconderse a pantalla completa", "Con juegos, vídeos y presentaciones"),
          toggle("reactions", "Reaccionar a lo que hace", "Juega, ve un vídeo, programa, se ha ido…"),
        ],
      }),
  ],

  voz: (s) => [
    group({ rows: [toggle("voice", "Leer las respuestas en voz alta")] }),
    s.windows &&
      group({
        title: "Hablarle",
        rows: [
          toggle("holdToTalk", "Mantener el atajo para hablarle", s.prefs.shortcut ? `Mantenga ${s.shortcutLabel} y hable; al soltar, se lo manda` : null),
          toggle("wakeWord", "Despertarlo con «Hey Mito»", "«Oye Mito» también vale"),
        ],
        note: "«Hey Mito» lo escucha el reconocedor de voz de Windows, sin internet: el audio no sale del PC hasta que le habla de verdad. Se para durante las llamadas.",
      }),
  ],

  movil: (s) => {
    const p = s.phone;
    if (!p.device) return [pairCard(p)];
    return [
      group({
        rows: [
          row(p.device.name, null, el("span", { class: "value" }, el("span", { class: `dot${p.connected ? " on" : ""}` }), p.connected ? "Conectado" : "Sin conexión")),
        ],
        note: p.connected ? null : "Se conecta solo cuando los dos están en la misma Wi-Fi y la app Mito del móvil está activa.",
      }),
      group({
        title: "Lo que se comparte",
        rows: [
          toggle("phoneNotifs", "Sus notificaciones en la isla", "Descartarlas aquí las quita en el móvil"),
          toggle("sharedClip", "Portapapeles compartido", "Lo copiado en uno se pega en el otro"),
          toggle("phoneRoute", "Avisos solo donde está", "Usando el PC, el móvil no estira su isla; con el móvil en la mano, aquí solo un saltito"),
          toggle("callPause", "Pausar la música con una llamada", "Al sonar el móvil se pausa lo que suena aquí, y sigue al colgar"),
        ],
        note: "Va directo por la red de casa y cifrado, sin pasar por internet. Las contraseñas de los gestores de contraseñas no se pasan. Los archivos se mandan con la bandeja («Mandar archivos al móvil…») o arrastrándolos a la isla, y los del móvil llegan a Descargas.",
      }),
      group({ rows: [row("Olvidar este móvil", null, null, { class: "row danger", "data-click": "", role: "button", tabindex: "0", onclick: () => act("forget"), onkeydown: enter(() => act("forget")) })] }),
    ];
  },

  cuenta: (s) => [
    group({
      rows: [
        row("Habla con", null, el("span", { class: "value", text: s.account.connector === "claude" ? "Claude" : "Anselmo" })),
        s.account.connector !== "claude" && s.account.url && row("Dirección", null, el("span", { class: "value", text: s.account.url.replace(/^https?:\/\//, "") })),
        row("Cambiar la dirección o la clave…", null, el("button", { class: "btn", text: "Cambiar…", onclick: () => act("change-key") })),
      ],
      note: "La clave se guarda cifrada en este PC y solo la ve el proceso principal de Mito, nunca la isla. Se escribe en la isla.",
    }),
    el("p", { class: "version", text: `Mito ${s.version}` }),
  ],
};

const enter = (fn) => (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), fn());

/** El móvil sin enlazar: la presentación y «Enlazar…»; esperando, qué hacer en el móvil; con el código, Enlazar / No. */
function pairCard(p) {
  const kids = [glyph("movil", "#34c759"), el("h3", { text: "Enlace con el móvil" })];
  if (p.code) {
    kids.push(
      el("p", { text: `${p.code.name} quiere enlazarse. Compruebe que en el móvil sale el mismo código.` }),
      el("div", { class: "code", text: `${p.code.code.slice(0, 3)} ${p.code.code.slice(3)}`, "aria-label": `Código ${p.code.code.split("").join(" ")}` }),
      el("div", { class: "actions" }, el("button", { class: "btn", text: "No", onclick: () => act("pair-no") }), el("button", { class: "btn primary", text: "Enlazar", onclick: () => act("pair-yes") })),
    );
  } else if (p.pairing) {
    kids.push(el("p", { text: "En el móvil, abra la app Mito y toque «Enlazar con el PC». Los dos tienen que estar en la misma Wi-Fi." }), el("div", { class: "spinner", role: "status", "aria-label": "Esperando al móvil" }));
  } else {
    kids.push(
      el("p", { text: "Las notificaciones del móvil en la isla y el portapapeles compartido, por la Wi-Fi de casa y cifrado." }),
      el("button", { class: "btn primary", text: "Enlazar…", onclick: () => act("pair") }),
    );
  }
  return group({
    rows: [el("div", { class: "hero" }, kids)],
    note: "La primera vez, Windows pregunta si Mito puede usar la red: hace falta que sí (si la red es pública, también en redes públicas).",
  });
}

// ── Pintar ───────────────────────────────────────────────────────────────────

function render() {
  if (!state) return;
  document.body.dataset.mica = String(state.mica);
  document.documentElement.style.setProperty("--accent", state.accent);
  const visible = SECTIONS.filter((x) => !x.when || x.when(state));
  if (!visible.some((x) => x.id === current)) current = "general";

  const nav = document.getElementById("nav");
  const focused = document.activeElement?.dataset?.id;
  nav.replaceChildren(
    ...visible.map((x) =>
      el(
        "li",
        { role: "presentation" },
        el("button", { role: "tab", "data-id": x.id, "aria-selected": String(x.id === current), tabindex: x.id === current ? "0" : "-1", onclick: () => go(x.id) }, glyph(x.id, x.color), el("span", { text: x.title })),
      ),
    ),
  );
  if (focused) nav.querySelector(`[data-id="${focused}"]`)?.focus();

  const sec = visible.find((x) => x.id === current);
  document.getElementById("title").textContent = sec.title;
  const pane = document.getElementById("pane");
  // Conservar el foco al repintar (al cambiar un interruptor con el teclado).
  const keep = pane.contains(document.activeElement) ? [...pane.querySelectorAll("button, select, [tabindex]")].indexOf(document.activeElement) : -1;
  pane.replaceChildren(...PANES[current](state).filter(Boolean));
  if (keep >= 0) pane.querySelectorAll("button, select, [tabindex]")[keep]?.focus();
}

function go(id) {
  if (id === current) return;
  current = id;
  document.getElementById("scroll").scrollTop = 0;
  render();
}

/** Pinta un estado nuevo solo si cambia algo (los avisos del proceso principal llegan también tras cada cambio). */
function apply(s) {
  if (!s || JSON.stringify(s) === JSON.stringify(state)) return;
  state = s;
  render();
}
const set = async (key, value) => apply(await api.set(key, value));
const act = async (name) => apply(await api.action(name));

// Flechas arriba y abajo en la barra lateral; Ctrl+1…5 desde cualquier sitio.
document.getElementById("nav").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  const tabs = [...document.querySelectorAll("#nav button")];
  const i = tabs.findIndex((t) => t.dataset.id === current);
  const next = tabs[(i + (e.key === "ArrowDown" ? 1 : tabs.length - 1)) % tabs.length];
  go(next.dataset.id);
  document.querySelector(`#nav [data-id="${next.dataset.id}"]`)?.focus();
});
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && /^[1-5]$/.test(e.key)) {
    const tabs = [...document.querySelectorAll("#nav button")];
    const t = tabs[Number(e.key) - 1];
    if (t) go(t.dataset.id);
  }
  if (e.key === "Escape" || (e.ctrlKey && e.key.toLowerCase() === "w")) window.close();
});

api.onState(apply);
api.onGo((id) => go(id));
api.get().then(apply);
