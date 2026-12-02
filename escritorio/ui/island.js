// Mito, la isla de Anselmo. Tres modos, como la isla de Coucou:
//   · dormido: pequeña y negra arriba, solo Mito (dormido, o despierto si algo empieza en nada o hay aviso);
//   · avisos / ratón encima: se estira, Mito crece a la izquierda y cuenta lo justo (el aviso, o lo próximo);
//   · abierta (clic): lo próximo, la conversación y la caja para hablarle. Y «configurar», la primera vez.
// La isla y Mito se mueven como en Coucou: muelle al crecer, curva sin rebote al encoger (anim.js).
// Todo se escribe con textContent: lo que dice Anselmo, o un correo que cite, nunca se interpreta como HTML.

const { plain, when, moodTone, face, sleepy, peekContent } = window.AnselmoText;
const { Tracked } = window.AnselmoAnim;
const api = window.anselmo;
const $ = (id) => document.getElementById(id);

const island = $("island");
const mito = $("mito");
const views = { peek: $("peek"), open: $("body"), setup: $("setup") };
const BAR_H = 34;
const MAX_H = 560;
/** Tamaño de la isla en cada modo. */
const SIZE = {
  sleep: { w: 80, h: 28, r: 12 },
  peek: { w: 380, minH: 88, r: 20 },
  open: { w: 440, r: 22 },
  setup: { w: 440, r: 22 },
};
/** Dónde va Mito (su centro) y de qué tamaño, en cada modo. */
const MITO = {
  sleep: (w) => ({ x: w / 2, y: 14, s: 22 }),
  peek: (_w, h) => ({ x: 42, y: Math.min(44, h / 2), s: 52 }),
  open: () => ({ x: 22, y: 17, s: 24 }),
  setup: () => ({ x: 22, y: 17, s: 24 }),
};
const MITO_PX = 52; // el SVG se pinta a este tamaño y se escala
const MAX_CHAT = 40;
const AVISO_MS = 9000;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

let state = null;
let messages = [];
let shown = new Set();
let mode = "sleep";
let beforeSetup = "sleep";
let aviso = null; // el mensaje que está enseñando al estirarse, si es un aviso
let peekTimer = null;
let hovering = false;
let busy = false;
let talkingUntil = 0;
let sound = true;
let lastProblem = null;
/** La clave la pidió él por un fallo (no usted desde la bandeja): si vuelve a conectar, se cierra solo. */
let setupAuto = false;
/** Primera vez, sin clave guardada: no hay a dónde volver. */
let firstRun = false;
/** Lo que acaba de escribir, hasta que vuelve del Worker con su id. */
const echoes = new Set();

// ── Geometría ───────────────────────────────────────────────────────────────

const geo = { w: new Tracked(SIZE.sleep.w), h: new Tracked(SIZE.sleep.h), r: new Tracked(SIZE.sleep.r) };
const pos = { x: new Tracked(SIZE.sleep.w / 2), y: new Tracked(14), s: new Tracked(22) };
let raf = 0;
let lastT = 0;

/** Cuánto ocupa la vista a ese ancho, sin el alto que le hayamos puesto. */
function naturalHeight(view, w) {
  const prev = view.style.height;
  view.style.width = `${w}px`;
  view.style.height = "auto";
  const h = view.scrollHeight;
  view.style.height = prev;
  return h;
}

function target() {
  if (mode === "sleep") return { ...SIZE.sleep };
  const s = SIZE[mode];
  const view = views[mode];
  const natural = naturalHeight(view, s.w);
  view.style.width = `${s.w}px`;
  if (mode === "peek") return { w: s.w, h: Math.max(s.minH, natural), r: s.r };
  // La abierta no pasa de MAX_H: la conversación se desplaza por dentro.
  const h = Math.min(MAX_H, BAR_H + natural);
  view.style.height = `${h - BAR_H}px`;
  return { w: s.w, h, r: s.r };
}

/** Recalcula el tamaño de la isla y el sitio de Mito, y los anima hacia ellos. */
function layout() {
  const t = target();
  const m = MITO[mode](t.w, t.h);
  const now = performance.now();
  const pairs = [[geo.w, t.w], [geo.h, t.h], [geo.r, t.r], [pos.x, m.x], [pos.y, m.y], [pos.s, m.s]];
  for (const [v, to] of pairs) {
    if (reduced.matches) v.jump(to);
    else v.to(to, now);
  }
  if (!raf) {
    lastT = now;
    raf = requestAnimationFrame(frame);
  }
}

function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  const all = [...Object.values(geo), ...Object.values(pos)];
  for (const v of all) v.step(dt, now);
  apply();
  raf = all.some((v) => v.animating) ? requestAnimationFrame(frame) : 0;
}

function apply() {
  const w = geo.w.value;
  const r = Math.max(0, geo.r.value);
  island.style.width = `${w}px`;
  island.style.height = `${Math.max(SIZE.sleep.h, geo.h.value)}px`;
  island.style.borderRadius = `0 0 ${r}px ${r}px`;
  // Las vistas tienen su ancho fijo y se quedan centradas mientras la isla crece o encoge.
  for (const v of Object.values(views)) v.style.left = `${(w - (parseFloat(v.style.width) || w)) / 2}px`;
  const s = Math.max(1, pos.s.value);
  mito.style.transform = `translate(${pos.x.value - s / 2}px, ${pos.y.value - s / 2}px) scale(${s / MITO_PX})`;
  // Al enfocar la caja de texto, el navegador desplazaría el recorte para enseñarla: aquí no se desplaza nada.
  const clip = $("clip");
  if (clip.scrollTop || clip.scrollLeft) clip.scrollTop = clip.scrollLeft = 0;
}

// ── La cara de Mito ─────────────────────────────────────────────────────────

function updateFace() {
  let f;
  if (lastProblem) f = "sad";
  else if (mode === "open" && busy) f = "think";
  else if (Date.now() < talkingUntil && mode !== "sleep") f = "talk";
  else if (mode === "sleep" && $("unread").hidden && !busy && sleepy(state, new Date())) f = "sleep";
  else f = face(state?.mood);
  mito.dataset.face = f;
}

/** Habla un rato (mueve la boca) y vuelve a su cara. */
function talkFor(ms) {
  talkingUntil = Date.now() + ms;
  updateFace();
  setTimeout(updateFace, ms + 20);
}

function hop() {
  if (reduced.matches) return;
  mito.classList.remove("hopping");
  void mito.offsetWidth;
  mito.classList.add("hopping");
}
mito.addEventListener("animationend", (e) => {
  if (e.animationName === "hop") mito.classList.remove("hopping");
});

// Despierto, mira hacia el ratón (dentro de la ventana de la isla: fuera de ella no se sabe dónde está).
const look = mito.querySelector(".look");
window.addEventListener("mousemove", (e) => {
  if (mito.dataset.face === "sleep" || mito.dataset.face === "think") {
    look.style.transform = "";
    return;
  }
  const r = mito.getBoundingClientRect();
  const dx = e.clientX - (r.left + r.width / 2);
  const dy = e.clientY - (r.top + r.height / 2);
  const d = Math.hypot(dx, dy) || 1;
  const k = Math.min(1, d / 120) * 1.3;
  look.style.transform = `translate(${((dx / d) * k).toFixed(2)}px, ${((dy / d) * k).toFixed(2)}px)`;
});

// ── Modos ───────────────────────────────────────────────────────────────────

function setMode(next) {
  if (next === mode) {
    updateFace();
    return layout();
  }
  const wasOpen = mode === "open" || mode === "setup";
  mode = next;
  island.dataset.state = next;
  $("bar").setAttribute("aria-expanded", String(next === "open"));
  for (const [name, v] of Object.entries(views)) {
    v.classList.toggle("on", name === next);
    v.inert = name !== next;
  }
  const isOpen = next === "open" || next === "setup";
  if (isOpen !== wasOpen) api.setOpen(isOpen);
  if (next !== "peek") aviso = null;
  if (next === "open") {
    $("unread").hidden = true;
    renderChat(true);
    requestAnimationFrame(() => $("input").focus({ preventScroll: true }));
  }
  if (next === "setup") requestAnimationFrame(() => ($("setup-url").value ? $("setup-token") : $("setup-url")).focus({ preventScroll: true }));
  updateFace();
  layout();
}

/** Se estira: con un aviso, lo cuenta; sin él (el ratón encima), lo próximo. */
function peek(msg = null) {
  if (mode === "open" || mode === "setup") return;
  aviso = msg;
  renderPeek();
  setMode("peek");
  if (msg) {
    hop();
    talkFor(1600);
  }
  clearTimeout(peekTimer);
  if (msg) peekTimer = setTimeout(() => !hovering && mode === "peek" && setMode("sleep"), AVISO_MS);
}

// El ratón: dentro de la isla, la ventana coge los clics; fuera, pasan a lo de debajo.
island.addEventListener("mouseenter", () => {
  hovering = true;
  api.mouse(true);
  clearTimeout(peekTimer);
  if (mode === "sleep") {
    // Con un mensaje sin ver, eso es lo que enseña; si no, lo próximo.
    const unseen = $("unread").hidden ? null : [...messages].reverse().find((m) => m.role === "assistant");
    peek(unseen ?? null);
  }
});
island.addEventListener("mouseleave", () => {
  hovering = false;
  api.mouse(false);
  if (mode === "peek") {
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => !hovering && mode === "peek" && setMode("sleep"), 450);
  }
});

$("hit").addEventListener("click", () => setMode("open"));
$("bar").addEventListener("click", () => setMode("sleep"));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && mode !== "setup") setMode("sleep");
});
// Si pincha en otra ventana, la isla se duerme (salvo que esté a medio escribir o esperando).
window.addEventListener("blur", () => {
  if (mode === "open" && !$("input").value.trim() && !busy) setMode("sleep");
});

// ── Pintar ──────────────────────────────────────────────────────────────────

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderTone() {
  island.classList.remove("pos", "warn", "neg");
  const tone = lastProblem ? "warn" : moodTone(state?.mood);
  if (tone) island.classList.add(tone);
  $("hit").title = lastProblem ?? (state?.mood ? `Anselmo está ${state.mood.label}${state.mood.reason ? `: ${state.mood.reason}` : ""}` : "Mito");
}

/** La cabecera de la abierta: quién es y cómo está Anselmo. */
function renderBar() {
  $("summary").replaceChildren(el("b", "", "Mito"), el("span", "", state?.mood ? ` · Anselmo está ${state.mood.label}` : ""));
}

function renderPeek() {
  const c = peekContent(state, new Date(), aviso);
  $("peek-kicker").textContent = c.kicker;
  $("peek-title").textContent = c.title;
  $("peek-title").classList.toggle("long", c.long);
  $("peek-list").replaceChildren(
    ...c.list.map((i) => {
      const li = el("li");
      li.append(el("time", "", i.time), el("span", "", i.text));
      return li;
    }),
  );
  $("peek-meta").replaceChildren(...(c.meta ? [el("span", "tone", c.meta.tone), document.createTextNode(c.meta.rest)] : []));
  if (mode === "peek") layout();
}

function renderNext() {
  const now = new Date();
  $("next").replaceChildren(
    ...(state?.next ?? []).map((n) => {
      const li = el("li");
      const t = el("time", "", when(n.at, now));
      t.dateTime = n.at;
      const what = el("span", "what", plain(n.text));
      if (n.place) what.append(el("span", "place", ` · ${n.place}`));
      li.append(t, what, el("span", "kind", n.kind === "event" ? "cita" : "recordatorio"));
      return li;
    }),
  );
  $("next-wrap").hidden = !(state?.next ?? []).length;
}

function renderChat(scroll = false) {
  const chat = $("chat");
  const now = new Date();
  const items = messages.map((m) => {
    const key = String(m.id);
    const li = el("li", `${m.role}${m.source === "tick" && m.role === "assistant" ? " tick" : ""}${shown.has(key) ? "" : " new"}`, plain(m.text));
    shown.add(key);
    li.append(el("span", "t", when(m.at, now)));
    return li;
  });
  if (busy) {
    const dots = el("li", "assistant typing new");
    dots.setAttribute("aria-label", "Anselmo está escribiendo");
    dots.append(el("i"), el("i"), el("i"));
    items.push(dots);
  }
  if (!items.length) items.push(el("li", "empty", "Aún no se han dicho nada hoy."));
  const atBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
  chat.replaceChildren(...items);
  if (mode === "open") layout();
  if (scroll || atBottom || busy) requestAnimationFrame(() => (chat.scrollTop = chat.scrollHeight));
}

function renderQuick(buttons) {
  $("quick").replaceChildren(
    ...buttons.map((label) => {
      const b = el("button", "", label);
      b.type = "button";
      b.addEventListener("click", () => talk(label));
      return b;
    }),
  );
  if (mode === "open") layout();
}

function showProblem(text) {
  $("problem").hidden = !text;
  $("problem").textContent = text ?? "";
  if (mode === "open") layout();
}

// ── Sonido: un toque suave, sin ficheros ────────────────────────────────────

let audio = null;
function chime() {
  if (!sound) return;
  try {
    audio ??= new AudioContext();
    const t = audio.currentTime;
    for (const [i, f] of [660, 880].entries()) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + i * 0.09);
      g.gain.linearRampToValueAtTime(0.05, t + i * 0.09 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.35);
      o.connect(g).connect(audio.destination);
      o.start(t + i * 0.09);
      o.stop(t + i * 0.09 + 0.4);
    }
  } catch {}
}

// ── Lo que llega del proceso principal ──────────────────────────────────────

api.onState((s) => {
  const fresh = s.first ? [] : s.messages.filter((m) => !messages.some((x) => x.id === m.id));
  if (s.first) {
    messages = s.messages;
    // Lo que ya estaba al arrancar no entra con animación.
    shown = new Set(messages.map((m) => String(m.id)));
  } else {
    // Lo suyo que vuelve del Worker ya se vio entrar como provisional: no entra otra vez con animación.
    for (const m of fresh) if (m.role === "user" && echoes.delete(m.text)) shown.add(String(m.id));
    messages = [...messages.filter((m) => !(m.local && fresh.some((f) => f.role === "user" && f.text === m.text))), ...fresh];
  }
  if (messages.length > MAX_CHAT) messages = messages.slice(-MAX_CHAT);
  state = s;
  // Si pidió la clave por un fallo pasajero y ya conecta, deja el formulario y vuelve a dormir.
  if (mode === "setup" && setupAuto) {
    setupAuto = false;
    setMode(beforeSetup === "open" ? "open" : "sleep");
  }
  lastProblem = null;
  $("problem").hidden = true;
  renderTone();
  renderBar();
  renderNext();
  if (mode === "open") renderChat();
  if (mode === "peek") renderPeek();
  updateFace();
  // Lo que escribe él por su cuenta (un aviso, un recordatorio): Mito da un saltito, suena y se estira.
  const news = fresh.filter((m) => m.role === "assistant" && m.source === "tick");
  if (news.length) {
    chime();
    if (mode === "open") return hop();
    $("unread").hidden = false;
    peek(news[news.length - 1]);
  }
});

api.onProblem(({ message, setup }) => {
  lastProblem = message;
  renderTone();
  updateFace();
  if (setup) {
    setupAuto = true;
    return openSetup(message);
  }
  showProblem(`Sin conexión con Anselmo: ${message}`);
});

api.onToggle((force) => setMode(force === true ? "open" : mode === "open" ? "sleep" : "open"));
api.onSetup(({ url, first }) => {
  setupAuto = false;
  firstRun = Boolean(first);
  openSetup(null, url);
});
api.onPrefs((p) => {
  sound = p.sound !== false;
});

// Cada medio minuto: se despierta si algo empieza en nada, y lo que cuenta al estirarse se pone al día.
setInterval(() => {
  if (!state) return;
  updateFace();
  if (mode === "peek") renderPeek();
}, 30_000);

// ── Hablar ──────────────────────────────────────────────────────────────────

async function talk(text) {
  const t = text.trim();
  if (!t || busy) return;
  busy = true;
  $("send").disabled = true;
  renderQuick([]);
  $("problem").hidden = true;
  echoes.add(t);
  messages.push({ id: `local-${Date.now()}`, role: "user", text: t, at: new Date().toISOString(), source: "chat", local: true });
  updateFace();
  renderChat(true);
  const r = await api.talk(t);
  busy = false;
  $("send").disabled = false;
  // La respuesta llega también por el estado, con su id de verdad: aquí se quita lo provisional.
  messages = messages.filter((m) => !m.local);
  if (r.error) {
    if (!$("input").value) $("input").value = t;
    if (r.setup) openSetup(r.error);
    else showProblem(r.error);
    updateFace();
  } else {
    renderQuick(r.buttons ?? []);
    talkFor(Math.min(4000, 900 + (r.text?.length ?? 0) * 12));
  }
  renderChat(true);
}

const input = $("input");
const grow = () => {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 110)}px`;
  if (mode === "open") layout();
};
input.addEventListener("input", grow);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("ask").requestSubmit();
  }
});
$("ask").addEventListener("submit", (e) => {
  e.preventDefault();
  const t = input.value;
  input.value = "";
  grow();
  talk(t);
});

// ── Configurar ──────────────────────────────────────────────────────────────

function openSetup(problem, url) {
  if (mode !== "setup") beforeSetup = mode === "open" ? "open" : "sleep";
  if (url !== undefined && !$("setup-url").value) $("setup-url").value = url;
  $("setup-problem").hidden = !problem;
  $("setup-problem").textContent = problem ?? "";
  $("setup-cancel").hidden = firstRun;
  setMode("setup");
}

$("setup-cancel").addEventListener("click", () => setMode(beforeSetup));
$("setup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("setup-ok").disabled = true;
  $("setup-ok").textContent = "Probando…";
  const r = await api.setup($("setup-url").value, $("setup-token").value);
  $("setup-ok").disabled = false;
  $("setup-ok").textContent = "Conectar";
  if (r.error) {
    $("setup-problem").hidden = false;
    $("setup-problem").textContent = r.error;
    layout();
    return;
  }
  $("setup-token").value = "";
  setupAuto = false;
  firstRun = false;
  setMode("open");
});

for (const v of Object.values(views)) v.inert = true;
renderTone();
renderBar();
updateFace();
layout();
