// Lo que convierte los datos de Anselmo en texto para la isla. Sin DOM, para poder probarlo con node --test.

(function (root) {
  const TZ = "Europe/Madrid";
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const timeFmt = new Intl.DateTimeFormat("es-ES", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  const shortDayFmt = new Intl.DateTimeFormat("es-ES", { timeZone: TZ, weekday: "short", day: "numeric" });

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
        long: true,
        list: [],
        meta: later ? { tone: "", rest: `Luego: ${plain(later.text)} · ${when(later.at, now)}` } : mood,
      };
    }
    if (next.length) {
      const [first, ...rest] = next;
      return {
        kicker: `${inText(first.at, now).replace(/^./, (c) => c.toUpperCase())} · ${first.kind === "event" ? "cita" : "recordatorio"}`,
        title: plain(first.text) + (first.place ? ` · ${first.place}` : ""),
        long: false,
        list: rest.slice(0, 2).map((n) => ({ time: when(n.at, now), text: plain(n.text) })),
        meta: mood,
      };
    }
    return { kicker: timeFmt.format(now), title: "Nada pendiente por ahora", long: false, list: [], meta: mood };
  }

  const api = { plain, when, inText, moodTone, face, sleepy, peekContent };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AnselmoText = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
