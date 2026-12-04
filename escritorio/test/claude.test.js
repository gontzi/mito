const { test } = require("node:test");
const assert = require("node:assert/strict");
const MitoClaude = require("../lib/claude.js");
const { wav } = require("../ui/text.js");

// Un SDK de Anthropic de mentira: contesta lo que le pongan en `replies` y apunta lo que le piden.
function fakeSdk(replies) {
  class APIError extends Error {}
  class Fake {
    constructor(opts) {
      this.opts = opts;
      Fake.instance = this;
      this.calls = [];
      this.beta = {
        messages: {
          create: async (p) => {
            this.calls.push(structuredClone(p));
            const next = replies.shift();
            if (!next) throw new Error("sin respuesta preparada");
            return typeof next === "function" ? next(p) : next;
          },
        },
      };
      this.models = { list: async () => ({ data: [] }) };
    }
  }
  Fake.APIError = APIError;
  for (const n of ["AuthenticationError", "PermissionDeniedError", "RateLimitError", "BadRequestError", "APIConnectionError"]) Fake[n] = class extends APIError {};
  return Fake;
}

function memoryStorage() {
  const m = new Map();
  return {
    m,
    readText: (n) => m.get(n) ?? null,
    writeText: (n, t) => m.set(n, t),
    readBytes: (n) => m.get(n) ?? null,
    writeBytes: (n, b) => m.set(n, new Uint8Array(b)),
    remove: (n) => m.delete(n),
  };
}

const text = (t) => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const NOW = () => new Date("2026-12-04T15:30:00Z");

function connector(replies, extra = {}) {
  const Anthropic = fakeSdk(replies);
  const storage = memoryStorage();
  const c = MitoClaude.create({ key: "sk-ant-prueba" }, { Anthropic, storage, now: NOW, ...extra });
  return { c, Anthropic, storage };
}
const post = (body) => ({ method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

test("el estado: sin calendario, con lo que sabe hacer; con voz solo si el aparato escucha", async () => {
  const { c } = connector([]);
  const s = await (await c.request("/escritorio/estado")).json();
  assert.equal(s.asistente, "Claude");
  assert.deepEqual(s.messages, []);
  assert.deepEqual(s.next, []);
  assert.equal(s.mood, null);
  assert.deepEqual(s.capacidades, ["chat", "archivos", "buscar"]);
  assert.equal(s.voz, undefined);
  const withVoice = connector([], { speech: { transcribe: async () => "", speak: async () => null } }).c;
  const v = await (await withVoice.request("/escritorio/estado")).json();
  assert.ok(v.capacidades.includes("voz"));
  assert.equal(v.voz, "wav");
});

test("hablar: contesta, lo guarda y luego llega por el estado (con «desde»)", async () => {
  const { c, Anthropic } = connector([text("Buenas tardes, señor.")]);
  const r = await (await c.request("/escritorio/hablar", post({ texto: "Hola" }))).json();
  assert.equal(r.text, "Buenas tardes, señor.");
  const call = Anthropic.instance.calls[0];
  assert.equal(call.model, "claude-opus-5-5");
  assert.equal(call.fallbacks, "default");
  assert.deepEqual(call.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(call.tools[0].name, "mito");
  // La hora va en el mensaje (no en el system, que así se queda en caché).
  assert.match(call.messages.at(-1).content[0].text, /^\[Ahora: /);
  assert.equal(call.messages.at(-1).content.at(-1).text, "Hola");
  const s = await (await c.request("/escritorio/estado")).json();
  assert.deepEqual(s.messages.map((m) => [m.role, m.text]), [["user", "Hola"], ["assistant", "Buenas tardes, señor."]]);
  const after = await (await c.request(`/escritorio/estado?desde=${s.messages[0].id}`)).json();
  assert.equal(after.messages.length, 1);
});

test("la historia va a Claude en la siguiente pregunta", async () => {
  const { c, Anthropic } = connector([text("Uno."), text("Dos.")]);
  await c.request("/escritorio/hablar", post({ texto: "Primera" }));
  await c.request("/escritorio/hablar", post({ texto: "Segunda" }));
  const msgs = Anthropic.instance.calls[1].messages;
  assert.deepEqual(msgs.slice(0, 2), [{ role: "user", content: "Primera" }, { role: "assistant", content: "Uno." }]);
});

test("la herramienta mito: la acción vuelve a la isla y Claude termina de contestar", async () => {
  const { c, Anthropic } = connector([
    { stop_reason: "tool_use", content: [{ type: "text", text: "" }, { type: "tool_use", id: "t1", name: "mito", input: { action: "programa", nombre: "Spotify" } }] },
    text("Hecho, señor."),
  ]);
  const r = await (await c.request("/escritorio/hablar", post({ texto: "Abre Spotify" }))).json();
  assert.deepEqual(r.actions, [{ kind: "programa", nombre: "Spotify" }]);
  assert.equal(r.text, "Hecho, señor.");
  const second = Anthropic.instance.calls[1].messages;
  assert.equal(second.at(-1).content[0].type, "tool_result");
  assert.equal(second.at(-1).content[0].tool_use_id, "t1");
});

test("con un documento de fuera no hay órdenes ni capturas; en el móvil, nada del PC", () => {
  assert.ok(MitoClaude.toAction({ action: "orden", orden: "dir", explicacion: "Lista" }, { where: "pc", tainted: true }).error);
  assert.deepEqual(MitoClaude.toAction({ action: "orden", orden: "dir", explicacion: "Lista" }, { where: "pc", tainted: false }), { kind: "orden", orden: "dir", explicacion: "Lista" });
  assert.ok(MitoClaude.toAction({ action: "orden", orden: "ls", explicacion: "x" }, { where: "movil" }).error);
  assert.ok(MitoClaude.toAction({ action: "web", url: "javascript:alert(1)" }, { where: "pc" }).error);
  assert.deepEqual(MitoClaude.toAction({ action: "voz", activar: true }, { where: "movil" }), { kind: "voz", activar: true });
  const movil = MitoClaude.mitoTool("movil").input_schema.properties.action.enum;
  assert.ok(!movil.includes("orden") && !movil.includes("captura"));
});

test("una foto: va a Claude como imagen, se guarda y se puede pedir otra vez", async () => {
  const { c, Anthropic } = connector([text("Un gato.")]);
  const form = new FormData();
  form.append("texto", "¿Qué es?");
  form.append("archivo", new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), "gato.png");
  const packed = new Response(form);
  const body = Buffer.from(await packed.arrayBuffer());
  const r = await (await c.request("/escritorio/hablar", { method: "POST", body, headers: { "Content-Type": packed.headers.get("Content-Type") } })).json();
  assert.equal(r.text, "Un gato.");
  const img = Anthropic.instance.calls[0].messages.at(-1).content.find((b) => b.type === "image");
  assert.equal(img.source.media_type, "image/png");
  assert.equal(img.source.data, Buffer.from([1, 2, 3]).toString("base64"));
  const s = await (await c.request("/escritorio/estado")).json();
  const mine = s.messages.find((m) => m.role === "user");
  assert.deepEqual(mine.files, [{ kind: "photo", name: "gato.png", mime: "image/png", size: 3 }]);
  const f = await c.request(`/escritorio/archivo?m=${mine.id}&i=0`);
  assert.equal(f.headers.get("Content-Type"), "image/png");
  assert.deepEqual([...new Uint8Array(await f.arrayBuffer())], [1, 2, 3]);
});

test("de palabra: lo transcribe el aparato y contesta con voz", async () => {
  const speech = { transcribe: async (b) => (b.length ? "qué hora es" : null), speak: async (t) => ({ b64: Buffer.from(t).toString("base64"), type: "audio/wav" }) };
  const { c, Anthropic } = connector([text("Son las **cuatro**.")], { speech });
  const form = new FormData();
  form.append("texto", "");
  form.append("audio", new Blob([new Uint8Array([9, 9])], { type: "audio/wav" }), "voz.wav");
  const packed = new Response(form);
  const r = await (await c.request("/escritorio/hablar", { method: "POST", body: Buffer.from(await packed.arrayBuffer()), headers: { "Content-Type": packed.headers.get("Content-Type") } })).json();
  assert.equal(r.heard, "qué hora es");
  assert.equal(r.audioType, "audio/wav");
  // Lo que se lee en voz alta, sin Markdown.
  assert.equal(Buffer.from(r.audio, "base64").toString(), "Son las cuatro.");
  assert.match(Anthropic.instance.calls[0].messages.at(-1).content.at(-1).text, /^\(Hablado\) qué hora es$/);
});

test("una clave que no vale es un 403 (pide la clave); otros errores, su mensaje", async () => {
  const Anthropic = fakeSdk([]);
  const c = MitoClaude.create({ key: "sk-ant-mala" }, { Anthropic, storage: memoryStorage(), now: NOW });
  Anthropic.instance.beta.messages.create = async () => {
    throw new Anthropic.AuthenticationError("401");
  };
  const r = await c.request("/escritorio/hablar", post({ texto: "Hola" }));
  assert.equal(r.status, 403);
  // Lo que no se contestó no se queda en la conversación.
  assert.deepEqual((await (await c.request("/escritorio/estado")).json()).messages, []);
  Anthropic.instance.models.list = async () => {
    throw new Anthropic.AuthenticationError("401");
  };
  assert.equal((await c.check()).status, 403);
});

test("el calendario y lo demás de Anselmo: no hay (409); las llamadas, sí sin más", async () => {
  const { c } = connector([]);
  for (const p of ["/escritorio/hoy", "/escritorio/calendario?desde=2026-12-01&dias=7", "/escritorio/huecos?minutos=30"]) assert.equal((await c.request(p)).status, 409);
  assert.deepEqual(await (await c.request("/escritorio/llamada", post({ estado: "dentro" }))).json(), { ok: true, call: null });
  assert.equal((await c.request("/escritorio/otra")).status, 404);
});

test("buscar y subir en la conversación", async () => {
  const { c } = connector(Array.from({ length: 30 }, (_, i) => text(`respuesta ${i}`)));
  for (let i = 0; i < 30; i++) await c.request("/escritorio/hablar", post({ texto: i === 3 ? "el paraguas azul" : `pregunta ${i}` }));
  const found = await (await c.request("/escritorio/buscar?q=PARAGUAS")).json();
  assert.equal(found.messages.length, 1);
  const s = await (await c.request("/escritorio/estado")).json();
  assert.equal(s.messages.length, 30);
  const older = await (await c.request(`/escritorio/mensajes?antes=${s.messages[0].id}`)).json();
  assert.equal(older.messages.length, 30);
  assert.equal(older.more, false);
});

test("el WAV: cabecera de 44 bytes, 16 bits, un canal", () => {
  const buf = wav(new Float32Array([0, 1, -1, 2]), 16000);
  const v = new DataView(buf);
  assert.equal(buf.byteLength, 44 + 8);
  assert.equal(String.fromCharCode(...new Uint8Array(buf, 0, 4)), "RIFF");
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getInt16(46, true), 0x7fff);
  assert.equal(v.getInt16(48, true), -0x8000);
  assert.equal(v.getInt16(50, true), 0x7fff); // recortado
});
