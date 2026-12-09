// La app del móvil, desde el PC: el instalador la lleva dentro (resources/mito.apk) y el asistente de primera vez la
// sirve por la Wi-Fi de casa mientras enseña el QR. Solo contesta a GET /mito.apk, y solo mientras está abierto.

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const qrcode = require("qrcode-generator");

/** Adaptadores que no son la red de casa (máquinas virtuales, VPN, WSL…). */
const VIRTUAL = /vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|tailscale|zerotier|hamachi|loopback|bluetooth/i;
const PRIVATE = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** La dirección del PC en la red de casa: IPv4, privada y de un adaptador de verdad (Wi-Fi o Ethernet). */
function lanAddress(ifaces = os.networkInterfaces()) {
  const all = [];
  for (const [name, list] of Object.entries(ifaces ?? {})) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" && a.family !== 4) continue;
      if (a.internal || !PRIVATE.test(a.address)) continue;
      all.push({ name, address: a.address, score: (VIRTUAL.test(name) ? 0 : 2) + (/^192\.168\./.test(a.address) ? 1 : 0) });
    }
  }
  all.sort((x, y) => y.score - x.score);
  return all[0]?.address ?? null;
}

/** El QR de un texto: las filas de módulos, cada una un texto de «1» y «0». */
function qrRows(text) {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (q.isDark(r, c) ? "1" : "0")).join(""));
}

/** Sirve `file` en http://<lan>:<puerto>/mito.apk. start() → {url, qr} o {error}; stop() lo cierra. */
function createApkServer({ file, log = () => {} }) {
  let server = null;
  let info = null;

  function start() {
    if (info) return Promise.resolve(info);
    if (!file || !fs.existsSync(file)) return Promise.resolve({ error: "nofile" });
    const host = lanAddress();
    if (!host) return Promise.resolve({ error: "nolan" });
    return new Promise((resolve) => {
      server = http.createServer((req, res) => {
        if (req.method !== "GET" || req.url !== "/mito.apk") {
          res.writeHead(404).end();
          return;
        }
        log(`app del móvil: la descarga ${req.socket.remoteAddress}`);
        res.writeHead(200, {
          "Content-Type": "application/vnd.android.package-archive",
          "Content-Length": fs.statSync(file).size,
          "Content-Disposition": 'attachment; filename="Mito.apk"',
        });
        fs.createReadStream(file).pipe(res);
      });
      server.on("error", (e) => {
        log(`app del móvil: no puedo servirla (${e.code ?? e.message})`);
        server = null;
        resolve({ error: "listen" });
      });
      server.listen(0, "0.0.0.0", () => {
        const url = `http://${host}:${server.address().port}/mito.apk`;
        info = { url, qr: qrRows(url) };
        log(`app del móvil: en ${url}`);
        resolve(info);
      });
    });
  }

  function stop() {
    server?.close();
    server = null;
    info = null;
  }

  return { start, stop };
}

module.exports = { lanAddress, qrRows, createApkServer };
