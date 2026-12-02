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
  await tab("chat");
  await wait(900);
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
    messages: [{ id: 9_999_999, role: "assistant", text: "Señor, en 25 minutos tiene la llamada con Luis. ¿Le preparo un resumen del presupuesto?", at: new Date().toISOString(), source: "tick" }],
    first: false,
  });
  await wait(250);
  await shot(win, dir, "8-aviso-saltito");
  await wait(1200);
  await shot(win, dir, "9-aviso");
  // Al acabar el aviso, compacta: Mito a la izquierda y cuánto falta para la llamada a la derecha.
  await wait(9500);
  await js(win, `document.getElementById("unread").hidden = true`);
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
  console.log(`capturas en ${dir}`);
}

module.exports = { run };
