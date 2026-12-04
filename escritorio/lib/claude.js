// El conector de Claude: Mito habla directamente con la API de Anthropic, con la clave de quien lo usa, sin servidor
// propio. Hace de «servidor» en local: contesta a las mismas rutas del protocolo de Mito (PROTOCOLO.md) que el Worker
// de Anselmo, así que la isla no sabe con quién habla. Lo mismo en el PC (Electron, proceso principal) y en el móvil
// (el WebView, con la clave en Android: la página nunca la ve).
//
// Lo que hay: el chat (con su historia, guardada en el aparato), fotos y PDF, buscar en la conversación, voz (si el
// aparato sabe escuchar y hablar) y la herramienta «mito» (abrir programas, páginas, capturas…). Lo que no hay: el
// calendario, los recordatorios, el día ni la memoria de Anselmo: eso es de Anselmo.
//
// Sin dependencias del entorno: el SDK de Anthropic, el fetch, dónde se guarda y la voz llegan de fuera.

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MitoClaude = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /** El modelo por defecto. */
  const MODEL = "claude-opus-5-5";
  /** Lo que se trae de golpe al arrancar, de cuánto en cuánto se sube y cuánta historia lee Claude. */
  const FIRST = 30;
  const PAGE = 40;
  const HISTORY = 30;
  /** Lo que se guarda como mucho (los mensajes más viejos se olvidan, con sus ficheros). */
  const KEEP = 1000;
  const MAX_TEXT = 2000;
  const MAX_FILES = 5;
  /** Vueltas de herramienta por respuesta (y acciones para la isla). */
  const MAX_ROUNDS = 4;
  const MAX_ACTIONS = 3;
  const IMAGE = /^image\/(jpeg|png|gif|webp)$/;
  const TEXTISH = /^(text\/|application\/(json|xml|csv|x-yaml|yaml|javascript))/;

  const CAPABILITIES = ["chat", "archivos", "buscar"];
  const NO_CALENDAR = "Con Claude no tengo calendario, recordatorios ni el día: eso lo hago conectado a Anselmo.";

  function system(where) {
    const device = where === "movil" ? "el móvil" : "el ordenador";
    return [
      `Eres Mito, un mayordomito que vive en una isla pequeña arriba de la pantalla de ${device} de quien te usa. Por dentro eres Claude, de Anthropic.`,
      "Hablas en español de España y tratas de usted, con cariño y un punto de humor, como un mayordomo joven y servicial. Le llamas «señor» de vez en cuando, sin abusar.",
      "La isla es pequeña: contesta corto (una a cuatro frases) salvo que te pida más. Texto plano: nada de tablas ni títulos; como mucho una lista corta o un bloque de código si hace falta.",
      "No tienes calendario, recordatorios, correo ni memoria entre conversaciones más allá de lo que se ve aquí. Si te pide algo de eso, díselo con naturalidad (con Anselmo conectado sí podría) y ayúdale en lo que puedas.",
      "Con la herramienta mito puedes hacer cosas en su aparato cuando te lo pide. Mito lo hace al recibir tu respuesta: contesta corto («Hecho, señor.»). No inventes lo que no ves.",
      "Si el mensaje empieza con «(Hablado)», te lo ha dicho de palabra y tu respuesta se leerá en voz alta: sin listas, ni código, ni emojis, ni direcciones largas.",
    ].join("\n");
  }

  /** La herramienta «mito»: lo que Mito hace en el aparato. En el móvil, solo lo que se puede en el móvil. */
  function mitoTool(where) {
    const pc = where !== "movil";
    const actions = pc
      ? ["captura", "cerrar", "esconder", "voz", "copiar", "programa", "web", "archivo", "orden", "grabar"]
      : ["cerrar", "esconder", "voz", "copiar", "programa", "web"];
    const props = {
      action: { type: "string", enum: actions, description: "Qué hace Mito" },
      activar: { type: "boolean", description: "Con voz: true para leerle las respuestas en voz alta, false para dejar de hacerlo. Con grabar: true empieza, false para." },
      texto: { type: "string", description: "Con copiar: el texto que va al portapapeles" },
      nombre: { type: "string", description: "Con programa: el nombre del programa, juego o app tal como se llama («Spotify», «Steam»)" },
      url: { type: "string", description: "Con web: la dirección completa, con https:// (si no la sabe, la de una búsqueda de Google)" },
    };
    if (pc) {
      props.pregunta = { type: "string", description: "Con captura: lo que quiere saber de la pantalla («¿Qué ves?» si no dice nada)" };
      props.ruta = { type: "string", description: "Con archivo: la ruta completa, o descargas, documentos, escritorio, videos, imagenes o musica" };
      props.orden = { type: "string", description: "Con orden: la orden de PowerShell (en Linux, de bash)" };
      props.explicacion = { type: "string", description: "Con orden: qué hace, en una frase corta en español («Cierra Chrome»)" };
    }
    const what = pc
      ? "En la isla: «saca una captura» (captura), «ciérrate» (cerrar), «escóndete», «léeme las respuestas» (voz), «copia eso» (copiar). En el PC: abrir un programa o juego por su nombre (programa), una página (web), un archivo o carpeta (archivo), grabar la pantalla (grabar) y, para todo lo demás (cerrar un programa, el volumen, apagar…), una orden (orden, con su explicación): Mito se la enseña y solo la ejecuta si él pulsa Ejecutar. Con captura y con el resultado de una orden, Mito te lo manda en un mensaje nuevo."
      : "En la isla: «ciérrate» (cerrar), «escóndete», «léeme las respuestas» (voz), «copia eso» (copiar). En el móvil: abrir una app por su nombre (programa) o una página (web).";
    return {
      name: "mito",
      description: `Hace algo en su ${pc ? "ordenador" : "móvil"} por medio de Mito, cuando te lo pide. ${what}`,
      input_schema: { type: "object", properties: props, required: ["action"], additionalProperties: false },
    };
  }

  /** Lo que pide Claude con la herramienta → la acción para la isla (como las del Worker), o {error}. */
  function toAction(input, { where, tainted }) {
    const a = input && typeof input === "object" ? input : {};
    const str = (k, max) => (typeof a[k] === "string" && a[k].trim() ? a[k].trim().slice(0, max) : null);
    const pc = where !== "movil";
    switch (a.action) {
      case "captura":
        if (!pc) break;
        if (tainted) return { error: "Con un documento de fuera en este mensaje no miro su pantalla: que me lo pida en un mensaje aparte." };
        return { kind: "captura", pregunta: str("pregunta", 500) ?? "¿Qué ves?" };
      case "cerrar":
      case "esconder":
        return { kind: a.action };
      case "voz":
      case "grabar":
        if (a.action === "grabar" && !pc) break;
        if (typeof a.activar !== "boolean") return { error: "activar: true o false." };
        return { kind: a.action, activar: a.activar };
      case "copiar": {
        const t = str("texto", 20_000);
        return t ? { kind: "copiar", texto: t } : { error: "Falta el texto." };
      }
      case "programa": {
        const n = str("nombre", 120);
        return n ? { kind: "programa", nombre: n } : { error: "Falta el nombre." };
      }
      case "web": {
        const u = str("url", 2000);
        return u && /^https?:\/\/\S+$/i.test(u) ? { kind: "web", url: u } : { error: "url: una dirección http(s) completa." };
      }
      case "archivo": {
        if (!pc) break;
        const r = str("ruta", 500);
        return r ? { kind: "archivo", ruta: r } : { error: "Falta la ruta." };
      }
      case "orden": {
        if (!pc) break;
        if (tainted) return { error: "Con un documento de fuera en este mensaje no ejecuto órdenes: que me lo pida en un mensaje aparte." };
        const o = str("orden", 4000);
        const e = str("explicacion", 200);
        return o && e ? { kind: "orden", orden: o, explicacion: e } : { error: "Faltan la orden y su explicación." };
      }
    }
    return { error: `Eso no lo puedo hacer en ${pc ? "el ordenador" : "el móvil"}.` };
  }

  // ── Utilidades ──

  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

  function toB64(bytes) {
    if (typeof Buffer !== "undefined") return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  const asBytes = (b) => (b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : null);

  /** Para leerlo en voz alta: sin marcas de Markdown ni enlaces largos. */
  function speakable(text) {
    return String(text)
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "el enlace")
      .replace(/[*_#>]+/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 3000);
  }

  /** «jueves, 4 de diciembre de 2026, 15:30», en la hora del aparato. */
  function stamp(now) {
    try {
      return new Intl.DateTimeFormat("es-ES", { dateStyle: "full", timeStyle: "short" }).format(now);
    } catch {
      return now.toISOString();
    }
  }

  // ── La conversación, guardada en el aparato ──

  async function openStore(storage, now) {
    let data = null;
    try {
      data = JSON.parse((await storage.readText("chat.json")) || "null");
    } catch {}
    if (!data || !Array.isArray(data.messages) || !Number.isInteger(data.next)) data = { next: 1, messages: [] };
    const save = () => storage.writeText("chat.json", JSON.stringify(data));
    const fileName = (id, i) => `files/${id}-${i}`;
    return {
      all: () => data.messages,
      async add(role, text, files = []) {
        const m = { id: data.next++, role, text: String(text ?? ""), at: now().toISOString(), source: "chat" };
        if (files.length) {
          m.files = files.map((f) => ({ kind: /^image\//.test(f.type) ? "photo" : "document", name: f.name, mime: f.type, size: f.bytes.byteLength }));
          for (let i = 0; i < files.length; i++) await storage.writeBytes(fileName(m.id, i), files[i].bytes);
        }
        data.messages.push(m);
        // Lo más viejo se olvida, con sus ficheros.
        while (data.messages.length > KEEP) {
          const old = data.messages.shift();
          for (let i = 0; i < (old.files?.length ?? 0); i++) await storage.remove(fileName(old.id, i));
        }
        await save();
        return m;
      },
      async file(id, i) {
        const m = data.messages.find((x) => x.id === id);
        const meta = m?.files?.[i];
        if (!meta) return null;
        const bytes = await storage.readBytes(fileName(id, i));
        return bytes ? { meta, bytes } : null;
      },
      async clear() {
        for (const m of data.messages) for (let i = 0; i < (m.files?.length ?? 0); i++) await storage.remove(fileName(m.id, i));
        data = { next: data.next, messages: [] };
        await save();
      },
    };
  }

  /** Lo que llega a hablar: JSON {texto, voz} o un formulario con texto, archivo (varios), captura, audio y voz. */
  async function readTalk(init) {
    const type = init.contentType || init.headers?.["Content-Type"] || init.headers?.["content-type"] || "application/json";
    const body = init.body ?? "";
    if (/^multipart\/form-data/.test(type)) {
      let form;
      try {
        form = await new Response(body, { headers: { "Content-Type": type } }).formData();
      } catch {
        return { error: "No he podido leer lo que me manda." };
      }
      const files = [];
      const shots = new Set(form.getAll("captura").map(String));
      for (const f of form.getAll("archivo")) {
        if (typeof f === "string" || !f.size) continue;
        files.push({ name: String(f.name || "fichero").slice(0, 120), type: String(f.type || "application/octet-stream").split(";")[0], bytes: new Uint8Array(await f.arrayBuffer()), screenshot: shots.has(f.name) });
      }
      const audio = form.get("audio");
      return {
        text: String(form.get("texto") ?? "").trim().slice(0, MAX_TEXT),
        files,
        audio: audio && typeof audio !== "string" && audio.size ? new Uint8Array(await audio.arrayBuffer()) : null,
        voice: form.get("voz") === "1",
      };
    }
    try {
      const raw = typeof body === "string" ? body : new TextDecoder().decode(asBytes(body) ?? new Uint8Array());
      const b = JSON.parse(raw || "{}");
      return { text: typeof b.texto === "string" ? b.texto.trim().slice(0, MAX_TEXT) : "", files: [], audio: null, voice: b.voz === true };
    } catch {
      return { error: "JSON incorrecto" };
    }
  }

  /** Lo de este mensaje para Claude: fotos, PDF y texto tal cual; lo demás, solo su nombre. */
  function fileBlocks(files) {
    const out = [];
    for (const f of files) {
      if (IMAGE.test(f.type)) out.push({ type: "image", source: { type: "base64", media_type: f.type, data: toB64(f.bytes) } });
      else if (f.type === "application/pdf") out.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: toB64(f.bytes) }, title: f.name });
      else if (TEXTISH.test(f.type) && f.bytes.byteLength <= 200_000) out.push({ type: "text", text: `«${f.name}»:\n${new TextDecoder().decode(f.bytes)}` });
      else out.push({ type: "text", text: `(Me manda «${f.name}», ${f.type}, que no sé abrir.)` });
    }
    return out;
  }

  /** La historia guardada → mensajes para Claude (solo texto; de los ficheros viejos, su nombre). */
  function historyMessages(list) {
    const out = [];
    for (const m of list) {
      const files = (m.files ?? []).map((f) => `[${f.kind === "photo" ? "foto" : "fichero"}: ${f.name}]`).join(" ");
      const text = [m.text.slice(0, 4000), files].filter(Boolean).join("\n") || "…";
      if (!out.length && m.role !== "user") continue;
      out.push({ role: m.role === "user" ? "user" : "assistant", content: text });
    }
    return out;
  }

  /**
   * El conector. {key, model} de la configuración; Anthropic (la clase del SDK), fetch (opcional), storage
   * ({readText, writeText, readBytes, writeBytes, remove}, síncrono o no), speech ({transcribe(wav), speak(texto)} o
   * null) y where («pc» o «movil»).
   */
  function create({ key, model }, { Anthropic, fetch, storage, speech = null, where = "pc", now = () => new Date(), apiKeyInNative = false }) {
    const client = new Anthropic({
      apiKey: key,
      maxRetries: 2,
      timeout: 170_000,
      ...(fetch ? { fetch } : {}),
      // En el móvil la página no tiene la clave (la pone Android en cada petición): no hay nada que exponer.
      ...(apiKeyInNative ? { dangerouslyAllowBrowser: true } : {}),
    });
    const useModel = typeof model === "string" && /^claude-[\w.-]+$/.test(model) ? model : MODEL;
    const capabilities = [...CAPABILITIES, ...(speech ? ["voz"] : [])];
    const tool = mitoTool(where);
    let store = null;
    const getStore = async () => (store ??= await openStore(storage, now));

    /** El texto de un error del SDK, y si es de la clave. */
    function apiError(err) {
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return json({ error: "La clave de Claude no vale. Póngala de nuevo (la de console.anthropic.com)." }, 403);
      if (err instanceof Anthropic.RateLimitError) return json({ error: "Claude está saturado ahora mismo. Pruebe en un momento." }, 429);
      if (err instanceof Anthropic.BadRequestError) return json({ error: `Claude no lo acepta: ${err.message}` }, 400);
      if (err instanceof Anthropic.APIConnectionError) return json({ error: "No llego a Claude. ¿Hay internet?" }, 502);
      if (err instanceof Anthropic.APIError) return json({ error: `Claude contesta ${err.status ?? "con un error"}.` }, 502);
      return json({ error: String(err?.message ?? err) }, 500);
    }

    async function talk(init) {
      const got = await readTalk(init);
      if (got.error) return json({ error: got.error }, 400);
      if (got.files.length > MAX_FILES) return json({ error: `Como mucho ${MAX_FILES} ficheros de una vez.` }, 400);
      let text = got.text;
      let heard = null;
      if (got.audio) {
        if (!speech) return json({ error: "Aquí no sé escuchar: escríbamelo." }, 422);
        heard = await speech.transcribe(got.audio).catch(() => null);
        if (!heard || !heard.trim()) return json({ error: "No le he entendido. ¿Me lo repite?" }, 422);
        heard = heard.trim().slice(0, MAX_TEXT);
        text = heard;
      }
      if (!text && !got.files.length) return json({ error: "sin texto" }, 400);
      const s = await getStore();
      const history = historyMessages(s.all().slice(-HISTORY));
      const said = heard ? `(Hablado) ${text}` : text;
      const content = [{ type: "text", text: `[Ahora: ${stamp(now())}]` }, ...fileBlocks(got.files), { type: "text", text: said || "(Le mando esto.)" }];
      const messages = [...history, { role: "user", content }];
      // Un documento de fuera puede traer instrucciones escondidas: con él, nada de mirar la pantalla ni de órdenes.
      const tainted = got.files.some((f) => !f.screenshot);
      const actions = [];
      let reply = "";
      try {
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const r = await client.beta.messages.create({
            model: useModel,
            max_tokens: 16000,
            // Si Claude rehúsa por un filtro de seguridad, la API lo reintenta en otro modelo (fallbacks).
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            cache_control: { type: "ephemeral" },
            output_config: { effort: "low" },
            system: system(where),
            tools: [tool],
            messages,
          });
          if (r.stop_reason === "refusal") {
            reply = "Eso no se lo puedo contestar, señor.";
            break;
          }
          const said = r.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
          const uses = r.content.filter((b) => b.type === "tool_use");
          if (r.stop_reason !== "tool_use" || !uses.length) {
            reply = said;
            break;
          }
          messages.push({ role: "assistant", content: r.content });
          messages.push({
            role: "user",
            content: uses.map((u) => {
              let res = u.name === "mito" ? toAction(u.input, { where, tainted }) : { error: "No conozco esa herramienta." };
              if (!res.error && actions.length >= MAX_ACTIONS) res = { error: "Ya van tres cosas para Mito en esta respuesta." };
              if (!res.error) actions.push(res);
              const note = res.error ?? (res.kind === "captura" ? "Mito te mandará la captura en un mensaje nuevo." : res.kind === "orden" ? "Mito se la enseña y la ejecuta si él la confirma." : "Mito lo hará al recibir tu respuesta.");
              return { type: "tool_result", tool_use_id: u.id, content: note, ...(res.error ? { is_error: true } : {}) };
            }),
          });
          reply = said;
        }
      } catch (err) {
        return apiError(err);
      }
      if (!reply) reply = actions.length ? "Hecho, señor." : "…";
      await s.add("user", heard ? text : got.text, got.files);
      await s.add("assistant", reply);
      let audio = null;
      if (speech && (heard || got.voice)) audio = await speech.speak(speakable(reply)).catch(() => null);
      return json({ text: reply, buttons: [], ...(heard ? { heard } : {}), ...(audio ? { audio: audio.b64, audioType: audio.type } : {}), ...(actions.length ? { actions } : {}) });
    }

    /** Las rutas del protocolo. Devuelve un Response, como haría el Worker. */
    async function request(pathname, init = {}) {
      const url = new URL(pathname, "http://mito.local");
      const method = (init.method || "GET").toUpperCase();
      const p = url.pathname;
      if (method === "GET" && p === "/escritorio/estado") {
        const s = await getStore();
        const raw = url.searchParams.get("desde");
        const since = raw !== null && /^\d{1,12}$/.test(raw) ? Number(raw) : null;
        const list = since === null ? s.all().slice(-FIRST) : s.all().filter((m) => m.id > since).slice(0, FIRST);
        return json({
          now: now().toISOString(),
          name: "Mito",
          asistente: "Claude",
          character: "Claude",
          mood: null,
          next: [],
          current: null,
          messages: list,
          call: null,
          capacidades: capabilities,
          ...(speech ? { voz: "wav" } : {}),
        });
      }
      if (method === "GET" && p === "/escritorio/mensajes") {
        const before = Number(url.searchParams.get("antes"));
        if (!Number.isInteger(before) || before <= 0) return json({ error: "falta «antes»" }, 400);
        const older = (await getStore()).all().filter((m) => m.id < before);
        return json({ messages: older.slice(-PAGE), more: older.length > PAGE });
      }
      if (method === "GET" && p === "/escritorio/buscar") {
        const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100).toLowerCase();
        if (q.length < 2) return json({ error: "Escriba al menos dos letras." }, 400);
        const found = (await getStore()).all().filter((m) => m.text.toLowerCase().includes(q));
        return json({ q, messages: found.slice(-40).reverse() });
      }
      if (method === "GET" && p === "/escritorio/archivo") {
        const m = Number(url.searchParams.get("m"));
        const i = Number(url.searchParams.get("i") ?? "0");
        if (!Number.isInteger(m) || !Number.isInteger(i) || i < 0 || i > 9) return json({ error: "falta el mensaje" }, 400);
        const f = await (await getStore()).file(m, i);
        if (!f) return json({ error: "no existe" }, 404);
        return new Response(f.bytes, { headers: { "Content-Type": f.meta.mime || "application/octet-stream" } });
      }
      if (method === "POST" && p === "/escritorio/hablar") return talk(init);
      // Las llamadas: no hay calendario que cerrar; se dice que sí y ya.
      if (method === "POST" && p === "/escritorio/llamada") return json({ ok: true, call: null });
      if (["/escritorio/hoy", "/escritorio/dia", "/escritorio/calendario", "/escritorio/huecos", "/escritorio/posponer", "/escritorio/recordatorio"].includes(p)) return json({ error: NO_CALENDAR }, 409);
      return json({ error: "no existe" }, 404);
    }

    /** Comprueba la clave sin gastar: la lista de modelos. Lanza el error si no vale. */
    async function check() {
      try {
        await client.models.list({ limit: 1 });
        return { ok: true };
      } catch (err) {
        const r = apiError(err);
        return { error: (await r.json()).error, status: r.status };
      }
    }

    return { request, check, capabilities, model: useModel, clear: async () => (await getStore()).clear() };
  }

  return { create, toAction, mitoTool, speakable, readTalk, historyMessages, MODEL };
});
