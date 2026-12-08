// Lo que convierte los datos de Anselmo en texto para la isla. Sin DOM, para poder probarlo con node --test.

(function (root) {
  const TZ = "Europe/Madrid";
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const timeFmt = new Intl.DateTimeFormat("es-ES", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  const shortDayFmt = new Intl.DateTimeFormat("es-ES", { timeZone: TZ, weekday: "short", day: "numeric" });
  // Las fechas sueltas (AAAA-MM-DD) se leen a mediodía en UTC: así son el mismo día en Madrid.
  const longDateFmt = new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
  const weekdayFmt = new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", weekday: "short" });
  const cap = (t) => t.replace(/^./, (c) => c.toUpperCase());

  /** Lo que escribe la IA lleva HTML de Telegram y algo de Markdown: aquí va como texto llano. */
  function plain(text) {
    return String(text ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/__(.+?)__/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/^#+\s*/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  /** «17:30», «mañana 9:00» o «sáb. 14 10:00», según cuándo sea respecto a ahora (hora de Madrid). */
  function when(iso, now) {
    const d = new Date(iso);
    const day = dayFmt.format(d);
    const time = timeFmt.format(d);
    if (day === dayFmt.format(now)) return time;
    if (day === dayFmt.format(new Date(now.getTime() + 86_400_000))) return `mañana ${time}`;
    return `${shortDayFmt.format(d)} ${time}`;
  }

  /** «en 25 min», «en 2 h», «ahora»: para la barra. */
  function inText(iso, now) {
    const min = Math.round((Date.parse(iso) - now.getTime()) / 60_000);
    if (min <= 1) return "ahora";
    if (min < 60) return `en ${min} min`;
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m && h < 3 ? `en ${h} h ${m} min` : `en ${h} h`;
  }

  /** pos, neg, warn o "" según el ánimo (de -100 a 100). */
  function moodTone(mood) {
    if (!mood) return "";
    if (mood.humor >= 25) return "pos";
    if (mood.humor <= -40) return "neg";
    if (mood.humor <= -15) return "warn";
    return "";
  }

  /** La cara de Mito despierto según el ánimo de Anselmo. */
  function face(mood) {
    const t = moodTone(mood);
    return t === "pos" ? "happy" : t ? "worried" : "idle";
  }

  /**
   * Cómo reacciona Mito a lo que hace Anselmo, por orden: en una llamada se pone los cascos; si algo empieza ya y no
   * está en la llamada, se pone nervioso; jugando, el mando; con un vídeo, palomitas; con música, baila; programando o trabajando, las gafas; chateando, un bocadillo; en el mapa, la
   * chincheta; con la cámara, posa; con poca batería, suda; cargando, el rayo. Si se ha ido (10 min sin tocar el PC y
   * sin nada sonando), se echa a dormir. `fg` es lo que tiene delante (lib/activity.js en el PC; la categoría de la
   * app en el móvil).
   */
  function reaction({ media = null, call = false, fg = null, battery = null, away = false, rush = false } = {}) {
    if (call) return "call";
    // Algo del calendario empieza ya (o acaba de empezar) y no está en la llamada: nervioso, suda y mira el reloj.
    if (rush) return "rush";
    if (fg === "game") return "game";
    if (fg === "video") return "video";
    if (media?.playing) return "music";
    if (fg === "code" || fg === "work" || fg === "chat" || fg === "maps" || fg === "photo") return fg;
    if (battery && !battery.charging && battery.level <= 15) return "tired";
    if (battery?.charging) return "charge";
    if (away) return "away";
    return null;
  }

  /** La cara que va con cada reacción (si no hay otra que mande más: un problema, pensando, hablando). */
  const REACTION_FACE = { call: "idle", game: "focus", video: "watch", music: "happy", code: "idle", work: "idle", chat: "happy", maps: "idle", photo: "wink", tired: "worried", charge: "happy", away: "sleep", rush: "worried" };

  /** ¿Es de noche (de 0 a 7)? Dormido, con su gorro. */
  function night(now) {
    const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).format(now)) % 24;
    return h < 7;
  }

  /** ¿Es tarde (de 22:30 a 0:00)? Con sueño: los ojos a medio cerrar y bosteza más. */
  function drowsy(now) {
    const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(now).split(":").map(Number);
    return (h % 24) * 60 + m >= 22 * 60 + 30;
  }

  /** Lo que aún no ha pasado de «lo próximo» (con un minuto de gracia). */
  const ahead = (state, now) => (state?.next ?? []).filter((n) => Date.parse(n.at) > now.getTime() - 60_000);

  /** ¿Duerme? Sí, salvo que algo empiece en los próximos 15 minutos. */
  function sleepy(state, now) {
    return !ahead(state, now).some((n) => Date.parse(n.at) - now.getTime() <= 15 * 60_000);
  }

  /** La reunión en curso, si aún no ha terminado. */
  const live = (state, now) => (state?.current && Date.parse(state.current.end) > now.getTime() ? state.current : null);

  /** Cuánto antes de una reunión se estira sola, y cuánto después de empezar avisa de que ya empieza. */
  const MEETING_SOON_MS = 5 * 60_000;
  const MEETING_START_MS = 2 * 60_000;

  /**
   * Una reunión a la que avisar estirándose sola: «soon» si empieza en 5 minutos o menos, «now» en sus 2 primeros
   * minutos. La clave es para avisar una vez de cada cosa.
   */
  function meetingAlert(state, now) {
    const t = now.getTime();
    const cur = live(state, now);
    if (cur && t - Date.parse(cur.start) < MEETING_START_MS) return { stage: "now", key: `${cur.start}|${cur.text}|now`, title: cur.text };
    const n = ahead(state, now).find((x) => x.kind === "event" && Date.parse(x.at) > t);
    if (n && Date.parse(n.at) - t <= MEETING_SOON_MS) return { stage: "soon", key: `${n.at}|${n.text}|soon`, title: n.text };
    return null;
  }

  /** Lo que se puede hacer desde la isla estirada, sin abrirla. */
  function actionsFor(n, now) {
    if (n.kind === "reminder" && typeof n.id === "number")
      return [
        { kind: "done", label: "Hecho", value: n.id },
        { kind: "later", label: "10 min más", value: n.id },
      ];
    // Unirse a la videollamada, desde un cuarto de hora antes.
    if (n.kind === "event" && n.link && Date.parse(n.at) - now.getTime() <= 15 * 60_000) return [{ kind: "link", label: "Unirse", value: n.link }];
    return [];
  }

  /** «25 min», «ahora», «2 h»: lo que va a la derecha, en grande, como en una actividad en directo. */
  const soon = (iso, now) => inText(iso, now).replace(/^en /, "");

  /**
   * La isla compacta (dormida, como la de un iPhone con una actividad en marcha): Mito a la izquierda y, a la
   * derecha, cuánto falta para lo próximo si empieza en menos de una hora. null si no hay nada tan cerca.
   */
  /** «4:32», «1:02:03»: un tiempo contado al segundo (cuenta atrás o lo que lleva). */
  function clock(ms) {
    const t = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const sec = String(t % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  }

  /** Por debajo de esto, la cuenta atrás va al segundo. */
  const SECONDS_MS = 10 * 60_000;

  /** Lo que falta para algo: al segundo si es en menos de 10 minutos; si no, «25 min», «2 h». */
  const countdown = (iso, now) => {
    const ms = Date.parse(iso) - now.getTime();
    return ms > 0 && ms <= SECONDS_MS ? clock(ms) : soon(iso, now);
  };

  /** Por dónde va una reunión (0 a 1), si se ha pasado y, para la lista, lo que queda en pocas palabras. */
  function progress(m, now) {
    const a = Date.parse(m.start);
    const b = Date.parse(m.end);
    const t = now.getTime();
    const over = t > b;
    return {
      from: timeFmt.format(new Date(a)),
      to: timeFmt.format(new Date(b)),
      pct: b > a ? Math.min(1, Math.max(0, (t - a) / (b - a))) : 1,
      over,
      left: over ? `${Math.max(1, Math.round((t - b) / 60_000))} min de más` : b - t <= 60_000 ? "termina ya" : `quedan ${soon(m.end, now)}`,
    };
  }

  /** Lo que queda de una reunión (al segundo en los últimos 10 minutos), o lo que se ha pasado. */
  function remaining(m, now) {
    const ms = Date.parse(m.end) - now.getTime();
    if (ms > 0) return { text: countdown(m.end, now), label: "quedan", over: false };
    return { text: `+${Math.max(1, Math.round(-ms / 60_000))} min`, label: "de más", over: true };
  }

  /**
   * La reunión de una llamada: la que tenía al entrar (aunque se pase de hora) o la que va ahora, si es la misma. Hasta
   * que empieza no cuenta (si entró antes, lo que lleva la llamada, no lo que le queda a una reunión que no ha empezado).
   */
  const callMeeting = (call, meeting, now) => {
    const m = call.end ? { start: call.start ?? call.since, end: call.end, text: call.title } : meeting && (!call.title || call.title === meeting.text) ? meeting : null;
    return m && Date.parse(m.start) <= now.getTime() ? m : null;
  };

  /**
   * Compacta: en una llamada, lo que lleva (al segundo, en verde); en una reunión, lo que queda; si no, cuánto falta
   * para lo próximo (si es en menos de una hora; en los últimos 10 minutos, al segundo).
   */
  /**
   * Lo corto de una actividad en directo (lo que va al lado de Mito): un temporizador, lo que le queda (`end`); un
   * cronómetro, lo que lleva (`base`); lo demás, su `trail` («200 m», «82 %», «7–5»).
   */
  function liveText(l, now) {
    if (Number.isFinite(l?.end)) return clock(l.end - now.getTime());
    if (Number.isFinite(l?.base)) return clock(now.getTime() - l.base);
    return String(l?.trail ?? "");
  }

  // ── La ruta del mapa: la flecha del giro y la distancia, sin el texto largo de la calle ──
  // De la notificación de Maps (Waze, OsmAnd…) se saca el giro por sus palabras («gira a la izquierda», «en la rotonda,
  // toma la segunda salida»), la distancia («300 m») y la salida de la autovía si la dice. Si no se reconoce el giro,
  // null: se queda como siempre.
  const NAV_TURNS = [
    ["uturn", /cambio de sentido|cambia de sentido|media vuelta|da la vuelta|\bu-?turn\b/],
    ["roundabout", /rotonda|glorieta|roundabout|traffic circle/],
    ["arrive", /tu destino|el destino|has llegado|llegar[aá]s|\barrive|destination/],
    ["sharp-left", /(bruscamente|cerrad[ao]|\bsharp)\b[^.]*(izquierda|\bleft)|(izquierda|\bleft\b)[^.]*\b(bruscamente|cerrad[ao])/],
    ["sharp-right", /(bruscamente|cerrad[ao]|\bsharp)\b[^.]*(derecha|\bright)|(derecha|\bright\b)[^.]*\b(bruscamente|cerrad[ao])/],
    ["slight-left", /(ligeramente|levemente|\bslight)\b[^.]*(izquierda|\bleft)|(izquierda|\bleft\b)[^.]*\bligeramente|mantente a la izquierda|mant[eé]n la izquierda|carril izquierdo|\bkeep left|\bbear left/],
    ["slight-right", /(ligeramente|levemente|\bslight)\b[^.]*(derecha|\bright)|(derecha|\bright\b)[^.]*\bligeramente|mantente a la derecha|mant[eé]n la derecha|carril derecho|\bkeep right|\bbear right/],
    ["left", /izquierda|\bleft\b/],
    ["right", /derecha|\bright\b/],
    // Una salida de autovía sin más (en España casi siempre a la derecha).
    ["slight-right", /toma la salida|\btake (?:the )?exit/],
    ["straight", /contin[uú]a|sigue recto|todo recto|\brecto\b|sigue por|dir[ií]gete|incorp[oó]rate|\bcontinue|\bstraight|\bhead\b|\bmerge/],
  ];
  const NAV_LABEL = {
    uturn: "Cambio de sentido",
    roundabout: "Rotonda",
    arrive: "Llegando al destino",
    "sharp-left": "Gira fuerte a la izquierda",
    "sharp-right": "Gira fuerte a la derecha",
    "slight-left": "Ligeramente a la izquierda",
    "slight-right": "Ligeramente a la derecha",
    left: "Gira a la izquierda",
    right: "Gira a la derecha",
    straight: "Sigue recto",
  };
  const ORDINAL = { primera: 1, segunda: 2, tercera: 3, cuarta: 4, quinta: 5, sexta: 6, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 };
  const DIST = /(\d+(?:[.,]\d+)?)\s?(km|m|mi|ft|yd)\b/i;
  const dist = (s) => {
    const m = DIST.exec(String(s ?? ""));
    return m ? `${m[1].replace(".", ",")} ${m[2].toLowerCase()}` : null;
  };

  /** {turn, dist, exit, label} de una actividad de ruta (kind «nav»), o null si no se sabe qué giro es. */
  function navInfo(act) {
    if (act?.kind !== "nav") return null;
    const all = [act.title, act.text, act.trail].filter(Boolean).join(" · ");
    const low = all.toLowerCase();
    const turn = NAV_TURNS.find(([, re]) => re.test(low))?.[0];
    if (!turn) return null;
    // La distancia: la corta que da la app (el trail) o la primera del texto.
    const d = dist(act.trail) ?? dist(all);
    let exit = null;
    const ord = /(\d)\s*\.?\s*[ªa]?\s+salida|\b(primera|segunda|tercera|cuarta|quinta|sexta)\s+salida|\b(\d)(?:st|nd|rd|th)\s+exit|\b(first|second|third|fourth|fifth|sixth)\s+exit/.exec(low);
    const road = /\b(?:salida|exit)\s+(\d+[a-z]?)\b/.exec(low);
    if (turn === "roundabout" && ord) exit = `${ord[1] ?? ord[3] ?? ORDINAL[ord[2] ?? ord[4]]}.ª salida`;
    else if (road) exit = `Salida ${road[1].toUpperCase()}`;
    const label = turn === "roundabout" && exit ? `Rotonda · ${exit}` : exit ?? NAV_LABEL[turn];
    return { turn, dist: d, exit, label };
  }

  /** La flecha del giro, como un SVG blanco (la isla lo pinta grande en la estirada y pequeño en la compacta). */
  function turnSvg(turn) {
    const head = (pts) => `<path d="M${pts}" />`;
    const shapes = {
      straight: `<path d="M32 56V12" />${head("19 25 32 12 45 25")}`,
      right: `<path d="M22 56V36c0-8 5-13 13-13h15" />${head("39 11 51 23 39 35")}`,
      "slight-right": `<path d="M24 56V38l20-20" />${head("30 17 45 17 45 32")}`,
      "sharp-right": `<path d="M22 12v26l22 16" />${head("31 54 45 55 47 41")}`,
      uturn: `<path d="M42 56V26c0-8-5-13-12-13s-12 5-12 13v20" />${head("8 36 18 47 28 36")}`,
      roundabout: `<circle cx="32" cy="27" r="11" /><path d="M32 56V38" /><path d="M40 19l9-9" />${head("38 9 50 9 50 21")}`,
      arrive: `<path d="M32 56s-15-15-15-27a15 15 0 0 1 30 0c0 12-15 27-15 27z" /><circle cx="32" cy="29" r="4.5" />`,
    };
    const mirror = { left: "right", "slight-left": "slight-right", "sharp-left": "sharp-right" };
    const body = mirror[turn] ? `<g transform="matrix(-1 0 0 1 64 0)">${shapes[mirror[turn]]}</g>` : (shapes[turn] ?? shapes.straight);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  }

  /**
   * La cuenta de la compacta, en lo mínimo (la bolita de al lado de la isla, con música sonando): a partir de una hora,
   * en horas redondas con un «+» si pasa del cuarto: 1 h 10 min → «1h», 1 h 17 min → «1h+», 1 h 50 min → «2h». Por
   * debajo, los minutos en corto («59m»); lo demás, tal cual («4:32», «ahora»).
   */
  function shortTime(text) {
    const s = String(text ?? "").trim();
    const min = /^(\d+) min$/.exec(s);
    if (min) return `${min[1]}m`;
    const m = /^(\d+) h(?: (\d+) min)?$/.exec(s);
    if (!m) return text;
    const h = Number(m[1]);
    const rest = Number(m[2] ?? 0);
    if (rest < 15) return `${h}h`;
    if (rest < 45) return `${h}h+`;
    return `${h + 1}h`;
  }

  function compactTrail(state, now, call = null, act = null) {
    if (call) {
      // Una sola cifra, la misma que al estirarse: con reunión, lo que queda; sin ella, lo que lleva.
      const m = callMeeting(call, live(state, now), now);
      if (!m) return { text: clock(now.getTime() - Date.parse(call.since)), kind: "call" };
      const r = remaining(m, now);
      return { text: r.text, kind: r.over ? "over" : "call" };
    }
    if (live(state, now)) return { text: soon(state.current.end, now), kind: "live" };
    // Una actividad en directo (el temporizador, la ruta, el pedido, el juego) va antes que la cuenta de lo próximo.
    if (act) return { text: navInfo(act)?.dist ?? liveText(act, now), kind: "act", ticks: Number.isFinite(act.end) || Number.isFinite(act.base) };
    const first = ahead(state, now)[0];
    if (!first || Date.parse(first.at) - now.getTime() > 60 * 60_000) return null;
    return { text: countdown(first.at, now), kind: first.kind };
  }

  /**
   * Lo que cuenta la isla al estirarse (un aviso o el ratón encima): un antetítulo, lo importante, un par
   * de cosas más y su ánimo. Con aviso, el aviso; si no, lo próximo; si no hay nada, la hora.
   */
  /** Cuándo preguntarle si lo terminó: dos minutos antes de que acabe. */
  const END_ASK_MS = 2 * 60_000;

  /**
   * Lo del calendario que está a punto de acabar y por lo que hay que preguntarle (una vez cada cosa: `asked` guarda las
   * claves). Con lo que hace falta para posponerlo: cuánto dura (de 15 minutos a 4 horas) y su calendario.
   */
  function endingEvent(state, now, asked = new Set()) {
    const c = state?.current;
    if (!c) return null;
    const left = Date.parse(c.end) - now.getTime();
    const key = `${c.text}|${c.start}`;
    if (left > END_ASK_MS || left <= 0 || asked.has(key)) return null;
    const minutes = Math.round((Date.parse(c.end) - Date.parse(c.start)) / 60_000);
    return { key, text: c.text, start: c.start, end: c.end, calendarId: c.calendarId ?? null, minutes: Math.max(15, Math.min(240, minutes)) };
  }

  /** «Hoy 17:30», «Mañana 09:00», «Jue 12 · 09:00»: un hueco para elegir. */
  function slotLabel(iso, now) {
    const d = new Date(iso);
    const day = dayFmt.format(d);
    const t = timeFmt.format(d);
    if (day === dayFmt.format(now)) return `Hoy ${t}`;
    if (day === dayFmt.format(new Date(now.getTime() + 86_400_000))) return `Mañana ${t}`;
    return `${cap(shortDayFmt.format(d).replace(".", ""))} · ${t}`;
  }

  /** Por dónde va lo que suena (segundos): si está sonando, con lo que avanzó desde que lo dijo el sistema. */
  function mediaPosition(m, nowMs) {
    const p = m.playing ? m.position + Math.max(0, nowMs - m.updated) / 1000 : m.position;
    return m.duration > 0 ? Math.min(m.duration, Math.max(0, p)) : Math.max(0, p);
  }

  /**
   * Qué enseña la isla cuando suena algo aquí y/o en el otro aparato (lo del otro llega por el enlace): lo de aquí,
   * salvo que esté en pausa (o no haya nada) y en el otro esté sonando. Si suena en los dos, cada isla, lo suyo.
   * Devuelve el mismo objeto que recibe (o null).
   */
  function pickMedia(here, there) {
    if (!there) return here ?? null;
    if (!here) return there;
    return here.playing || !there.playing ? here : there;
  }

  /** Lo que suena, para la isla estirada: carátula, título, artista, por dónde va y los controles. */
  function mediaContent(m, now) {
    const pos = mediaPosition(m, now.getTime());
    return {
      kind: "media",
      title: plain(m.title),
      // Si suena en el otro aparato, se dice dónde («Ed Sheeran · en el móvil»).
      artist: plain([m.artist || m.appName || "", m.from ? `en el ${m.from}` : ""].filter(Boolean).join(" · ")),
      playing: m.playing,
      elapsed: clock(pos * 1000),
      left: m.duration > 0 ? `-${clock((m.duration - pos) * 1000)}` : "",
      pct: m.duration > 0 ? pos / m.duration : 0,
      canPrev: m.canPrev !== false,
      canNext: m.canNext !== false,
    };
  }

  /** Un código de verificación en un texto («Tu código es 482913», «G-123456»): de 4 a 8 cifras. */
  function codeIn(text) {
    const t = String(text ?? "");
    if (!/c[oó]digo|code|verific|contraseña|clave|pin\b|otp/i.test(t)) return null;
    const m = t.match(/(?:^|[^\d])(?:[A-Z]-)?(\d{4,8})(?!\d)/);
    return m ? m[1] : null;
  }

  function peekContent(state, now, aviso, extra = {}) {
    const next = ahead(state, now);
    const { call = null, ended = null, ending = null, media = null, rec = null, saved = null, notif = null, act = null, clip = null, pair = null, linked = null } = extra;
    const mood = state?.mood ? { tone: state.mood.label, rest: state.mood.reason ? ` · ${plain(state.mood.reason)}` : "" } : null;
    if (aviso) {
      const later = next[0];
      return {
        kicker: `${aviso.source === "tick" ? "Le escribe Anselmo" : "Anselmo"} · ${when(aviso.at, now)}`,
        title: plain(aviso.text),
        trail: null,
        long: true,
        list: [],
        // Sus botones de respuesta rápida: se contesta pulsándolos, sin abrir la isla.
        actions: (aviso.buttons ?? []).map((label) => ({ kind: "reply", label, value: label })),
        progress: null,
        meta: later ? { tone: "", rest: `Luego: ${plain(later.text)} · ${when(later.at, now)}` } : mood,
      };
    }
    // Enlazando el móvil: esperándolo, o el código (el mismo que enseña el móvil) con «Enlazar» y «No».
    if (pair) {
      const base = { kind: "pair", long: false, list: [], meta: null, progress: null };
      if (pair.stage === "code") {
        return {
          ...base,
          kicker: `Enlazar con ${plain(pair.name)}`,
          title: "¿Sale este código en el móvil?",
          trail: { text: `${pair.code.slice(0, 3)} ${pair.code.slice(3)}`, kind: "act", label: "" },
          actions: [
            { kind: "pair-yes", label: "Enlazar", value: true },
            { kind: "pair-no", label: "No", value: false },
          ],
        };
      }
      if (pair.stage === "done") return { ...base, kicker: "Enlazado", title: `Ya está: ${plain(pair.name)}`, trail: null, actions: [] };
      return {
        ...base,
        kicker: "Enlazar con el móvil",
        title: "En el móvil, abra Mito y toque «Enlazar con el PC»",
        long: true,
        trail: null,
        actions: [{ kind: "pair-no", label: "Cancelar", value: false }],
      };
    }
    // Una notificación de otra app (WhatsApp, el correo…): de qué app y quién arriba, lo que dice en grande. Tocarla
    // la abre; «Descartar» la quita también de la barra (o del centro de notificaciones).
    if (notif) {
      const who = plain(notif.title ?? "");
      // Sus botones (los de la notificación del móvil: «Responder», «Marcar como leído», en una llamada «Rechazar»…):
      // los que llevan respuesta abren una caja para escribirla; los demás se pulsan en el móvil.
      // En una llamada, colgar en rojo y contestar en verde; lo demás, discreto (el primero, el principal).
      const tone = (label) => (!notif.call ? null : /rechaz|colgar|cuelga|declin|hang|end/i.test(label) ? "stop" : /contest|respond|acept|answer|accept/i.test(label) ? "join" : null);
      const buttons = (Array.isArray(notif.buttons) ? notif.buttons : []).slice(0, 3).map((b) => ({ kind: b.reply ? "notif-reply" : "notif-x", label: plain(b.label), value: b.action, style: tone(b.label) }));
      // Quién, en grande; debajo lo que dice (como en el móvil). Si solo hay una de las dos cosas, esa es el título.
      const head = notif.text && who && who !== plain(notif.text) ? who : null;
      return {
        kind: "notif",
        kicker: notif.call
          ? [notif.app, "en el móvil"].filter(Boolean).join(" · ")
          : [notif.app, head ? "" : who, notif.phone && !notif.key?.startsWith("f:") ? "en el móvil" : ""].filter(Boolean).join(" · "),
        head,
        title: plain(notif.text || who || notif.app),
        trail: null,
        long: Boolean(notif.text),
        list: [],
        // En una fila: el primero destacado, los demás discretos y, al final, una × para quitarla.
        actions: [
          // Un código (de verificación, de un envío) se copia sin abrir nada.
          ...(codeIn(notif.text) ? [{ kind: "copy", label: "Copiar código", value: codeIn(notif.text) }] : []),
          ...(notif.canOpen ? [{ kind: "notif-open", label: "Abrir", value: null }] : []),
          ...buttons,
        ]
          .map((a, i) => ({ ...a, style: a.style ?? (i === 0 ? "primary" : "ghost") }))
          .concat(
            // Una llamada no se descarta: se deja de ver aquí (sigue sonando en el móvil).
            notif.call ? { kind: "notif-hide", label: "Ocultar", value: null, style: "x" } : { kind: "notif-dismiss", label: "Descartar", value: null, style: "x" },
          ),
        progress: null,
        meta: null,
      };
    }
    // El enlace PC-móvil se acaba de conectar o de cortar: un momento, con la animación (island.css, .link-anim).
    if (linked) {
      return {
        kind: "linked",
        kicker: linked.connected ? "Enlazado" : "Sin enlace",
        title: linked.connected ? `Conectado con ${plain(linked.name)}` : `Se ha cortado con ${plain(linked.name)}`,
        trail: null,
        long: false,
        list: [],
        actions: [],
        progress: null,
        meta: null,
      };
    }
    // Lo que se acaba de copiar en el otro aparato (el PC o el móvil): ya está en el portapapeles de este.
    if (clip) {
      return {
        kind: "clip",
        // También dice cómo han ido los archivos entre los dos (que no son lo copiado).
        kicker: clip.kind === "file-sent" ? (clip.from === "PC" ? "Al móvil" : "Al PC") : clip.kind === "file-fail" ? "No se ha podido" : `Copiado en el ${clip.from}`,
        title: plain(clip.text.length > 140 ? `${clip.text.slice(0, 140)}…` : clip.text),
        trail: null,
        long: true,
        list: [],
        actions: [],
        progress: null,
        meta: null,
      };
    }
    const meeting = live(state, now);
    // Termina algo del calendario: ¿lo ha terminado o lo pospone? Si lo pospone, los huecos libres para elegir.
    if (ending) {
      const base = { title: plain(ending.text), long: false, list: [], meta: null, progress: null };
      if (ending.slots) {
        return {
          ...base,
          kicker: ending.slots.length ? "¿Cuándo lo retomamos?" : "No veo huecos libres esta semana",
          trail: null,
          actions: [...ending.slots.map((s) => ({ kind: "slot", label: slotLabel(s.start, now), value: s.start })), { kind: "end-cancel", label: ending.slots.length ? "Ahora no" : "Vale", value: null }],
        };
      }
      const left = Date.parse(ending.end) - now.getTime();
      return {
        ...base,
        kicker: "¿Lo ha terminado?",
        trail: left > 0 ? { text: countdown(ending.end, now), kind: "live", label: "quedan" } : null,
        actions: [
          { kind: "end-done", label: "Terminado", value: null },
          { kind: "end-later", label: "Posponer", value: null },
        ],
      };
    }
    // Acaba de guardar una grabación: cómo se llama y un botón para verla en su carpeta.
    if (saved) {
      return { kicker: "Grabación guardada", title: plain(saved.name), trail: null, long: false, list: [], meta: null, actions: [{ kind: "rec-show", label: "Ver", value: null }], progress: null };
    }
    // Acaba de salir de una llamada: cuánto duró.
    if (ended) {
      const min = Math.max(1, Math.round((Date.parse(ended.ended) - Date.parse(ended.since)) / 60_000));
      return {
        kicker: "Llamada terminada",
        title: plain(ended.title ?? "La llamada"),
        trail: { text: min < 60 ? `${min} min` : clock(min * 60_000).replace(/:\d\d$/, " h"), kind: "done", label: "duró" },
        long: false,
        list: [],
        meta: null,
        actions: [],
        progress: null,
      };
    }
    // En una llamada: lo que lleva, al segundo; con la reunión del calendario, cuánto le queda.
    if (call) {
      const m = callMeeting(call, meeting, now);
      const r = m ? remaining(m, now) : null;
      return {
        kicker: rec ? "En la llamada · grabando" : "En la llamada",
        title: plain(call.title ?? (call.apps?.length ? call.apps[0].replace(/\.exe$/i, "") : "Llamada")),
        trail: r ? { text: r.text, kind: r.over ? "over" : "call", label: r.label } : { text: clock(now.getTime() - Date.parse(call.since)), kind: "call", label: "" },
        long: false,
        list: [],
        meta: null,
        // Grabar la pantalla y el audio de la llamada (o pararlo).
        actions: [rec ? { kind: "rec-stop", label: "Parar", value: null } : { kind: "rec-start", label: "Grabar", value: null }],
        progress: m ? progress(m, now) : null,
      };
    }
    // Grabando sin llamada: lo que lleva y Parar.
    if (rec) {
      return {
        kicker: "Grabando la pantalla",
        title: "Pantalla y audio",
        trail: { text: clock(now.getTime() - rec.since), kind: "call", label: "" },
        long: false,
        list: [],
        meta: null,
        actions: [{ kind: "rec-stop", label: "Parar", value: null }],
        progress: null,
      };
    }
    if (meeting) {
      const r = remaining(meeting, now);
      return {
        kicker: `${now.getTime() - Date.parse(meeting.start) < MEETING_START_MS ? "Empieza ahora" : "Ahora"}${meeting.place ? ` · ${plain(meeting.place)}` : ""}`,
        title: plain(meeting.text),
        trail: { text: r.text, kind: "live", label: r.label },
        long: false,
        list: [],
        meta: null,
        actions: meeting.link ? [{ kind: "link", label: "Unirse", value: meeting.link }] : [],
        progress: progress(meeting, now),
      };
    }
    // Una actividad en directo: de qué es, lo que dice, su tiempo o su cifra y, si la tiene, la barra.
    // La ruta: la flecha (la pone la isla), lo que hay que hacer en pocas palabras y la distancia grande.
    const nav = navInfo(act);
    if (nav) {
      return {
        kind: "live",
        nav: nav.turn,
        kicker: act.app || "Ruta",
        title: nav.label,
        trail: nav.dist ? { text: nav.dist, kind: "act", label: "" } : null,
        long: false,
        list: [],
        meta: null,
        actions: act.canOpen ? [{ kind: "live-open", label: "Abrir", value: act.id }] : [],
        progress: null,
      };
    }
    if (act) {
      return {
        kind: "live",
        kicker: [act.app, act.title && act.text ? plain(act.title) : ""].filter(Boolean).join(" · "),
        title: plain(act.text || act.title || act.app || ""),
        trail: liveText(act, now) ? { text: liveText(act, now), kind: "act", label: act.label ?? "" } : null,
        long: false,
        list: [],
        meta: act.sub ? { tone: "", rest: plain(act.sub) } : null,
        actions: act.canOpen ? [{ kind: "live-open", label: "Abrir", value: act.id }] : [],
        progress: Number.isFinite(act.progress) ? { pct: Math.min(1, Math.max(0, act.progress)), over: false, from: "", to: "" } : null,
      };
    }
    // Lo que suena, salvo que algo empiece en menos de un cuarto de hora (eso va antes).
    if (media && !(next[0] && Date.parse(next[0].at) - now.getTime() <= 15 * 60_000)) {
      return { kicker: "", trail: null, long: false, list: [], meta: null, actions: [], progress: null, ...mediaContent(media, now) };
    }
    if (next.length) {
      const [first] = next;
      const at = timeFmt.format(new Date(first.at));
      const day = when(first.at, now);
      const prefix = day === at ? `A las ${at}` : cap(day);
      return {
        kicker: first.kind === "event" ? `${prefix}${first.place ? ` · ${plain(first.place)}` : ""}` : `Recordatorio · ${day === at ? `a las ${at}` : day}`,
        title: plain(first.text),
        trail: { text: countdown(first.at, now), kind: first.kind, label: "" },
        long: false,
        progress: null,
        // Solo lo próximo, con su botón debajo del título: lo de después y el ánimo, al abrir la isla y en su cara.
        list: [],
        meta: null,
        actions: actionsFor(first, now),
      };
    }
    return { kicker: timeFmt.format(now), title: "Nada pendiente por ahora", trail: null, long: false, list: [], meta: mood, actions: [], progress: null };
  }

  /** El texto partido en trozos y enlaces (http/https), para pintar los enlaces como enlaces sin usar HTML. */
  function splitLinks(text) {
    const out = [];
    const re = /\bhttps?:\/\/[^\s<>"'«»]+[^\s<>"'«».,;:!?)\]]/gi;
    let last = 0;
    for (const m of String(text).matchAll(re)) {
      if (m.index > last) out.push({ text: text.slice(last, m.index) });
      out.push({ text: m[0], href: m[0] });
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last) });
    return out;
  }

  // ── El día y el calendario ────────────────────────────────────────────────

  /** El día de hoy en Madrid, AAAA-MM-DD. */
  const today = (now) => dayFmt.format(now);

  function addDays(date, n) {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  /** «Hoy» con «lunes, 9 de noviembre» debajo; los demás días, la fecha entera. */
  function dayTitle(date, todayDate) {
    const long = longDateFmt.format(new Date(`${date}T12:00:00Z`));
    const near = { [todayDate]: "Hoy", [addDays(todayDate, 1)]: "Mañana", [addDays(todayDate, -1)]: "Ayer" }[date];
    return near ? { main: near, sub: long } : { main: cap(long), sub: "" };
  }

  const RUN_LABEL = { chat: "Le contestó", tick: "Por su cuenta", call: "En la llamada" };
  const KIND_LABEL = { message: "Usted", reminder: "Recordatorio", capture: "Guardó", learned: "Aprendió", journal: "Diario", call: "En llamada" };
  const PLACE_LABEL = { arrive: "Llegó a", leave: "Salió de" };

  /** La línea del día, lista para pintar: la hora, qué fue, lo que dijo y, si hizo algo, con qué. */
  function dayItems(day) {
    return (day?.items ?? []).map((i) => {
      const run = i.kind === "run";
      const label = run ? (RUN_LABEL[i.sub] ?? "Anselmo") : i.kind === "location" ? (PLACE_LABEL[i.sub] ?? "Ubicación") : (KIND_LABEL[i.kind] ?? i.kind);
      const text = plain(i.text) || (run ? "Lo hizo sin decir nada." : "");
      return {
        at: i.at,
        time: timeFmt.format(new Date(i.at)),
        kind: run ? `run ${i.sub ?? ""}`.trim() : i.kind,
        label,
        text,
        asked: run && i.input ? plain(i.input) : "",
        tools: run ? (i.tools ?? []).map((t) => t.replace(/_/g, " ")) : [],
        changed: Boolean(i.changed),
      };
    });
  }

  /**
   * El calendario por días, de `from` en adelante: las citas (las de todo el día primero, en cada día que duran)
   * y los recordatorios. Lo que ya ha terminado sale marcado para apagarlo.
   */
  function calendarDays(cal, now) {
    if (!cal) return [];
    const t = now.getTime();
    const todayDate = today(now);
    const out = [];
    for (let i = 0; i < cal.days; i++) {
      const date = addDays(cal.from, i);
      const items = [
        ...cal.events
          .filter((e) => (e.allDay ? e.start.slice(0, 10) <= date && date < e.end.slice(0, 10) : dayFmt.format(new Date(e.start)) === date))
          .map((e) => ({
            kind: e.allDay ? "allday" : "event",
            sort: e.allDay ? "" : e.start,
            time: e.allDay ? "Todo el día" : timeFmt.format(new Date(e.start)),
            until: e.allDay ? "" : timeFmt.format(new Date(e.end)),
            text: plain(e.title) || "(sin título)",
            place: e.place ? plain(e.place) : "",
            calendar: e.calendar ?? "",
            past: e.allDay ? date < todayDate : Date.parse(e.end) <= t,
            now: !e.allDay && Date.parse(e.start) <= t && t < Date.parse(e.end),
            ...(!e.allDay && Date.parse(e.start) <= t && t < Date.parse(e.end) ? { left: `quedan ${Math.max(1, Math.round((Date.parse(e.end) - t) / 60_000))} min` } : {}),
            ...(!e.allDay && Date.parse(e.start) > t && Date.parse(e.start) - t <= 60 * 60_000 ? { left: inText(e.start, now) } : {}),
          })),
        ...cal.reminders
          .filter((r) => dayFmt.format(new Date(r.at)) === date)
          .map((r) => ({ kind: "reminder", sort: r.at, time: timeFmt.format(new Date(r.at)), until: "", text: plain(r.text), place: "", calendar: "", past: Date.parse(r.at) <= t })),
      ].sort((a, b) => a.sort.localeCompare(b.sort));
      const noon = new Date(`${date}T12:00:00Z`);
      out.push({ date, title: dayTitle(date, todayDate), weekday: weekdayFmt.format(noon).replace(".", ""), num: noon.getUTCDate(), today: date === todayDate, items });
    }
    return out;
  }

  /**
   * Lo que dijo con un fichero, sin la marca que se guarda para la IA («[Mandó desde Mito la imagen «x»]», «[Mandó una
   * foto]»): en Mito el fichero ya se ve en la burbuja.
   */
  function withoutFileMark(text) {
    return String(text ?? "").replace(/\s*\[Mand(?:ó|o) [^\]]*\]\s*$/u, "").trim();
  }

  /**
   * Hablarle sin tocar nada («Hey Mito»): cada 100 ms el nivel de la voz (RMS, 0 a 1) y el tiempo desde que empezó a
   * grabar. Dice «send» cuando habló y lleva 1,5 s callado, «none» si en 7 s no ha dicho nada, y «wait» mientras.
   * El ruido de fondo se aprende de lo más bajo que se oye y solo sube cuando no habla. Lo que suena al empezar (el
   * final de «Mito», el toque) no cuenta como hablar.
   */
  function voiceGate({ silenceMs = 1500, waitMs = 7000, maxMs = 60_000, graceMs = 600, minVoiceMs = 250 } = {}) {
    let floor = null;
    let voiced = 0;
    let lastVoice = 0;
    let last = null;
    return (level, t) => {
      const dt = last === null ? 0 : t - last;
      last = t;
      if (floor === null) floor = level;
      const speaking = level > Math.max(0.015, floor * 3);
      if (!speaking) floor = level < floor ? level : floor + (level - floor) * 0.05;
      if (speaking && t >= graceMs) {
        voiced += dt;
        lastVoice = t;
      }
      const heard = voiced >= minVoiceMs;
      if (t >= maxMs) return heard ? "send" : "none";
      if (heard && t - lastVoice >= silenceMs) return "send";
      if (!heard && t >= waitMs) return "none";
      return "wait";
    };
  }

  /** Muestras de -1 a 1 (Float32Array) → un WAV de 16 bits y un canal, para el reconocedor de voz del aparato. */
  function wav(samples, rate) {
    const n = samples.length;
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const tag = (at, s) => {
      for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
    };
    tag(0, "RIFF");
    v.setUint32(4, 36 + n * 2, true);
    tag(8, "WAVE");
    tag(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); // PCM
    v.setUint16(22, 1, true); // un canal
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    tag(36, "data");
    v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const x = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    }
    return buf;
  }

  /** Para comparar avisos: sin mayúsculas, tildes, emojis ni signos («¡Comida con Ana! 🍝» → «comida con ana»). */
  function noticeWords(s) {
    return String(s ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  }

  const CALENDAR_APP = /calendar|calendario|egutegi|agenda/i;
  /** Hasta cuánto pueden distar dos avisos para ser el mismo (llegan a la vez; uno pospuesto vuelve más tarde). */
  const SAME_NOTICE_MS = 6 * 3600_000;

  /**
   * Si dos avisos ({app, title, text, at}), uno de cada aparato, son el mismo (el evento de Google Calendar en el móvil
   * y en el PC): mismo título y mismo texto. En los de calendario basta el título: la hora se escribe distinta en cada
   * sitio («10:00 – 11:00», «Hoy · 10:00»). Sin título, el texto.
   */
  function sameNotice(a, b) {
    if (!a || !b) return false;
    if (Number.isFinite(a.at) && Number.isFinite(b.at) && Math.abs(a.at - b.at) > SAME_NOTICE_MS) return false;
    const ta = noticeWords(a.title), tb = noticeWords(b.title);
    const xa = noticeWords(a.text), xb = noticeWords(b.text);
    if (!ta || !tb) return !ta && !tb && xa.length >= 3 && xa === xb;
    if (ta !== tb || ta.length < 2) return false;
    const calendar = (n) => CALENDAR_APP.test(n.app ?? "") || /calendar\.google\.com/i.test(n.text ?? "");
    return xa === xb || calendar(a) || calendar(b);
  }

  const api = { shortTime, pickMedia, noticeWords, sameNotice, wav, liveText, navInfo, turnSvg, codeIn, reaction, REACTION_FACE, night, drowsy, mediaPosition, mediaContent, endingEvent, slotLabel, END_ASK_MS, voiceGate, clock, progress, meetingAlert, withoutFileMark, plain, when, inText, moodTone, face, sleepy, compactTrail, peekContent, splitLinks, today, addDays, dayTitle, dayItems, calendarDays };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AnselmoText = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
