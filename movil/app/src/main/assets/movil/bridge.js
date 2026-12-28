// Mito en el móvil: window.anselmo, lo mismo que da preload.js en el escritorio, hecho con el puente de Android
// (MitoNative, en IslandService). La isla (escritorio/ui, tal cual) no sabe dónde vive.
//
// La clave no pasa nunca por aquí: la guarda Android cifrada y la pone él en cada petición. Con Anselmo, esta página
// solo pide rutas de /escritorio/* al Worker; con Claude, el conector (claude.js, el mismo que en el PC) contesta a
// esas rutas aquí mismo y llama a la API de Anthropic con el SDK, por Android, que pone la clave y solo deja ir allí.
//
// Lo que es del PC (capturas, órdenes, grabar la pantalla, detectar llamadas) contesta con un error amable.

(() => {
  const N = window.MitoNative;
  if (!N) return;

  // ── El móvil: la pantalla y la cámara (en px de CSS), y lo que ocupa el teclado ──
  const readDevice = () => {
    try {
      return JSON.parse(N.device());
    } catch {
      return null;
    }
  };
  window.MITO_DEVICE = readDevice();

  // ── Peticiones al Worker, por Android: cada una con su número, contesta __mitoReply ──
  let seq = 0;
  const waiting = new Map();
  window.__mitoReply = (id, json) => {
    const done = waiting.get(id);
    if (!done) return;
    waiting.delete(id);
    let r;
    try {
      r = typeof json === "string" ? JSON.parse(json) : json;
    } catch {
      r = { error: "Respuesta rota de Android" };
    }
    done(r);
  };
  const native = (fn) =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      try {
        fn(id);
      } catch (err) {
        waiting.delete(id);
        resolve({ error: String(err?.message ?? err) });
      }
    });

  const b64ToBuf = (b64) => {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out.buffer;
  };
  const bufToB64 = (buf) => {
    const bytes = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };

  // ── El conector de Claude: el SDK de Anthropic, con un fetch que va por Android (que pone la clave) ──
  async function nativeFetch(url, init = {}) {
    const headers = {};
    new Headers(init.headers ?? {}).forEach((v, k) => (headers[k] = v));
    const body = init.body == null ? "" : typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body);
    const r = await native((id) => N.claude(id, String(url), init.method ?? "GET", JSON.stringify(headers), body, 170_000));
    // Sin red: como un fetch que falla (el SDK lo cuenta como error de conexión).
    if (r.error) throw new TypeError(r.error);
    return new Response(r.text ?? "", { status: r.status, headers: r.headers ?? {} });
  }
  const nativeStorage = {
    readText: (name) => N.storeRead(name) ?? null,
    writeText: (name, text) => N.storeWrite(name, text),
    readBytes: (name) => {
      const b64 = N.storeReadB64(name);
      return b64 == null ? null : new Uint8Array(b64ToBuf(b64));
    },
    writeBytes: (name, bytes) => N.storeWriteB64(name, bufToB64(bytes)),
    remove: (name) => N.storeRemove(name),
  };
  // Escuchar y hablar con lo de Android (el reconocedor lee un audio ya grabado desde Android 13).
  const nativeSpeech = {
    transcribe: async (wav) => (await native((id) => N.listen(id, bufToB64(wav)))).text ?? null,
    speak: async (text) => {
      const r = await native((id) => N.speak(id, text));
      return r.b64 ? { b64: r.b64, type: "audio/wav" } : null;
    },
  };
  let claude = null;
  function connect() {
    claude =
      N.connector?.() === "claude" && window.MitoClaude && window.MitoAnthropic
        ? window.MitoClaude.create(
            { key: "la-pone-android" },
            { Anthropic: window.MitoAnthropic, fetch: nativeFetch, storage: nativeStorage, speech: N.canListen() ? nativeSpeech : null, where: "movil", apiKeyInNative: true },
          )
        : null;
  }
  connect();

  /** Con Claude: la ruta la contesta el conector aquí mismo (un Response, como el Worker). */
  async function callClaude(path, init) {
    const res = await claude.request(path, { method: init.method ?? "GET", body: init.body ?? null, contentType: init.contentType ?? "application/json" });
    if (res.status === 403) {
      const j = await res.json().catch(() => ({}));
      throw Object.assign(new Error(j.error || "La clave de Claude no vale."), { setup: true });
    }
    if (init.raw && res.ok) return { type: res.headers.get("Content-Type") || "application/octet-stream", data: await res.arrayBuffer() };
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `Claude contesta ${res.status}`);
    return j;
  }

  /** Como call() en main.js: el cuerpo JSON, o {type, data} con raw; los fallos, como Error (con .setup si es la clave). */
  async function call(path, init = {}) {
    if (claude) return callClaude(path, init);
    const body = init.body ?? null;
    const binary = body instanceof ArrayBuffer;
    const r = await native((id) =>
      N.request(
        id,
        init.method ?? "GET",
        path,
        init.contentType ?? "application/json",
        body === null ? "" : binary ? bufToB64(body) : String(body),
        binary,
        Boolean(init.raw),
        init.timeout ?? 15_000,
      ),
    );
    if (r.setup) throw Object.assign(new Error(r.error ?? "Sin configurar"), { setup: true });
    if (r.error) throw new Error(r.error);
    if (r.status === 403) throw Object.assign(new Error("La clave no vale. Póngala de nuevo (la del panel de Anselmo, Ajustes → Mito en el escritorio)."), { setup: true });
    if (init.raw && r.status >= 200 && r.status < 300) return { type: r.type || "application/octet-stream", data: b64ToBuf(r.b64 ?? "") };
    let json = {};
    try {
      json = r.text ? JSON.parse(r.text) : {};
    } catch {}
    if (r.status < 200 || r.status >= 300) throw new Error(json.error || `Anselmo contesta ${r.status}`);
    return json;
  }
  async function ask(path, init) {
    try {
      return await call(path, init);
    } catch (err) {
      return { error: err.message, setup: Boolean(err.setup) };
    }
  }

  // ── Lo que escucha la isla ──
  const listeners = {};
  const on = (name) => (fn) => {
    (listeners[name] ??= []).push(fn);
    return () => (listeners[name] = listeners[name].filter((f) => f !== fn));
  };
  const emit = (name, data) => {
    for (const fn of listeners[name] ?? []) {
      try {
        fn(data);
      } catch (err) {
        console.error(err);
      }
    }
  };
  // Lo que cuenta Android: lo que suena, que ha cambiado la pantalla o el teclado, un toque fuera, el botón Atrás.
  window.__mitoEvent = (name, json) => {
    let data = null;
    try {
      data = json ? JSON.parse(json) : null;
    } catch {}
    if (name === "device") {
      window.MITO_DEVICE = data ?? readDevice();
      window.dispatchEvent(new Event("mito-device"));
    } else if (name === "outside") window.dispatchEvent(new Event("mito-outside"));
    else if (name === "close") window.dispatchEvent(new Event("mito-close"));
    else if (name === "back") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    else if (name === "resume") {
      paused = false;
      poll();
    } else if (name === "pause") {
      // La pantalla apagada o la isla escondida: Android duerme la página; no se pregunta al Worker hasta que vuelva.
      paused = true;
      clearTimeout(timer);
    }
    else if (name === "configured") {
      // La app de Mito acaba de guardar con quién habla y su clave: a conectar.
      connect();
      configured = true;
      rejected = 0;
      lastId = null;
      poll();
    }
    else emit(name, data);
  };

  // Lo que hace ahora (la app de delante, la batería, una llamada), en cuanto la isla escucha.
  window.addEventListener("load", () => {
    try {
      emit("activity", JSON.parse(N.activity()));
    } catch {}
  });

  // ── Preguntar al Worker: cada 20 s (6 s abierta), como en el escritorio ──
  const POLL_MS = 20_000;
  const POLL_OPEN_MS = 6_000;
  const REJECTS_BEFORE_SETUP = 3;
  const POLL_RETRY_MS = 5_000;
  const POLL_SETUP_MS = 60_000;
  let timer = 0;
  let lastId = null;
  let open = false;
  let rejected = 0;
  let configured = N.hasConfig();
  let paused = false;

  async function poll() {
    clearTimeout(timer);
    if (!configured || paused) return;
    try {
      const q = lastId === null ? "" : `?desde=${lastId}`;
      const state = await call(`/escritorio/estado${q}`);
      if (state.messages.length) lastId = state.messages[state.messages.length - 1].id;
      emit("state", { ...state, first: q === "" });
      rejected = 0;
    } catch (err) {
      if (err.setup) rejected++;
      const setup = err.setup && rejected >= REJECTS_BEFORE_SETUP;
      // En el móvil la clave nunca se pide en la isla: se cuenta el problema y se pone en la app de Mito.
      emit("problem", { message: setup ? `${err.message.replace(/\.$/, "")}. Póngala en la app Mito` : err.message, setup: false });
      if (!paused) timer = setTimeout(poll, setup ? POLL_SETUP_MS : POLL_RETRY_MS);
      return;
    }
    if (!paused) timer = setTimeout(poll, open ? POLL_OPEN_MS : POLL_MS);
  }

  const prefs = () => {
    try {
      return JSON.parse(N.prefs());
    } catch {
      return {};
    }
  };
  const sendPrefs = () => {
    const p = prefs();
    emit("prefs", { sound: p.sound !== false, voice: p.voice === true, look: p.look === "nothing" ? "nothing" : "mito" });
  };

  // ── Abrir apps del móvil por su nombre (lo mismo que bestApp de escritorio/lib/pc.js) ──
  const norm = (s) =>
    String(s)
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  function bestApp(apps, query) {
    const q = norm(query);
    if (!q) return { app: null, others: [] };
    const words = q.split(" ");
    const scored = [];
    for (const a of apps) {
      const n = norm(a.name);
      if (!n) continue;
      const whole = ` ${n} `.includes(` ${q} `);
      let score = 0;
      if (n === q) score = 6;
      else if (whole && n.startsWith(q)) score = 5;
      else if (whole) score = 4;
      else if (n.startsWith(q)) score = 3;
      else if (n.includes(q)) score = 2;
      else if (words.every((w) => n.split(" ").some((x) => x.startsWith(w)))) score = 1;
      if (score) scored.push({ a, score, len: n.length });
    }
    scored.sort((x, y) => y.score - x.score || x.len - y.len);
    return { app: scored[0]?.a ?? null, others: scored.slice(1, 4).map((s) => s.a.name) };
  }

  const PC_ONLY = { error: "Eso solo lo puedo hacer en el ordenador." };
  /** Abierta, la isla ocupa la pantalla: al abrir otra app (un enlace, un fichero), se recoge para dejarla ver. */
  const stepAway = () => open && emit("toggle", null);
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const TODAY_ACTIONS = new Set(["task.done", "task.focus", "task.later", "slot.book", "journal.save"]);

  window.anselmo = {
    shape: (s) => N.shape(Number(s.w) || 0, Number(s.h) || 0, Boolean(s.open), Number(s.top) || 0, Number(s.x) || 0),
    refresh: () => poll(),
    /** Los muelles de la isla en marcha o parados: Android le da toda la frecuencia de la pantalla o 60 Hz. */
    motion: (moving) => N.motion?.(Boolean(moving)),
    setOpen: (isOpen) => {
      const was = open;
      open = Boolean(isOpen);
      N.setOpen(open);
      if (open && !was) poll();
    },
    async talk(msg) {
      const text = typeof msg?.text === "string" ? msg.text.slice(0, 2000) : "";
      const files = (msg?.files ?? []).filter((f) => f?.data instanceof ArrayBuffer && f.data.byteLength > 0);
      const audio = msg?.audio?.data instanceof ArrayBuffer && msg.audio.data.byteLength ? msg.audio : null;
      if (!text.trim() && !files.length && !audio) return { error: "Sin texto" };
      if (files.length > 5) return { error: "Como mucho 5 ficheros de una vez." };
      if (files.some((f) => f.data.byteLength > 20 * 1024 * 1024)) return { error: "Algún fichero pesa más de 20 MB." };
      if (audio && audio.data.byteLength > 10 * 1024 * 1024) return { error: "El audio es demasiado largo." };
      try {
        let init;
        if (files.length || audio) {
          const form = new FormData();
          form.append("texto", text);
          if (msg.voice) form.append("voz", "1");
          for (const f of files) {
            const name = String(f.name || "fichero").replace(/[\\/:*?"<>|\r\n]/g, "_").slice(0, 120);
            form.append("archivo", new Blob([f.data], { type: String(f.type || "application/octet-stream") }), name);
            if (f.screenshot) form.append("captura", name);
          }
          if (audio) form.append("audio", new Blob([audio.data], { type: String(audio.type || "audio/webm") }), "voz.webm");
          const packed = new Response(form);
          init = { method: "POST", body: await packed.arrayBuffer(), contentType: packed.headers.get("Content-Type"), timeout: 180_000 };
        } else init = { method: "POST", body: JSON.stringify({ texto: text, voz: Boolean(msg.voice) }), timeout: 120_000 };
        const r = await call("/escritorio/hablar", init);
        return { text: r.text, buttons: r.buttons ?? [], heard: r.heard ?? null, audio: r.audio ?? null, audioType: r.audioType ?? null, actions: Array.isArray(r.actions) ? r.actions.slice(0, 3) : [] };
      } catch (err) {
        return { error: err.message, setup: Boolean(err.setup) };
      } finally {
        poll();
      }
    },
    screenshot: async () => PC_ONLY,
    async act(a) {
      if (a?.kind === "esconder") N.hide();
      else if (a?.kind === "voz") {
        N.setPref("voice", a.activar === true);
        sendPrefs();
      } else return { error: "No sé hacer eso" };
      return { ok: true };
    },
    slots: (min) => (Number.isInteger(min) && min >= 5 && min <= 480 ? ask(`/escritorio/huecos?minutos=${min}`) : Promise.resolve({ error: "Minutos incorrectos" })),
    postpone: (p) =>
      ask("/escritorio/posponer", {
        method: "POST",
        body: JSON.stringify({ titulo: String(p.titulo).slice(0, 200), inicio: String(p.inicio), minutos: Number(p.minutos), calendario: p.calendario ? String(p.calendario) : null }),
      }),
    openLink: async (url) => {
      if (typeof url === "string" && /^https?:\/\//i.test(url)) {
        N.openLink(url);
        stepAway();
      }
    },
    copy: async (text) => {
      if (typeof text === "string") N.copy(text.slice(0, 20_000));
    },
    /** En el móvil: abrir una app por su nombre o una página. Lo demás es del PC. */
    async pc(a) {
      if (a?.kind === "programa") {
        let apps = [];
        try {
          apps = JSON.parse(N.apps());
        } catch {}
        const { app, others } = bestApp(apps, String(a.nombre ?? ""));
        if (!app) return { error: `No encuentro «${a.nombre}» entre sus apps.${others.length ? ` ¿${others.join(", ")}?` : ""}` };
        if (!N.launch(app.id)) return { error: `No he podido abrir ${app.name}.` };
        stepAway();
        return { ok: true, name: app.name };
      }
      if (a?.kind === "web") {
        let u = String(a.url ?? "").trim();
        if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
        try {
          new URL(u);
        } catch {
          return { error: "Esa dirección no vale." };
        }
        N.openLink(u);
        stepAway();
        return { ok: true };
      }
      if (a?.kind === "orden") return { error: "Las órdenes solo las ejecuto en el ordenador." };
      return PC_ONLY;
    },
    recStart: async () => ({ error: "Grabar la pantalla solo lo hago en el ordenador." }),
    recChunk: async () => PC_ONLY,
    recStop: async () => PC_ONLY,
    recShow: async () => PC_ONLY,
    remind: (id, accion) =>
      Number.isInteger(id) && (accion === "hecho" || accion === "posponer")
        ? ask("/escritorio/recordatorio", { method: "POST", body: JSON.stringify({ id, accion, minutos: 10 }) })
        : Promise.resolve({ error: "Eso no vale." }),
    today: () => ask("/escritorio/hoy"),
    async todayAction(body) {
      if (!body || !TODAY_ACTIONS.has(body.type)) return { ok: false, error: "Eso no vale." };
      const pick = { type: body.type, id: typeof body.id === "string" ? body.id : undefined, from: typeof body.from === "string" ? body.from : undefined, minutes: Number.isInteger(body.minutes) ? body.minutes : undefined, text: typeof body.text === "string" ? body.text.slice(0, 4000) : undefined };
      const r = await ask("/escritorio/hoy", { method: "POST", body: JSON.stringify(pick) });
      return r.error ? { ok: false, error: r.error } : r;
    },
    search: (q) => (typeof q === "string" && q.trim().length >= 2 ? ask(`/escritorio/buscar?q=${encodeURIComponent(q.trim().slice(0, 100))}`) : Promise.resolve({ error: "Escriba al menos dos letras." })),
    file: (message, index, size) => {
      if (!Number.isInteger(message) || message <= 0 || !Number.isInteger(index) || index < 0 || index >= 10) return Promise.resolve({ error: "Eso no vale." });
      return ask(`/escritorio/archivo?m=${message}&i=${index}${size === "mini" ? "&tam=mini" : ""}`, { raw: true, timeout: 60_000 });
    },
    /** Lo baja Android y lo abre con la app que toque. */
    async openFile(message, index, name) {
      const r = await native((id) => N.openFile(id, Number(message), Number(index), String(name ?? "fichero")));
      if (r.ok) stepAway();
      return r;
    },
    older: (before) => (Number.isInteger(before) && before > 0 ? ask(`/escritorio/mensajes?antes=${before}`) : Promise.resolve({ error: "Sin mensaje" })),
    day: (date) => (DATE.test(String(date)) ? ask(`/escritorio/dia?fecha=${date}`) : Promise.resolve({ error: "Fecha incorrecta" })),
    calendar: (from, days) =>
      DATE.test(String(from)) && Number.isInteger(days) && days >= 1 && days <= 14 ? ask(`/escritorio/calendario?desde=${from}&dias=${days}`) : Promise.resolve({ error: "Fechas incorrectas" }),
    /** En el móvil se configura en la app de Mito (MainActivity), no en la isla. */
    setup: async () => ({ error: "Póngalo en la app Mito." }),
    settings: async () => ({ sound: prefs().sound !== false, url: N.configUrl(), connector: N.connector?.() ?? "anselmo" }),
    onState: on("state"),
    onProblem: on("problem"),
    onToggle: on("toggle"),
    onSetup: on("setup"),
    onPrefs: on("prefs"),
    onScreenshot: on("screenshot"),
    onCall: on("call"),
    onMeetingDone: on("meeting-done"),
    onPtt: on("ptt"),
    onWake: on("wake"),
    onMedia: on("media"),
    onMediaArt: on("media-art"),
    /** Lo que hace en el móvil (IslandService): {fg, call, battery}. */
    onActivity: on("activity"),
    media: (cmd) => native((id) => N.media(id, String(cmd))),
    /** Una notificación de otra app, para salir de la isla: {key, app, title, text, icon, canOpen}; y cuando se va. */
    onNotification: on("notification"),
    onNotificationGone: on("notification-gone"),
    /** Abrirla («open») o quitarla («dismiss»). */
    notification: (action, key) => native((id) => N.notification(id, String(action), String(key))),
    /** Las actividades en directo (Live.kt): la ruta, el temporizador, el pedido, la carga; abrir una. */
    onLive: on("live"),
    /** Lo copiado en el PC, ya en el portapapeles del móvil (Link.kt): {from, text}. */
    onClip: on("clip"),
    /** El enlace con el PC se acaba de conectar o de cortar (Link.kt): {connected, name}. */
    onLinked: on("linked"),
    live: (action, key) => native((id) => N.live(id, String(action), String(key))),
  };

  // Al cargar la isla: las preferencias, y o pregunta ya al Worker o pide la dirección y la clave.
  window.addEventListener("load", () => {
    // Lo que en el escritorio dice «este PC».
    const hint = document.querySelector(".setup-text");
    if (hint) hint.textContent = hint.textContent.replace("en este PC", "en este móvil");
    sendPrefs();
    if (configured) poll();
    else emit("problem", { message: "falta decirle con quién habla (Anselmo o Claude); póngalo en la app Mito", setup: false });
    N.ready();
    watchMito();
  });

  // Cómo está Mito (su cara y lo que hace, lo que island.js le pone a #mito), para el widget de la pantalla de
  // inicio (MitoWidget.kt). Solo lo que dura: las reacciones de un momento (un aviso, un toque) no; y sin prisa, para
  // no repintar el widget a cada cambio pequeño.
  function watchMito() {
    const mito = document.getElementById("mito");
    if (!mito || !N.mitoState) return;
    let sent = "";
    let timer = 0;
    const send = () => {
      const face = mito.dataset.face || "idle";
      const act = mito.dataset.act || "";
      const key = `${face}|${act}`;
      if (key === sent) return;
      sent = key;
      N.mitoState(face, act);
    };
    new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(send, 900);
    }).observe(mito, { attributes: true, attributeFilter: ["data-face", "data-act"] });
    send();
  }
})();
