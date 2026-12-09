// Las capturas de la ficha de la Microsoft Store (build/store-ficha/, 1920×1080): la portada de la web con la isla de
// demostración (datos de ejemplo, nada del usuario) en cada cosa que puede estar haciendo.
//   npx electron dev/capturas-store.js [url de la web]
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const url = process.argv.find((a) => /^https?:/.test(a)) ?? "https://mito.gontzi.dev/";
// Lo que hace en cada una y la frase que va debajo del título (en lugar de los botones de la web).
const QUE = [
  ["musica", "Lo que suena, siempre a la vista."],
  ["aviso", "Los avisos del móvil, también en el PC."],
  ["llamada", "En las reuniones, cuánto queda. Y la transcribe sin nube."],
  ["codigo", "Mientras trabaja, a mano para preguntarle."],
];
// Fuera lo que es de la web: los botones de descarga, el dock, «Siga bajando» y la barra de scroll.
const CSS = ".cta, .haciendo, .bajar-mas { display: none !important } html { overflow: hidden !important } ::-webkit-scrollbar { display: none }";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const dir = path.join(__dirname, "..", "build", "store-ficha");
  fs.mkdirSync(dir, { recursive: true });
  const win = new BrowserWindow({ width: 1920, height: 1080, useContentSize: true, show: false, webPreferences: { offscreen: true } });
  win.webContents.setZoomFactor(1);
  await win.loadURL(url);
  await wait(4000);
  await win.webContents.insertCSS(CSS);
  for (const [i, [act, frase]] of QUE.entries()) {
    // Elegido a mano: el dock deja de pasar solo.
    await win.webContents.executeJavaScript(`(() => { const r = document.querySelector('input[name=act][value="${act}"]'); r.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); r.click(); window.scrollTo(0, 0); document.querySelector('.entrada').textContent = ${JSON.stringify(frase)}; })()`);
    await wait(2500);
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1920, height: 1080 });
    fs.writeFileSync(path.join(dir, `${i + 1}-${act}.png`), img.toPNG());
  }
  console.log(`capturas en ${dir}`);
  app.exit(0);
});
