const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { plain, when, inText, moodTone, face, sleepy, compactTrail, peekContent, splitLinks, today, addDays, dayTitle, dayItems, calendarDays } = require("../ui/text.js");
const { normaliseUrl, readConfig, writeConfig, looksLikeClaudeKey } = require("../lib/config.js");

const now = new Date("2026-11-09T10:00:00Z"); // lunes, 11:00 en Madrid

test("lo que escribe la IA sale como texto llano", () => {
  assert.equal(plain("<b>Hecho</b>, señor.<br>Le he puesto **dos** recordatorios &amp; un `borrador`."), "Hecho, señor.\nLe he puesto dos recordatorios & un borrador.");
  // Nada que parezca HTML sobrevive como etiqueta: la isla lo pinta con textContent igualmente.
  assert.equal(plain('&lt;img src=x onerror="alert(1)"&gt;'), '<img src=x onerror="alert(1)">');
});

test("las horas, en hora de Madrid y respecto a hoy", () => {
  assert.equal(when("2026-11-09T16:30:00Z", now), "17:30");
  assert.equal(when("2026-11-10T08:00:00Z", now), "mañana 09:00");
  assert.match(when("2026-11-14T09:00:00Z", now), /^sáb\.? 14 10:00$/);
});

test("cuánto falta", () => {
  assert.equal(inText("2026-11-09T10:00:30Z", now), "ahora");
  assert.equal(inText("2026-11-09T10:25:00Z", now), "en 25 min");
  assert.equal(inText("2026-11-09T11:30:00Z", now), "en 1 h 30 min");
  assert.equal(inText("2026-11-09T15:00:00Z", now), "en 5 h");
});

test("el color del ánimo", () => {
  assert.equal(moodTone(null), "");
  assert.equal(moodTone({ humor: 60 }), "pos");
  assert.equal(moodTone({ humor: 0 }), "");
  assert.equal(moodTone({ humor: -20 }), "warn");
  assert.equal(moodTone({ humor: -70 }), "neg");
});

test("la cara de Mito según el ánimo", () => {
  assert.equal(face(null), "idle");
  assert.equal(face({ humor: 60 }), "happy");
  assert.equal(face({ humor: 5 }), "idle");
  assert.equal(face({ humor: -30 }), "worried");
});

test("duerme salvo que algo empiece en 15 minutos", () => {
  assert.equal(sleepy(null, now), true);
  assert.equal(sleepy({ next: [{ text: "Cena", at: "2026-11-09T19:00:00Z" }] }, now), true);
  assert.equal(sleepy({ next: [{ text: "Dentista", at: "2026-11-09T10:10:00Z" }] }, now), false);
  // Lo que ya pasó no le quita el sueño.
  assert.equal(sleepy({ next: [{ text: "Ya pasó", at: "2026-11-09T09:00:00Z" }] }, now), true);
});

test("al estirarse con el ratón: lo próximo, un par de cosas más y su ánimo", () => {
  const state = {
    mood: { label: "preocupado", reason: "El presupuesto de Luis" },
    next: [
      { kind: "reminder", text: "Sacar el vidrio", at: "2026-11-09T10:25:00Z" },
      { kind: "event", text: "Dentista", at: "2026-11-09T15:30:00Z", place: "Bilbao" },
      { kind: "event", text: "Cena", at: "2026-11-09T19:00:00Z" },
      { kind: "event", text: "Cuarta", at: "2026-11-09T20:00:00Z" },
    ],
  };
  const c = peekContent(state, now, null);
  assert.equal(c.kicker, "Recordatorio · a las 11:25");
  assert.equal(c.title, "Sacar el vidrio");
  assert.deepEqual(c.trail, { text: "25 min", kind: "reminder", label: "" });
  // Sin id (un estado viejo) no hay botones; con id, «Hecho» y «10 min más».
  assert.deepEqual(c.actions, []);
  const withId = peekContent({ ...state, next: [{ ...state.next[0], id: 7 }] }, now, null);
  assert.deepEqual(withId.actions.map((a) => [a.kind, a.label, a.value]), [["done", "Hecho", 7], ["later", "10 min más", 7]]);
  // Solo lo próximo: ni lo de después ni el ánimo (se ven al abrir la isla).
  assert.deepEqual(c.list, []);
  assert.equal(c.meta, null);
});

test("con un aviso, el aviso entero y lo que viene luego", () => {
  const state = { mood: null, next: [{ kind: "event", text: "Dentista", at: "2026-11-09T15:30:00Z" }] };
  const c = peekContent(state, now, { role: "assistant", source: "tick", text: "<b>Señor</b>, el dentista.", at: "2026-11-09T09:58:00Z" });
  assert.equal(c.kicker, "Le escribe Anselmo · 10:58");
  assert.equal(c.title, "Señor, el dentista.");
  assert.equal(c.long, true);
  assert.equal(c.meta.rest, "Luego: Dentista · 16:30");
});

test("compacta: cuánto falta, solo si es en menos de una hora", () => {
  assert.equal(compactTrail(null, now), null);
  assert.deepEqual(compactTrail({ next: [{ kind: "event", text: "Dentista", at: "2026-11-09T10:40:00Z" }] }, now), { text: "40 min", kind: "event" });
  // En los últimos 10 minutos, al segundo.
  assert.deepEqual(compactTrail({ next: [{ kind: "reminder", text: "Ya", at: "2026-11-09T10:00:30Z" }] }, now), { text: "0:30", kind: "reminder" });
  assert.deepEqual(compactTrail({ next: [{ kind: "event", text: "Daily", at: "2026-11-09T10:04:32Z" }] }, now), { text: "4:32", kind: "event" });
  assert.equal(compactTrail({ next: [{ kind: "event", text: "Cena", at: "2026-11-09T19:00:00Z" }] }, now), null);
});

test("los botones de un aviso se pulsan desde la isla estirada", () => {
  const c = peekContent({ next: [] }, now, { role: "assistant", source: "tick", text: "¿Le preparo el resumen?", at: now.toISOString(), buttons: ["Sí", "Ahora no"] });
  assert.deepEqual(c.actions, [{ kind: "reply", label: "Sí", value: "Sí" }, { kind: "reply", label: "Ahora no", value: "Ahora no" }]);
});

test("en una reunión: lo que queda, la barra y «Unirse»; nada más", () => {
  const state = {
    current: { text: "Daily", start: "2026-11-09T09:45:00Z", end: "2026-11-09T10:12:00Z", link: "https://meet.google.com/abc" },
    next: [{ kind: "event", text: "Daily", at: "2026-11-09T09:45:00Z" }, { kind: "event", text: "Dentista", at: "2026-11-09T15:30:00Z" }],
  };
  assert.deepEqual(compactTrail(state, now), { text: "12 min", kind: "live" });
  const c = peekContent(state, now, null);
  assert.equal(c.kicker, "Ahora");
  assert.deepEqual(c.trail, { text: "12 min", kind: "live", label: "quedan" });
  assert.deepEqual(c.progress, { from: "10:45", to: "11:12", pct: 15 / 27, over: false, left: "quedan 12 min" });
  assert.equal(c.title, "Daily");
  assert.deepEqual(c.list, []);
  assert.equal(c.meta, null);
  assert.deepEqual(c.actions, [{ kind: "link", label: "Unirse", value: "https://meet.google.com/abc" }]);
  // Una cita con enlace a punto de empezar también se puede unir.
  const soon = peekContent({ next: [{ kind: "event", text: "Llamada", at: "2026-11-09T10:10:00Z", link: "https://meet.google.com/x" }] }, now, null);
  assert.deepEqual(soon.actions.map((a) => a.label), ["Unirse"]);
  const later = peekContent({ next: [{ kind: "event", text: "Llamada", at: "2026-11-09T12:00:00Z", link: "https://meet.google.com/x" }] }, now, null);
  assert.deepEqual(later.actions, []);
});

test("los enlaces, aparte del texto", () => {
  assert.deepEqual(splitLinks("Mire https://ejemplo.com/a?b=1, y ya."), [{ text: "Mire " }, { text: "https://ejemplo.com/a?b=1", href: "https://ejemplo.com/a?b=1" }, { text: ", y ya." }]);
  assert.deepEqual(splitLinks("sin enlaces"), [{ text: "sin enlaces" }]);
});

test("sin nada pendiente, la hora", () => {
  const c = peekContent({ next: [], mood: null }, now, null);
  assert.equal(c.kicker, "11:00");
  assert.equal(c.title, "Nada pendiente por ahora");
  assert.equal(c.meta, null);
});

test("solo direcciones https (o este mismo PC)", () => {
  assert.equal(normaliseUrl(" https://anselmo.azaldev.workers.dev/panel/ "), "https://anselmo.azaldev.workers.dev");
  assert.equal(normaliseUrl("http://localhost:8787"), "http://localhost:8787");
  assert.equal(normaliseUrl("http://anselmo.example.com"), null);
  assert.equal(normaliseUrl("https://user:pw@anselmo.example.com"), null);
  assert.equal(normaliseUrl("file:///C:/x"), null);
  assert.equal(normaliseUrl(42), null);
});

test("la clave se guarda cifrada y se lee de vuelta", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anselmo-"));
  const file = path.join(dir, "config.json");
  const crypt = { available: () => true, encrypt: (s) => Buffer.from(`x${s}`).toString("base64"), decrypt: (b) => Buffer.from(b, "base64").toString().slice(1) };
  writeConfig(file, { url: "https://a.example", token: "secreto-muy-largo-1234" }, crypt);
  assert.ok(!fs.readFileSync(file, "utf8").includes("secreto-muy-largo-1234"));
  assert.deepEqual(readConfig(file, crypt), { connector: "anselmo", url: "https://a.example", token: "secreto-muy-largo-1234" });
  assert.equal(readConfig(file, { ...crypt, available: () => false }), null);
  assert.equal(readConfig(path.join(dir, "no.json"), crypt), null);
  // Las de antes de los conectores (sin «connector») son de Anselmo.
  fs.writeFileSync(file, JSON.stringify({ url: "https://a.example", token: crypt.encrypt("viejo-pero-largo-123") }));
  assert.equal(readConfig(file, crypt).connector, "anselmo");
  // Con Claude: la clave de la API, cifrada.
  writeConfig(file, { connector: "claude", key: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz", model: null }, crypt);
  assert.ok(!fs.readFileSync(file, "utf8").includes("sk-ant-api03"));
  assert.deepEqual(readConfig(file, crypt), { connector: "claude", key: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz", model: null });
  assert.equal(looksLikeClaudeKey("sk-ant-api03-abcdefghijklmnopqrstuvwxyz"), true);
  assert.equal(looksLikeClaudeKey("secreto-muy-largo-1234"), false);
});

test("las fechas del día y del calendario, en Madrid", () => {
  assert.equal(today(new Date("2026-11-09T23:30:00Z")), "2026-11-10");
  assert.equal(addDays("2026-11-30", 1), "2026-12-01");
  assert.equal(addDays("2026-03-29", -1), "2026-03-28");
  assert.deepEqual(dayTitle("2026-11-09", "2026-11-09"), { main: "Hoy", sub: "lunes, 9 de noviembre" });
  assert.equal(dayTitle("2026-11-10", "2026-11-09").main, "Mañana");
  assert.deepEqual(dayTitle("2026-11-12", "2026-11-09"), { main: "Jueves, 12 de noviembre", sub: "" });
});

test("la línea del día: qué fue, lo que le pidió y con qué lo hizo", () => {
  const items = dayItems({
    items: [
      { at: "2026-11-09T08:00:00Z", kind: "run", sub: "chat", text: "<b>Hecho</b>, señor.", input: "Recuérdame llamar a Ana", tools: ["add_reminder"], changed: true },
      { at: "2026-11-09T09:00:00Z", kind: "run", sub: "tick", text: "", tools: ["move_card"], changed: true },
      { at: "2026-11-09T10:00:00Z", kind: "location", sub: "arrive", text: "Oficina" },
    ],
  });
  assert.deepEqual(items[0], { at: "2026-11-09T08:00:00Z", time: "09:00", kind: "run chat", label: "Le contestó", text: "Hecho, señor.", asked: "Recuérdame llamar a Ana", tools: ["add reminder"], changed: true });
  assert.equal(items[1].label, "Por su cuenta");
  assert.equal(items[1].text, "Lo hizo sin decir nada.");
  assert.deepEqual([items[2].label, items[2].text, items[2].tools], ["Llegó a", "Oficina", []]);
});

test("el calendario por días: todo el día primero, recordatorios mezclados y lo pasado apagado", () => {
  const days = calendarDays(
    {
      from: "2026-11-09",
      days: 3,
      connected: true,
      events: [
        { title: "Dentista", start: "2026-11-09T15:30:00Z", end: "2026-11-09T16:00:00Z", allDay: false, calendar: "Personal", place: "Bilbao" },
        { title: "Desayuno", start: "2026-11-09T07:00:00Z", end: "2026-11-09T08:00:00Z", allDay: false, calendar: "Personal" },
        { title: "Congreso", start: "2026-11-09", end: "2026-11-11", allDay: true, calendar: "Trabajo" },
      ],
      reminders: [{ text: "Llamar a Ana", at: "2026-11-09T11:00:00Z" }],
    },
    now,
  );
  assert.deepEqual(days.map((d) => [d.date, d.weekday, d.num, d.today]), [["2026-11-09", "lun", 9, true], ["2026-11-10", "mar", 10, false], ["2026-11-11", "mié", 11, false]]);
  assert.deepEqual(days[0].items.map((i) => [i.time, i.text, i.kind, i.past]), [
    ["Todo el día", "Congreso", "allday", false],
    ["08:00", "Desayuno", "event", true],
    ["12:00", "Llamar a Ana", "reminder", false],
    ["16:30", "Dentista", "event", false],
  ]);
  assert.equal(days[0].items[3].until, "17:00");
  // El de todo el día dura hasta el 10 (el fin no cuenta).
  assert.deepEqual(days[1].items.map((i) => i.text), ["Congreso"]);
  assert.deepEqual(days[2].items, []);
});

test("la marca de lo adjunto se quita cuando el fichero se ve", () => {
  const { withoutFileMark } = require("../ui/text.js");
  assert.equal(withoutFileMark("¿Cuánto es? [Mandó desde Mito el documento «factura.pdf»]"), "¿Cuánto es?");
  assert.equal(withoutFileMark("[Mandó desde Mito una captura de pantalla]"), "");
  assert.equal(withoutFileMark("Mira [Mandó una foto reenviada de Ana]"), "Mira");
  // Solo al final: si lo escribió él en medio, se queda.
  assert.equal(withoutFileMark("Pon [Mandó] en el asunto"), "Pon [Mandó] en el asunto");
});

test("se estira sola 5 minutos antes de una reunión y al empezar, una vez cada cosa", () => {
  const { meetingAlert } = require("../ui/text.js");
  const now = new Date("2026-12-03T09:00:00Z");
  const at = (min) => new Date(now.getTime() + min * 60_000).toISOString();
  const ev = { kind: "event", text: "Reunión", at: at(4), end: at(34), link: "https://meet.google.com/x" };
  assert.equal(meetingAlert({ next: [{ ...ev, at: at(12) }] }, now), null);
  assert.deepEqual(meetingAlert({ next: [ev] }, now), { stage: "soon", key: `${at(4)}|Reunión|soon`, title: "Reunión" });
  // Un recordatorio no: eso ya lo avisa Anselmo.
  assert.equal(meetingAlert({ next: [{ kind: "reminder", id: 1, text: "x", at: at(3) }] }, now), null);
  const cur = { text: "Reunión", start: at(-1), end: at(29), link: "https://meet.google.com/x" };
  assert.deepEqual(meetingAlert({ next: [], current: cur }, now), { stage: "now", key: `${at(-1)}|Reunión|now`, title: "Reunión" });
  assert.equal(meetingAlert({ next: [], current: { ...cur, start: at(-3) } }, now), null);
});

test("al empezar, «Empieza ahora»; luego, «En curso»", () => {
  const { peekContent } = require("../ui/text.js");
  const now = new Date("2026-12-03T09:00:00Z");
  const at = (min) => new Date(now.getTime() + min * 60_000).toISOString();
  const c = (start) => peekContent({ next: [], current: { text: "Reunión", start: at(start), end: at(30), link: "https://meet.google.com/x" } }, now, null);
  assert.equal(c(-1).kicker, "Empieza ahora");
  assert.equal(c(-5).kicker, "Ahora");
  // En los últimos 10 minutos, lo que queda va al segundo.
  assert.equal(c(-5).trail.text, "30 min");
  assert.deepEqual(c(-1).actions, [{ kind: "link", label: "Unirse", value: "https://meet.google.com/x" }]);
});

test("una cita: la hora a la que es, delante; y cuánto falta, en grande", () => {
  const now = new Date("2026-11-09T10:00:00Z");
  const c = peekContent({ next: [{ kind: "event", text: "Reunión Marcos", at: "2026-11-09T10:30:00Z", place: "Google Meet" }] }, now, null);
  assert.equal(c.kicker, "A las 11:30 · Google Meet");
  assert.deepEqual(c.trail, { text: "30 min", kind: "event", label: "" });
  const tomorrow = peekContent({ next: [{ kind: "event", text: "Dentista", at: "2026-11-10T08:00:00Z" }] }, now, null);
  assert.equal(tomorrow.kicker, "Mañana 09:00");
});

test("en una llamada: con reunión, lo que le queda; sin ella, lo que lleva", () => {
  const now = new Date("2026-11-09T10:00:00Z");
  const call = { since: "2026-11-09T09:47:26Z", title: "Daily", start: "2026-11-09T09:45:00Z", end: "2026-11-09T10:15:00Z", apps: ["chrome.exe"] };
  const state = { current: { text: "Daily", start: "2026-11-09T09:45:00Z", end: "2026-11-09T10:15:00Z" }, next: [] };
  assert.deepEqual(compactTrail(state, now, call), { text: "15 min", kind: "call" });
  const c = peekContent(state, now, null, { call });
  assert.equal(c.kicker, "En la llamada");
  assert.equal(c.title, "Daily");
  assert.deepEqual(c.trail, { text: "15 min", kind: "call", label: "quedan" });
  assert.equal(c.progress.pct, 0.5);
  assert.deepEqual(c.list, []);
  // En los últimos 10 minutos, al segundo.
  assert.equal(peekContent(state, new Date("2026-11-09T10:10:28Z"), null, { call }).trail.text, "4:32");
  // Pasada la hora de la reunión: lo que se ha pasado, en naranja.
  const late = new Date("2026-11-09T10:21:00Z");
  assert.deepEqual(peekContent(state, late, null, { call }).trail, { text: "+6 min", kind: "over", label: "de más" });
  assert.equal(peekContent(state, late, null, { call }).progress.over, true);
  assert.deepEqual(compactTrail(state, late, call), { text: "+6 min", kind: "over" });
  // Sin reunión en el calendario: el programa y lo que lleva, al segundo.
  const discord = { since: call.since, title: null, apps: ["Discord.exe"] };
  assert.equal(peekContent({ next: [] }, now, null, { call: discord }).title, "Discord");
  assert.deepEqual(peekContent({ next: [] }, now, null, { call: discord }).trail, { text: "12:34", kind: "call", label: "" });
  assert.equal(peekContent({ next: [] }, now, null, { call: discord }).progress, null);
  assert.deepEqual(compactTrail({ next: [] }, now, discord), { text: "12:34", kind: "call" });
});

test("al salir: cuánto duró", () => {
  const now = new Date("2026-11-09T10:40:00Z");
  const c = peekContent({ next: [] }, now, null, { ended: { since: "2026-11-09T09:47:00Z", ended: "2026-11-09T10:18:00Z", title: "Daily" } });
  assert.equal(c.kicker, "Llamada terminada");
  assert.deepEqual(c.list, []);
  assert.deepEqual(c.trail, { text: "31 min", kind: "done", label: "duró" });
});

test("el reloj al segundo", () => {
  const { clock } = require("../ui/text.js");
  assert.equal(clock(272_000), "4:32");
  assert.equal(clock(3_723_000), "1:02:03");
  assert.equal(clock(-5), "0:00");
});

test("a dos minutos de acabar, le pregunta si lo ha terminado (una vez)", () => {
  const { endingEvent } = require("../ui/text.js");
  const cur = { text: "Academia: migraciones", start: "2026-11-09T09:15:00Z", end: "2026-11-09T10:00:00Z", calendarId: "trab@group" };
  const at = (iso) => new Date(iso);
  assert.equal(endingEvent({ current: cur }, at("2026-11-09T09:57:00Z")), null);
  const e = endingEvent({ current: cur }, at("2026-11-09T09:58:30Z"));
  assert.deepEqual(e, { key: "Academia: migraciones|2026-11-09T09:15:00Z", text: "Academia: migraciones", start: cur.start, end: cur.end, calendarId: "trab@group", minutes: 45 });
  assert.equal(endingEvent({ current: cur }, at("2026-11-09T09:58:30Z"), new Set([e.key])), null);
  assert.equal(endingEvent({ current: null }, at("2026-11-09T09:58:30Z")), null);
  // Lo muy corto se pospone como un cuarto de hora; lo muy largo, como cuatro horas.
  assert.equal(endingEvent({ current: { ...cur, start: "2026-11-09T09:55:00Z" } }, at("2026-11-09T09:59:00Z")).minutes, 15);
});

test("«¿Lo ha terminado?»: Terminado o Posponer; y luego, los huecos para elegir", () => {
  const { peekContent, slotLabel } = require("../ui/text.js");
  const now = new Date("2026-11-09T09:58:30Z");
  const ending = { key: "k", text: "Academia: migraciones", start: "2026-11-09T09:15:00Z", end: "2026-11-09T10:00:00Z", calendarId: null, minutes: 45 };
  const c = peekContent({ next: [] }, now, null, { ending });
  assert.equal(c.kicker, "¿Lo ha terminado?");
  assert.equal(c.title, "Academia: migraciones");
  assert.deepEqual(c.trail, { text: "1:30", kind: "live", label: "quedan" });
  assert.deepEqual(c.actions.map((a) => [a.kind, a.label]), [["end-done", "Terminado"], ["end-later", "Posponer"]]);
  // Ya pasada la hora, sin cuenta atrás.
  assert.equal(peekContent({ next: [] }, new Date("2026-11-09T10:03:00Z"), null, { ending }).trail, null);
  const slots = [{ start: "2026-11-09T15:30:00Z" }, { start: "2026-11-10T08:00:00Z" }, { start: "2026-11-12T08:00:00Z" }];
  const s = peekContent({ next: [] }, now, null, { ending: { ...ending, slots } });
  assert.equal(s.kicker, "¿Cuándo lo retomamos?");
  assert.deepEqual(s.actions.map((a) => a.label), ["Hoy 16:30", "Mañana 09:00", "Jue 12 · 09:00", "Ahora no"]);
  assert.equal(s.actions[0].value, "2026-11-09T15:30:00Z");
  assert.equal(peekContent({ next: [] }, now, null, { ending: { ...ending, slots: [] } }).kicker, "No veo huecos libres esta semana");
  assert.equal(slotLabel("2026-11-09T19:00:00Z", now), "Hoy 20:00");
});

test("en una llamada antes de que empiece la reunión: lo que lleva, no lo que le queda a la reunión", () => {
  const call = { since: "2026-12-03T10:56:00Z", title: "Reunion Marcos", apps: ["Discord.exe"], start: "2026-12-03T11:00:00Z", end: "2026-12-03T11:45:00Z" };
  const before = new Date("2026-12-03T10:58:00Z");
  assert.deepEqual(compactTrail({ next: [] }, before, call), { text: "2:00", kind: "call" });
  const p = peekContent({ next: [] }, before, null, { call });
  assert.equal(p.trail.label, "");
  assert.equal(p.progress, null);
  // Ya empezada, lo que le queda.
  const during = new Date("2026-12-03T11:10:00Z");
  assert.deepEqual(compactTrail({ next: [] }, during, call), { text: "35 min", kind: "call" });
  assert.equal(peekContent({ next: [] }, during, null, { call }).trail.label, "quedan");
});

test("grabar: en la llamada, Grabar o Parar; sin llamada, lo que lleva; al acabar, dónde está", () => {
  const now = new Date("2026-12-03T11:10:00Z");
  const call = { since: "2026-12-03T11:00:00Z", title: "Reunion Marcos", apps: ["brave.exe"] };
  assert.deepEqual(peekContent({ next: [] }, now, null, { call }).actions.map((a) => a.kind), ["rec-start"]);
  const rec = { since: Date.parse("2026-12-03T11:05:00Z") };
  const on = peekContent({ next: [] }, now, null, { call, rec });
  assert.deepEqual(on.actions.map((a) => a.kind), ["rec-stop"]);
  assert.equal(on.kicker, "En la llamada · grabando");
  const alone = peekContent({ next: [] }, now, null, { rec });
  assert.equal(alone.kicker, "Grabando la pantalla");
  assert.equal(alone.trail.text, "5:00");
  const saved = peekContent({ next: [] }, now, null, { saved: { name: "2026-12-03 12.05 Reunion Marcos.webm" } });
  assert.equal(saved.kicker, "Grabación guardada");
  assert.deepEqual(saved.actions.map((a) => a.kind), ["rec-show"]);
});

test("actividades en directo: temporizador, cronómetro y cifra; van antes que la cuenta de lo próximo", () => {
  const t = require("../ui/text.js");
  const now = new Date("2026-12-04T15:00:00Z");
  assert.equal(t.liveText({ end: now.getTime() + 95_000 }, now), "1:35");
  assert.equal(t.liveText({ base: now.getTime() - 65_000 }, now), "1:05");
  assert.equal(t.liveText({ trail: "200 m" }, now), "200 m");
  const state = { next: [{ kind: "event", text: "Dentista", at: "2026-12-04T15:30:00Z" }] };
  const trail = t.compactTrail(state, now, null, { id: "x", end: now.getTime() + 60_000 });
  assert.equal(trail.kind, "act");
  assert.equal(trail.ticks, true);
  assert.equal(t.compactTrail(state, now, null, null).kind, "event");
  const c = t.peekContent(state, now, null, { act: { id: "k", app: "Maps", text: "200 m · Gira a la derecha", trail: "200 m", progress: 0.4, canOpen: true } });
  assert.equal(c.kind, "live");
  assert.equal(c.kicker, "Maps");
  assert.equal(c.progress.pct, 0.4);
  assert.deepEqual(c.actions.map((a) => a.kind), ["live-open"]);
});

test("códigos en notificaciones, las del móvil en el PC, lo copiado y enlazar", () => {
  const t = require("../ui/text.js");
  const now = new Date("2026-12-04T15:00:00Z");
  assert.equal(t.codeIn("Tu código de verificación es 482913"), "482913");
  assert.equal(t.codeIn("G-123456 es tu código de verificación"), "123456");
  assert.equal(t.codeIn("Quedamos a las 2030"), null);
  const n = t.peekContent({ next: [] }, now, null, { notif: { key: "m:1", app: "Mensajes", title: "Banco", text: "Su código es 7731", canOpen: false, phone: true } });
  assert.equal(n.kicker, "Mensajes · en el móvil");
  assert.equal(n.head, "Banco");
  assert.deepEqual(n.actions.map((a) => a.kind), ["copy", "notif-dismiss"]);
  assert.equal(n.actions[0].value, "7731");
  assert.equal(t.peekContent({ next: [] }, now, null, { clip: { from: "móvil", text: "hola" } }).kicker, "Copiado en el móvil");
  const p = t.peekContent({ next: [] }, now, null, { pair: { stage: "code", name: "Pixel", code: "123456" } });
  assert.equal(p.trail.text, "123 456");
  assert.deepEqual(p.actions.map((a) => a.kind), ["pair-yes", "pair-no"]);
});

test("Mito con prisa (algo empieza ya y no está en la llamada) y con sueño (de 22:30 a medianoche)", () => {
  const t = require("../ui/text.js");
  assert.equal(t.reaction({ rush: true, fg: "game" }), "rush");
  assert.equal(t.reaction({ rush: true, call: true }), "call");
  assert.equal(t.REACTION_FACE.rush, "worried");
  // Madrid en diciembre es UTC+1.
  assert.equal(t.drowsy(new Date("2026-12-04T21:45:00Z")), true);
  assert.equal(t.drowsy(new Date("2026-12-04T21:15:00Z")), false);
  assert.equal(t.drowsy(new Date("2026-12-04T23:30:00Z")), false);
});

test("la ruta del mapa: la flecha del giro, la distancia y la salida, sin la calle", () => {
  const { navInfo, turnSvg } = require("../ui/text.js");
  const nav = (text, trail = "") => navInfo({ kind: "nav", app: "Maps", title: "", text, trail });
  assert.deepEqual(nav("300 m · Gira a la izquierda hacia Calle Mayor"), { turn: "left", dist: "300 m", exit: null, label: "Gira a la izquierda" });
  assert.deepEqual(nav("En la rotonda, toma la segunda salida", "1,2 km"), { turn: "roundabout", dist: "1,2 km", exit: "2.ª salida", label: "Rotonda · 2.ª salida" });
  assert.equal(nav("Toma la salida 12 hacia A-6").label, "Salida 12");
  assert.equal(nav("Gira ligeramente a la derecha").turn, "slight-right");
  assert.equal(nav("Gira bruscamente a la izquierda").turn, "sharp-left");
  assert.equal(nav("Mantente a la izquierda · 2 km").turn, "slight-left");
  assert.equal(nav("Cambio de sentido").turn, "uturn");
  assert.equal(nav("Continúa por la M-30").turn, "straight");
  assert.equal(nav("Turn left onto Main St · 0.3 mi").dist, "0,3 mi");
  // «5 min» no es una distancia.
  assert.equal(nav("5 min · Gira a la derecha").dist, null);
  // Sin un giro que se entienda, como siempre.
  assert.equal(nav("Calle Mayor 25"), null);
  assert.equal(navInfo({ kind: "trip", text: "Gira a la izquierda" }), null);
  for (const t of ["left", "right", "slight-left", "slight-right", "sharp-left", "sharp-right", "straight", "uturn", "roundabout", "arrive"]) assert.match(turnSvg(t), /^<svg [^>]+>.+<\/svg>$/);

  const act = { id: "k", kind: "nav", app: "Maps", title: "", text: "300 m · Gira a la derecha hacia Calle Mayor", trail: "300 m", canOpen: true };
  assert.equal(compactTrail(null, now, null, act).text, "300 m");
  const c = peekContent(null, now, null, { act });
  assert.equal(c.nav, "right");
  assert.equal(c.title, "Gira a la derecha");
  assert.equal(c.trail.text, "300 m");
  assert.ok(!c.title.includes("Mayor"));
});

test("notificaciones del móvil con botones y respuesta, llamadas y archivos que llegan", () => {
  const now = new Date("2026-12-06T10:00:00Z");
  const n = peekContent({ next: [] }, now, null, {
    notif: { key: "m:2", app: "WhatsApp", title: "Ana", text: "¿Vienes?", phone: true, buttons: [{ label: "Responder", action: "reply:0", reply: true }, { label: "Marcar como leído", action: "act:1" }] },
  });
  assert.deepEqual(n.actions.map((a) => [a.kind, a.value, a.style]), [["notif-reply", "reply:0", "primary"], ["notif-x", "act:1", "ghost"], ["notif-dismiss", null, "x"]]);
  assert.equal(n.head, "Ana");
  assert.equal(n.title, "¿Vienes?");
  const c = peekContent({ next: [] }, now, null, { notif: { key: "m:3", app: "Teléfono", title: "Mamá", text: "Mamá te llama", phone: true, call: true, buttons: [{ label: "Rechazar", action: "act:0" }, { label: "Contestar", action: "act:1" }] } });
  assert.equal(c.kicker, "Teléfono · en el móvil");
  assert.equal(c.title, "Mamá te llama");
  assert.deepEqual(c.actions.map((a) => [a.kind, a.style]), [["notif-x", "stop"], ["notif-x", "join"], ["notif-hide", "x"]]);
  assert.equal(c.head, "Mamá");
  const f = peekContent({ next: [] }, now, null, { notif: { key: "f:ab", app: "Del móvil", title: "", text: "foto.jpg", canOpen: true, phone: true, buttons: [{ label: "Mostrar en la carpeta", action: "show" }] } });
  assert.equal(f.kicker, "Del móvil");
  assert.deepEqual(f.actions.map((a) => a.label), ["Abrir", "Mostrar en la carpeta", "Descartar"]);
});

test("lo que dice la isla de los archivos que van y vienen", () => {
  const now = new Date("2026-12-06T10:00:00Z");
  const k = (clip) => peekContent({ next: [] }, now, null, { clip }).kicker;
  assert.equal(k({ from: "PC", text: "a.pdf ya está en el móvil (Descargas)", kind: "file-sent" }), "Al móvil");
  assert.equal(k({ from: "móvil", text: "a.pdf ya está en el PC (Descargas)", kind: "file-sent" }), "Al PC");
  assert.equal(k({ from: "móvil", text: "a.pdf: Ha llegado mal.", kind: "file-fail" }), "No se ha podido");
  assert.equal(k({ from: "móvil", text: "hola" }), "Copiado en el móvil");
});

test("la isla al conectarse y cortarse el enlace PC-móvil", () => {
  const now = new Date("2026-12-08T10:00:00Z");
  const on = peekContent({ next: [] }, now, null, { linked: { connected: true, name: "Pixel" }, clip: { from: "móvil", text: "hola" } });
  assert.equal(on.kind, "linked");
  assert.equal(on.kicker, "Enlazado");
  assert.equal(on.title, "Conectado con Pixel");
  const off = peekContent({ next: [] }, now, null, { linked: { connected: false, name: "el PC" } });
  assert.equal(off.kicker, "Sin enlace");
  assert.equal(off.title, "Se ha cortado con el PC");
});

test("el mismo aviso en los dos aparatos: mismo título y texto; en los de calendario, basta el título", () => {
  const { sameNotice, noticeWords } = require("../ui/text.js");
  assert.equal(noticeWords("¡Comida con Ána! 🍝"), "comida con ana");
  // El evento de Google Calendar: en el móvil, su app; en el PC, la web en Chrome. La hora se escribe distinta.
  const phone = { app: "Calendar", title: "Comida con Ana", text: "14:00 – 15:00" };
  assert.equal(sameNotice(phone, { app: "Google Chrome", title: "Comida con Ana", text: "Hoy, 14:00 a 15:00\ncalendar.google.com" }), true);
  assert.equal(sameNotice({ app: "Google Chrome", title: "comida con ana!", text: "calendar.google.com" }, phone), true);
  // Lo demás: título y texto iguales.
  assert.equal(sameNotice({ app: "WhatsApp", title: "Ana", text: "¿Quedamos?" }, { app: "WhatsApp", title: "Ana", text: "Quedamos" }), true);
  assert.equal(sameNotice({ app: "WhatsApp", title: "Ana", text: "¿Quedamos?" }, { app: "WhatsApp", title: "Ana", text: "Llego tarde" }), false);
  assert.equal(sameNotice({ app: "Calendar", title: "Comida", text: "" }, { app: "Chrome", title: "Cena", text: "" }), false);
  // Sin título, el texto; vacíos o muy cortos, nunca.
  assert.equal(sameNotice({ title: "", text: "Correo nuevo" }, { title: "", text: "correo nuevo" }), true);
  assert.equal(sameNotice({ title: "", text: "ok" }, { title: "", text: "ok" }), false);
  assert.equal(sameNotice({ title: "", text: "" }, { title: "", text: "" }), false);
  assert.equal(sameNotice(null, phone), false);
  // Muy separados en el tiempo, no.
  assert.equal(sameNotice({ ...phone, at: 0 }, { ...phone, at: 7 * 3600_000 }), false);
  assert.equal(sameNotice({ ...phone, at: 0 }, { ...phone, at: 3600_000 }), true);
});

test("lo que suena aquí o en el otro aparato: lo de aquí, salvo que esté en pausa y allí suene", () => {
  const { pickMedia, mediaContent } = require("../ui/text.js");
  const here = { title: "Aquí", playing: true };
  const herePaused = { title: "Aquí", playing: false };
  const there = { title: "Allí", playing: true, from: "móvil" };
  const therePaused = { title: "Allí", playing: false, from: "móvil" };
  assert.equal(pickMedia(null, null), null);
  assert.equal(pickMedia(here, null), here);
  assert.equal(pickMedia(null, there), there);
  // Suena en los dos: cada isla, lo suyo.
  assert.equal(pickMedia(here, there), here);
  assert.equal(pickMedia(herePaused, there), there);
  assert.equal(pickMedia(herePaused, therePaused), herePaused);
  assert.equal(pickMedia(null, therePaused), therePaused);
  // Lo del otro aparato dice dónde suena.
  const m = { title: "Perfect", artist: "Ed Sheeran", playing: true, position: 10, duration: 200, updated: 0 };
  assert.equal(mediaContent({ ...m, from: "móvil" }, new Date(0)).artist, "Ed Sheeran · en el móvil");
  assert.equal(mediaContent(m, new Date(0)).artist, "Ed Sheeran");
});

test("la bolita de la compacta: horas redondas, con «+» pasado el cuarto; por debajo de la hora, los minutos en corto", () => {
  const { shortTime } = require("../ui/text.js");
  assert.equal(shortTime("1 h"), "1h");
  assert.equal(shortTime("1 h 10 min"), "1h");
  assert.equal(shortTime("1 h 14 min"), "1h");
  assert.equal(shortTime("1 h 15 min"), "1h+");
  assert.equal(shortTime("1 h 17 min"), "1h+");
  assert.equal(shortTime("1 h 44 min"), "1h+");
  assert.equal(shortTime("1 h 45 min"), "2h");
  assert.equal(shortTime("1 h 58 min"), "2h");
  assert.equal(shortTime("2 h 20 min"), "2h+");
  assert.equal(shortTime("3 h"), "3h");
  assert.equal(shortTime("59 min"), "59m");
  assert.equal(shortTime("5 min"), "5m");
  assert.equal(shortTime("4:32"), "4:32");
  assert.equal(shortTime("ahora"), "ahora");
});
