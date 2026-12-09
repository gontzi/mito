// Los iconos del paquete de la Microsoft Store (build/appx/), con el Mito de assets/icon.png a cada tamaño: el del menú Inicio y la barra de tareas, las baldosas y el de la ficha de la Store (300 px).
//   npx electron dev/iconos-store.js
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

// El mismo dibujo que el icono del programa (assets/icon.png, de dev/icono.js), a cada tamaño.
const icon = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, "..", "assets", "icon.png")).toString("base64")}`;

// [archivo, ancho, alto, tamaño de Mito]: en las baldosas con aire alrededor, como piden las guías de Windows.
const ICONOS = [
  ["StoreLogo.png", 50, 50, 50],
  ["Square44x44Logo.png", 44, 44, 44],
  ["Square44x44Logo.targetsize-256.png", 256, 256, 256],
  ["Square44x44Logo.targetsize-256_altform-unplated.png", 256, 256, 256],
  ["Square44x44Logo.targetsize-48_altform-unplated.png", 48, 48, 48],
  ["Square44x44Logo.targetsize-24_altform-unplated.png", 24, 24, 24],
  ["Square150x150Logo.png", 150, 150, 96],
  ["Wide310x150Logo.png", 310, 150, 96],
  ["ficha-store-300.png", 300, 300, 300],
];

app.whenReady().then(async () => {
  const dir = path.join(__dirname, "..", "build", "appx");
  fs.mkdirSync(dir, { recursive: true });
  // Una ventana grande (las muy pequeñas no llegan a pintarse) y, dentro, la caja de cada icono arriba a la izquierda.
  const win = new BrowserWindow({ width: 400, height: 400, useContentSize: true, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  for (const [name, w, h, s] of ICONOS) {
    const page = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;overflow:hidden}#c{width:${w}px;height:${h}px;display:grid;place-items:center}
img{width:${s}px;height:${s}px;display:block}</style><div id="c"><img src="${icon}"></div>`;
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
    await new Promise((r) => setTimeout(r, 400));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: w, height: h });
    const out = img.getSize().width === w ? img : img.resize({ width: w, height: h, quality: "best" });
    fs.writeFileSync(path.join(dir, name), out.toPNG());
  }
  console.log(`iconos de la Store en ${dir}`);
  app.exit(0);
});
