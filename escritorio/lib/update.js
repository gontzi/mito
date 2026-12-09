// Las actualizaciones (solo la copia instalada en Windows): mira la última versión publicada en GitHub (su latest.yml),
// la baja por detrás y la instala cuando no se está usando el PC, al salir o cuando se pide («Reiniciar»).

const FIRST_CHECK = 60_000;
const CHECK_EVERY = 4 * 3600_000;
const IDLE_EVERY = 5 * 60_000;

/**
 * @param {{ log: Function, onChange: (st: object) => void, quiet: () => boolean, updater?: object }} o
 *   quiet: ¿se puede reiniciar Mito ya, sin molestar? (nadie delante y ninguna llamada a medias)
 *   updater: el autoUpdater de electron-updater (para las pruebas, uno de mentira).
 */
function createUpdater({ log, onChange, quiet, updater }) {
  const au = updater ?? require("electron-updater").autoUpdater;
  let st = { state: "idle" };
  let timers = [];
  const set = (next) => {
    st = next;
    onChange(st);
  };

  au.logger = { info: () => {}, debug: () => {}, warn: (m) => log("actualizar:", String(m)), error: () => {} };
  au.autoDownload = true;
  au.autoInstallOnAppQuit = true;
  au.disableWebInstaller = true;
  au.on("checking-for-update", () => st.state !== "downloading" && set({ state: "checking" }));
  au.on("update-not-available", () => set({ state: "current" }));
  au.on("update-available", (i) => (log(`actualizar: hay ${i.version}, bajándola`), set({ state: "downloading", version: i.version, percent: 0 })));
  au.on("download-progress", (p) => {
    const percent = Math.floor(p.percent ?? 0);
    if (st.state === "downloading" && percent !== st.percent) set({ ...st, percent });
  });
  au.on("update-downloaded", (i) => (log(`actualizar: ${i.version} lista`), set({ state: "ready", version: i.version })));
  au.on("error", (err) => {
    log("actualizar:", err?.message ?? String(err));
    // Si ya estaba bajada, se queda lista; si no, a probar en la próxima vuelta.
    if (st.state !== "ready") set({ state: "error" });
  });

  function check() {
    if (st.state === "ready" || st.state === "downloading" || st.state === "checking") return;
    Promise.resolve()
      .then(() => au.checkForUpdates())
      .catch(() => {});
  }

  /** Reinicia Mito con la nueva: el instalador va callado y vuelve a abrirlo. */
  function install() {
    if (st.state !== "ready") return false;
    log(`actualizar: instalando ${st.version}`);
    au.quitAndInstall(true, true);
    return true;
  }

  function start() {
    timers.push(setTimeout(check, FIRST_CHECK));
    timers.push(setInterval(check, CHECK_EVERY));
    // Lista y sin nadie delante: se instala sola.
    timers.push(setInterval(() => st.state === "ready" && quiet() && install(), IDLE_EVERY));
  }

  function stop() {
    timers.forEach((t) => (clearTimeout(t), clearInterval(t)));
    timers = [];
  }

  return { state: () => st, check, install, start, stop };
}

module.exports = { createUpdater };
