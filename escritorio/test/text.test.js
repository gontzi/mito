const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { plain, when, inText, moodTone, face, sleepy, peekContent } = require("../ui/text.js");
const { normaliseUrl, readConfig, writeConfig } = require("../lib/config.js");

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
  assert.equal(c.kicker, "En 25 min · recordatorio");
  assert.equal(c.title, "Sacar el vidrio");
  assert.deepEqual(c.list, [{ time: "16:30", text: "Dentista" }, { time: "20:00", text: "Cena" }]);
  assert.deepEqual(c.meta, { tone: "preocupado", rest: " · El presupuesto de Luis" });
});

test("con un aviso, el aviso entero y lo que viene luego", () => {
  const state = { mood: null, next: [{ kind: "event", text: "Dentista", at: "2026-11-09T15:30:00Z" }] };
  const c = peekContent(state, now, { role: "assistant", source: "tick", text: "<b>Señor</b>, el dentista.", at: "2026-11-09T09:58:00Z" });
  assert.equal(c.kicker, "Le escribe Anselmo · 10:58");
  assert.equal(c.title, "Señor, el dentista.");
  assert.equal(c.long, true);
  assert.equal(c.meta.rest, "Luego: Dentista · 16:30");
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
  assert.deepEqual(readConfig(file, crypt), { url: "https://a.example", token: "secreto-muy-largo-1234" });
  assert.equal(readConfig(file, { ...crypt, available: () => false }), null);
  assert.equal(readConfig(path.join(dir, "no.json"), crypt), null);
});
