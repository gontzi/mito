// El asistente de primera vez. Pinta todo con textContent; lo que cambia de verdad (la IA, los ajustes, las descargas,
// el móvil) lo hace el proceso principal (welcome-preload.js) y llega aquí como estado.
"use strict";

const api = window.bienvenida;
const $ = (id) => document.getElementById(id);
const frame = document.querySelector(".frame");
const mito = $("mito");

let st = null;
let steps = [];
let at = 0;
let pick = "anselmo";
let busy = false;

// ── Mito: dónde está y qué hace en cada paso (px dentro de la ventana de 760×520) ──────────────────────────────
function pose(step) {
  const t = st?.tools ?? {};
  const calls = st?.prefs.callRecord;
  switch (step) {
    case "hello":
      return { x: 101, y: 175, s: 140, eyes: "wink", mouth: "open", acc: ["sparkles"], say: "¡HOLA!" };
    case "ai":
      return { x: 560, y: 40, s: 104, eyes: busy ? "focus" : "open", mouth: "smile", acc: ["glasses", "bubble"], look: pick === "anselmo" ? [-1.6, 1.2] : [0.6, 1.2] };
    case "extras":
      if (!calls) return { x: 566, y: 56, s: 88, eyes: "open", mouth: "smile", acc: [], look: [0, 1] };
      if (t.ready) return { x: 566, y: 56, s: 88, eyes: "happy", mouth: "open", acc: ["headset", "sparkles"] };
      if (t.state === "running") return { x: 566, y: 56, s: 88, eyes: "focus", mouth: "smile", acc: ["headset", "sweat"], look: [0, 1] };
      return { x: 566, y: 56, s: 88, eyes: "open", mouth: "smile", acc: ["headset"], look: [0, 1] };
    case "island":
      return { x: 330, y: 7, s: 30, eyes: "happy", mouth: "smile", acc: [] };
    case "phone":
      return st?.phone.linked
        ? { x: 612, y: 268, s: 80, eyes: "happy", mouth: "open", acc: ["bell"] }
        : { x: 612, y: 268, s: 80, eyes: "open", mouth: "smile", acc: ["phone"], look: [-1.6, 0.4] };
    default:
      return { x: 56, y: 300, s: 104, eyes: "happy", mouth: "open", acc: ["sparkles"], say: "¡VAMOS!" };
  }
}

let lastXY = null;
function placeMito(hopDir = 0) {
  const p = pose(steps[at]);
  mito.style.transform = `translate(${p.x}px, ${p.y}px) scale(${p.s / 140})`;
  mito.style.setProperty("--inv", String(140 / p.s));
  mito.dataset.eyes = p.eyes;
  mito.dataset.mouth = p.mouth;
  for (const a of mito.querySelectorAll(".a")) a.classList.toggle("on", p.acc.some((k) => a.classList.contains(k)));
  const [lx, ly] = p.look ?? [0, 0];
  $("look").style.transform = `translate(${lx}px, ${ly}px)`;
  const say = $("say");
  say.textContent = p.say ?? "";
  say.classList.toggle("on", Boolean(p.say));
  // Al cambiar de sitio, un salto hacia donde va (reiniciando la animación).
  const xy = `${p.x},${p.y}`;
  if (hopDir && xy !== lastXY) {
    const hop = $("hop");
    hop.classList.remove("r", "l");
    void hop.offsetWidth;
    hop.classList.add(hopDir > 0 ? "r" : "l");
  }
  lastXY = xy;
}

// ── Los pasos ────────────────────────────────────────────────────────────────────────────────────────────────────
function go(n) {
  const dir = Math.sign(n - at);
  at = Math.max(0, Math.min(steps.length - 1, n));
  const step = steps[at];
  frame.dataset.step = step;
  for (const s of document.querySelectorAll(".screen")) s.classList.toggle("on", s.dataset.step === step);
  // El número de cada paso, según los que hay (en Ubuntu no hay extras).
  const num = String(at + 1).padStart(2, "0");
  const head = document.querySelector(`.screen[data-step="${step}"] [data-num]`);
  if (head) head.textContent = `${num} · ${head.dataset.base ?? (head.dataset.base = head.textContent)}`;
  if (step === "phone") api.phone("start").then(render);
  if (step === "ai") setTimeout(() => (st?.connector ? null : $(pick === "anselmo" ? "ai-url" : "ai-key").focus()), 450);
  render();
  placeMito(dir);
}

async function next() {
  const step = steps[at];
  if (step === "done") return api.finish();
  if (step === "ai") {
    const ok = await saveAi();
    if (!ok) return;
  }
  go(at + 1);
}

/** La IA: con algo escrito, se prueba; vacío, vale si ya había una puesta. */
async function saveAi() {
  const url = $("ai-url").value.trim();
  const token = $("ai-key").value.trim();
  const note = $("ai-note");
  if (!token) {
    // Sin clave nueva: vale si se queda la IA que ya había (y, con Anselmo, la misma dirección).
    if (st.connector === pick && (pick === "claude" || !url || url === st.url)) return true;
    note.className = "note bad";
    note.textContent = pick === "claude" ? "Ponga su clave de Anthropic para seguir." : "Ponga la dirección y la clave para seguir.";
    return false;
  }
  busy = true;
  note.className = "note";
  note.textContent = "Probando…";
  $("next").disabled = true;
  placeMito();
  const r = await api.setup({ connector: pick, url, token });
  busy = false;
  $("next").disabled = false;
  if (r?.error) {
    note.className = "note bad";
    note.textContent = r.error;
    placeMito();
    return false;
  }
  $("ai-key").value = "";
  note.className = "note good";
  note.textContent = pick === "claude" ? "Hecho: ya hablo con Claude." : "Hecho: ya hablo con Anselmo.";
  st = await api.get();
  return true;
}

// ── Pintar el estado ─────────────────────────────────────────────────────────────────────────────────────────────
const setSwitch = (el, on) => el.setAttribute("aria-checked", String(Boolean(on)));
const pct = (t) => (t.total ? Math.min(100, Math.floor((t.done / t.total) * 100)) : 0);

const DOTS = 48;
for (let i = 0; i < DOTS; i++) $("dots").appendChild(document.createElement("i"));

function renderTools() {
  const t = st.tools;
  $("tools").hidden = !st.prefs.callRecord;
  const chip = $("gpu-text");
  const swap = $("gpu-swap");
  if (t.found === null) chip.textContent = "MIRANDO LA GRÁFICA…";
  else if (t.found) chip.textContent = t.gpu ? "GRÁFICA NVIDIA · VERSIÓN PARA LA GRÁFICA" : "GRÁFICA NVIDIA · VERSIÓN PARA EL PROCESADOR";
  else chip.textContent = "SIN GRÁFICA NVIDIA · VERSIÓN PARA EL PROCESADOR";
  swap.hidden = !t.found || t.state === "running" || t.ready;
  swap.textContent = t.gpu ? "USAR EL PROCESADOR" : "USAR LA GRÁFICA";
  const show = t.ready ? "dl-done" : t.state === "running" ? "dl-run" : t.state === "error" ? "dl-error" : "dl-idle";
  for (const id of ["dl-idle", "dl-run", "dl-done", "dl-error"]) $(id).hidden = id !== show;
  $("dl-start").textContent = `Descargar · ${t.need}`;
  $("dl-start").disabled = t.found === null;
  if (t.state === "running") {
    const p = pct(t);
    $("dl-pct").textContent = String(p);
    $("dots").setAttribute("aria-valuenow", String(p));
    const lit = Math.round((p / 100) * DOTS);
    [...$("dots").children].forEach((d, i) => d.classList.toggle("lit", i < lit));
    $("dl-piece").textContent = t.piece ? `BAJANDO ${t.piece.toUpperCase()}` : "BAJANDO";
  }
  if (t.state === "error") $("dl-error-text").textContent = t.error ?? "No se pudo descargar.";
}

function renderPhone() {
  const ph = st.phone;
  const qr = $("qr");
  const none = $("qr-none");
  const a = ph.apk;
  const rows = a?.qr;
  qr.classList.toggle("empty", !rows);
  $("qr-svg").style.display = rows ? "" : "none";
  none.hidden = Boolean(rows);
  if (rows) {
    const n = rows.length;
    $("qr-svg").setAttribute("viewBox", `0 0 ${n} ${n}`);
    let d = "";
    rows.forEach((r, y) => {
      for (let x = 0; x < n; x++) if (r[x] === "1") d += `M${x} ${y}h1v1h-1z`;
    });
    $("qr-path").setAttribute("d", d);
  } else {
    none.textContent = !a ? "PREPARANDO…" : a.error === "nofile" ? "ESTA COPIA NO TRAE LA APP DEL MÓVIL" : a.error === "nolan" ? "NO ENCUENTRO LA WI-FI DE CASA EN ESTE PC" : "NO PUEDO SERVIR LA APP AHORA";
  }
  const badge = $("phone-status");
  badge.classList.toggle("linked", ph.linked);
  $("phone-text").textContent = ph.linked ? `ENLAZADO · ${(ph.name ?? "EL MÓVIL").toUpperCase()}` : "ESPERANDO AL MÓVIL…";
}

function renderSum() {
  const t = st.tools;
  const calls = !st.prefs.callRecord ? "No" : t.ready ? "Sí · listas" : t.state === "running" ? `Bajando · ${pct(t)} %` : "Falta descargar";
  const rows = [
    ["IA", st.connector === "claude" ? "Claude" : st.connector === "anselmo" ? "Anselmo" : "Sin poner"],
    ...(st.windows ? [["LLAMADAS", calls]] : []),
    ["MÓVIL", st.phone.linked ? (st.phone.name ?? "Enlazado") : st.phone.paired ? "Enlazado" : "Luego"],
    ["ARRANQUE", st.prefs.atLogin ? `Con ${st.osName}` : "A mano"],
    ["ISLA", st.prefs.look === "nothing" ? "Nothing" : "Clásica"],
  ];
  const sum = $("sum");
  sum.replaceChildren(
    ...rows.map(([k, v]) => {
      const div = document.createElement("div");
      const dt = document.createElement("dt");
      const dd = document.createElement("dd");
      dt.textContent = k;
      dd.textContent = v;
      dd.title = v;
      div.append(dt, dd);
      return div;
    }),
  );
}

function render() {
  if (!st) return;
  const step = steps[at];
  frame.dataset.ai = pick;
  for (const c of document.querySelectorAll("[data-ai]")) c.setAttribute("aria-checked", String(c.dataset.ai === pick));
  $("key-label").textContent = pick === "claude" ? "CLAVE DE API" : "CLAVE DE MITO";
  $("ai-key").placeholder = pick === "claude" ? "sk-ant-…" : "••••••••••••";
  if (step === "ai" && !busy && !$("ai-note").textContent && st.connector === pick) {
    $("ai-note").className = "note";
    $("ai-note").textContent = `Ya hablo con ${st.connector === "claude" ? "Claude" : "Anselmo"}. Déjelo vacío para seguir así.`;
  }
  setSwitch($("sw-calls"), st.prefs.callRecord);
  setSwitch($("sw-notifs"), st.prefs.notifications);
  setSwitch($("sw-login"), st.prefs.atLogin);
  $("login-title").textContent = `Arrancar con ${st.osName}`;
  for (const t of document.querySelectorAll("[data-look]")) t.setAttribute("aria-checked", String(t.dataset.look === st.prefs.look));
  if (st.windows) renderTools();
  renderPhone();
  renderSum();

  // El pie: los puntos, Atrás y el botón de seguir.
  const pips = $("pips");
  if (pips.children.length !== steps.length) pips.replaceChildren(...steps.map(() => document.createElement("i")));
  [...pips.children].forEach((p, i) => (p.className = i === at ? "now" : i < at ? "past" : ""));
  $("step-label").textContent = `Paso ${at + 1} de ${steps.length}`;
  $("back").hidden = at === 0;
  const same = st.connector === pick && !$("ai-key").value.trim() && (pick === "claude" || $("ai-url").value.trim() === (st.url ?? ""));
  $("next").textContent = {
    hello: "Empezar",
    ai: same ? "Seguir" : "Probar y seguir",
    phone: st.phone.linked ? "Seguir" : "Saltar",
    done: "Abrir Mito",
  }[step] ?? "Seguir";
  placeMito();
}

// ── Lo que se pulsa ──────────────────────────────────────────────────────────────────────────────────────────────
$("next").addEventListener("click", () => !busy && next());
$("back").addEventListener("click", () => !busy && go(at - 1));
$("ai-form").addEventListener("submit", (e) => (e.preventDefault(), !busy && next()));
$("ai-form").addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), !busy && next()));
for (const id of ["ai-url", "ai-key"]) $(id).addEventListener("input", () => (($("ai-note").textContent = ""), render()));
for (const c of document.querySelectorAll("[data-ai]")) {
  c.addEventListener("click", () => {
    if (busy) return;
    pick = c.dataset.ai;
    $("ai-note").textContent = "";
    render();
  });
}
$("get-key").addEventListener("click", () => api.window("keys"));
$("min").addEventListener("click", () => api.window("min"));
$("close").addEventListener("click", () => api.window("close"));

const flip = (id, key) => $(id).addEventListener("click", async () => (st = await api.set(key, !st.prefs[key])) && render());
flip("sw-calls", "callRecord");
flip("sw-notifs", "notifications");
flip("sw-login", "atLogin");
for (const t of document.querySelectorAll("[data-look]")) t.addEventListener("click", async () => (st = await api.set("look", t.dataset.look)) && render());

$("dl-start").addEventListener("click", async () => (st = await api.tools("start")) && render());
$("dl-retry").addEventListener("click", async () => (st = await api.tools("start")) && render());
$("dl-cancel").addEventListener("click", async () => (st = await api.tools("cancel")) && render());
$("gpu-swap").addEventListener("click", async () => (st = await api.tools(st.tools.gpu ? "cpu" : "gpu")) && render());

api.onState((s) => {
  st = s;
  render();
});

// La hora de la isla de mentira.
const clock = () => ($("clock").textContent = new Date().toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }));
clock();
setInterval(clock, 15_000);

api.get().then((s) => {
  st = s;
  pick = s.connector ?? "anselmo";
  if (s.connector === "anselmo") $("ai-url").value = s.url ?? "";
  $("version").textContent = `VERSIÓN ${s.version}`;
  steps = ["hello", "ai", ...(s.windows ? ["extras"] : []), "island", "phone", "done"];
  go(0);
});
