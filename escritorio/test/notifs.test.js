const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("../lib/notifs.js");
const { peekContent } = require("../ui/text.js");

const line = (o) => `n ${JSON.stringify(o)}`;

test("lee una notificación de Windows: el primer texto es quién, el resto lo que dice", () => {
  const r = parse(line({ key: "12", app: "WhatsApp", aumid: "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App", texts: ["Ana", "¿Quedamos a las 8?"], icon: "aWNv" }) + "\r");
  assert.deepEqual(r, {
    kind: "n",
    notif: { key: "12", app: "WhatsApp", title: "Ana", text: "¿Quedamos a las 8?", icon: "aWNv", canOpen: true, aumid: "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App" },
  });
  // Con un solo texto, eso es lo que dice; y ConvertTo-Json deja un texto suelto sin lista.
  assert.equal(parse(line({ key: "13", app: "Outlook", aumid: "x", texts: "Correo nuevo" })).notif.text, "Correo nuevo");
  assert.equal(parse(line({ key: "13", app: "Outlook", aumid: "x", texts: "Correo nuevo" })).notif.title, "");
});

test("las que se van, sin permiso, y las que no salen (sin texto, de Mito, rotas)", () => {
  assert.deepEqual(parse("gone 12"), { kind: "gone", key: "12" });
  assert.deepEqual(parse("denied"), { kind: "denied" });
  assert.equal(parse(line({ key: "1", app: "Slack", aumid: "x", texts: [] })), null);
  assert.equal(parse(line({ key: "1", app: "Mito", aumid: "x", texts: ["Hola"] })), null);
  assert.equal(parse("n {roto"), null);
  assert.equal(parse("otra cosa"), null);
});

test("en la isla: la app arriba, quién en grande y lo que dice debajo; abrir y descartar", () => {
  const c = peekContent({ next: [] }, new Date(), null, { notif: { key: "1", app: "WhatsApp", title: "Ana", text: "¿Quedamos?", canOpen: true } });
  assert.equal(c.kind, "notif");
  assert.equal(c.kicker, "WhatsApp");
  assert.equal(c.head, "Ana");
  assert.equal(c.title, "¿Quedamos?");
  assert.deepEqual(c.actions.map((a) => a.kind), ["notif-open", "notif-dismiss"]);
  // Sin quién, solo la app; si no se abre, solo descartar. Un aviso de la IA va antes.
  const solo = peekContent({ next: [] }, new Date(), null, { notif: { key: "2", app: "Gmail", title: "", text: "Correo nuevo", canOpen: false } });
  assert.equal(solo.kicker, "Gmail");
  assert.deepEqual(solo.actions.map((a) => a.kind), ["notif-dismiss"]);
  const aviso = { role: "assistant", source: "tick", text: "Le recuerdo la cita", at: new Date().toISOString() };
  assert.notEqual(peekContent({ next: [] }, new Date(), aviso, { notif: { key: "3", app: "X", text: "y" } }).kind, "notif");
});

test("el latido del vigilante de notificaciones no es una notificación", () => {
  assert.equal(parse("alive"), null);
  assert.match(require("../lib/notifs.js").SCRIPT, /if \(-not \$t\.Wait\(5000\)\) \{ return \$null \}/);
});
