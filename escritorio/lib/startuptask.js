// «Arrancar con Windows» en la versión de la Microsoft Store (paquete MSIX): ahí no valen la entrada «Run» del registro
// ni el acceso directo de Inicio (el paquete los esconde), sino la tarea de inicio que declara el paquete
// (build/appx-extensions.xml, TaskId MitoArranque). La mira y la cambia mito-arranque.exe (dev/arranque-store.cs), que
// va dentro del paquete: solo lo que es del paquete tiene su identidad (PowerShell, no).

const { execFile } = require("node:child_process");
const path = require("node:path");

const TASK_ID = "MitoArranque";
const helper = () => path.join(process.resourcesPath ?? "", "mito-arranque.exe");

/** Lo que dice Windows de la tarea: Enabled, Disabled, DisabledByUser, DisabledByPolicy o EnabledByPolicy. */
function run(want, exec = execFile) {
  return new Promise((resolve, reject) => {
    exec(helper(), want ? [want] : [], { windowsHide: true, timeout: 20_000 }, (err, out, errOut) =>
      err ? reject(new Error(String(errOut || err.message).trim())) : resolve(String(out).trim().split(/\s+/).pop()),
    );
  });
}

const isOn = (state) => state === "Enabled" || state === "EnabledByPolicy";

/**
 * Se guarda lo último que dijo Windows, para responder al momento (Ajustes lo pregunta a menudo).
 * @param {{ log: Function, onChange: () => void, exec?: Function }} o
 */
function createStartupTask({ log, onChange, exec }) {
  let state = null;
  const apply = (s) => {
    if (s !== state) log(`arranque con Windows (tarea del paquete): ${s}`);
    state = s;
    onChange();
    return s;
  };
  const fail = (err) => (log(`arranque con Windows (tarea del paquete): ${err.message}`), state);
  return {
    get: () => isOn(state),
    /** Apagado por el usuario en el Administrador de tareas: desde Mito ya no se puede encender. */
    blockedByUser: () => state === "DisabledByUser" || state === "DisabledByPolicy",
    refresh: () => run(null, exec).then(apply, fail),
    set: (on) => run(on ? "on" : "off", exec).then(apply, fail),
  };
}

module.exports = { createStartupTask, isOn, TASK_ID };
