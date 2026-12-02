// Solo para probar la isla: guarda cómo se ve la ventana (sin nada de lo que haya debajo) en cada modo:
// dormida, estirada con el ratón encima, abriéndose, abierta y con un aviso. Con ANSELMO_CAPTURA_TEXTO,
// además, le escribe y captura a Mito pensando y la respuesta.
const fs = require("node:fs");
const path = require("node:path");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(win, dir, name) {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(dir, `${name}.png`), img.toPNG());
}

const js = (win, code) => win.webContents.executeJavaScript(code);
const mouse = (win, type) => js(win, `document.getElementById("island").dispatchEvent(new MouseEvent("${type}"))`);

async function run(win, send, dir) {
  fs.mkdirSync(dir, { recursive: true });
  await wait(3000);
  await shot(win, dir, "1-dormida");
  await mouse(win, "mouseenter");
  await wait(140);
  await shot(win, dir, "2-estirandose");
  await wait(900);
  await shot(win, dir, "3-hover");
  await mouse(win, "mouseleave");
  await wait(900);
  send("toggle", true);
  await wait(140);
  await shot(win, dir, "4-abriendose");
  await wait(1100);
  await shot(win, dir, "5-abierta");
  // Las otras pestañas: el día y el calendario.
  const tab = (t) => js(win, `document.querySelector('[data-tab="${t}"]').click()`);
  await tab("day");
  await wait(2500);
  await shot(win, dir, "5b-dia");
  await tab("cal");
  await wait(150);
  await shot(win, dir, "5c-cambiando");
  await wait(2500);
  await shot(win, dir, "5d-calendario");
  await tab("today");
  await wait(2500);
  await shot(win, dir, "5e-hoy");
  await tab("chat");
  await wait(900);
  // Adjuntos: una foto y un PDF en la caja, listos para mandar.
  await js(win, `(() => {
    const c = document.createElement("canvas"); c.width = 64; c.height = 64;
    const g = c.getContext("2d"); g.fillStyle = "#0a84ff"; g.fillRect(0, 0, 64, 64); g.fillStyle = "#ffd60a"; g.fillRect(16, 16, 32, 32);
    return new Promise((ok) => c.toBlob((b) => ok(addFiles([new File([b], "ticket.png", { type: "image/png" }), new File(["%PDF-1.4"], "presupuesto-luis.pdf", { type: "application/pdf" })]))));
  })()`);
  await wait(500);
  await shot(win, dir, "5f-adjuntos");
  await js(win, `[...document.querySelectorAll(".chip-file button")].forEach((b) => b.click())`);
  // Buscar en la conversación (Ctrl+F).
  await js(win, `(() => { openSearch(); const i = document.getElementById("search-input"); i.value = "Luis"; i.dispatchEvent(new Event("input")); })()`);
  await wait(1500);
  await shot(win, dir, "5g-buscar");
  await js(win, `closeSearch()`);
  await wait(300);
  if (process.env.ANSELMO_CAPTURA_TEXTO) {
    await js(win, `(() => { const i = document.getElementById("input"); i.value = ${JSON.stringify(process.env.ANSELMO_CAPTURA_TEXTO)}; document.getElementById("ask").requestSubmit(); })()`);
    await wait(600);
    await shot(win, dir, "6-pensando");
    await wait(16000);
    await shot(win, dir, "7-respuesta");
  }
  send("toggle");
  await wait(900);
  // Un aviso: lo que mandaría el Worker si Anselmo le escribiera ahora por su cuenta.
  send("state", {
    now: new Date().toISOString(),
    name: "Mito",
    character: "Mayordomo clásico",
    mood: { humor: -22, label: "preocupado", reason: "El presupuesto de Luis lleva días esperando" },
    next: [{ kind: "event", text: "Llamada con Luis (presupuesto)", at: new Date(Date.now() + 25 * 60_000).toISOString() }],
    messages: [{ id: 9_999_999, role: "assistant", text: "Señor, en 25 minutos tiene la llamada con Luis. ¿Le preparo un resumen del presupuesto?", at: new Date().toISOString(), source: "tick", buttons: ["Sí, prepáralo", "No hace falta"] }],
    first: false,
  });
  await wait(250);
  await shot(win, dir, "8-aviso-saltito");
  await wait(1200);
  await shot(win, dir, "9-aviso");
  // Al acabar el aviso, compacta: Mito a la izquierda y cuánto falta para la llamada a la derecha.
  await wait(9500);
  // (Con botones, el aviso aguanta más: se le manda dormir para seguir.)
  await js(win, `document.getElementById("unread").hidden = true; setMode("sleep")`);
  send("state", {
    now: new Date().toISOString(),
    name: "Mito",
    character: "Mayordomo clásico",
    mood: null,
    next: [{ kind: "event", text: "Llamada con Luis", at: new Date(Date.now() + 25 * 60_000).toISOString() }],
    messages: [],
    first: false,
  });
  await wait(1200);
  await shot(win, dir, "10-compacta");
  // Estirada con lo próximo: un recordatorio (Hecho / 10 min más) y una reunión que empieza ya (Unirse).
  send("state", {
    now: new Date().toISOString(),
    name: "Mito",
    character: "Mayordomo clásico",
    mood: null,
    next: [{ kind: "reminder", id: 1, text: "Llamar al fontanero", at: new Date(Date.now() + 4 * 60_000).toISOString() }],
    messages: [],
    first: false,
  });
  await mouse(win, "mouseenter");
  await wait(1100);
  await shot(win, dir, "11-recordatorio");
  await mouse(win, "mouseleave");
  await wait(900);
  send("state", {
    now: new Date().toISOString(),
    name: "Mito",
    character: "Mayordomo clásico",
    mood: null,
    next: [{ kind: "event", text: "Llamada con Luis", at: new Date(Date.now() + 3 * 60_000).toISOString(), end: new Date(Date.now() + 33 * 60_000).toISOString(), link: "https://meet.google.com/abc-defg-hij" }],
    messages: [],
    first: false,
  });
  await mouse(win, "mouseenter");
  await wait(1100);
  await shot(win, dir, "12-unirse");
  await mouse(win, "mouseleave");
  await wait(900);
  // En plena reunión: la isla compacta cuenta lo que queda.
  send("state", {
    now: new Date().toISOString(),
    name: "Mito",
    character: "Mayordomo clásico",
    mood: null,
    current: { text: "Llamada con Luis", start: new Date(Date.now() - 10 * 60_000).toISOString(), end: new Date(Date.now() + 20 * 60_000).toISOString(), link: "https://meet.google.com/abc-defg-hij" },
    next: [],
    messages: [],
    first: false,
  });
  await wait(1200);
  await shot(win, dir, "13-en-reunion");
  await mouse(win, "mouseenter");
  await wait(1100);
  await shot(win, dir, "14-en-reunion-estirada");
  console.log(`capturas en ${dir}`);
}

module.exports = { run };
