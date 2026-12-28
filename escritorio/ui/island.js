// Mito, la isla de Anselmo. Tres modos, como el notch y la Dynamic Island de Apple:
//   · compacta: pequeña y negra arriba, Mito (dormido, o despierto si algo empieza en nada o hay aviso) y, si algo
//     empieza en menos de una hora, cuánto falta a la derecha, como una actividad en directo;
//   · avisos / ratón encima: se estira, Mito crece a la izquierda y cuenta lo justo (el aviso, o lo próximo);
//   · abierta (clic): cuatro pestañas. Chat (lo próximo, la conversación, que es la misma que en Telegram, y la caja
//     para hablarle, con adjuntos, capturas de pantalla y voz), Hoy (por dónde empezar), Día (lo que ha hecho
//     Anselmo) y Calendario (la semana). Y «configurar», la primera vez.
// La isla y Mito se mueven con muelles que parten siempre de donde están (se pueden interrumpir a medias): muelle
// al crecer, curva sin rebote al encoger (anim.js).
// Todo se escribe con textContent: lo que dice Anselmo, o un correo que cite, nunca se interpreta como HTML.

const { shortTime, sameNotice, liveText, navInfo, turnSvg, reaction, REACTION_FACE, night, drowsy, mediaPosition, mediaContent, endingEvent, slotLabel, voiceGate, progress, inText, meetingAlert, withoutFileMark, plain, when, moodTone, face, sleepy, compactTrail, peekContent, splitLinks, today, addDays, dayTitle, dayItems, calendarDays } = window.AnselmoText;
const { Tracked, GROW, SHRINK, lerp, ramp } = window.AnselmoAnim;
const { createRitmo } = window.MitoRitmo;
const api = window.anselmo;
const $ = (id) => document.getElementById(id);

const island = $("island");
const mito = $("mito");
const views = { peek: $("peek"), chat: $("body"), today: $("today"), day: $("day"), cal: $("cal"), setup: $("setup") };
const TABS = ["chat", "today", "day", "cal"];
const BAR_H = 38;
const MAX_H = 560;
/**
 * Las medidas de la estirada, todas de aquí (island.css las lee como --m, --lead…). Un solo margen (m) por los cuatro
 * lados, y curvas concéntricas: la de la isla (r) es el margen más la de lo de dentro (los botones, de alto 2·(r − m),
 * y la imagen), así que lo que toca una esquina la sigue. A la izquierda, siempre el mismo hueco (lead): Mito o, si lo
 * que cuenta tiene imagen (la carátula, el icono de la app), la imagen con Mito asomado a su esquina (badge).
 */
let PEEK = { m: 16, lead: 52, gap: 15, r: 32, mito: 60, badge: 31, text: 16 };
/** Tamaño de la isla en cada modo. */
const SIZE = {
  sleep: { w: 80, h: 30, r: 15 },
  peek: { w: 390, r: PEEK.r },
  open: { w: 440, r: PEEK.r, minH: 320 },
  setup: { w: 440, r: PEEK.r },
};
/** Si lo que cuenta la estirada tiene imagen. */
let leadOn = false;
/** Mito en la estirada: en su hueco o, con imagen, en la esquina de abajo de ella. */
const mitoPeek = (left = 0) => {
  const { m, lead, mito: s, badge } = PEEK;
  return leadOn ? { x: left + m + lead - 7, y: m + lead - 7, s: badge } : { x: left + m + lead / 2, y: m + lead / 2, s };
};
/** Dónde va Mito (su centro) y de qué tamaño, en cada modo. */
const MITO = {
  // Compacta con algo a la derecha, Mito se va a la izquierda (el «leading» de la isla); si no, al centro.
  sleep: (w) => (compact ? { x: 19, y: 15, s: 22 } : { x: w / 2, y: 15, s: 22 }),
  peek: () => mitoPeek(),
  open: () => ({ x: 25, y: 19, s: 26 }),
  setup: () => ({ x: 25, y: 19, s: 26 }),
};
const MITO_PX = 52; // el SVG se pinta a este tamaño y se escala
/** En el estilo Nothing, Mito en Glyph (glyph.js): 11×11 LED en un canvas, encima de donde iría el de siempre. */
const glyphMito = window.MitoGlyph?.create(mito);
const nothingLook = () => document.documentElement.dataset.look === "nothing";

/**
 * En el móvil (movil/bridge.js pone window.MITO_DEVICE: la pantalla y el agujero de la cámara, en px de CSS, y lo que
 * tapa el teclado), la isla rodea la cámara como la Dynamic Island: compacta, una píldora con la cámara en medio, Mito
 * a la izquierda y lo que cuenta a la derecha; estirada y abierta, una tarjeta casi tan ancha como la pantalla, con
 * todo debajo de la cámara. Encima del agujero no se pinta nada. En el escritorio es null y nada de esto cambia.
 */
let PHONE = window.MITO_DEVICE ?? null;
/** Lo que manda la cámara: dónde empieza la isla, su alto compacta, el hueco del medio y dónde empieza lo de debajo. */
let CAM = null;
/** A cada lado de la cámara, compacta: lo justo para Mito (más, taparía los iconos de la barra de estado). */
const PHONE_SIDE = 34;
/**
 * Con el móvil en horizontal, la cámara queda en el borde izquierdo o derecho (PHONE.side): la isla se queda pegada a
 * ella y crece hacia dentro, desde ese borde, como en vertical crece hacia abajo desde arriba. Lo de dentro (Mito, los
 * textos, los botones) va derecho, como el resto de la pantalla: la cámara ocupa una franja al lado (CAM.lead) en vez
 * de una fila arriba. null en vertical y en el escritorio.
 */
let SIDE = null;
function phoneGeometry() {
  if (!PHONE) return;
  SIDE = PHONE.side === "left" || PHONE.side === "right" ? PHONE.side : null;
  island.classList.toggle("side", Boolean(SIDE));
  island.classList.toggle("side-left", SIDE === "left");
  island.classList.toggle("side-right", SIDE === "right");
  if (SIDE) return sideGeometry();
  const W = PHONE.width;
  const c = PHONE.cam?.w > 0 ? PHONE.cam : { x: W / 2 - 6, y: 10, w: 12, h: 12 };
  const h = Math.max(34, Math.round(c.h + 14));
  const top = Math.max(2, Math.round(c.y + c.h / 2 - h / 2));
  CAM = { top, h, gap: Math.ceil(c.w + 12), below: Math.ceil(c.y + c.h - top + 8) };
  const card = Math.min(W - 16, 480);
  SIZE.sleep = { w: 2 * PHONE_SIDE + CAM.gap, h, r: h / 2 };
  // Ceñida a la cámara: la imagen (o Mito) arriba, a su lado, y el texto empieza justo debajo de ella.
  PEEK = { m: 18, lead: 60, gap: 14, r: 38, mito: 68, badge: 34, text: Math.max(18, CAM.below - 3) };
  SIZE.peek = { w: card, r: PEEK.r };
  SIZE.open = { w: card, minH: 380, r: PEEK.r };
  SIZE.setup = { w: card, r: PEEK.r };
  MITO.sleep = () => ({ x: PHONE_SIDE / 2 + 2, y: h / 2, s: 22 });
  MITO.peek = () => mitoPeek();
  // Abierta, la fila de la cámara es la cabecera: Mito y su nombre a la izquierda, el ánimo a la derecha.
  MITO.open = () => ({ x: 25, y: h / 2, s: 26 });
  MITO.setup = MITO.open;
  island.classList.add("phone");
  island.style.setProperty("--cam-h", `${h}px`);
  island.style.setProperty("--cam-gap", `${CAM.gap}px`);
  island.style.setProperty("--lead-l", "0px");
  island.style.setProperty("--lead-r", "0px");
}

/**
 * En horizontal: la píldora rodea la cámara por el lado de la pantalla, con su alto centrado en ella; después de la
 * cámara, Mito y lo que cuenta. Estirada, una tarjeta que sale del borde hacia dentro, con la cámara en su franja.
 */
function sideGeometry() {
  const c = PHONE.cam;
  const h = Math.max(34, Math.round(c.h + 14));
  // Desde el borde de la pantalla hasta pasada la cámara: la franja de la cámara (en vertical, la fila de arriba).
  const edge = SIDE === "left" ? Math.max(2, Math.round(c.x + c.w / 2 - h / 2)) : Math.min(PHONE.width - 2, Math.round(c.x + c.w / 2 + h / 2));
  const lead = Math.ceil(SIDE === "left" ? c.x + c.w - edge + 8 : edge - c.x + 8);
  CAM = { top: 0, h, gap: 0, below: 0, lead, edge, cy: c.y + c.h / 2 };
  const card = Math.min(PHONE.width - 2 * lead - 16, 440);
  const L = SIDE === "left" ? lead : 0;
  SIZE.sleep = { w: lead + PHONE_SIDE + 4, h, r: h / 2 };
  PEEK = { m: 18, lead: 60, gap: 14, r: 38, mito: 68, badge: 34, text: 18 };
  SIZE.peek = { w: card, r: PEEK.r };
  SIZE.open = { w: card, minH: 300, r: PEEK.r };
  SIZE.setup = { w: card, r: PEEK.r };
  MITO.sleep = () => ({ x: L + PHONE_SIDE / 2 + (SIDE === "left" ? 0 : 2), y: h / 2, s: 22 });
  MITO.peek = () => mitoPeek(L);
  MITO.open = () => ({ x: L + 25, y: h / 2, s: 26 });
  MITO.setup = MITO.open;
  island.classList.add("phone");
  island.style.setProperty("--cam-h", `${h}px`);
  island.style.setProperty("--cam-gap", "0px");
  island.style.setProperty("--lead-l", `${L}px`);
  island.style.setProperty("--lead-r", `${SIDE === "right" ? lead : 0}px`);
}
/** Las medidas de la estirada, a island.css. */
function peekVars() {
  for (const k of ["m", "lead", "gap", "text"]) island.style.setProperty(`--${k}`, `${PEEK[k]}px`);
  island.style.setProperty("--r-in", `${PEEK.r - PEEK.m}px`);
}
phoneGeometry();
peekVars();
/** En horizontal, lo que ocupa la franja de la cámara (las vistas van al lado). */
const leadW = () => (SIDE ? CAM.lead : 0);
/** Lo más alta que se abre: en el móvil, hasta donde llega el teclado (o casi toda la pantalla). */
function maxHeight() {
  if (!PHONE) return MAX_H;
  if (SIDE) return Math.max(160, PHONE.height - (PHONE.keyboard || 0) - 16);
  const room = PHONE.height - (PHONE.keyboard || 0) - CAM.top - 10;
  return Math.max(220, Math.min(room, Math.round(PHONE.height * 0.8)));
}
/**
 * En el móvil, dónde va la isla (su esquina de arriba a la izquierda) con ese ancho y ese alto. En vertical, centrada
 * en la cámara y arriba; en horizontal, pegada al borde de la cámara (crece hacia dentro) y con el alto centrado en
 * ella, sin salirse de la pantalla.
 */
function phoneBox(w, h) {
  if (!SIDE) return { x: phoneCenter(w) - w / 2, y: CAM.top };
  const y = Math.min(Math.max(4, CAM.cy - h / 2), Math.max(4, PHONE.height - h - 4));
  return { x: SIDE === "left" ? CAM.edge : CAM.edge - w, y };
}
/** En el móvil, el centro de la isla: el de la cámara, sin salirse de la pantalla. */
const phoneCenter = (w) => Math.min(Math.max(PHONE.cam?.w > 0 ? PHONE.cam.x + PHONE.cam.w / 2 : PHONE.width / 2, w / 2), PHONE.width - w / 2);
/**
 * En el móvil, dónde empieza lo de debajo de la cámara: abierta, las pestañas (la cabecera va en la fila de la cámara, a
 * los lados); configurando, sin pestañas, el formulario. Estirada va desde arriba: rodea la cámara (PEEK.text).
 */
function topGap() {
  if (!PHONE || SIDE) return 0;
  if (mode === "open") return CAM.h;
  if (mode === "setup") return CAM.h + 6 - BAR_H;
  return 0;
}
const MAX_CHAT = 600;
const CAL_DAYS = 7;
/** Lo del día y del calendario se reaprovecha un rato al volver a la pestaña (y se pone al día detrás). */
const FRESH_MS = 60_000;
const AVISO_MS = 9000;
/** Con botones, el aviso se queda más para dar tiempo a pulsarlos. */
const AVISO_ACTIONS_MS = 16000;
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
let notif = null; // la notificación de otra app que está enseñando: {key, app, title, text, icon, canOpen}
let acts = []; // las actividades en directo (temporizador, ruta, pedido, carga, juego), la que más importa primero
const actIcons = new Map(); // sus iconos (blob:), por id
let clip = null; // lo que se acaba de copiar en el otro aparato, un momento: {from, text}
let linked = null; // el enlace PC-móvil se acaba de conectar o cortar, un momento: {connected, name}
let pair = null; // enlazando el móvil: {stage: «wait» | «code» | «done», name, code}
let media = null; // lo que suena: {title, artist, playing, position, duration, updated, canPrev, canNext, appName}
let mediaArtUrl = null; // la carátula (blob:)
let recorder = null; // grabando la pantalla (MediaRecorder)
let recSince = null;
let recChain = Promise.resolve();
let recParts = [];
let recSaved = null; // la grabación que acaba de guardar, un momento: {name}
let recSavedTimer = 0;
let confirmRun = null; // lo que se ejecuta si pulsa «Ejecutar»
let ending = null; // lo del calendario que termina y por lo que le pregunta: {key, text, start, end, calendarId, minutes, slots?}
let call = null; // la llamada en la que está (micrófono o cámara en uso): {since, title, apps, start, end}
let callEnded = null; // la que acaba de terminar, un momento: {since, ended, title}
// Lo que hace Anselmo, para que Mito reaccione (main.js o IslandService): lo de delante, si se ha ido, si está en
// una llamada (en el móvil) y la batería (en el móvil).
let activity = { fg: null, away: false, call: false, battery: null };
let act = null; // la reacción de ahora (reaction() de text.js)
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

// Un solo gesto: el ancho, el alto, la esquina, Mito y lo de dentro van con el mismo muelle en cada cambio (layout).
const geo = { w: new Tracked(SIZE.sleep.w), h: new Tracked(SIZE.sleep.h), r: new Tracked(SIZE.sleep.r) };
const pos = { x: new Tracked(SIZE.sleep.w / 2), y: new Tracked(15), s: new Tracked(22) };
/**
 * Por dónde va cada cosa, de 0 a 1 (pose): `grow`, de compacta a estirada o abierta (el camino de lo que viaja);
 * `peek` y `full`, cuánto se ve la estirada y la abierta; `lead`, la imagen de la estirada. Abrir y cerrar son lo mismo
 * hacia delante y hacia atrás, así que se cierra por donde se abrió y se puede dar la vuelta a mitad.
 */
const vis = Object.fromEntries(["grow", "peek", "full", "lead"].map((k) => [k, new Tracked(0, { eps: 0.001 })]));
/** Al pulsarla, se hunde un poco; al soltar, vuelve (con un pelín de rebote: ahí sí ha habido un gesto). */
const squish = new Tracked(1, { grow: { response: 0.34, damping: 0.7 }, shrink: { response: 0.16, damping: 1 }, eps: 0.0005 });
let raf = 0;
let lastT = 0;
function kick() {
  if (raf) return;
  // En el móvil, mientras se mueve la isla, toda la frecuencia de la pantalla; quieta, 60 Hz (bridge.js).
  api.motion?.(true);
  island.classList.add("moving");
  lastT = performance.now();
  raf = requestAnimationFrame(frame);
}

/** Cuánto ocupa la vista a ese ancho, sin el alto que le hayamos puesto. */
function naturalHeight(view, w) {
  // Con el alto suelto, las listas que se desplazan (la conversación, el día…) caben enteras y el navegador las
  // devuelve arriba del todo; al volver a su alto se quedarían ahí. Se guarda dónde estaba cada una y se repone.
  // Si estaba abajo del todo, abajo sigue (aunque haya crecido lo de dentro).
  const scrolled = [...view.querySelectorAll(".chat, .line, .agenda, .today-list")]
    .filter((e) => e.scrollTop > 0)
    .map((e) => [e, e.scrollTop, e.scrollHeight - e.scrollTop - e.clientHeight < 4]);
  const prev = view.style.height;
  view.style.width = `${w}px`;
  view.style.height = "auto";
  const h = view.scrollHeight;
  view.style.height = prev;
  for (const [e, top, bottom] of scrolled) e.scrollTop = bottom ? e.scrollHeight : top;
  return h;
}

/** La vista que se ve ahora: en la abierta, la de la pestaña. */
const viewName = () => (mode === "open" ? tab : mode);

function target() {
  if (mode === "peek") views.peek.style.setProperty("--side-w", `${$("peek-side").offsetWidth ? $("peek-side").offsetWidth + 12 : 0}px`);
  // En el móvil, compacta, la cámara en medio: lo que cuenta a la derecha y, para que quede centrada, lo mismo a la izquierda.
  // En horizontal, la cámara en su franja, Mito y, si hay, lo que cuenta: todo seguido hacia dentro.
  if (mode === "sleep" && SIDE) return { ...SIZE.sleep, w: SIZE.sleep.w + (compact ? $("trail").scrollWidth + 14 : 0) };
  if (mode === "sleep" && PHONE) return { ...SIZE.sleep, w: 2 * Math.max(PHONE_SIDE, compact ? $("trail").scrollWidth + 16 : 0) + CAM.gap };
  if (mode === "sleep") return compact ? { ...SIZE.sleep, w: 52 + $("trail").scrollWidth + TRAIL_RIGHT } : { ...SIZE.sleep };
  const s = SIZE[mode];
  const view = views[viewName()];
  const top = topGap();
  if (mode !== "peek") island.style.setProperty("--top", `${top}px`);
  const vw = s.w - leadW();
  const natural = naturalHeight(view, vw);
  view.style.width = `${vw}px`;
  if (mode === "peek") return { w: s.w, h: Math.ceil(natural), r: s.r };
  // La abierta no pasa de su alto máximo: la conversación se desplaza por dentro.
  const h = Math.min(maxHeight(), Math.max(s.minH ?? 0, top + BAR_H + natural));
  view.style.height = `${h - BAR_H - top}px`;
  return { w: s.w, h, r: s.r };
}

/** Recalcula el tamaño de la isla, el sitio de Mito y lo que se ve, y los anima hacia ellos: todo con el mismo muelle. */
function layout() {
  const t = target();
  const m = MITO[mode](t.w, t.h);
  route();
  // Recién abierta, la imagen ya está: sale con todo lo demás. Con la isla ya estirada, entra y sale por su cuenta.
  if (mode === "peek" && vis.grow.value < 0.02) vis.lead.jump(leadOn ? 1 : 0);
  const on = { grow: mode !== "sleep", peek: mode === "peek", full: mode === "open" || mode === "setup", lead: leadOn && mode === "peek" };
  const pairs = [[geo.w, t.w], [geo.h, t.h], [geo.r, t.r], [pos.x, m.x], [pos.y, m.y], [pos.s, m.s]];
  for (const k in vis) if (k !== "lead" || mode === "peek") pairs.push([vis[k], on[k] ? 1 : 0]);
  const spring = t.w * t.h >= geo.w.value * geo.h.value - 1 ? GROW : SHRINK;
  for (const [v, to] of pairs) {
    if (reduced.matches) v.jump(to);
    else v.to(to, spring);
  }
  // Mientras se mueve, la ventana coge el ratón en lo más grande de donde está y adonde va.
  sendShape(t);
  kick();
}

/** Todo ya en su sitio, sin moverse (al girar el móvil). */
function settle() {
  layout();
  for (const v of [...Object.values(geo), ...Object.values(pos), ...Object.values(vis)]) v.jump(v.target);
  apply();
}

function frame(now) {
  // La hora del fotograma es la de cuando tocaba pintarlo: el primero puede ser anterior al arranque (nunca hacia atrás).
  const dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000));
  lastT = Math.max(lastT, now);
  const all = [...Object.values(geo), ...Object.values(pos), ...Object.values(vis), squish];
  for (const v of all) v.step(dt, now);
  apply();
  raf = all.some((v) => v.animating) ? requestAnimationFrame(frame) : 0;
  island.classList.toggle("moving", Boolean(raf));
  if (!raf) {
    sendShape(null);
    api.motion?.(false);
  }
}

// ── Lo de dentro, mientras se abre y se cierra ──
// Como en la Dynamic Island, lo que ya se ve en la compacta no se va para volver: viaja, pegado a su borde. Lo de la
// derecha (la cuenta, las barras) crece hasta su sitio en la estirada, y la imagen sale de detrás de Mito, que se queda
// en su esquina. Lo demás crece con la isla, a su escala (así el borde nunca lo corta), y se ve cuando ya hay sitio.
/** Lo que separa del borde a lo de la derecha, compacta. */
const TRAIL_RIGHT = 12;
/** Los dos extremos del viaje de lo de la derecha: su centro, desde el borde derecho, compacta y estirada. */
let trip = { same: "", right: 0, y: 15, bigRight: 0, bigY: 0, k: 1, small: [0, 0], big: [0, 0], sleep: { x: 19, y: 15, s: 22 } };
/** Dónde cae la cifra dentro de su caja, desde el centro: por el camino, la pequeña y la grande van una sobre otra. */
function digit(box) {
  const b = box.querySelector("b");
  return b ? [b.offsetLeft + b.offsetWidth / 2 - box.offsetWidth / 2, b.offsetTop + b.offsetHeight / 2 - box.offsetHeight / 2] : [0, 0];
}
function route() {
  const trail = $("trail");
  const side = $("peek-side");
  const big = !$("np-bars").hidden ? "bars" : !$("peek-trail").hidden ? "time" : "";
  const small = compact ? (trail.dataset.kind === "media" ? "bars" : "time") : "";
  const edge = SIDE === "right" ? CAM.lead : 0;
  trip = {
    same: big === small ? big : "",
    right: edge + TRAIL_RIGHT + trail.offsetWidth / 2,
    y: SIZE.sleep.h / 2,
    bigRight: edge + PEEK.m + 2 + side.offsetWidth / 2,
    bigY: side.offsetTop + side.offsetHeight / 2,
    // Lo grande que es la compacta al lado de la estirada (el alto de las barras, la letra de la cifra).
    k: big === "bars" ? 14 / 18 : 0.54,
    unit: big === "time" ? side.querySelector(".u") : null,
    small: big === "time" ? digit(trail) : [0, 0],
    big: big === "time" ? digit(side) : [0, 0],
    sleep: MITO.sleep(SIZE.sleep.w),
  };
}

/** Pone en un elemento cuánto se ve, por dónde va y a qué tamaño (sin nada que ver, ni se pinta). */
function put(node, opacity, dx = 0, dy = 0, k = 1, blur = 0) {
  node.style.opacity = opacity >= 0.999 ? "" : opacity.toFixed(3);
  node.style.visibility = opacity <= 0.001 ? "hidden" : "";
  node.style.transform = Math.abs(k - 1) < 0.0005 && Math.abs(dx) + Math.abs(dy) < 0.05 ? "" : `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) scale(${k.toFixed(4)})`;
  // El desenfoque, solo en el PC: en el móvil, rehacerlo en cada fotograma daba tirones.
  node.style.filter = !PHONE && blur > 0.2 ? `blur(${blur.toFixed(1)}px)` : "";
}

function pose(w) {
  const g = vis.grow.value;
  const p = vis.peek.value;
  const f = vis.full.value;
  const lead = leadW();
  const L = SIDE === "left" ? lead : 0;
  // La estirada y la abierta tienen su ancho fijo y van centradas en la isla, a la escala de lo que lleva abierto.
  const W = SIZE.peek.w - lead;
  const vx = L + (w - lead - W) / 2;
  const s = (w - lead) / W;
  views.peek.style.left = `${vx}px`;
  const seen = ramp(p, 0.4, 0.95);
  put($("peek-in"), seen, 0, 0, mode === "peek" || mode === "sleep" ? s : 1, (1 - seen) * 6);
  const full = $("full");
  const F = SIZE[lastFull === "setup" ? "setup" : "open"].w;
  const open = ramp(f, 0.25, 0.9);
  full.style.width = `${F}px`;
  full.style.left = `${(w - F) / 2}px`;
  put(full, open, 0, 0, w / F, (1 - open) * 6);
  // Lo que viaja, solo entre la compacta y la estirada: al abrirla del todo, o al cerrarla desde ahí, se funde y ya.
  const trav = g > 0.01 ? ramp(p / g, 0.4, 0.95) : 1;
  // Lo de la derecha: el mismo camino para lo pequeño (que se va) y lo grande (que llega).
  const cx = w - trip.right;
  const ex = w - trip.bigRight;
  const natural = vx + W - (trip.bigRight - (SIDE === "right" ? lead : 0));
  if (trip.same) {
    const x = lerp(cx + trip.small[0], ex + trip.big[0], g);
    const y = lerp(trip.y + trip.small[1], trip.bigY + trip.big[1], g);
    const k = lerp(trip.k, 1, g);
    // Las barras son las mismas: unas pasan a otras sin fundido. La cuenta cambia de forma («25/MIN», «25 min»): una se
    // apaga y la otra se enciende por el camino.
    const [out, into] = trip.same === "bars" ? [g > 0.001 ? 0 : 1, g > 0.001 ? 1 : 0] : [1 - ramp(g, 0.02, 0.4), ramp(g, 0.06, 0.4)];
    put($("peek-side"), into * trav, x - trip.big[0] * k - natural, y - trip.big[1] * k - trip.bigY, k);
    // «min», cuando la cifra ya le ha dejado sitio.
    if (trip.unit) trip.unit.style.opacity = g > 0.95 ? "" : ramp(g, 0.55, 0.95).toFixed(2);
    put($("trail-move"), lerp(1 - ramp(g, 0, 0.3), out, trav), x - (trip.small[0] * k) / trip.k - cx, y - (trip.small[1] * k) / trip.k - trip.y, k / trip.k);
  } else {
    put($("peek-side"), seen, ex - natural, trip.bigY * (s - 1), s);
    put($("trail-move"), 1 - ramp(g, 0, 0.3));
  }
  $("trail-move").style.transformOrigin = `${cx}px ${trip.y}px`;
  // La imagen: nace detrás de Mito, a su tamaño, y crece hasta su hueco.
  const slot = PEEK.m + PEEK.lead / 2;
  const l = vis.lead.value;
  const shown = ramp(g, 0.04, 0.35) * ramp(l, 0, 0.6) * trav;
  put($("lead"), shown, lerp(trip.sleep.x, L + slot, g) - (vx + slot), lerp(trip.sleep.y, slot, g) - slot, lerp(trip.sleep.s / PEEK.lead, 1, g) * lerp(0.4, 1, l));
  mito.style.setProperty("--ring", ramp(l * p, 0.3, 0.9).toFixed(2));
}

function apply() {
  const w = geo.w.value;
  const r = Math.max(0, geo.r.value);
  island.style.width = `${w}px`;
  island.style.height = `${Math.max(SIZE.sleep.h, geo.h.value)}px`;
  island.style.transform = squish.value === 1 ? "" : `translateX(-50%) scale(${squish.value.toFixed(4)})`;
  // Pegada arriba en el escritorio (con los hombros del notch); en el móvil, flotando alrededor de la cámara.
  island.style.borderRadius = PHONE ? `${r}px` : `0 0 ${r}px ${r}px`;
  if (PHONE) {
    // La página ocupa siempre la pantalla entera (la ventana no cambia de tamaño): la isla, alrededor de la cámara.
    const box = phoneBox(w, Math.max(SIZE.sleep.h, geo.h.value));
    island.style.top = `${box.y}px`;
    island.style.left = `${box.x + w / 2}px`;
    placeBubble();
  }
  pose(w);
  const s = Math.max(1, pos.s.value);
  mito.style.transform = `translate(${pos.x.value - s / 2}px, ${pos.y.value - s / 2}px) scale(${s / MITO_PX})`;
  if (glyphMito && nothingLook()) glyphMito.place(pos.x.value, pos.y.value, s);
  // Al enfocar la caja de texto, el navegador desplazaría el recorte para enseñarla: aquí no se desplaza nada.
  const clip = $("clip");
  if (clip.scrollTop || clip.scrollLeft) clip.scrollTop = clip.scrollLeft = 0;
}

// ── La cara de Mito ─────────────────────────────────────────────────────────

function updateFace() {
  const now = new Date();
  const inCall = Boolean(call) || activity.call;
  const next = reaction({ media, call: inCall, fg: activity.fg, battery: activity.battery, away: activity.away, rush: !inCall && Boolean(state && meetingAlert(state, now)) });
  let f;
  if (lastProblem) f = "sad";
  else if ((mode === "open" || mode === "peek") && busy) f = "think";
  else if (Date.now() < talkingUntil && mode !== "sleep") f = "talk";
  // Haciendo algo, despierto y con su cara (si se ha ido, a dormir).
  else if (next) f = REACTION_FACE[next];
  else if (mode === "sleep" && $("unread").hidden && !busy && sleepy(state, now)) f = "sleep";
  else f = face(state?.mood);
  // Tarde y sin nada especial: con sueño.
  if (f === "idle" && drowsy(now)) f = "drowsy";
  // De dormido a despierto: abre los ojos y se estira.
  if (mito.dataset.face === "sleep" && f !== "sleep") react("wake", 1300);
  mito.dataset.face = f;
  // Con un aviso o una notificación delante, la mira.
  mito.toggleAttribute("data-gaze", mode === "peek" && Boolean(notif || aviso));
  // Lo que se pone (los cascos, las palomitas…): también pensando o hablando, pero no con un problema.
  mito.dataset.act = lastProblem || next === "away" ? "" : (next ?? "");
  mito.toggleAttribute("data-night", night(now));
  // Al darse cuenta de algo nuevo, un saltito.
  if (next !== act) {
    act = next;
    if (next && next !== "away") hop();
  }
  // Algo ha cambiado: un rato animado, y luego a descansar (setPace).
  const look = `${f}|${mito.dataset.act}|${mode}`;
  if (look !== lastLook) {
    lastLook = look;
    livelyUntil = Date.now() + (mode === "sleep" ? LIVELY_MS.compact : LIVELY_MS.big);
  }
  renderTrail();
  setPace();
}

// ── El ritmo de lo que no para (ritmo.js) ──
// Respirar, bailar, las barras… van a los fotogramas justos (PACE). Sin nada nuevo un rato (LIVELY_MS), cada cosa
// acaba su gesto y se queda quieta, y no se pinta nada; de vez en cuando respira una vez, y parpadea (blink). Con algo
// sonando no para, pero más despacio. En el móvil compacta solo se mueven las barras: a 8 por segundo gastan la quinta
// parte que a la frecuencia de la pantalla.
const PACE = PHONE ? { compact: 8, big: 24, bigCalm: 12 } : { compact: 24, big: 30, bigCalm: 24 };
const LIVELY_MS = { compact: 8_000, big: 20_000 };
let livelyUntil = 0;
let lastLook = "";
let paceTimer = 0;
let pacedMode = "";
let adoptTimer = 0;
const ritmo = createRitmo({
  list: () => document.getAnimations(),
  seen: (a) => a.effect.target.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
});
document.addEventListener("animationstart", () => ritmo.adopt());
document.addEventListener("visibilitychange", () => setPace());

function setPace() {
  clearTimeout(paceTimer);
  const calm = livelyUntil - Date.now();
  const compact = mode === "sleep";
  if (document.hidden || activity.away) ritmo.rest(15);
  else if (busy || voice) ritmo.pace(PACE.big);
  else if (calm > 0) {
    ritmo.pace(compact ? PACE.compact : PACE.big);
    paceTimer = setTimeout(setPace, calm + 50);
  } else if (media?.playing) ritmo.pace(compact ? PACE.compact : PACE.bigCalm);
  else ritmo.rest(15);
  mito.toggleAttribute("data-rest", ritmo.resting);
  // Otra forma de la isla: lo que ahora se ve se mueve, y lo que ya no, no. Ya, y cuando termina de abrirse o cerrarse.
  if (mode !== pacedMode) {
    pacedMode = mode;
    ritmo.adopt();
    clearTimeout(adoptTimer);
    adoptTimer = setTimeout(() => ritmo.adopt(), 900);
  }
}

(function breathe() {
  setTimeout(breathe, 9_000 + Math.random() * 8_000);
  if (ritmo.resting && !PHONE && !document.hidden && !activity.away) ritmo.burst();
})();

/** Una reacción corta de Mito (island.css, data-react): «notif», «wake», «poke» o «party». Vuelve a empezar si se repite. */
let reactTimer = 0;
function react(kind, ms) {
  if (reduced.matches) return;
  delete mito.dataset.react;
  void mito.getBoundingClientRect();
  mito.dataset.react = kind;
  clearTimeout(reactTimer);
  reactTimer = setTimeout(() => delete mito.dataset.react, ms);
}

// ── Lo que hace Mito solo, de vez en cuando: mirar a los lados, que le bote el tupé, menearse o bostezar ──
// Cada 12-35 s, despierto, sin reacción y con la isla sin abrir. Bosteza de noche o a última hora.
function fidget() {
  setTimeout(fidget, 12_000 + Math.random() * 23_000);
  const f = mito.dataset.face;
  if (reduced.matches || document.hidden || mode === "open" || act || mito.dataset.fidget) return;
  if (f !== "idle" && f !== "happy" && f !== "drowsy") return;
  const h = new Date().getHours();
  const late = h >= 23 || h < 7;
  const kinds = late ? ["yawn", "yawn", "look", "boing"] : ["look", "look", "boing", "wiggle", "boing"];
  mito.dataset.fidget = kinds[Math.floor(Math.random() * kinds.length)];
  setTimeout(() => delete mito.dataset.fidget, 1900);
}
setTimeout(fidget, 8_000);

// Quieta (en el móvil, siempre que está recogida: mobile.css), Mito no se mueve en bucle: redibujar la isla en cada
// fotograma gastaba batería y gráficos sin que se notara. Parpadea un instante de vez en cuando.
function blink() {
  setTimeout(blink, 3_500 + Math.random() * 4_000);
  if (!(PHONE || ritmo.resting) || reduced.matches || document.hidden || activity.away || mode !== "sleep") return;
  mito.dataset.blink = "";
  setTimeout(() => delete mito.dataset.blink, 260);
}
setTimeout(blink, 3_000);


api.onActivity?.((a) => {
  activity = { ...activity, ...(a ?? {}) };
  updateFace();
});

/** Compacta: cuánto falta para lo próximo (si es en menos de una hora y no hay un mensaje sin ver). */
/**
 * Pone un texto con su cifra y su unidad aparte («<b>25</b><span class="u"> min</span>»): en el estilo Nothing la cifra
 * va en puntos y la unidad, pequeña y en mayúsculas (en la compacta, debajo); en el de siempre, un texto seguido.
 */
function numbered(node, text) {
  const m = /^(.*?)(\d[\d:.,]*)(.*)$/s.exec(text);
  if (!m) node.textContent = text;
  else node.replaceChildren(...[m[1] && m[1], el("b", null, m[2]), m[3].trim() && el("span", "u", m[3])].filter(Boolean));
  return node;
}

/**
 * La cuenta en lo mínimo (shortTime): la cifra en grande y la unidad pequeña debajo («55» y «MIN», «1» y «H+»). Así va
 * en la bolita del móvil y en la isla compacta (PC y móvil): ocupa menos de ancho.
 */
function stacked(node, text) {
  const u = /^(\d+)(m|h\+?)$/.exec(text);
  if (u) node.replaceChildren(el("b", null, u[1]), el("span", "u", u[2] === "m" ? "min" : u[2]));
  else node.replaceChildren(el("b", null, text));
  return node;
}

function renderTrail(force = false) {
  // Un mensaje sin leer (el punto, que con esto va sobre Mito) o un fallo al preguntar no tapan lo que suena: antes, con
  // las horas siempre acababa habiendo uno y la música dejaba de salir hasta abrir el chat.
  const t = lastProblem ? null : compactTrail(state, new Date(), callish(), acts[0] ?? null);
  // En el móvil (en vertical), con música y una cuenta a la vez, la isla es la de la música y la cuenta sale aparte, en
  // una bolita a su derecha: juntas, la isla (que es simétrica alrededor de la cámara) se iba casi a lo ancho.
  const split = Boolean(PHONE && !SIDE && t && t.kind !== "act" && !call && media?.playing);
  // Sin nada más que contar, lo que suena: unas barras que bailan (solo si está sonando).
  const music = (split || !t) && Boolean(media?.playing);
  const trail = $("trail");
  const before = trail.dataset.kind + trail.textContent.length + (trail.dataset.side ?? "");
  setBubble(split ? { text: shortTime(t.text), kind: t.kind } : null);
  if (t && !split) {
    // Con música sonando (y fuera de una llamada), sus barras al lado de la cuenta: dos actividades a la vez. Con una
    // actividad en directo, su icono.
    const side = t.kind === "act" ? (actIcons.get(acts[0]?.id) ?? "") : !call && media?.playing ? "bars" : "";
    // La cuenta como en la bolita: la cifra y, debajo, la unidad en pequeño (en el PC y en el móvil). Lo de una
    // actividad en directo («350 m», «12 %»), tal cual.
    const st = t.kind !== "act";
    const put = (n) => (n.classList.toggle("st", st), st ? stacked(n, shortTime(t.text)) : numbered(n, t.text));
    const txt = trail.querySelector(":scope > .t");
    if (txt && trail.dataset.side === side) put(txt);
    else {
      const extra = side ? [side === "bars" ? bars() : actImg(side)] : [];
      trail.replaceChildren(...extra, put(el("span", "t")));
      trail.dataset.side = side;
    }
    trail.dataset.kind = t.kind;
  } else if (music) {
    trail.dataset.side = "";
    // Solo las barras, en el PC y en el móvil, suene donde suene: la carátula sale en grande al estirarla. Lo mismo que
    // ya tiene no se rehace (volverían a empezar su baile).
    if (trail.dataset.kind !== "media" || !trail.querySelector(".bars")) trail.replaceChildren(bars());
    trail.dataset.kind = "media";
  }
  const after = trail.dataset.kind + trail.textContent.length + (trail.dataset.side ?? "");
  const on = Boolean(t || music);
  if (!force && on === compact && before === after) return;
  compact = on;
  island.classList.toggle("compact", compact);
  if (mode === "sleep") layout();
}

// ── La bolita (móvil): la cuenta, aparte de la isla de la música ──
// Como cuando la Dynamic Island lleva dos actividades: una píldora negra a la derecha, unida a la isla por un cuello
// fino que se estira al salir (sale de dentro de la isla con un muelle) y se la vuelve a tragar al irse o al estirarse
// la isla. Fuera de #island (que recorta lo de dentro); la coloca apply() al lado de la isla, fotograma a fotograma.
const BUBBLE_GAP = 6;
const bubble = el("div", "gota");
bubble.setAttribute("aria-hidden", "true");
// El cuello: dos curvas que se estrechan entre la isla y la bolita (neckPath, con su alto y su hueco).
bubble.innerHTML = `<svg class="neck"><path/></svg><span class="bt"></span>`;
document.body.append(bubble);
bubble.addEventListener("animationend", (e) => e.target === bubble && e.animationName === "gotaIn" && bubble.classList.remove("out"));
let bubbleNow = null; // {text, kind} o null
let neckSize = "";
/** Lo que el cuello se mete en la isla y en la bolita (para que no se vea la costura). */
const NECK_IN = 5;

/**
 * El cuello entre dos extremos redondos (radio h/2) separados `gap`: sale tangente al borde de cada uno y se
 * estrecha hasta `waist` de grueso en medio. En px, con x = 0 a NECK_IN dentro de la isla.
 */
function neckPath(h, gap, waist) {
  const r = h / 2;
  const a = (38 * Math.PI) / 180;
  const [s, c] = [Math.sin(a), Math.cos(a)];
  const mid = NECK_IN + gap / 2;
  const top = r - waist / 2;
  const p1 = [NECK_IN - r + r * c, r - r * s];
  // Tangente al borde redondo en p1, hacia dentro del hueco; más corta cuanto menos tiene que bajar.
  const L = Math.min(r * 0.32, Math.max(0.4, (top - p1[1]) / c));
  const c1 = [p1[0] + L * s, p1[1] + L * c];
  const c2 = [mid - gap * 0.3 - 1, top];
  const mx = (p) => [2 * mid - p[0], p[1]];
  const my = (p) => [p[0], h - p[1]];
  const f = (p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
  const m = [mid, top];
  const up = [p1, c1, c2, m, mx(c2), mx(c1), mx(p1)];
  const down = up.map(my);
  return `M${f(up[0])} C${f(up[1])} ${f(up[2])} ${f(up[3])} C${f(up[4])} ${f(up[5])} ${f(up[6])} L${f(down[6])} C${f(down[5])} ${f(down[4])} ${f(down[3])} C${f(down[2])} ${f(down[1])} ${f(down[0])} Z`;
}

function setBubble(b) {
  const want = b && mode === "sleep" ? b : null;
  const was = bubbleNow;
  bubbleNow = want;
  if (!want) {
    // La isla se la traga (mobile.css, .gota.out); al terminar, escondida del todo.
    if (bubble.classList.contains("on")) {
      bubble.classList.remove("on");
      if (!reduced.matches) bubble.classList.add("out");
    }
    return;
  }
  bubble.classList.remove("out");
  const bt = bubble.querySelector(".bt");
  if (bt.dataset.text !== want.text) {
    bt.dataset.text = want.text;
    stacked(bt, want.text);
    // Cambia la cifra («1h+» → «1h»): entra la nueva, sin mover la bolita.
    if (was && !reduced.matches) {
      bt.classList.remove("swap");
      void bt.offsetWidth;
      bt.classList.add("swap");
    }
  }
  bubble.dataset.kind = want.kind;
  placeBubble();
  if (!was) requestAnimationFrame(() => bubbleNow && bubble.classList.add("on"));
}

/** Al lado de la isla, en su fila, con su alto. */
function placeBubble() {
  if (!PHONE || !bubbleNow) return;
  const w = geo.w.value;
  const h = Math.max(SIZE.sleep.h, geo.h.value);
  const box = phoneBox(w, h);
  bubble.style.left = `${box.x + w + BUBBLE_GAP}px`;
  bubble.style.top = `${box.y}px`;
  const bh = SIZE.sleep.h;
  const size = `${bh}x${BUBBLE_GAP}`;
  if (size === neckSize) return;
  neckSize = size;
  bubble.style.setProperty("--bh", `${bh}px`);
  bubble.style.setProperty("--gap", `${BUBBLE_GAP}px`);
  // El cuello: fino ya colocado («mínimamente se junta»); grueso, como una gota, mientras sale o se mete.
  const svg = bubble.querySelector(".neck");
  const W = BUBBLE_GAP + 2 * NECK_IN;
  svg.setAttribute("viewBox", `0 0 ${W} ${bh}`);
  svg.style.width = `${W}px`;
  const path = svg.querySelector("path");
  path.style.setProperty("--thin", `path("${neckPath(bh, BUBBLE_GAP, 5)}")`);
  path.style.setProperty("--fat", `path("${neckPath(bh, BUBBLE_GAP, bh * 0.62)}")`);
}

function actImg(url) {
  const img = el("img", "mini-art act-icon");
  img.src = url;
  img.alt = "";
  return img;
}

function bars() {
  const b = el("span", `bars${media?.playing ? "" : " paused"}`);
  b.append(el("i"), el("i"), el("i"), el("i"));
  return b;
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
  // En el móvil no hay isla grande: lo que la abriría, la estira.
  if (PHONE && next === "open") {
    if (mode !== "peek") peek(null);
    return;
  }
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
  if (next !== "peek") {
    aviso = notif = null;
    $("peek").classList.remove("swap");
  } else syncBars();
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

/** La última que se vio de la abierta: al cerrarse se va con ella, sin apagarse antes por su cuenta. */
let lastFull = "chat";
function syncViews() {
  const name = viewName();
  if (mode === "open" || mode === "setup") lastFull = name;
  for (const [n, v] of Object.entries(views)) {
    v.classList.toggle("on", n === name || n === lastFull);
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
// Si las pestañas cambian de ancho (en el móvil van a todo lo ancho de la isla, que crece al abrirse), la píldora
// se recoloca debajo de la elegida.
new ResizeObserver(() => movePill(false)).observe($("tabs"));

/** Lo que sabe hacer la IA conectada (state.capacidades). Sin la lista, todo: Anselmo lo sabe hacer todo. */
const TAB_NEEDS = { today: "hoy", day: "dia", cal: "calendario" };
const tabOn = (t) => !Array.isArray(state?.capacidades) || !TAB_NEEDS[t] || state.capacidades.includes(TAB_NEEDS[t]);

/** Las pestañas que no sabe hacer el conector (con Claude, todas menos el chat), fuera. */
function applyCapabilities() {
  for (const b of $("tabs").querySelectorAll("[role=tab]")) b.hidden = !tabOn(b.dataset.tab);
  if (!tabOn(tab)) setTab("chat");
  else movePill(false);
}

function setTab(next, show = true) {
  if (!TABS.includes(next) || !tabOn(next)) return;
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
  } else if (tab === "today") loadToday();
  else if (tab === "day") loadDay();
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
  const on = TABS.filter(tabOn);
  setTab(on[(on.indexOf(tab) + step + on.length) % on.length]);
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
        const li = el("li", `${i.kind}${i.past ? " past" : ""}${i.now ? " now" : ""}`);
        const t = el("time", "", i.time);
        if (i.until) t.append(el("small", "", i.until));
        const what = el("span", "t", i.text);
        const extra = [i.place, i.kind === "reminder" ? "recordatorio" : i.calendar].filter(Boolean).join(" · ");
        if (extra) what.append(el("small", "", extra));
        if (i.left) what.append(el("small", "left", i.left));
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
  notif = null;
  $("peek").classList.remove("swap");
  renderPeek();
  setMode("peek");
  if (msg) {
    hop();
    talkFor(1600);
  }
  clearTimeout(peekTimer);
  if (msg) peekTimer = setTimeout(() => !hovering && !peekBusy && !ending && mode === "peek" && setMode("sleep"), msg.buttons?.length ? AVISO_ACTIONS_MS : AVISO_MS);
}

// El ratón: dentro de la isla, la ventana coge los clics; fuera, pasan a lo de debajo.
island.addEventListener("mouseenter", () => {
  // En el móvil no hay ratón: un toque abre la isla (y el toque de fuera la cierra, mito-outside).
  if (PHONE) return;
  hovering = true;
  clearTimeout(peekTimer);
  if (mode === "sleep") {
    // Con un mensaje sin ver, eso es lo que enseña; si no, lo próximo.
    const unseen = $("unread").hidden ? null : [...messages].reverse().find((m) => m.role === "assistant");
    peek(unseen ?? null);
  }
});
island.addEventListener("mouseleave", () => {
  if (PHONE) return;
  hovering = false;
  // Con una pregunta delante («¿Lo ha terminado?», el código del móvil), se queda hasta que conteste.
  if (mode === "peek" && !peekBusy && !ending && !pair && !replying && !notif?.call) {
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => !hovering && mode === "peek" && setMode("sleep"), 450);
  }
});

// Al pulsar la isla (compacta o estirada) se hunde; al soltar, rebota.
island.addEventListener("pointerdown", (e) => {
  if (mode === "open" || mode === "setup" || reduced.matches || e.target.closest("button:not(#hit)")) return;
  if (!mito.dataset.react) react("poke", 650);
  squish.to(0.96);
  kick();
});
for (const type of ["pointerup", "pointercancel", "pointerleave"]) {
  island.addEventListener(type, () => {
    if (squish.target === 1) return;
    squish.to(1);
    kick();
  });
}

$("hit").addEventListener("click", () => {
  // Con una notificación delante, tocarla la abre (como en la barra).
  if (mode === "peek" && notif) return notifAct(notif.canOpen ? "open" : null);
  if (!PHONE) return setMode("open");
  // En el móvil no hay isla grande: un toque la estira con lo justo (lo próximo, lo que suena, el último mensaje);
  // otro, la recoge. Escuchando, otro toque se lo manda ya.
  if (mode === "peek") return rec ? stopRec(true) : setMode("sleep");
  const unseen = $("unread").hidden ? null : [...messages].reverse().find((m) => m.role === "assistant");
  $("unread").hidden = true;
  peek(unseen ?? null);
});
$("bar").addEventListener("click", () => setMode("sleep"));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    // Primero se cancela lo que esté a medias (grabar, buscar); luego se cierra.
    if (rec) return stopRec(false);
    if (searching()) return closeSearch();
    if (mode !== "setup") setMode("sleep");
    return;
  }
  // Ctrl+1 a 4: las pestañas. Ctrl+F: buscar en la conversación.
  if (mode === "open" && e.ctrlKey && !e.altKey && /^[1-4]$/.test(e.key)) {
    e.preventDefault();
    setTab(TABS[Number(e.key) - 1]);
  }
  if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "f" && mode !== "setup") {
    e.preventDefault();
    openSearch();
  }
});
// Si pincha en otra ventana, la isla se duerme (salvo que esté a medio escribir, grabando, con adjuntos o esperando).
window.addEventListener("blur", () => {
  if (mode === "open" && !$("input").value.trim() && !busy && !rec && !pending.length && !searching()) setMode("sleep");
});
// En el móvil: un toque fuera de la isla es lo mismo (y estirada, sin una pregunta delante, se recoge).
window.addEventListener("mito-outside", () => {
  if (mode === "open" && !$("input").value.trim() && !busy && !rec && !pending.length && !searching()) setMode("sleep");
  else if (mode === "peek" && !peekBusy && !ending && !pair) setMode("sleep");
});
// En el móvil, mantener pulsada la isla es hablarle (como Siri): escucha mientras la tiene pulsada y, al soltar, se
// lo manda. El toque corto la estira.
let pressTimer = 0;
let pressed = false;
/** Hablando con la isla pulsada: al soltar, se manda. */
let holdTalk = false;
island.addEventListener("pointerdown", () => {
  if (!PHONE || (mode !== "sleep" && mode !== "peek") || rec || busy) return;
  pressed = false;
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    pressed = true;
    navigator.vibrate?.(12);
    listen(true);
  }, 420);
});
for (const type of ["pointerup", "pointercancel"]) {
  island.addEventListener(type, () => {
    clearTimeout(pressTimer);
    if (!holdTalk) return;
    holdTalk = false;
    stopRec(type === "pointerup");
  });
}
island.addEventListener("pointerleave", () => clearTimeout(pressTimer));
$("hit").addEventListener(
  "click",
  (e) => {
    // El clic que cierra la pulsación larga no la abre.
    if (!pressed) return;
    pressed = false;
    e.stopImmediatePropagation();
  },
  true,
);
// Abierta, la ventana es la pantalla entera: tocar fuera de la isla es tocar fuera.
document.addEventListener("pointerdown", (e) => {
  if (PHONE && !island.contains(e.target)) window.dispatchEvent(new Event("mito-outside"));
});
// Android la recoge sí o sí (se apaga la pantalla, se bloquea, cambia la app de delante): la grabación se tira y lo
// escrito se queda en la caja.
window.addEventListener("mito-close", () => {
  if (rec) stopRec(false);
  if (mode === "open" || mode === "peek") setMode("sleep");
});
// Al girar el móvil, la página cambia de forma antes de que lleguen las medidas nuevas de la cámara: la isla se
// esconde ese momento (si no, se vería un instante en el sitio de antes) y vuelve ya colocada.
let landscape = innerWidth > innerHeight;
window.addEventListener("resize", () => {
  if (!PHONE || innerWidth > innerHeight === landscape) return;
  landscape = innerWidth > innerHeight;
  island.classList.add("turning");
  // Por si las medidas no llegaran: que no se quede escondida.
  setTimeout(() => island.classList.contains("turning") && window.dispatchEvent(new Event("mito-device")), 900);
});
// Gira la pantalla o sale el teclado: otra vez las medidas.
window.addEventListener("mito-device", () => {
  const before = SIDE;
  PHONE = window.MITO_DEVICE ?? PHONE;
  phoneGeometry();
  peekVars();
  lastShape = "";
  // Ha girado: la isla aparece ya en su sitio nuevo (sin cruzar la pantalla) y se deja ver con un fundido corto.
  if (SIDE !== before || island.classList.contains("turning")) {
    settle();
    requestAnimationFrame(() => island.classList.remove("turning"));
  }
  // Con el teclado, la conversación encoge: si estaba abajo del todo, abajo sigue.
  const chat = $("chat");
  const bottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 4;
  layout();
  if (bottom) chat.scrollTop = chat.scrollHeight;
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
  $("hit").title = lastProblem ?? (state?.mood ? `${state.asistente ?? "Anselmo"} está ${state.mood.label}${state.mood.reason ? `: ${state.mood.reason}` : ""}` : "Mito");
}

/** La cabecera de la abierta: quién es y cómo está la IA (Anselmo tiene ánimo; Claude, no). */
function renderBar() {
  $("summary").replaceChildren(el("b", "", "Mito"), el("span", "", state?.mood ? state.mood.label : state?.asistente && state.asistente !== "Anselmo" ? `con ${state.asistente}` : ""));
}

/** La hora, en grande, a la derecha (con lo que es: «en», «quedan», «dentro»), y la barra de la reunión. */
function paintTime(c) {
  const t = c.trail;
  $("peek-trail").hidden = !t;
  numbered($("peek-trail-text"), t?.text ?? "");
  $("peek-trail-label").textContent = t?.label ?? "";
  $("peek-trail").dataset.kind = t?.kind ?? "";
  const p = peekBusy || flashText ? null : c.progress;
  $("peek-progress").hidden = !p;
  if (p) {
    $("peek-bar").style.width = `${(p.pct * 100).toFixed(1)}%`;
    $("peek-progress").classList.toggle("over", p.over);
  }
}

function renderPeek() {
  // En el móvil, hablándole: la estirada escucha (Mito, «Le escucho» y la voz en barras) o espera la respuesta.
  $("peek").classList.toggle("voice", Boolean(PHONE && voice));
  $("peek-meter").hidden = !(PHONE && voice === "listen");
  if (PHONE && voice) {
    setLead(null);
    $("np").hidden = $("np-bars").hidden = true;
    $("peek").classList.remove("np-mode");
    $("np-mini").hidden = true;
    $("peek-trail").hidden = true;
    $("peek-progress").hidden = true;
    $("link-anim").hidden = true;
    $("peek-kicker").textContent = voice === "listen" ? (holdTalk ? "Le escucho · suelte para mandarlo" : "Le escucho") : "Pensando…";
    $("peek-title").textContent = voice === "listen" ? "Dígame, señor" : "Un momento";
    $("peek-head").hidden = true;
    $("peek-title").classList.remove("long");
    $("peek-list").replaceChildren();
    $("peek-meta").replaceChildren();
    $("peek-actions").replaceChildren(...(voice === "listen" ? [button("Cancelar", "", () => stopRec(false))] : []));
    if (mode === "peek") layout();
    return;
  }
  const c = peekContent(state, new Date(), aviso, { call, ended: callEnded, ending, media: peekBusy || flashText ? null : media, rec: recInfo(), saved: recSaved, notif, clip, pair, linked, act: acts[0] ?? null });
  $("peek").classList.toggle("np-mode", c.kind === "media");
  $("link-anim").hidden = c.kind !== "linked";
  // La imagen de lo que cuenta: la carátula, el icono de la app o, en la ruta, la flecha del giro.
  setLead(c.kind === "media" ? mediaArtUrl : c.kind === "notif" ? notifIcon : c.kind === "live" ? (actIcons.get(acts[0]?.id) ?? null) : null, Boolean(c.nav));
  $("np").hidden = $("np-bars").hidden = c.kind !== "media";
  $("peek-head").hidden = true;
  if (c.kind === "media") {
    $("peek-trail").hidden = true;
    paintMedia(c);
    if (mode === "peek") layout();
    return;
  }
  // En el móvil, una notificación es como las del sistema: tocarla la abre y tocar fuera la quita de la isla (sigue en
  // la barra), así que sin «Abrir» ni ×; solo sus botones (Responder, Marcar como leído, colgar…) y copiar un código.
  $("peek-kicker").textContent = peekBusy ? "Contestando…" : flashText ? flashText.text : c.kicker;
  $("peek-kicker").classList.toggle("bad", Boolean(flashText?.bad));
  $("peek-actions").replaceChildren(
    ...(peekBusy
      ? []
      : c.actions.filter((a) => !(PHONE && c.kind === "notif" && (a.kind === "notif-open" || a.style === "x"))).map((a) => {
          const b = button(a.style === "x" ? "" : a.label, a.style ?? (a.kind === "link" ? "join" : a.kind === "rec-stop" ? "stop" : ""), (btn) => peekAct(a, btn));
          if (a.style === "x") {
            b.title = a.label;
            b.setAttribute("aria-label", a.label);
          }
          return b;
        })),
  );
  $("peek-actions").classList.toggle("row", c.kind === "notif");
  $("peek-head").hidden = !c.head;
  $("peek-head").textContent = c.head ?? "";
  paintTime(c);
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
  // Lo que suena, debajo de la reunión o de lo próximo: una fila con la carátula y pausa / siguiente.
  const mini = Boolean(media) && !peekBusy && !flashText && !aviso && !notif && !ending && !call && !callEnded;
  $("np-mini").hidden = !mini;
  if (mini) paintMini();
  if (mode === "peek") layout();
}

/** La imagen de la izquierda (o ninguna: Mito ocupa el hueco). */
function setLead(url, turn = false) {
  leadOn = Boolean(url);
  $("lead").hidden = !url && !$("lead").src;
  if (url && $("lead").src !== url) $("lead").src = url;
  $("lead").classList.toggle("turn", turn);
}

/** Las barras grandes siguen el compás de las de la compacta: son las mismas, que han crecido. */
function syncBars() {
  const small = $("trail").querySelectorAll(".bars i");
  $("np-bars").querySelectorAll("i").forEach((b, i) => {
    const [from, to] = [small[i]?.getAnimations?.()[0], b.getAnimations?.()[0]];
    if (from && to && from.currentTime !== null) to.currentTime = from.currentTime;
  });
}

function paintMini() {
  $("np-mini-title").textContent = media.title;
  $("np-mini-artist").textContent = media.artist;
  $("np-mini-art").hidden = !mediaArtUrl;
  if (mediaArtUrl && $("np-mini-art").src !== mediaArtUrl) $("np-mini-art").src = mediaArtUrl;
  playIcon($("np-mini-play"), media.playing);
  $("np-mini-next").disabled = !media.canNext;
}

function playIcon(btn, playing) {
  if (btn.dataset.icon === (playing ? "pause" : "play")) return;
  btn.dataset.icon = playing ? "pause" : "play";
  btn.replaceChildren(glyph(btn.dataset.icon));
  btn.setAttribute("aria-label", playing ? "Pausar" : "Seguir");
}

function renderNext() {
  const now = new Date();
  const rows = [];
  // La reunión en curso, arriba, con «Unirse».
  const cur = state?.current && Date.parse(state.current.end) > now.getTime() ? state.current : null;
  // En una llamada que no es la reunión de debajo: una fila, con el punto verde.
  const here = call && cur && (!call.title || call.title === cur.text);
  if (call && !here) {
    const li = el("li", "call live");
    li.append(el("time", "", "Ahora"), el("span", "what", plain(call.title ?? (call.apps?.[0] ?? "Llamada").replace(/\.exe$/i, ""))));
    rows.push(li);
  }
  // La reunión en curso: en verde, con lo que queda a la derecha (y «Unirse» si aún no está dentro).
  if (cur) {
    const p = progress(cur, now);
    const li = el("li", `event live${here ? " call" : ""}`);
    li.append(el("time", "", "Ahora"), el("span", "what", plain(cur.text)), el("span", `in${p.over ? " over" : ""}`, p.left));
    if (cur.link && !here) {
      const a = el("span", "row-actions");
      a.append(button("Unirse", "join", () => api.openLink(cur.link)));
      li.append(a);
    }
    rows.push(li);
  }
  for (const n of state?.next ?? []) {
    if (cur && n.kind === "event" && n.at === cur.start && n.text === cur.text) continue;
    const li = el("li", n.kind);
    const t = el("time", "", when(n.at, now));
    t.dateTime = n.at;
    const what = el("span", "what", plain(n.text));
    if (n.place) what.append(el("span", "place", ` · ${n.place}`));
    li.append(t, what);
    // En menos de una hora: cuánto falta, a la vista.
    const ms = Date.parse(n.at) - now.getTime();
    if (ms > 0 && ms <= 60 * 60_000) li.append(el("span", "in", inText(n.at, now)));
    const acts = el("span", "row-actions");
    if (n.kind === "reminder" && typeof n.id === "number") acts.append(button("Hecho", "go", (b) => remind(n.id, "hecho", b)), button("+10", "", (b) => remind(n.id, "posponer", b)));
    if (n.kind === "event" && n.link && Date.parse(n.at) - now.getTime() <= 15 * 60_000) acts.append(button("Unirse", "join", () => api.openLink(n.link)));
    if (acts.childElementCount) li.append(acts);
    rows.push(li);
  }
  $("next").replaceChildren(...rows);
  $("next-wrap").hidden = !rows.length;
  if (mode === "open") layout();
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
    const li = el("li", `${m.role}${m.source === "tick" && m.role === "assistant" ? " tick" : ""}${shown.has(key) ? "" : " new"}`);
    // Lo que mandó con él: las fotos se ven y los documentos, como en Mensajes; la marca para la IA sobra.
    const files = m.files ?? [];
    const text = files.length ? withoutFileMark(plain(m.text)) : plain(m.text);
    if (files.length) {
      li.classList.add("has-files");
      if (!text) li.classList.add("only-files");
      li.append(renderFiles(m));
    }
    if (text) appendLinked(li, text);
    shown.add(key);
    li.append(el("span", "t", clock(m.at)));
    if (!m.local && text) {
      const copy = button("", "copy", async (b) => {
        await api.copy(text);
        b.classList.add("ok");
        b.replaceChildren(icon("check"));
        setTimeout(() => (b.classList.remove("ok"), b.replaceChildren(icon("copy"))), 1200);
      });
      copy.setAttribute("aria-label", "Copiar el mensaje");
      copy.append(icon("copy"));
      li.append(copy);
    }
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
  chat.dataset.pinned = scroll || atBottom || busy ? "1" : "0";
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
  const chat = $("chat");
  chat.dataset.pinned = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40 ? "1" : "0";
  if (chat.scrollTop < 60) loadOlder();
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
    // Si nadie ha tocado la isla, Chromium puede dejar el audio en pausa: se reanuda antes de sonar.
    if (audio.state === "suspended") audio.resume().catch(() => {});
    const t = audio.currentTime + 0.02;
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

/** Lo último que contó el Worker (sin los mensajes): si vuelve igual, no hay nada que repintar. */
let lastStateSig = "";
api.onState((s) => {
  const fresh = s.first ? [] : s.messages.filter((m) => !messages.some((x) => x.id === m.id));
  // Cada 20 s (6 s abierta) vuelve lo mismo casi siempre: sin mensajes nuevos ni cambios, no se rehace nada (lo que
  // depende de la hora ya lo ponen al día los relojes de cada segundo y de cada 15 s).
  const sig = JSON.stringify({ ...s, messages: undefined, first: undefined });
  const same = !s.first && !fresh.length && sig === lastStateSig && !lastProblem && mode !== "setup" && mode !== "open";
  lastStateSig = sig;
  if (same) return;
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
  state = withoutDone(s);
  applyCapabilities();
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
  checkMeeting();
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
  voiceReplies = p.voice === true;
  // El estilo de la isla: el de siempre o el de Nothing (nothing.css).
  if (p.look === "nothing") document.documentElement.dataset.look = "nothing";
  else delete document.documentElement.dataset.look;
  glyphMito?.set(p.look === "nothing");
  if (glyphMito && p.look === "nothing") glyphMito.place(pos.x.value, pos.y.value, Math.max(1, pos.s.value));
  // La cuenta de la compacta cambia de ancho con la letra: que la isla se vuelva a medir (y otra vez cuando llegue la
  // letra de puntos, que se carga al usarla).
  renderTrail(true);
  if (p.look === "nothing") document.fonts?.load('800 14px "Doto"').then(() => renderTrail(true), () => {});
});

// Cada 15 segundos: se despierta si algo empieza en nada, avisa de las reuniones y lo que cuenta al estirarse se pone
// al día.
setInterval(() => {
  if (!state) return;
  updateFace();
  checkMeeting();
  if (mode === "peek") renderPeek();
}, 15_000);

// Cada segundo, si hay un tiempo que va al segundo (una llamada, una cuenta atrás de menos de 10 minutos) o una
// reunión en curso a la vista: solo la hora y la barra, sin rehacer nada más.
setInterval(() => {
  if (!state && !acts.length) return;
  const now = new Date();
  if (mode === "sleep") {
    const t = compactTrail(state, now, callish(), acts[0] ?? null);
    if (t && (callish() || t.ticks || t.text.includes(":"))) renderTrail();
  }
  if (mode === "peek" && !peekBusy && !flashText) {
    const c = peekContent(state, now, aviso, { call, ended: callEnded, ending, media, rec: recInfo(), saved: recSaved, notif, clip, pair, linked, act: acts[0] ?? null });
    if (c.kind === "media") paintMedia(c);
    else if (c.trail?.text.includes(":") || c.progress) paintTime(c);
  }
  checkEnding();
}, 1000);

// ── Lo que suena ──
const PLAYER = {
  play: "M5 3.2v9.6c0 .5.5.8.9.5l7.6-4.8c.4-.2.4-.8 0-1L5.9 2.7c-.4-.3-.9 0-.9.5z",
  pause: "M4.5 2.8h1.3c.5 0 .9.4.9.9v8.6c0 .5-.4.9-.9.9H4.5c-.5 0-.9-.4-.9-.9V3.7c0-.5.4-.9.9-.9zM10.2 2.8h1.3c.5 0 .9.4.9.9v8.6c0 .5-.4.9-.9.9h-1.3c-.5 0-.9-.4-.9-.9V3.7c0-.5.4-.9.9-.9z",
  next: "M2.5 3.6v8.8c0 .4.4.6.7.4L9 8.4c.3-.2.3-.6 0-.8L3.2 3.2c-.3-.2-.7 0-.7.4zM9 3.6v8.8c0 .4.4.6.7.4l5.4-4.4c.3-.2.3-.6 0-.8L9.7 3.2c-.3-.2-.7 0-.7.4z",
  prev: "M13.5 3.6v8.8c0 .4-.4.6-.7.4L7 8.4c-.3-.2-.3-.6 0-.8l5.8-4.4c.3-.2.7 0 .7.4zM7 3.6v8.8c0 .4-.4.6-.7.4L.9 8.4c-.3-.2-.3-.6 0-.8l5.4-4.4c.3-.2.7 0 .7.4z",
};
function glyph(name) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", PLAYER[name]);
  p.setAttribute("fill", "currentColor");
  svg.append(p);
  return svg;
}
$("np-prev").append(glyph("prev"));
$("np-next").append(glyph("next"));
$("np-mini-next").append(glyph("next"));

function paintMedia(c) {
  $("np-title").textContent = c.title;
  $("np-artist").textContent = c.artist;
  $("np-bars").classList.toggle("paused", !c.playing);
  $("np-pos").textContent = c.elapsed;
  $("np-left").textContent = c.left;
  $("np-fill").style.width = `${(c.pct * 100).toFixed(2)}%`;
  playIcon($("np-play"), c.playing);
  $("np-prev").disabled = !c.canPrev;
  $("np-next").disabled = !c.canNext;
}

async function mediaCmd(cmd) {
  if (!media) return;
  // Al momento, sin esperar a que el sistema lo cuente: pausa o sigue desde donde va.
  if (cmd === "toggle") {
    const now = Date.now();
    media = { ...media, position: mediaPosition(media, now), updated: now, playing: !media.playing };
    renderPeek();
    renderTrail();
  }
  const r = await api.media(cmd);
  if (r.error) flash(r.error, true);
}
$("np-play").addEventListener("click", () => mediaCmd("toggle"));
$("np-next").addEventListener("click", () => mediaCmd("next"));
$("np-prev").addEventListener("click", () => mediaCmd("prev"));
$("np-mini-play").addEventListener("click", () => mediaCmd("toggle"));
$("np-mini-next").addEventListener("click", () => mediaCmd("next"));

api.onMedia((m) => {
  media = m;
  if (mode === "peek") renderPeek();
  updateFace();
});
// ── Las notificaciones de las demás apps (Android o Windows): salen de la isla ──
const NOTIF_MS = 7000;
/** Lo más que se queda una llamada que suena (normalmente se va antes, al contestar o colgar). */
const CALL_MS = 60_000;
let notifIcon = null; // el icono de su app, como blob: (la página no carga data:)

api.onNotification?.((n) => {
  if (!n?.key) return;
  // Mito se sorprende y suena su campanita (island.css, data-react="notif").
  react("notif", 1500);
  // Las del móvil suenan con su toque (respeta el interruptor de sonido). Las de Windows no: ya suenan con Windows; y
  // en la isla del móvil tampoco, que ya suena Android. Nada mientras se graba la voz (se colaría en el micrófono).
  if (n.phone && !n.quiet && !PHONE && !voice && !rec) chime();
  // Con el móvil en la mano y el PC quieto («Avisos solo donde está»), solo el saltito: la está viendo allí.
  if (n.soft) return;
  // Lo que está haciendo usted manda: abierta, hablándole, contestando o esperando una respuesta, solo el saltito (la
  // notificación sigue en la barra). Lo que solo cuenta Mito (un aviso de la IA, la pregunta de si terminó algo del
  // calendario) no: la notificación pasa por delante y la pregunta vuelve después (sigue en `ending` hasta que se
  // conteste). Antes esa pregunta, pendiente hasta 10 min aunque la isla estuviera recogida, dejaba todas las
  // notificaciones en el saltito: sonaban y Mito se sorprendía, pero la isla no se abría. Una llamada pasa por
  // delante de casi todo.
  if (mode === "open" || mode === "setup" || voice || rec || replying || (!n.call && (peekBusy || pair))) return;
  aviso = null;
  notif = n;
  if (notifIcon) URL.revokeObjectURL(notifIcon);
  notifIcon = null;
  if (n.icon) {
    try {
      notifIcon = URL.createObjectURL(new Blob([Uint8Array.from(atob(n.icon), (ch) => ch.charCodeAt(0))], { type: "image/png" }));
    } catch {}
  }
  renderPeek();
  notifEnter();
  setMode("peek");
  talkFor(1200);
  clearTimeout(peekTimer);
  // Una llamada se queda mientras suena (se va con «notification-gone»); lo demás, unos segundos.
  peekTimer = setTimeout(() => !hovering && !replying && notif?.key === n.key && mode === "peek" && setMode("sleep"), n.call ? CALL_MS : NOTIF_MS);
});

/**
 * La entrada de una notificación: la isla se hincha un instante (un empujón a su muelle, como la Dynamic Island al
 * recibir algo) y el borde brilla con el color de la app. Si llega otra mientras enseña una, lo de dentro cambia con un
 * fundido corto (island.css, .swap).
 */
function notifEnter() {
  const p = $("peek");
  p.classList.remove("swap");
  island.classList.remove("notif-glow");
  void p.offsetWidth;
  if (mode === "peek") p.classList.add("swap");
  island.classList.add("notif-glow");
  if (!reduced.matches) {
    squish.kick(0.5);
    kick();
  }
  tintFrom(notifIcon);
}
$("glow").addEventListener("animationend", () => island.classList.remove("notif-glow"));

/** El borde brilla del color de la app. */
async function tintFrom(url) {
  island.style.removeProperty("--notif-tint");
  const c = await tintOf(url);
  if (c && url === notifIcon) island.style.setProperty("--notif-tint", `rgb(${c.map(Math.round).join(" ")})`);
}

/** El color de una imagen: la media de los píxeles con color (sin los blancos, negros y grises), o null si no tiene. */
async function tintOf(url) {
  if (!url) return null;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 24;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data;
    const sum = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const px = [d[i], d[i + 1], d[i + 2]];
      const max = Math.max(...px);
      if (d[i + 3] < 200 || max - Math.min(...px) < 40 || max < 60) continue;
      px.forEach((v, k) => (sum[k] += v));
      n++;
    }
    return n < 8 ? null : sum.map((v) => v / n);
  } catch {
    return null;
  }
}
api.onNotificationGone?.((key) => {
  // La ha leído en otro sitio (o la ha quitado la app): se va también de la isla.
  if (notif?.key !== key) return;
  notif = null;
  endReply();
  if (mode === "peek") setMode("sleep");
});

/** Abrirla («open»), quitarla («dismiss») o solo dejar de enseñarla (null). */
function notifAct(action) {
  const n = notif;
  notif = null;
  endReply();
  setMode("sleep");
  if (n && action) api.notification?.(action, n.key);
}

/** Uno de sus botones (los de la notificación del móvil, «Mostrar en la carpeta»…): se pulsa allí y se recoge. */
async function notifButton(action, b) {
  const n = notif;
  if (!n) return;
  if (b) b.disabled = true;
  const r = await api.notification?.(action, n.key);
  if (r?.error) {
    if (b) b.disabled = false;
    return flash(r.error, true);
  }
  if (notif === n) notifAct(null);
}

// Contestar a una notificación del móvil (WhatsApp, Telegram, un SMS…) sin tocarlo: una caja en la isla estirada.
// La isla coge el foco mientras se escribe y lo devuelve al mandar o cancelar.
let replying = null; // {key, action, label}
function startReply(a) {
  if (!notif) return;
  replying = { key: notif.key, action: a.value, label: a.label };
  clearTimeout(peekTimer);
  $("peek-reply").hidden = false;
  $("peek-reply-input").value = "";
  $("peek-reply-input").placeholder = `${a.label}…`;
  $("peek-reply-send").disabled = true;
  api.focus?.(true);
  renderPeek();
  setTimeout(() => $("peek-reply-input").focus(), 30);
}
function endReply() {
  if (!replying) return;
  replying = null;
  $("peek-reply").hidden = true;
  api.focus?.(false);
  if (mode === "peek") layout();
}
$("peek-reply-input").addEventListener("input", () => ($("peek-reply-send").disabled = !$("peek-reply-input").value.trim()));
$("peek-reply-input").addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    endReply();
    renderPeek();
  }
});
$("peek-reply").addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = replying;
  const text = $("peek-reply-input").value.trim();
  if (!r || !text) return;
  $("peek-reply-send").disabled = true;
  $("peek-reply-input").disabled = true;
  const res = await api.notification?.(r.action, r.key, text);
  $("peek-reply-input").disabled = false;
  if (res?.error) {
    $("peek-reply-send").disabled = false;
    return flash(res.error, true);
  }
  endReply();
  flash("Mandado");
  if (notif?.key === r.key) setTimeout(() => notif?.key === r.key && notifAct(null), 900);
});

// ── Actividades en directo: el temporizador, la ruta del mapa, el pedido, la carga, el juego ──
// Llegan todas juntas (la que más importa primero) cada vez que cambia alguna. La primera va al lado de Mito; al
// estirarse, con su barra. Una nueva (o la carga, al enchufarlo) se estira sola un momento, como la Dynamic Island.
const ACT_PEEK_MS = 3500;
api.onLive?.((list) => {
  const before = new Set(acts.map((a) => a.id));
  const hadResult = acts[0]?.result ?? null;
  acts = Array.isArray(list) ? list.filter((a) => a?.id) : [];
  for (const [id, url] of actIcons) {
    // Las firmas («id#sig») se van con su icono: si no, se borraban en cada vuelta y el icono se rehacía siempre.
    if (id.endsWith("#sig")) continue;
    if (!acts.some((a) => a.id === id)) {
      URL.revokeObjectURL(url);
      actIcons.delete(id);
      actIcons.delete(`${id}#sig`);
    }
  }
  for (const a of acts) {
    // La ruta con un giro que se entiende: nuestra flecha (text.js, turnSvg) en vez del icono de la app.
    const nav = navInfo(a);
    // El icono solo se rehace si cambia (la flecha del giro cambia; el de la app, no).
    const sig = nav ? `turn:${nav.turn}` : a.icon ? `${a.icon.length}:${a.icon.slice(-24)}` : "";
    if (sig && actIcons.get(`${a.id}#sig`) !== sig) {
      if (actIcons.has(a.id)) URL.revokeObjectURL(actIcons.get(a.id));
      try {
        const blob = nav
          ? new Blob([turnSvg(nav.turn)], { type: "image/svg+xml" })
          : new Blob([Uint8Array.from(atob(a.icon), (ch) => ch.charCodeAt(0))], { type: "image/png" });
        actIcons.set(a.id, URL.createObjectURL(blob));
        actIcons.set(`${a.id}#sig`, sig);
      } catch {}
    }
  }
  $("trail").dataset.kind = "";
  renderTrail();
  const fresh = acts[0] && !before.has(acts[0].id) ? acts[0] : null;
  // Acaba de terminar una partida: si ha ganado, Mito lo celebra; si no, se le cae un poco la cara. Se estira a decirlo.
  const result = acts[0]?.result && acts[0].result !== hadResult ? acts[0].result : null;
  if (result) {
    react(result === "win" ? "party" : "poke", result === "win" ? 1200 : 650);
    if (mode === "sleep" && !hovering) {
      peek();
      clearTimeout(peekTimer);
      peekTimer = setTimeout(() => !hovering && mode === "peek" && !aviso && !notif && setMode("sleep"), ACT_PEEK_MS * 2);
    } else if (mode === "peek") renderPeek();
  } else if (fresh && mode === "sleep" && !hovering) {
    react("poke", 650);
    peek();
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => !hovering && mode === "peek" && !aviso && !notif && setMode("sleep"), ACT_PEEK_MS);
  } else if (mode === "peek") renderPeek();
});

// ── Enlazar el móvil: la isla espera, enseña el código con «Enlazar» y «No», y dice que ya está ──
let pairTimer = 0;
function showPair(p, ms = 0) {
  pair = p;
  clearTimeout(pairTimer);
  if (!p) return mode === "peek" && setMode("sleep");
  aviso = null;
  notif = null;
  if (p.stage === "code") {
    react("notif", 1500);
    if (!reduced.matches) {
      squish.kick(0.5);
      kick();
    }
  }
  renderPeek();
  setMode("peek");
  clearTimeout(peekTimer);
  if (ms) pairTimer = setTimeout(() => {
    if (pair !== p) return;
    pair = null;
    if (!hovering && mode === "peek") setMode("sleep");
  }, ms);
}
api.onLink?.((l) => {
  if (!l || l.stage === "off") return showPair(null);
  // Esperando al móvil: dos minutos como mucho (lo que el PC lo espera).
  showPair(l, l.stage === "wait" ? 120_000 : 0);
});

// El enlace con el otro aparato (el PC o el móvil) se acaba de conectar o de cortar: la isla se hincha, el borde brilla
// en verde o en rojo y, a la derecha, los dos aparatos se juntan con una línea de puntos que se enciende (conectado)
// o la línea se rompe y se separan (desconectado). Igual en los dos lados.
const LINKED_PEEK_MS = 3200;
let linkedTimer = 0;
api.onLinked?.((l) => {
  if (!l || mode === "open" || mode === "setup" || voice || rec || peekBusy || ending || pair) return;
  const c = { connected: Boolean(l.connected), name: l.name || (PHONE ? "el PC" : "el móvil") };
  linked = c;
  clip = null;
  aviso = null;
  notif = null;
  react(c.connected ? "party" : "poke", c.connected ? 1200 : 650);
  renderPeek();
  setMode("peek");
  // La animación vuelve a empezar aunque ya estuviera fuera (se conecta y se corta seguido).
  const a = $("link-anim");
  a.dataset.state = "";
  void a.offsetWidth;
  a.dataset.state = c.connected ? "on" : "off";
  island.style.setProperty("--notif-tint", c.connected ? "var(--green)" : "var(--red)");
  island.classList.remove("notif-glow");
  void island.offsetWidth;
  island.classList.add("notif-glow");
  if (!reduced.matches) {
    squish.kick(0.5);
    kick();
  }
  clearTimeout(peekTimer);
  clearTimeout(linkedTimer);
  linkedTimer = setTimeout(() => {
    if (linked !== c) return;
    linked = null;
    if (!hovering && mode === "peek") setMode("sleep");
    else if (mode === "peek") renderPeek();
  }, LINKED_PEEK_MS);
});

// Lo copiado en el otro aparato (el PC o el móvil) ya está en el portapapeles de este: se estira un momento a decirlo.
const CLIP_PEEK_MS = 3500;
api.onClip?.((c) => {
  if (!c?.text || mode === "open" || mode === "setup" || voice || rec || peekBusy || ending || pair) return;
  clip = c;
  react("poke", 650);
  aviso = null;
  notif = null;
  renderPeek();
  setMode("peek");
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    if (clip !== c) return;
    clip = null;
    if (!hovering && mode === "peek") setMode("sleep");
  }, CLIP_PEEK_MS);
});

api.onMediaArt((b64) => {
  if (mediaArtUrl) URL.revokeObjectURL(mediaArtUrl);
  mediaArtUrl = null;
  if (b64) {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const png = bytes[0] === 0x89 && bytes[1] === 0x50;
    mediaArtUrl = URL.createObjectURL(new Blob([bytes], { type: png ? "image/png" : "image/jpeg" }));
  }
  // Las barras, del color de la carátula (como en el iPhone), igual de pequeñas que de grandes.
  tintOf(mediaArtUrl).then((c) => {
    if (c) island.style.setProperty("--media-tint", `color-mix(in oklab, rgb(${c.map((v) => Math.round((v * 235) / Math.max(...c))).join(" ")}) 82%, white)`);
    else island.style.removeProperty("--media-tint");
  });
  if (mode === "peek") renderPeek();
});

// ── Lo que termina: «¿Lo ha terminado?» con Terminado y Posponer; se queda estirada hasta que conteste ──
/** Lo que ya preguntó (una vez cada cosa). */
const endAsked = new Set();
/** Pasado esto desde que acabó sin contestar, se deja de preguntar. */
const END_ASK_KEEP_MS = 10 * 60_000;

function checkEnding() {
  const now = new Date();
  if (ending) {
    if (now.getTime() - Date.parse(ending.end) > END_ASK_KEEP_MS) endAnswered();
    // Si llegó con la isla abierta, sale en cuanto la cierra.
    else if (mode === "sleep") {
      peek(null);
      clearTimeout(peekTimer);
    }
    return;
  }
  const e = endingEvent(state, now, endAsked);
  if (!e) return;
  endAsked.add(e.key);
  if (endAsked.size > 50) endAsked.delete(endAsked.values().next().value);
  ending = e;
  if (mode !== "sleep" && mode !== "peek") return;
  chime();
  hop();
  peek(null);
  clearTimeout(peekTimer);
}

/** Ya contestó (o se pasó el rato): se recoge tras enseñar `note`, si la hay. */
function endAnswered(note = null) {
  ending = null;
  if (note) flash(note);
  else if (mode === "peek") renderPeek();
  clearTimeout(peekTimer);
  if (mode === "peek") peekTimer = setTimeout(() => !hovering && !peekBusy && !ending && mode === "peek" && setMode("sleep"), note ? 2400 : 300);
}

async function endAct(a, b) {
  if (!ending) return;
  if (a.kind === "end-done") {
    react("party", 1200);
    return endAnswered("¡Bien hecho!");
  }
  if (a.kind === "end-cancel") return endAnswered();
  b.disabled = true;
  if (a.kind === "end-later") {
    const r = await api.slots(ending.minutes);
    if (!ending) return;
    if (r.error) return (b.disabled = false), flash(r.error, true);
    ending = { ...ending, slots: (r.slots ?? []).slice(0, 4) };
    return renderPeek();
  }
  if (a.kind === "slot") {
    const r = await api.postpone({ titulo: ending.text, inicio: a.value, minutos: ending.minutes, calendario: ending.calendarId });
    if (r.error) return (b.disabled = false), flash(r.error, true);
    endAnswered(`Puesto: ${slotLabel(a.value, new Date()).replace(/^Hoy/, "hoy").replace(/^Mañana/, "mañana")}`);
  }
}

// ── Llamadas: Mito ve el micrófono o la cámara en uso (otro programa) ──
let callEndedTimer = null;
/** Al entrar se estira un momento para decirlo; al salir, un poco más (lo que duró). */
const CALL_IN_PEEK_MS = 6_000;
const CALL_OUT_PEEK_MS = 8_000;

function glance(ms) {
  if (mode !== "sleep" && !(mode === "peek" && !aviso)) return;
  peek(null);
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => !hovering && !peekBusy && !ending && mode === "peek" && setMode("sleep"), ms);
}

/** Las reuniones de las que ya colgó (título|inicio): no vuelven a salir aunque el calendario tarde en enterarse. */
const doneMeetings = new Set();
function withoutDone(s) {
  if (!doneMeetings.size) return s;
  const done = (text, at) => doneMeetings.has(`${text}|${Date.parse(at)}`);
  return {
    ...s,
    current: s.current && done(s.current.text, s.current.start) ? null : s.current,
    next: (s.next ?? []).filter((n) => !(n.kind === "event" && done(n.text, n.at))),
  };
}

function onCallEvent(c) {
  clearTimeout(callEndedTimer);
  if (c.active) {
    call = { since: c.since, title: c.title ?? null, apps: c.apps ?? [], start: c.start ?? null, end: c.end ?? null };
    callEnded = null;
    updateFace();
    glance(CALL_IN_PEEK_MS);
    startCallRec();
  } else {
    if (recorder) stopRecording();
    stopCallRec();
    call = null;
    callEnded = c.ended ? { since: c.since, ended: c.ended, title: c.title ?? null } : null;
    callEndedTimer = setTimeout(() => ((callEnded = null), mode === "peek" && renderPeek()), CALL_OUT_PEEK_MS);
    updateFace();
    if (callEnded) glance(CALL_OUT_PEEK_MS);
  }
  renderNext();
  if (mode === "peek") renderPeek();
}
api.onCall(onCallEvent);
// Al colgar, el Worker dice qué reunión era (y la cierra en el calendario): deja de salir como en curso.
api.onMeetingDone((m) => {
  doneMeetings.add(`${m.title}|${Date.parse(m.start)}`);
  if (!state) return;
  state = withoutDone(state);
  renderTrail();
  renderNext();
  if (mode === "peek") renderPeek();
});

// ── Reuniones: como una actividad en directo ──
/** Cuánto se queda estirada sola para una reunión (con el ratón encima, lo que quiera). */
const MEETING_PEEK_MS = 60_000;
/** Lo que ya avisó (una vez cada «empieza en 5 min» y cada «empieza ahora»). */
const announced = new Set();
/** La reunión que se ha estirado a avisar sola (para recogerla si se atiende en el móvil). */
let meetingPeek = null;

function checkMeeting() {
  const a = meetingAlert(state, new Date());
  if (!a || announced.has(a.key)) return;
  announced.add(a.key);
  if (announced.size > 50) announced.delete(announced.values().next().value);
  // Abierta, o con un aviso o una respuesta delante, no se le quita: con la cara despierta ya se ve.
  if (mode !== "sleep") return;
  chime();
  hop();
  peek(null);
  meetingPeek = { title: a.title, until: Date.now() + MEETING_PEEK_MS };
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => !hovering && !peekBusy && !ending && mode === "peek" && setMode("sleep"), MEETING_PEEK_MS);
}

// Pospuesta o quitada en el móvil (la notificación de Google Calendar): aquí también se da por vista.
api.onNoticeDone?.((n) => {
  const m = meetingPeek;
  if (!m || Date.now() > m.until || mode !== "peek" || notif || aviso || peekBusy || ending) return;
  if (!sameNotice({ app: "Calendar", title: m.title }, n)) return;
  meetingPeek = null;
  setMode("sleep");
});

// ── Hablar ──────────────────────────────────────────────────────────────────

/** Le manda lo escrito (y lo que haya adjuntado), o un audio. Devuelve su respuesta. */
async function talk(text, audio = null) {
  const t = text.trim();
  const files = audio ? [] : pending;
  if ((!t && !files.length && !audio) || busy) return null;
  busy = true;
  $("send").disabled = true;
  renderQuick([]);
  $("problem").hidden = true;
  if (t) echoes.add(t);
  // En la conversación, en seguida, con sus fotos y documentos (las fotos, de aquí mismo: aún no están en Telegram).
  const sent = files.map((f) => {
    const photo = /^image\/(jpeg|png|webp|gif)$/.test(f.type);
    const url = photo ? URL.createObjectURL(new Blob([f.data], { type: f.type })) : null;
    if (url) keepLocal(f.name, url);
    return { kind: photo ? "photo" : "document", name: f.screenshot ? "Captura de pantalla" : f.name, mime: f.type, size: f.size, url };
  });
  messages.push({ id: `local-${Date.now()}`, role: "user", text: audio ? "🎙 Audio" : t, files: sent, at: new Date().toISOString(), source: "chat", local: true });
  if (!audio) {
    for (const f of pending) if (f.url) URL.revokeObjectURL(f.url);
    pending = [];
    renderAttach();
  }
  updateFace();
  renderChat(true);
  const r = await api.talk({
    text: t,
    files: files.map((f) => ({ name: f.name, type: f.type, data: f.data, screenshot: f.screenshot })),
    audio,
    voice: voiceReplies,
  });
  busy = false;
  $("send").disabled = false;
  // La respuesta llega también por el estado, con su id de verdad: aquí se quita lo provisional.
  messages = messages.filter((m) => !m.local);
  if (r.error) {
    if (!audio && !$("input").value) $("input").value = t;
    // Lo adjunto no se pierde: vuelve a la bandeja para intentarlo otra vez.
    if (files.length && !pending.length) {
      pending = files.map((f) => ({ ...f, url: /^image\//.test(f.type) ? URL.createObjectURL(new Blob([f.data], { type: f.type })) : null }));
      renderAttach();
    }
    if (r.setup) openSetup(r.error);
    else if (mode === "peek") flash(r.error, true);
    else showProblem(r.error);
    updateFace();
  } else {
    renderQuick(r.buttons ?? []);
    if (r.audio) playReply(r.audio, r.audioType);
    else talkFor(Math.min(4000, 900 + (r.text?.length ?? 0) * 12));
  }
  renderChat(true);
  updateAsk();
  // Lo que le pidió a Mito («saca una captura», «abre el calendario»…), cuando ya se ve la respuesta.
  const nested = fromAction;
  fromAction = false;
  if (!r.error && r.actions?.length) setTimeout(() => runActions(r.actions, nested), 400);
  return r;
}

// ── Lo que le pide a Mito de palabra o escrito: Anselmo lo decide y Mito lo hace aquí ──
/** Un problema, donde se vea: estirada, de paso; abierta, debajo de la conversación. */
function tell(text, bad = false) {
  if (mode === "peek") flash(text, bad);
  else if (mode === "open") showProblem(text);
  else {
    peek(null);
    flash(text, bad);
  }
}

/**
 * Lo que se ejecuta en su PC (una orden, abrir un programa descargado) se pregunta antes: la isla abierta con lo que
 * es, la orden tal cual y Ejecutar o Cancelar. Una sola pregunta a la vez; otra la sustituye.
 */
function askConfirm({ title, code, yes, run }) {
  if (mode !== "open") setMode("open");
  if (tab !== "chat") setTab("chat");
  confirmRun = run;
  $("confirm-title").textContent = title;
  $("confirm-code").textContent = code;
  $("confirm-yes").textContent = yes;
  $("confirm").hidden = false;
  layout();
  $("confirm-yes").focus();
}
function closeConfirm() {
  confirmRun = null;
  $("confirm").hidden = true;
  if (mode === "open") layout();
}
$("confirm-no").addEventListener("click", closeConfirm);
$("confirm-yes").addEventListener("click", async () => {
  const run = confirmRun;
  closeConfirm();
  if (run) await run();
});

// ── Grabar la pantalla y el audio (la reunión): pantalla de Mito + sonido del PC + su micrófono, en Vídeos\Mito ──
function recInfo() {
  return recSince ? { since: recSince } : null;
}
/** Para la compacta, grabar sin llamada cuenta como una (punto rojo y lo que lleva). */
function callish() {
  return call ?? (recSince ? { since: new Date(recSince).toISOString(), title: null, apps: [] } : null);
}

async function startRecording() {
  if (recorder) return;
  const parts = [];
  try {
    const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
    parts.push(screen);
    let mic = null;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      parts.push(mic);
    } catch {}
    // El sonido del PC y su micrófono, juntos en una pista.
    const ctx = new AudioContext();
    parts.push(ctx);
    const dest = ctx.createMediaStreamDestination();
    for (const st of [screen, mic]) if (st?.getAudioTracks().length) ctx.createMediaStreamSource(st).connect(dest);
    const mime = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
    const r = await api.recStart(call?.title ?? state?.current?.text ?? "");
    if (r.error) throw new Error(r.error);
    const mr = new MediaRecorder(new MediaStream([...screen.getVideoTracks(), ...dest.stream.getAudioTracks()]), { mimeType: mime, videoBitsPerSecond: 3_000_000, audioBitsPerSecond: 128_000 });
    mr.ondataavailable = (e) => {
      if (e.data.size) recChain = recChain.then(async () => api.recChunk(await e.data.arrayBuffer()));
    };
    mr.onstop = async () => {
      await recChain;
      const res = await api.recStop();
      for (const p of recParts) p.getTracks?.().forEach((t) => t.stop()) ?? p.close?.();
      recParts = [];
      recorder = null;
      recSince = null;
      if (res?.ok) {
        recSaved = { name: res.name };
        clearTimeout(recSavedTimer);
        recSavedTimer = setTimeout(() => ((recSaved = null), mode === "peek" && renderPeek()), 10_000);
        chime();
        if (mode === "open") showProblem(`Grabación guardada en Vídeos\\Mito: ${res.name}`);
        else glance(10_000);
      } else tell(res?.error ?? "No he podido guardar la grabación.", true);
      renderTrail();
      if (mode === "peek") renderPeek();
    };
    // Si Windows corta la captura, se guarda lo grabado.
    screen.getVideoTracks()[0]?.addEventListener("ended", () => stopRecording());
    recorder = mr;
    recParts = parts;
    recSince = Date.now();
    mr.start(2000);
    renderTrail();
    if (mode === "peek") renderPeek();
  } catch (err) {
    for (const p of parts) p.getTracks?.().forEach((t) => t.stop()) ?? p.close?.();
    tell(`No he podido grabar: ${err.message}`, true);
  }
}
function stopRecording() {
  if (recorder && recorder.state !== "inactive") recorder.stop();
}

// ── Grabar la llamada (solo el sonido), para transcribirla en el PC (lib/callrec.js) ──
// Dos pistas a 16 kHz, lo que pide Whisper: su micrófono (canal 0) y el sonido del PC (canal 1, loopback: lo que
// llega de los demás). Cada ~1 s, un trozo de cada una al proceso principal, que lo escribe en su WAV. No dibuja
// nada ni despierta nada: un ScriptProcessor a 16 kHz es casi nada de CPU.
// Y la llamada tal cual, para verla en Ajustes › Llamadas: la pantalla a 30 fotogramas y con tasa de sobra para que el texto se lea (~6 Mbit/s en 1080p)
// con el sonido de los dos, en MP4 (H.264 y AAC, que la gráfica codifica sola); o solo el sonido, si así se quiere.
let callRec = null;
const toPcm = (f) => {
  const o = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const v = f[i] < -1 ? -1 : f[i] > 1 ? 1 : f[i];
    o[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return o.buffer;
};

async function startCallRec() {
  if (callRec || PHONE || !api.callRecStart) return;
  const me = (callRec = { streams: [], ctx: null, mix: null, video: null, chain: Promise.resolve(), stopped: false });
  try {
    const r = await api.callRecStart();
    if (r?.error) throw Object.assign(new Error(r.error), { quiet: true });
    const sys = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
    me.streams.push(sys);
    // Sin la pantalla, solo el sonido.
    if (!r.screen) for (const t of sys.getVideoTracks()) t.stop();
    let mic = null;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      me.streams.push(mic);
    } catch {}
    if (me.stopped) throw Object.assign(new Error("colgó antes"), { quiet: true });
    const ctx = (me.ctx = new AudioContext({ sampleRate: 16000 }));
    const merger = ctx.createChannelMerger(2);
    if (mic) ctx.createMediaStreamSource(mic).connect(merger, 0, 0);
    if (sys.getAudioTracks().length) ctx.createMediaStreamSource(sys).connect(merger, 0, 1);
    const proc = ctx.createScriptProcessor(16384, 2, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    merger.connect(proc);
    proc.connect(mute);
    mute.connect(ctx.destination);
    proc.onaudioprocess = (e) => {
      const a = toPcm(e.inputBuffer.getChannelData(0));
      const b = toPcm(e.inputBuffer.getChannelData(1));
      me.chain = me.chain.then(() => api.callRecChunk(a, b)).catch(() => {});
    };
    await ctx.resume();
    // La llamada tal cual: los dos sonidos juntos (a su calidad, no a 16 kHz) y, si hay, la pantalla.
    const mix = (me.mix = new AudioContext());
    const dest = mix.createMediaStreamDestination();
    if (mic) mix.createMediaStreamSource(mic).connect(dest);
    if (sys.getAudioTracks().length) mix.createMediaStreamSource(sys).connect(dest);
    const video = sys.getVideoTracks().filter((t) => t.readyState === "live");
    const kind = video.length ? "video" : "audio";
    const types = video.length ? ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4"] : ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "video/mp4;codecs=avc1.640028,mp4a.40.2"];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t));
    if (mimeType) {
      // Nítida antes que fluida: en una llamada lo que importa es leer lo que se comparte.
      for (const t of video) t.contentHint = "detail";
      const { width = 1920, height = 1080 } = video[0]?.getSettings() ?? {};
      const bits = Math.round(Math.min(12_000_000, Math.max(4_000_000, width * height * 30 * 0.1)));
      const mr = (me.video = new MediaRecorder(new MediaStream([...video, ...dest.stream.getAudioTracks()]), { mimeType, videoBitsPerSecond: bits, audioBitsPerSecond: 192_000 }));
      mr.ondataavailable = (e) => {
        if (e.data.size) me.chain = me.chain.then(async () => api.callRecVideo(await e.data.arrayBuffer(), kind)).catch(() => {});
      };
      mr.start(4000);
    }
  } catch (err) {
    for (const st of me.streams) st.getTracks().forEach((t) => t.stop());
    me.ctx?.close().catch(() => {});
    me.mix?.close().catch(() => {});
    if (callRec === me) callRec = null;
    if (!err.quiet) {
      tell(`No he podido grabar la llamada: ${err.message}`, true);
      api.callRecStop();
    } else if (err.message === "colgó antes") api.callRecStop();
  }
}

async function stopCallRec() {
  const me = callRec;
  if (!me) return;
  callRec = null;
  me.stopped = true;
  if (!me.ctx) return; // aún arrancando: lo cierra startCallRec
  // Primero se cierra el MP4 (su último trozo), luego todo lo demás.
  if (me.video && me.video.state !== "inactive") await new Promise((ok) => ((me.video.onstop = ok), me.video.stop()));
  for (const st of me.streams) st.getTracks().forEach((t) => t.stop());
  await me.ctx.close().catch(() => {});
  await me.mix?.close().catch(() => {});
  await me.chain;
  await api.callRecStop();
}

const TAB_OF = { chat: "chat", hoy: "today", dia: "day", calendario: "cal" };
/** El mensaje que se manda es la captura que pidió: lo que conteste a ese no saca otra captura (no hay bucles). */
let fromAction = false;

/** El enlace de la reunión en curso, o de la que empieza en menos de un cuarto de hora. */
function meetingLink() {
  const now = Date.now();
  if (state?.current?.link && Date.parse(state.current.end) > now) return state.current.link;
  return (state?.next ?? []).find((n) => n.kind === "event" && n.link && Date.parse(n.at) - now <= 15 * 60_000 && Date.parse(n.end ?? n.at) > now)?.link ?? null;
}

async function runActions(list, nested = false) {
  for (const a of list) {
    if (a.kind === "abrir") {
      if (mode !== "open") setMode("open");
      setTab(TAB_OF[a.pestana] ?? "chat");
    } else if (a.kind === "cerrar") setMode("sleep");
    else if (a.kind === "esconder") await api.act({ kind: "esconder" });
    else if (a.kind === "voz") await api.act({ kind: "voz", activar: a.activar === true });
    else if (a.kind === "copiar" && typeof a.texto === "string") await api.copy(a.texto);
    else if (a.kind === "unirse") {
      const link = meetingLink();
      if (link) api.openLink(link);
      else showProblem("No veo ninguna reunión con enlace ahora mismo.");
    } else if (a.kind === "programa" || a.kind === "web") {
      const r = await api.pc(a);
      if (r.error) tell(r.error, true);
    } else if (a.kind === "archivo") {
      const r = await api.pc(a);
      if (r.error) tell(r.error, true);
      else if (r.confirm) askConfirm({ title: "¿Abro esto? Se ejecuta al abrirlo.", code: r.path, yes: "Abrir", run: () => api.pc({ ...a, confirmado: true }) });
    } else if (a.kind === "orden" && typeof a.orden === "string") {
      askConfirm({
        title: a.explicacion || "¿Ejecuto esta orden?",
        code: a.orden,
        yes: "Ejecutar",
        run: async () => {
          const r = await api.pc({ kind: "orden", orden: a.orden, confirmado: true });
          if (r.error) return tell(r.error, true);
          // Lo que ha salido, a Anselmo, para que se lo cuente (sin bucles: lo que conteste no ejecuta nada más).
          if (r.output || !r.ok) {
            fromAction = true;
            await talk(`Resultado de la orden «${a.explicacion || a.orden.slice(0, 60)}»${r.ok ? "" : ` (falló, código ${r.code})`}:\n${r.output || "(sin salida)"}`);
          }
        },
      });
    } else if (a.kind === "grabar") {
      if (a.activar === true) await startRecording();
      else stopRecording();
    } else if (a.kind === "captura" && !nested) {
      await screenshot();
      if (!pending.some((f) => f.screenshot)) continue;
      fromAction = true;
      await talk(typeof a.pregunta === "string" && a.pregunta.trim() ? a.pregunta : "¿Qué ves?");
    }
  }
}

/**
 * Lo grabado, como lo quiere el conector: tal cual (webm, Anselmo lo transcribe en su Worker) o, con state.voz «wav»
 * (Claude, que escucha con el reconocedor del aparato), en WAV de 16 kHz.
 */
async function voiceData(blob) {
  if (state?.voz === "wav") {
    try {
      const rate = 16000;
      const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await blob.arrayBuffer());
      const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
      const src = off.createBufferSource();
      src.buffer = decoded;
      src.connect(off.destination);
      src.start();
      return { type: "audio/wav", data: AnselmoText.wav((await off.startRendering()).getChannelData(0), rate) };
    } catch (err) {
      console.warn("no he podido pasarlo a WAV", err);
    }
  }
  return { type: blob.type, data: await blob.arrayBuffer() };
}

async function talkVoice(blob) {
  if (!PHONE) {
    if (mode !== "open") setMode("open");
    await talk("", await voiceData(blob));
    return;
  }
  // En el móvil, todo en la estirada: «Pensando…» y luego la respuesta, como un aviso.
  voice = "think";
  renderPeek();
  const r = await talk("", await voiceData(blob));
  voice = null;
  if (r && !r.error && r.text) peek({ role: "assistant", text: r.text, buttons: r.buttons ?? [], at: new Date().toISOString(), source: "chat" });
  else renderPeek();
}

/** En el móvil, la voz en la estirada: "listen" mientras le escucha, "think" mientras Anselmo contesta. */
let voice = null;
/** En el móvil: la isla estirada escuchando; con `held`, hasta que suelte el dedo; si no, hasta que se calle. */
async function listen(held = false) {
  if (busy || rec) return;
  holdTalk = held;
  voice = "listen";
  // Ya le oye: la isla, hundida por el dedo, rebota.
  squish.to(1);
  squish.kick(0.6);
  kick();
  aviso = null;
  clearTimeout(peekTimer);
  renderPeek();
  if (mode !== "peek") setMode("peek");
  await startRec({ auto: !held, back: "sleep" });
  if (!rec) {
    voice = null;
    holdTalk = false;
    renderPeek();
    return;
  }
  // Soltó antes de que el micrófono estuviera listo: se manda ya.
  if (held && !holdTalk) stopRec(true);
}

const input = $("input");
const grow = () => {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 110)}px`;
  updateAsk();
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
  // Grabando, la flecha manda el audio.
  if (rec) return stopRec(true);
  const t = input.value;
  input.value = "";
  grow();
  talk(t);
});

// ── Configurar ──────────────────────────────────────────────────────────────

function openSetup(problem, url) {
  // En el móvil, la dirección y la clave se ponen en la app de Mito, nunca aquí: la isla no pide teclado ni se abre
  // sola a pantalla completa (con el móvil bloqueado se quedaría con los toques).
  if (PHONE) {
    lastProblem = problem ?? "Falta conectar con Anselmo";
    renderTone();
    updateFace();
    return showProblem(`${lastProblem}. Ponga la dirección y la clave en la app Mito.`);
  }
  if (mode !== "setup") beforeSetup = mode === "open" ? "open" : "sleep";
  if (url !== undefined && !$("setup-url").value) $("setup-url").value = url;
  if (Array.isArray(state?.capacidades) && state.asistente === "Claude") pickConnector("claude");
  $("setup-problem").hidden = !problem;
  $("setup-problem").textContent = problem ?? "";
  $("setup-cancel").hidden = firstRun;
  setMode("setup");
}

/** Con quién habla Mito: Anselmo (su Worker: dirección y clave del panel) o Claude (la clave de la API). */
let connector = "anselmo";
const SETUP_TEXT = {
  anselmo: "La dirección y la clave están en el panel de Anselmo, en Ajustes → Mito en el escritorio. La clave se guarda cifrada en este PC.",
  claude: "Con su clave de la API de Anthropic (console.anthropic.com → API Keys): chat, fotos, PDF y voz; sin calendario ni recordatorios. La clave se guarda cifrada en este PC.",
};
function pickConnector(kind) {
  connector = kind === "claude" ? "claude" : "anselmo";
  for (const b of document.querySelectorAll("#setup-pick [role=radio]")) {
    const on = b.dataset.connector === connector;
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  const claude = connector === "claude";
  $("setup-url").hidden = claude;
  $("setup-url").required = !claude;
  $("setup-token").placeholder = claude ? "Clave de la API (sk-ant-…)" : "Clave";
  const hint = document.querySelector(".setup-text");
  hint.textContent = PHONE ? SETUP_TEXT[connector].replace("en este PC", "en este móvil") : SETUP_TEXT[connector];
  $("setup-problem").hidden = true;
  layout();
}
for (const b of document.querySelectorAll("#setup-pick [role=radio]")) b.addEventListener("click", () => pickConnector(b.dataset.connector));
$("setup-pick").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  e.preventDefault();
  pickConnector(connector === "claude" ? "anselmo" : "claude");
  $("setup-pick").querySelector('[aria-checked="true"]').focus();
});

$("setup-cancel").addEventListener("click", () => setMode(beforeSetup));
$("setup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("setup-ok").disabled = true;
  $("setup-ok").textContent = "Probando…";
  const r = await api.setup($("setup-url").value, $("setup-token").value, connector);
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

// ── Iconos (SVG con createElementNS: nada de innerHTML) ─────────────────────

const ICONS = {
  copy: "M5.5 5.5V3.25c0-.4.35-.75.75-.75h6.5c.4 0 .75.35.75.75v6.5c0 .4-.35.75-.75.75H10.5M3.25 5.5h6.5c.4 0 .75.35.75.75v6.5c0 .4-.35.75-.75.75h-6.5a.75.75 0 0 1-.75-.75v-6.5c0-.4.35-.75.75-.75z",
  check: "M3.5 8.5l3 3 6-7",
  x: "M4.5 4.5l7 7M11.5 4.5l-7 7",
};
function icon(name) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", ICONS[name]);
  for (const [k, v] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" })) p.setAttribute(k, v);
  svg.append(p);
  return svg;
}

function button(label, cls, onClick) {
  const b = el("button", cls, label);
  b.type = "button";
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick(b);
  });
  return b;
}

/** Texto con sus enlaces como enlaces (se abren en el navegador). */
function appendLinked(parent, text) {
  for (const part of splitLinks(text)) {
    if (!part.href) {
      parent.append(document.createTextNode(part.text));
      continue;
    }
    const a = el("a", "", part.text);
    a.href = part.href;
    a.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      api.openLink(part.href);
    });
    parent.append(a);
  }
}

// ── Adjuntos: arrastrar y soltar, pegar (Ctrl+V), el clip y las capturas de pantalla ──

const MAX_FILES = 5;
const MAX_FILE_MB = 20;
/** Lo que va a mandarle con el próximo mensaje. */
let pending = [];
let pendingId = 0;

const sizeText = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);

async function addFiles(list, { screenshot = false } = {}) {
  const files = [...list].filter((f) => f && f.size > 0);
  if (!files.length) return;
  if (mode !== "open") setMode("open");
  if (tab !== "chat") setTab("chat");
  for (const f of files) {
    if (pending.length >= MAX_FILES) {
      showProblem(`Como mucho ${MAX_FILES} ficheros de una vez.`);
      break;
    }
    if (f.size > MAX_FILE_MB * 1024 * 1024) {
      showProblem(`«${f.name}» pesa más de ${MAX_FILE_MB} MB.`);
      continue;
    }
    const image = /^image\//.test(f.type);
    pending.push({ id: ++pendingId, name: f.name || (image ? "imagen.png" : "fichero"), type: f.type || "application/octet-stream", size: f.size, data: await f.arrayBuffer(), url: image ? URL.createObjectURL(f) : null, screenshot });
  }
  renderAttach();
  requestAnimationFrame(() => $("input").focus({ preventScroll: true }));
}

function removeFile(id) {
  const f = pending.find((p) => p.id === id);
  if (f?.url) URL.revokeObjectURL(f.url);
  pending = pending.filter((p) => p.id !== id);
  renderAttach();
}

function renderAttach() {
  $("attach").replaceChildren(
    ...pending.map((f) => {
      const chip = el("div", "chip-file");
      if (f.url) {
        const img = el("img");
        img.src = f.url;
        img.alt = "";
        chip.append(img);
      } else chip.append(el("span", "doc", (f.name.split(".").pop() || "doc").slice(0, 4)));
      const meta = el("span", "meta");
      meta.append(el("b", "", f.screenshot ? "Captura de pantalla" : f.name), el("span", "", sizeText(f.size)));
      const x = button("", "", () => removeFile(f.id));
      x.setAttribute("aria-label", `Quitar ${f.name}`);
      x.append(icon("x"));
      chip.append(meta, x);
      return chip;
    }),
  );
  updateAsk();
}

// ── Fotos y documentos en la conversación ──

/** Las fotos que acaba de mandar, de aquí mismo, mientras llega la suya de Telegram (por nombre, unos minutos). */
const localPhotos = new Map();
function keepLocal(name, url) {
  localPhotos.set(name, { url, at: Date.now() });
  for (const [k, v] of localPhotos) if (Date.now() - v.at > 10 * 60_000) (URL.revokeObjectURL(v.url), localPhotos.delete(k));
}
/** Las fotos en pequeño ya bajadas: id:número → promesa de la URL (blob). */
const thumbUrls = new Map();
function thumbUrl(id, i) {
  const key = `${id}:${i}`;
  if (!thumbUrls.has(key)) {
    thumbUrls.set(
      key,
      api.file(id, i, "mini").then((r) => (r?.data ? URL.createObjectURL(new Blob([r.data], { type: r.type })) : (thumbUrls.delete(key), null))),
    );
  }
  return thumbUrls.get(key);
}

const isPhoto = (f) => f.kind === "photo" || /^image\//.test(f.mime ?? "");

function renderFiles(m) {
  const box = el("div", "files");
  (m.files ?? []).forEach((f, i) => {
    const open = () => !m.local && api.openFile(m.id, i, f.name);
    if (isPhoto(f)) {
      const b = el("button", "photo");
      b.type = "button";
      b.setAttribute("aria-label", `Abrir ${f.name}`);
      const img = el("img");
      img.alt = "";
      img.decoding = "async";
      // Si está abajo del todo, que siga abajo cuando la foto cargue y crezca.
      img.addEventListener("load", () => {
        b.classList.add("ready");
        const chat = $("chat");
        if (chat.dataset.pinned === "1") chat.scrollTop = chat.scrollHeight;
      });
      const local = f.url ?? localPhotos.get(f.name)?.url;
      if (local) img.src = local;
      else thumbUrl(m.id, i).then((u) => u && (img.src = u));
      b.append(img);
      b.addEventListener("click", (e) => (e.stopPropagation(), open()));
      box.append(b);
    } else {
      const b = el("button", "doc-file");
      b.type = "button";
      b.setAttribute("aria-label", `Abrir ${f.name}`);
      b.append(el("span", "doc", (f.name.split(".").pop() || "doc").slice(0, 4)));
      const meta = el("span", "meta");
      meta.append(el("b", "", f.name), el("span", "", f.size ? sizeText(f.size) : "Documento"));
      b.append(meta);
      b.addEventListener("click", (e) => (e.stopPropagation(), open()));
      box.append(b);
    }
  });
  return box;
}

/** Con algo que mandar, la flecha; sin nada, el micrófono (como en Mensajes). */
function updateAsk() {
  $("ask").classList.toggle("ready", Boolean($("input").value.trim() || pending.length));
  if (mode === "open") layout();
}

$("attach-btn").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", () => {
  addFiles($("file").files);
  $("file").value = "";
});

// Pegar: una captura, una imagen copiada o ficheros copiados en el Explorador.
document.addEventListener("paste", (e) => {
  const files = e.clipboardData?.files;
  if (!files?.length) return;
  e.preventDefault();
  addFiles(files);
});

// Arrastrar ficheros encima de la isla (aunque esté compacta): se abre y los recoge.
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (++dragDepth === 1) {
    if (mode !== "open") setMode("open");
    if (tab !== "chat") setTab("chat");
    $("drop").hidden = false;
  }
});
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
});
window.addEventListener("dragleave", (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $("drop").hidden = true;
});
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("drop").hidden = true;
  const files = e.dataTransfer?.files;
  if (!files?.length) return;
  // Soltado en «Al móvil» (sale con el móvil conectado): van al móvil, no a Mito.
  if (phoneLink.files && e.target.closest?.("#drop-phone")) {
    const r = await api.toPhone?.(files);
    if (r?.error) showProblem(r.error);
    return;
  }
  addFiles(files);
});
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e) || $("drop-phone").hidden) return;
  $("drop-phone").classList.toggle("over", Boolean(e.target.closest?.("#drop-phone")));
});

// El enlace con el móvil: con él conectado (y una app que los sepa recibir), al arrastrar sale «Al móvil».
let phoneLink = { connected: false, files: false };
api.onPhoneLink?.((l) => {
  phoneLink = { connected: Boolean(l?.connected), files: Boolean(l?.files) };
  $("drop-phone").hidden = PHONE || !phoneLink.files;
});

// La captura de pantalla: la pantalla donde vive Mito, sin la isla (Windows la deja fuera de las capturas).
async function screenshot() {
  const r = await api.screenshot();
  if (r.error) return showProblem(r.error);
  await addFiles([new File([r.data], r.name, { type: "image/png" })], { screenshot: true });
}
$("shot-btn").addEventListener("click", screenshot);
api.onScreenshot(() => screenshot());

// ── Voz: pulsar el micrófono, hablar y pulsar la flecha; las respuestas, si quiere, en voz alta ──

const MAX_REC_S = 120;
let rec = null;
let voiceReplies = false;
let speaking = null;

/** Graba. Con {auto: true} («Hey Mito») se manda solo cuando se calla; {back} es el modo al que vuelve si no dice nada. */
async function startRec(opts = {}) {
  if (busy || rec) return;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    const why = `No puedo usar el micrófono: ${err.message || err.name}.`;
    return PHONE ? tell(why, true) : showProblem(why);
  }
  const type = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
  const recorder = new MediaRecorder(stream, { mimeType: type });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.start(250);
  // El nivel: unas barras que suben y bajan con la voz.
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const bars = Array.from({ length: PHONE ? 36 : 28 }, () => el("i"));
  // En el móvil, escuchando en la estirada: el medidor va ahí, grande.
  const meter = PHONE ? $("peek-meter") : $("meter");
  meter.replaceChildren(...bars);
  const buf = new Uint8Array(analyser.frequencyBinCount);
  const started = Date.now();
  rec = { recorder, stream, chunks, type, ctx, started, raf: 0, timer: 0, vad: 0 };
  // Sin tocar nada: escucha el nivel de la voz y lo manda tras segundo y medio callado (o lo deja si no dice nada).
  if (opts.auto) {
    const gate = voiceGate();
    const samples = new Float32Array(analyser.fftSize);
    rec.vad = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += v * v;
      const verdict = gate(Math.sqrt(sum / samples.length), Date.now() - started);
      if (verdict === "send") stopRec(true);
      else if (verdict === "none") {
        stopRec(false);
        if (opts.back && (mode === "open" || (PHONE && mode === "peek")) && !busy) setMode(opts.back);
      }
    }, 100);
  }
  const tick = () => {
    analyser.getByteTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    bars.push(bars.shift());
    const last = bars[bars.length - 1];
    last.style.height = `${3 + Math.min(PHONE ? 26 : 15, (peak / 64) * (PHONE ? 26 : 15))}px`;
    meter.replaceChildren(...bars);
    rec.raf = requestAnimationFrame(tick);
  };
  if (!reduced.matches) rec.raf = requestAnimationFrame(tick);
  rec.timer = setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    $("rec-time").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    if (s >= MAX_REC_S) stopRec(true);
  }, 250);
  $("rec-time").textContent = "0:00";
  $("rec").hidden = false;
  $("ask").classList.add("recording");
  mito.dataset.face = "idle";
  layout();
}

function stopRec(send) {
  if (!rec) return;
  const r = rec;
  rec = null;
  if (PHONE && voice === "listen") {
    voice = send && Date.now() - r.started > 500 ? "think" : null;
    if (mode === "peek") voice ? renderPeek() : setMode("sleep");
  }
  cancelAnimationFrame(r.raf);
  clearInterval(r.timer);
  clearInterval(r.vad);
  r.recorder.onstop = () => {
    for (const t of r.stream.getTracks()) t.stop();
    r.ctx.close().catch(() => {});
    // Menos de medio segundo es un clic sin querer.
    if (send && Date.now() - r.started > 500) talkVoice(new Blob(r.chunks, { type: r.type }));
  };
  r.recorder.stop();
  $("rec").hidden = true;
  $("ask").classList.remove("recording");
  updateAsk();
}

$("mic").addEventListener("click", () => startRec());

// Mantener el atajo: abre la conversación y graba mientras lo tiene pulsado; al soltar, se lo manda (contesta por
// escrito). Si lo suelta antes de que el micrófono esté listo, se manda en cuanto lo esté.
let pttHeld = false;
async function onPttEvent(what) {
  if (what === "start") {
    pttHeld = true;
    if (mode !== "open") setMode("open");
    setTab("chat");
    await startRec();
    if (!pttHeld) stopRec(true);
  } else {
    pttHeld = false;
    stopRec(true);
  }
}
api.onPtt(onPttEvent);

// «Hey Mito»: un toque para que sepa que le escucha, la conversación abierta y a grabar; al callarse, se lo manda.
api.onWake(async () => {
  if (busy || rec || pttHeld || mode === "setup") return;
  if (PHONE) {
    chime();
    return listen(false);
  }
  const back = mode === "open" ? null : "sleep";
  chime();
  if (mode !== "open") setMode("open");
  setTab("chat");
  await startRec({ auto: true, back });
});
$("rec-cancel").addEventListener("click", () => stopRec(false));

function playReply(b64, type) {
  try {
    speaking?.pause();
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: /^audio\/[\w.+-]+$/.test(type ?? "") ? type : "audio/mpeg" }));
    const a = new Audio(url);
    speaking = a;
    a.onplay = () => {
      talkingUntil = Date.now() + 120_000;
      updateFace();
    };
    a.onended = a.onpause = () => {
      URL.revokeObjectURL(url);
      if (speaking === a) speaking = null;
      talkingUntil = 0;
      updateFace();
    };
    a.play().catch(() => {});
  } catch {}
}

// ── Lo próximo y la isla estirada: recordatorios, unirse a reuniones y contestar a avisos ──

/** Un recordatorio desde la isla: «hecho» o diez minutos más. */
async function remind(id, accion, b) {
  if (b) b.disabled = true;
  const r = await api.remind(id, accion);
  if (r.error) {
    if (b) b.disabled = false;
    return flash(r.error, true);
  }
  if (state?.next) {
    if (accion === "hecho") state.next = state.next.filter((n) => n.id !== id);
    else state.next = state.next.map((n) => (n.id === id ? { ...n, at: r.at } : n)).sort((a, c) => Date.parse(a.at) - Date.parse(c.at));
  }
  cache.delete("today");
  renderNext();
  updateFace();
  // ¡Hecho! Mito lo celebra.
  if (accion === "hecho") react("party", 1200);
  flash(r.message);
  api.refresh();
}

let flashText = null;
let flashTimer = 0;
/** Un aviso cortito («Hecho», un error) en la isla estirada o en la abierta. */
function flash(text, bad = false) {
  if (mode === "open") return bad ? showProblem(text) : null;
  flashText = { text, bad };
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    flashText = null;
    if (mode === "peek") renderPeek();
  }, 2200);
  if (mode === "peek") renderPeek();
}

let peekBusy = false;
async function peekAct(a, b) {
  if (a.kind === "notif-open" || a.kind === "notif-dismiss") return notifAct(a.kind === "notif-open" ? "open" : "dismiss");
  if (a.kind === "notif-hide") return notifAct(null);
  if (a.kind === "notif-x") return notifButton(a.value, b);
  if (a.kind === "notif-reply") return startReply(a);
  // Copiar el código de una notificación: se copia y se quita (ya no hace falta).
  if (a.kind === "copy") {
    await api.copy(a.value);
    flash(`Copiado: ${a.value}`);
    if (notif) setTimeout(() => notif && notifAct("dismiss"), 900);
    return;
  }
  if (a.kind === "pair-yes" || a.kind === "pair-no") {
    const yes = a.kind === "pair-yes" && pair?.stage === "code";
    const name = pair?.name;
    await api.linkAnswer?.(yes);
    if (yes) return showPair({ stage: "done", name }, 3000);
    pair = null;
    return setMode("sleep");
  }
  if (a.kind === "live-open") return api.live?.("open", a.value), mode === "peek" && setMode("sleep");
  if (a.kind === "rec-start") return startRecording();
  if (a.kind === "rec-stop") return stopRecording();
  if (a.kind === "rec-show") return api.recShow(), (recSaved = null), mode === "peek" && setMode("sleep");
  if (a.kind.startsWith("end-") || a.kind === "slot") return endAct(a, b);
  // Al unirse, se recoge: la reunión sigue contándose en la isla pequeña.
  if (a.kind === "link") return api.openLink(a.value), mode === "peek" && setMode("sleep");
  if (a.kind === "done" || a.kind === "later") return remind(a.value, a.kind === "done" ? "hecho" : "posponer", b);
  // Contestar a un aviso: piensa ahí mismo y enseña la respuesta, con sus botones si los trae.
  peekBusy = true;
  clearTimeout(peekTimer);
  renderPeek();
  updateFace();
  const r = await talk(a.value);
  peekBusy = false;
  if (r && !r.error && mode === "peek") peek({ role: "assistant", source: "chat", text: r.text, at: new Date().toISOString(), buttons: r.buttons ?? [] });
  else renderPeek();
  updateFace();
}

// ── Buscar en la conversación (Ctrl+F) ──────────────────────────────────────

let searchTimer = 0;
let searchSeq = 0;
function openSearch() {
  if (mode !== "open") setMode("open");
  if (tab !== "chat") setTab("chat");
  $("search").hidden = false;
  $("search-input").focus();
  layout();
}
function closeSearch() {
  $("search").hidden = true;
  $("results").hidden = true;
  $("chat").hidden = false;
  $("search-input").value = "";
  renderChat(true);
  $("input").focus({ preventScroll: true });
}
const searching = () => !$("search").hidden;

function highlight(parent, text, q) {
  const low = text.toLowerCase();
  const needle = q.toLowerCase();
  let i = 0;
  for (;;) {
    const j = low.indexOf(needle, i);
    if (j < 0) break;
    if (j > i) parent.append(document.createTextNode(text.slice(i, j)));
    parent.append(el("mark", "", text.slice(j, j + q.length)));
    i = j + q.length;
  }
  if (i < text.length) parent.append(document.createTextNode(text.slice(i)));
}

$("search-input").addEventListener("input", () => {
  clearTimeout(searchTimer);
  const q = $("search-input").value.trim();
  if (q.length < 2) {
    $("results").hidden = true;
    $("chat").hidden = false;
    return layout();
  }
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    const r = await api.search(q);
    if (seq !== searchSeq || !searching()) return;
    const now = new Date();
    const list = $("results");
    list.replaceChildren(
      ...(r.error
        ? [el("li", "empty", r.error)]
        : r.messages.length
          ? r.messages.map((m) => {
              const li = el("li", m.role);
              highlight(li, plain(m.text), q);
              li.append(el("span", "t", when(m.at, now)));
              return li;
            })
          : [el("li", "empty", `Nada con «${q}».`)]),
    );
    list.hidden = false;
    $("chat").hidden = true;
    list.scrollTop = 0;
    layout();
  }, 250);
});
$("search-close").addEventListener("click", closeSearch);

// ── Hoy: por dónde empezar, recordatorios, huecos y lo demás ────────────────

function loadToday() {
  const now = new Date();
  $("today-sub").textContent = dayTitle(today(now), today(now)).sub;
  fetchCached("today", () => api.today(), (data, error) => renderToday(data, error));
}

function group(title, rows) {
  const g = el("section", "tgroup");
  g.append(el("h4", "", title), ...rows);
  return g;
}

function trow(main, sub, actions = [], time = null) {
  const r = el("div", "trow");
  if (time) r.append(el("time", "", time));
  const m = el("div", "main");
  m.append(el("b", "", main));
  if (sub) m.append(el("span", "", sub));
  r.append(m);
  if (actions.length) {
    const a = el("span", "row-actions");
    a.append(...actions);
    r.append(a);
  }
  return r;
}

async function todayAct(body, b) {
  const row = b.closest(".trow");
  for (const x of row.querySelectorAll("button")) x.disabled = true;
  const r = await api.todayAction(body);
  if (!r.ok) {
    for (const x of row.querySelectorAll("button")) x.disabled = false;
    return todayNote(r.error ?? "No ha salido.", true);
  }
  todayNote(r.message);
  if (body.type === "task.done") react("party", 1200);
  row.classList.add("gone");
  cache.delete("today");
  setTimeout(loadToday, 260);
}

function todayNote(text, bad = false) {
  const n = $("today-note");
  n.hidden = !text;
  n.textContent = text ?? "";
  n.classList.toggle("bad", bad);
  clearTimeout(todayNote.t);
  if (text && !bad) todayNote.t = setTimeout(() => ((n.hidden = true), layout()), 2500);
  layout();
}

function renderToday(d, error) {
  if (error && !d) return todayNote(`No he podido traer el día: ${error}`, true);
  if (!d) return;
  const now = new Date();
  const groups = [];
  if (d.weather?.line) groups.push(el("p", "weather", `${d.weather.place ? `${d.weather.place}: ` : ""}${d.weather.line}`));
  if (d.focus?.length)
    groups.push(
      group(
        "Por dónde empezar",
        d.focus.map((c) => {
          const sub = [c.board, c.due ? `vence ${c.due <= today(now) ? "hoy" : when(`${c.due}T10:00:00Z`, now).replace(/ \d+:\d+$/, "")}` : "", c.days >= 3 ? `${c.days} días parada` : ""].filter(Boolean).join(" · ");
          const acts = [];
          if (d.garito) acts.push(button("Hecha", "go", (b) => todayAct({ type: "task.done", id: c.id }, b)));
          if (!c.focus) acts.push(button("Foco", "", (b) => todayAct({ type: "task.focus", id: c.id }, b)));
          acts.push(button("Luego", "", (b) => todayAct({ type: "task.later", id: c.id }, b)));
          const r = trow(c.title, sub, acts);
          if (c.focus) r.querySelector("b").prepend(el("span", "star", "★ "));
          return r;
        }),
      ),
    );
  if (d.reminders?.length)
    groups.push(
      group(
        "Recordatorios",
        d.reminders.map((r) =>
          trow(plain(r.text), "", [button("Hecho", "go", (b) => remind(r.id, "hecho", b).then(() => loadToday())), button("+10", "", (b) => remind(r.id, "posponer", b).then(() => loadToday()))], when(r.due_at, now)),
        ),
      ),
    );
  if (d.slots?.length)
    groups.push(
      group(
        "Huecos libres",
        d.slots.slice(0, 4).map((s) => {
          const minutes = Math.min(60, s.minutes);
          return trow(`${s.from} – ${s.to}`, `${s.minutes >= 60 ? `${Math.floor(s.minutes / 60)} h${s.minutes % 60 ? ` ${s.minutes % 60} min` : ""}` : `${s.minutes} min`} libres`, [
            button(minutes === 60 ? "Reservar 1 h" : `Reservar ${minutes} min`, "", (b) => todayAct({ type: "slot.book", from: s.from, minutes }, b)),
          ]);
        }),
      ),
    );
  if (d.birthdays?.length) groups.push(group("Cumpleaños", d.birthdays.map((b) => trow(b.name, [b.relation, b.today ? "hoy" : "pronto"].filter(Boolean).join(" · ")))));
  if (d.money?.length) groups.push(group("Pagos", d.money.map((m) => trow(m.name, `${m.amount} ${m.currency} · ${m.what}`))));
  if (d.parcels?.length) groups.push(group("Paquetes", d.parcels.map((p) => trow(plain(p.line), ""))));
  if (d.journal && !d.journal.done) {
    const box = el("div", "journal");
    const ta = el("textarea");
    ta.placeholder = "¿Qué tal el día? Una o dos frases para su diario…";
    ta.maxLength = 4000;
    const row = el("div", "row");
    const save = button("Guardar", "solid", async (b) => {
      if (!ta.value.trim()) return;
      b.disabled = true;
      const r = await api.todayAction({ type: "journal.save", text: ta.value });
      b.disabled = false;
      if (!r.ok) return todayNote(r.error, true);
      todayNote(r.message);
      cache.delete("today");
      loadToday();
    });
    row.append(save);
    box.append(ta, row);
    groups.push(group("Diario", [box]));
  }
  $("today-list").replaceChildren(...groups);
  if (!groups.length || (groups.length === 1 && groups[0].classList.contains("weather"))) $("today-list").append(el("p", "weather", "Nada pendiente hoy. Buen día, señor."));
  if (error) todayNote(`No he podido poner al día: ${error}`, true);
  if (mode === "open" && tab === "today") layout();
}

// ── La forma de la ventana: solo la isla coge el ratón (y lo que se suelta encima) ──

let lastShape = "";
function sendShape(t) {
  const w = Math.ceil(Math.max(geo.w.value, t?.w ?? 0));
  // Mientras se mueve, un pelín más: al crecer se pasa un punto, y la ventana no debe cortarlo.
  const h = Math.ceil(Math.max(geo.h.value, t?.h ?? 0)) + (t ? 3 : 0);
  const key = `${w}x${h}x${mode}`;
  if (key === lastShape) return;
  lastShape = key;
  const box = PHONE ? phoneBox(w, h) : { x: 0, y: 0 };
  // top: dónde empieza la isla (en vertical, la fila de la cámara; en horizontal, su alto centrado en ella).
  api.shape({ w, h, open: mode === "open" || mode === "setup", top: box.y, x: box.x });
}

for (const v of Object.values(views)) v.inert = true;
setTab("chat", false);
updateAsk();
renderTone();
renderBar();
updateFace();
layout();
