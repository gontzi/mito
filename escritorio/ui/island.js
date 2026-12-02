// Mito, la isla de Anselmo. Tres modos, como el notch y la Dynamic Island de Apple:
//   · compacta: pequeña y negra arriba, Mito (dormido, o despierto si algo empieza en nada o hay aviso) y, si algo
//     empieza en menos de una hora, cuánto falta a la derecha, como una actividad en directo;
//   · avisos / ratón encima: se estira, Mito crece a la izquierda y cuenta lo justo (el aviso, o lo próximo);
//   · abierta (clic): tres pestañas. Chat (lo próximo, la conversación, que es la misma que en Telegram, y la caja
//     para hablarle), Día (lo que ha hecho Anselmo) y Calendario (la semana). Y «configurar», la primera vez.
// La isla y Mito se mueven con muelles que parten siempre de donde están (se pueden interrumpir a medias): muelle
// al crecer, curva sin rebote al encoger (anim.js).
// Todo se escribe con textContent: lo que dice Anselmo, o un correo que cite, nunca se interpreta como HTML.

const { plain, when, moodTone, face, sleepy, compactTrail, peekContent, today, addDays, dayTitle, dayItems, calendarDays } = window.AnselmoText;
const { Tracked } = window.AnselmoAnim;
const api = window.anselmo;
const $ = (id) => document.getElementById(id);

const island = $("island");
const mito = $("mito");
const views = { peek: $("peek"), chat: $("body"), day: $("day"), cal: $("cal"), setup: $("setup") };
const TABS = ["chat", "day", "cal"];
const BAR_H = 38;
const MAX_H = 560;
/** Tamaño de la isla en cada modo. */
const SIZE = {
  sleep: { w: 80, h: 30, r: 13 },
  peek: { w: 390, minH: 92, r: 24 },
  open: { w: 440, r: 26, minH: 320 },
  setup: { w: 440, r: 26 },
};
/** Dónde va Mito (su centro) y de qué tamaño, en cada modo. */
const MITO = {
  // Compacta con algo a la derecha, Mito se va a la izquierda (el «leading» de la isla); si no, al centro.
  sleep: (w) => (compact ? { x: 19, y: 15, s: 22 } : { x: w / 2, y: 15, s: 22 }),
  peek: (_w, h) => ({ x: 46, y: Math.min(48, h / 2), s: 54 }),
  open: () => ({ x: 25, y: 19, s: 26 }),
  setup: () => ({ x: 25, y: 19, s: 26 }),
};
const MITO_PX = 52; // el SVG se pinta a este tamaño y se escala
const MAX_CHAT = 600;
const CAL_DAYS = 7;
/** Lo del día y del calendario se reaprovecha un rato al volver a la pestaña (y se pone al día detrás). */
const FRESH_MS = 60_000;
const AVISO_MS = 9000;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

let state = null;
/** Compacta con cuánto falta a la derecha. */
let compact = false;
let messages = [];
let shown = new Set();
let mode = "sleep";
let tab = "chat";
/** El día que enseña la pestaña «Día» y desde cuándo el calendario (null: hoy). */
let dayDate = null;
let calFrom = null;
const cache = new Map();
/** Hacia atrás en la conversación: si quedan mensajes más viejos y si los está trayendo. */
let olderMore = true;
let olderBusy = false;
/** Si falla, no vuelve a intentarlo hasta pasado un rato (al estar arriba, el desplazamiento lo pediría sin parar). */
let olderRetryAt = 0;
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
const pos = { x: new Tracked(SIZE.sleep.w / 2), y: new Tracked(15), s: new Tracked(22) };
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

/** La vista que se ve ahora: en la abierta, la de la pestaña. */
const viewName = () => (mode === "open" ? tab : mode);

function target() {
  if (mode === "sleep") return compact ? { ...SIZE.sleep, w: 52 + $("trail").scrollWidth + 14 } : { ...SIZE.sleep };
  const s = SIZE[mode];
  const view = views[viewName()];
  const natural = naturalHeight(view, s.w);
  view.style.width = `${s.w}px`;
  if (mode === "peek") return { w: s.w, h: Math.max(s.minH, natural), r: s.r };
  // La abierta no pasa de MAX_H: la conversación se desplaza por dentro.
  const h = Math.min(MAX_H, Math.max(s.minH ?? 0, BAR_H + natural));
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
  renderTrail();
}

/** Compacta: cuánto falta para lo próximo (si es en menos de una hora y no hay un mensaje sin ver). */
function renderTrail() {
  const t = $("unread").hidden && !lastProblem ? compactTrail(state, new Date()) : null;
  const trail = $("trail");
  if (t) {
    trail.textContent = t.text;
    trail.dataset.kind = t.kind;
  }
  if (Boolean(t) === compact && (!t || trail.textContent === t.text)) return;
  compact = Boolean(t);
  island.classList.toggle("compact", compact);
  if (mode === "sleep") layout();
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
  syncViews();
  const isOpen = next === "open" || next === "setup";
  if (isOpen !== wasOpen) api.setOpen(isOpen);
  if (next !== "peek") aviso = null;
  if (next === "open") {
    // Con un mensaje sin ver, a la conversación.
    if (!$("unread").hidden) setTab("chat", false);
    $("unread").hidden = true;
    showTab();
  }
  if (next === "setup") requestAnimationFrame(() => ($("setup-url").value ? $("setup-token") : $("setup-url")).focus({ preventScroll: true }));
  updateFace();
  layout();
}

function syncViews() {
  const name = viewName();
  for (const [n, v] of Object.entries(views)) {
    v.classList.toggle("on", n === name);
    v.inert = n !== name;
  }
}

// ── Pestañas ────────────────────────────────────────────────────────────────

/** La píldora se desliza bajo la pestaña elegida. */
function movePill(animate = true) {
  const b = $("tabs").querySelector(`[data-tab="${tab}"]`);
  const pill = $("pill");
  if (!animate || reduced.matches) pill.style.transition = "none";
  pill.style.width = `${b.offsetWidth}px`;
  pill.style.transform = `translateX(${b.offsetLeft}px)`;
  if (!animate || reduced.matches) requestAnimationFrame(() => (pill.style.transition = ""));
}

function setTab(next, show = true) {
  if (!TABS.includes(next)) return;
  const changed = next !== tab;
  tab = next;
  for (const b of $("tabs").querySelectorAll("[role=tab]")) {
    const on = b.dataset.tab === tab;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  movePill(mode === "open");
  if (!show || mode !== "open") return;
  if (changed) syncViews();
  showTab();
  layout();
}

/** Lo que hace cada pestaña al enseñarse: la conversación al final y la caja con el foco; el día y la semana, al día. */
function showTab() {
  if (tab === "chat") {
    renderChat(true);
    requestAnimationFrame(() => $("input").focus({ preventScroll: true }));
  } else if (tab === "day") loadDay();
  else loadCal();
}

$("tabs").addEventListener("click", (e) => {
  const b = e.target.closest("[role=tab]");
  if (b) setTab(b.dataset.tab);
});
$("tabs").addEventListener("keydown", (e) => {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  e.preventDefault();
  setTab(TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length]);
  $("tabs").querySelector(`[data-tab="${tab}"]`).focus();
});

/** Trae algo del Worker, reaprovechando lo de hace un momento: pinta lo guardado y, si es viejo, lo pide otra vez. */
async function fetchCached(key, get, paint) {
  const hit = cache.get(key);
  if (hit) paint(hit.data, null);
  if (hit && Date.now() - hit.at < FRESH_MS) return;
  const r = await get();
  if (r.error) {
    if (r.setup) openSetup(r.error);
    return paint(hit?.data ?? null, r.error);
  }
  cache.set(key, { data: r, at: Date.now() });
  paint(r, null);
}

// ── El día ──────────────────────────────────────────────────────────────────

const shownDay = new Set();

function loadDay() {
  const now = new Date();
  const date = dayDate ?? today(now);
  const t = dayTitle(date, today(now));
  $("day-title").textContent = t.main;
  $("day-sub").textContent = t.sub;
  $("day-next").disabled = date >= today(now);
  fetchCached(`day:${date}`, () => api.day(date), (data, error) => {
    if ((dayDate ?? today(new Date())) !== date) return; // ya cambió de día
    renderDay(data, error, date === today(new Date()));
  });
}

function renderDay(data, error, isToday) {
  const list = $("day-list");
  const items = dayItems(data);
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const fresh = list.dataset.date !== data?.date;
  list.dataset.date = data?.date ?? "";
  list.replaceChildren(
    ...items.map((i) => {
      const key = `${i.at}|${i.kind}`;
      const li = el("li", `${i.kind}${i.changed ? " did" : ""}${shownDay.has(key) || fresh ? "" : " new"}`);
      shownDay.add(key);
      const t = el("time", "", i.time);
      t.dateTime = i.at;
      const rail = el("span", "rail");
      rail.append(el("span", "dot"));
      const what = el("div", "what");
      what.append(el("p", "label", i.label));
      if (i.asked) what.append(el("p", "asked", `«${i.asked}»`));
      what.append(el("p", "text", i.text));
      if (i.tools.length) {
        const tools = el("p", "tools");
        tools.append(...i.tools.map((n) => el("span", "", n)));
        what.append(tools);
      }
      li.append(t, rail, what);
      return li;
    }),
  );
  // Lo largo se abre al pulsarlo.
  for (const li of list.children) {
    const text = li.querySelector(".text");
    if (text.scrollHeight > text.clientHeight + 2) {
      li.classList.add("clamp");
      li.querySelector(".what").addEventListener("click", () => {
        if (getSelection()?.toString()) return;
        li.classList.toggle("full");
        if (mode === "open") layout();
      });
    }
  }
  const note = $("day-note");
  note.hidden = !(error || (data && !items.length));
  note.classList.toggle("bad", Boolean(error));
  note.textContent = error ? `No he podido traer el día: ${error}` : isToday ? "Aún no ha pasado nada hoy." : "Ese día no pasó nada.";
  if (mode === "open" && tab === "day") layout();
  // Hoy se lee desde lo último; los demás días, desde la mañana.
  requestAnimationFrame(() => {
    if (fresh) list.scrollTop = isToday ? list.scrollHeight : 0;
    else if (atBottom) list.scrollTop = list.scrollHeight;
  });
}

$("day-prev").addEventListener("click", () => {
  dayDate = addDays(dayDate ?? today(new Date()), -1);
  loadDay();
});
$("day-next").addEventListener("click", () => {
  const next = addDays(dayDate ?? today(new Date()), 1);
  dayDate = next >= today(new Date()) ? null : next;
  loadDay();
});

// ── El calendario ───────────────────────────────────────────────────────────

const rangeFmt = new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", day: "numeric", month: "short" });
const shortDate = (date) => rangeFmt.format(new Date(`${date}T12:00:00Z`)).replace(".", "");

function loadCal() {
  const now = new Date();
  const from = calFrom ?? today(now);
  const last = addDays(from, CAL_DAYS - 1);
  $("cal-title").textContent = from === today(now) ? "Esta semana" : addDays(from, CAL_DAYS) <= today(now) ? "Antes" : "Más adelante";
  $("cal-sub").textContent = `${shortDate(from)} – ${shortDate(last)}`;
  fetchCached(`cal:${from}`, () => api.calendar(from, CAL_DAYS), (data, error) => {
    if ((calFrom ?? today(new Date())) !== from) return;
    renderCal(data, error);
  });
}

function renderCal(data, error) {
  const days = calendarDays(data, new Date());
  const agenda = $("agenda");
  const fresh = agenda.dataset.from !== data?.from;
  agenda.dataset.from = data?.from ?? "";
  $("week").replaceChildren(
    ...days.map((d) => {
      const b = el("button", d.today ? "today" : "");
      b.type = "button";
      b.setAttribute("aria-label", `${d.title.main}${d.title.sub ? `, ${d.title.sub}` : ""}: ${d.items.length ? `${d.items.length} cosas` : "libre"}`);
      const dots = el("span", "dots");
      dots.append(...d.items.slice(0, 3).map(() => el("i")));
      b.append(el("span", "wd", d.weekday), el("span", "n", String(d.num)), dots);
      b.addEventListener("click", () => {
        const sec = agenda.querySelector(`[data-date="${d.date}"]`);
        if (sec) agenda.scrollTo({ top: sec.offsetTop - agenda.offsetTop, behavior: reduced.matches ? "auto" : "smooth" });
      });
      return b;
    }),
  );
  agenda.replaceChildren(
    ...days.map((d) => {
      const sec = el("section", "cal-day");
      sec.dataset.date = d.date;
      const h = el("h3", "", d.title.main);
      if (d.title.sub) h.append(el("span", "", d.title.sub));
      const ul = el("ul");
      if (!d.items.length) ul.append(el("li", "free", "Libre"));
      for (const i of d.items) {
        const li = el("li", `${i.kind}${i.past ? " past" : ""}`);
        const t = el("time", "", i.time);
        if (i.until) t.append(el("small", "", i.until));
        const what = el("span", "t", i.text);
        const extra = [i.place, i.kind === "reminder" ? "recordatorio" : i.calendar].filter(Boolean).join(" · ");
        if (extra) what.append(el("small", "", extra));
        li.append(t, what);
        ul.append(li);
      }
      sec.append(h, ul);
      return sec;
    }),
  );
  const note = $("cal-note");
  const unplugged = data && !data.connected;
  note.hidden = !(error || unplugged);
  note.classList.toggle("bad", Boolean(error));
  note.textContent = error ? `No he podido traer el calendario: ${error}` : "Google no está conectado: aquí solo salen los recordatorios.";
  if (mode === "open" && tab === "cal") layout();
  if (fresh) requestAnimationFrame(() => (agenda.scrollTop = 0));
}

$("cal-prev").addEventListener("click", () => {
  calFrom = addDays(calFrom ?? today(new Date()), -CAL_DAYS);
  loadCal();
});
$("cal-next").addEventListener("click", () => {
  const next = addDays(calFrom ?? today(new Date()), CAL_DAYS);
  calFrom = next === today(new Date()) ? null : next;
  loadCal();
});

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
  // Ctrl+1, 2 y 3: las pestañas.
  if (mode === "open" && e.ctrlKey && !e.altKey && /^[123]$/.test(e.key)) {
    e.preventDefault();
    setTab(TABS[Number(e.key) - 1]);
  }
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
  $("summary").replaceChildren(el("b", "", "Mito"), el("span", "", state?.mood ? `Anselmo está ${state.mood.label}` : ""));
}

function renderPeek() {
  const c = peekContent(state, new Date(), aviso);
  $("peek-kicker").textContent = c.kicker;
  $("peek-trail").textContent = c.trail?.text ?? "";
  $("peek-trail").dataset.kind = c.trail?.kind ?? "";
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
      const li = el("li", n.kind);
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

/** La hora de un mensaje (el día va en el separador). */
const clock = (iso) => when(iso, new Date(iso));

function renderChat(scroll = false) {
  const chat = $("chat");
  const now = new Date();
  const todayDate = today(now);
  const items = [];
  if (messages.length && olderBusy) items.push(el("li", "older", "Buscando lo de antes…"));
  else if (messages.length && !olderMore) items.push(el("li", "older", "Aquí empieza la conversación."));
  let lastDay = null;
  for (const m of messages) {
    const d = today(new Date(m.at));
    if (d !== lastDay) {
      const t = dayTitle(d, todayDate);
      items.push(el("li", "sep", t.sub && t.main !== "Hoy" ? `${t.main} · ${t.sub}` : t.main));
      lastDay = d;
    }
    const key = String(m.id);
    const li = el("li", `${m.role}${m.source === "tick" && m.role === "assistant" ? " tick" : ""}${shown.has(key) ? "" : " new"}`, plain(m.text));
    shown.add(key);
    li.append(el("span", "t", clock(m.at)));
    items.push(li);
  }
  if (busy) {
    const dots = el("li", "assistant typing new");
    dots.setAttribute("aria-label", "Anselmo está escribiendo");
    dots.append(el("i"), el("i"), el("i"));
    items.push(dots);
  }
  if (!items.length) items.push(el("li", "empty", "Aún no se han dicho nada."));
  const atBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
  chat.replaceChildren(...items);
  if (mode === "open") layout();
  if (scroll || atBottom || busy) requestAnimationFrame(() => (chat.scrollTop = chat.scrollHeight));
}

/** Al llegar arriba, trae lo de antes sin mover lo que está leyendo. */
async function loadOlder() {
  const first = messages.find((m) => !m.local);
  if (!first || olderBusy || !olderMore || Date.now() < olderRetryAt) return;
  olderBusy = true;
  const chat = $("chat");
  const keep = () => {
    const before = chat.scrollHeight - chat.scrollTop;
    renderChat();
    chat.scrollTop = chat.scrollHeight - before;
  };
  keep();
  const r = await api.older(first.id);
  olderBusy = false;
  if (!r.error) {
    const have = new Set(messages.map((m) => m.id));
    const old = r.messages.filter((m) => !have.has(m.id));
    for (const m of old) shown.add(String(m.id));
    messages = [...old, ...messages];
    olderMore = Boolean(r.more);
  } else olderRetryAt = Date.now() + 30_000;
  keep();
}
$("chat").addEventListener("scroll", () => {
  if ($("chat").scrollTop < 60) loadOlder();
});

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
    olderMore = true;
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
  if (mode === "open" && tab === "chat") renderChat();
  if (mode === "peek") renderPeek();
  // Con algo nuevo, el día de hoy ya no está al día.
  if (fresh.length) {
    cache.delete(`day:${today(new Date())}`);
    if (mode === "open" && tab === "day" && dayDate === null) loadDay();
  }
  updateFace();
  // Lo que escribe él por su cuenta (un aviso, un recordatorio): Mito da un saltito, suena y se estira.
  const news = fresh.filter((m) => m.role === "assistant" && m.source === "tick");
  if (news.length) {
    chime();
    if (mode === "open") return hop();
    if (mode === "sleep") setTab("chat", false);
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
setTab("chat", false);
renderTone();
renderBar();
updateFace();
layout();
