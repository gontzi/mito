// Compila la app del móvil (release) y la deja en build/mito.apk: el instalador del PC la lleva dentro
// (extraResources) y el asistente de primera vez la sirve por la Wi-Fi con un QR. «npm run instalador» lo hace antes.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const movil = path.join(__dirname, "..", "..", "movil");
const out = path.join(movil, "app", "build", "outputs", "apk", "release", "app-release.apk");
const dest = path.join(__dirname, "..", "build", "mito.apk");
const windows = process.platform === "win32";

// Gradle necesita un JDK: si no hay JAVA_HOME, el de Android Studio.
// (De process.env, que en Windows no distingue mayúsculas; la copia sí.)
const env = { ...process.env };
if (!process.env.JAVA_HOME) {
  const jbr = (windows
    ? [path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Android", "Android Studio", "jbr"), path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Android Studio", "jbr")]
    : ["/opt/android-studio/jbr", path.join(process.env.HOME ?? "", "android-studio", "jbr")]
  ).find((d) => fs.existsSync(d));
  if (jbr) env.JAVA_HOME = jbr;
}

const r = spawnSync(`"${path.join(movil, windows ? "gradlew.bat" : "gradlew")}"`, ["assembleRelease", "-q"], { cwd: movil, env, stdio: "inherit", shell: windows });
if (r.status !== 0 || !fs.existsSync(out)) {
  console.error("No se pudo compilar la app del móvil (movil/): el instalador no se hace sin ella.");
  process.exit(1);
}
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.copyFileSync(out, dest);
// Y con su versión, al lado del instalador (Mito-Setup-0.5.2.exe), para subirla a la release: Mito-0.5.2.apk.
const { version } = require("../package.json");
const release = path.join(__dirname, "..", "dist", `Mito-${version}.apk`);
fs.mkdirSync(path.dirname(release), { recursive: true });
fs.copyFileSync(out, release);
console.log(`App del móvil: ${path.relative(process.cwd(), dest)} y ${path.relative(process.cwd(), release)} (${(fs.statSync(dest).size / 1e6).toFixed(1)} MB)`);
