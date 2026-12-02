// Pinta el icono de la bandeja (assets/mito.png) con el mismo Mito de la isla: despierto y sonriente.
//   npm run icono
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "ui", "island.html"), "utf8");
const svg = html.match(/<svg viewBox="0 0 40 40">[\s\S]*?<\/svg>\s*<\/div>/)[0].replace(/<\/div>$/, "");
const page = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;overflow:hidden}svg{width:256px;height:256px;display:block}
.eyes,.brows,.mouth,.zzz{display:none}.open-eyes,.smile{display:inline}</style>${svg.replace('viewBox="0 0 40 40"', 'viewBox="4 3 32 34"')}`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 256, height: 256, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
  await new Promise((r) => setTimeout(r, 400));
  const img = (await win.webContents.capturePage()).resize({ width: 64, height: 64, quality: "best" });
  const out = path.join(__dirname, "..", "assets", "mito.png");
  fs.writeFileSync(out, img.toPNG());
  console.log(`icono en ${out}`);
  app.quit();
});
