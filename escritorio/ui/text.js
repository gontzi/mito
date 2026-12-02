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
    if (cur && t - Date.parse(cur.start) < MEETING_START_MS) return { stage: "now", key: `${cur.start}|${cur.text}|now` };
    const n = ahead(state, now).find((x) => x.kind === "event" && Date.parse(x.at) > t);
    if (n && Date.parse(n.at) - t <= MEETING_SOON_MS) return { stage: "soon", key: `${n.at}|${n.text}|soon` };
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
  function compactTrail(state, now) {
    // En una reunión, lo que queda para que acabe (en verde, como una llamada en curso).
    if (live(state, now)) return { text: soon(state.current.end, now), kind: "live" };
    const first = ahead(state, now)[0];
    if (!first || Date.parse(first.at) - now.getTime() > 60 * 60_000) return null;
    return { text: soon(first.at, now), kind: first.kind };
  }

  /**
   * Lo que cuenta la isla al estirarse (un aviso o el ratón encima): un antetítulo, lo importante, un par
   * de cosas más y su ánimo. Con aviso, el aviso; si no, lo próximo; si no hay nada, la hora.
   */
  function peekContent(state, now, aviso) {
    const next = ahead(state, now);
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
        meta: later ? { tone: "", rest: `Luego: ${plain(later.text)} · ${when(later.at, now)}` } : mood,
      };
    }
    const meeting = live(state, now);
    if (meeting) {
      return {
        kicker: `${now.getTime() - Date.parse(meeting.start) < MEETING_START_MS ? "Empieza ahora" : "En curso"} · hasta ${timeFmt.format(new Date(meeting.end))}`,
        title: plain(meeting.text),
        trail: { text: soon(meeting.end, now), kind: "live" },
        long: false,
        list: next.filter((n) => n.at !== meeting.start || n.text !== meeting.text).slice(0, 2).map((n) => ({ time: when(n.at, now), text: plain(n.text) })),
        meta: mood,
        actions: meeting.link ? [{ kind: "link", label: "Unirse", value: meeting.link }] : [],
      };
    }
    if (next.length) {
      const [first, ...rest] = next;
      return {
        kicker: first.kind === "event" ? (first.place ? `Cita · ${plain(first.place)}` : "Cita") : "Recordatorio",
        title: plain(first.text),
        trail: { text: soon(first.at, now), kind: first.kind },
        long: false,
        list: rest.slice(0, 2).map((n) => ({ time: when(n.at, now), text: plain(n.text) })),
        meta: mood,
        actions: actionsFor(first, now),
      };
    }
    return { kicker: timeFmt.format(now), title: "Nada pendiente por ahora", trail: null, long: false, list: [], meta: mood, actions: [] };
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
  const KIND_LABEL = { message: "Usted", reminder: "Recordatorio", capture: "Guardó", learned: "Aprendió", journal: "Diario" };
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

  const api = { meetingAlert, withoutFileMark, plain, when, inText, moodTone, face, sleepy, compactTrail, peekContent, splitLinks, today, addDays, dayTitle, dayItems, calendarDays };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AnselmoText = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
