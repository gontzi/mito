// Las manos de Mito en el PC: abrir programas y juegos, páginas, archivos y carpetas, y ejecutar órdenes (estas,
// siempre tras preguntarle en la isla). Lo que se puede probar sin Electron.
const path = require("node:path");

/**
 * Windows: todo lo del menú Inicio (programas de escritorio, de la Tienda y los accesos de Steam, Epic…) y, además,
 * los juegos de Steam instalados aunque no tengan acceso directo. Una línea JSON: [{name, id}]; los de Steam con
 * id «steam://rungameid/<n>».
 */
const APPS_SCRIPT = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
$out = @()
foreach ($a in (Get-StartApps)) { $out += [ordered]@{ name = $a.Name; id = $a.AppID } }
try {
  $steam = (Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam' -ErrorAction Stop).SteamPath
  $libs = @($steam)
  $vdf = Join-Path $steam 'steamapps\\libraryfolders.vdf'
  if (Test-Path $vdf) { foreach ($m in [regex]::Matches((Get-Content $vdf -Raw), '"path"\\s+"([^"]+)"')) { $libs += $m.Groups[1].Value -replace '\\\\\\\\', '\\' } }
  foreach ($lib in ($libs | Sort-Object -Unique)) {
    foreach ($f in (Get-ChildItem (Join-Path $lib 'steamapps') -Filter 'appmanifest_*.acf' -ErrorAction SilentlyContinue)) {
      $t = Get-Content $f.FullName -Raw
      $id = [regex]::Match($t, '"appid"\\s+"(\\d+)"').Groups[1].Value
      $n = [regex]::Match($t, '"name"\\s+"([^"]+)"').Groups[1].Value
      if ($id -and $n -and $n -notmatch 'Steamworks|Redistributable|Proton|Steam Linux Runtime') { $out += [ordered]@{ name = $n; id = "steam://rungameid/$id" } }
    }
  }
} catch { }
ConvertTo-Json -InputObject $out -Compress`;

/** Para comparar nombres: minúsculas, sin tildes ni signos. */
const norm = (s) =>
  String(s)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Lo que no son programas que se quieran abrir (desinstaladores, ayudas, léeme…). */
const JUNK = /\b(uninstall|desinstalar|readme|leeme|help|ayuda|documentation|manual|release notes|website|support)\b/;

/**
 * El programa que mejor encaja con lo que pide («el lol», «steam», «visual studio code»). Por orden: igual, empieza
 * por, contiene, y todas sus palabras dentro. Entre empates, el nombre más corto. Devuelve {app, others} (otros
 * parecidos, para sugerir si no hay ninguno o hay dudas).
 */
function bestApp(apps, query) {
  const q = norm(query);
  if (!q) return { app: null, others: [] };
  const words = q.split(" ");
  const scored = [];
  for (const a of apps ?? []) {
    const n = norm(a.name);
    if (!n || JUNK.test(n)) continue;
    // Palabra entera antes que trozo: «obs» es OBS Studio, no Obsidian.
    const whole = ` ${n} `.includes(` ${q} `);
    let score = 0;
    if (n === q) score = 6;
    else if (whole && n.startsWith(q)) score = 5;
    else if (whole) score = 4;
    else if (n.startsWith(q)) score = 3;
    else if (n.includes(q)) score = 2;
    else if (words.every((w) => n.split(" ").some((x) => x.startsWith(w)))) score = 1;
    if (score) scored.push({ a, score, len: n.length });
  }
  scored.sort((x, y) => y.score - x.score || x.len - y.len);
  return { app: scored[0]?.a ?? null, others: scored.slice(1, 4).map((s) => s.a.name) };
}

/** Lo que al abrirlo se ejecuta (y por eso hay que preguntar antes). */
const RUNNABLE = new Set([".exe", ".msi", ".bat", ".cmd", ".ps1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".scr", ".com", ".lnk", ".url", ".reg", ".hta", ".cpl", ".jar", ".appimage", ".sh", ".run"]);
function isRunnable(p) {
  return RUNNABLE.has(path.extname(String(p)).toLowerCase());
}

/** Las carpetas de siempre por su nombre («descargas», «mis documentos»…) → la clave de app.getPath. */
const KNOWN = {
  descargas: "downloads",
  downloads: "downloads",
  documentos: "documents",
  "mis documentos": "documents",
  documents: "documents",
  escritorio: "desktop",
  desktop: "desktop",
  videos: "videos",
  imagenes: "pictures",
  fotos: "pictures",
  pictures: "pictures",
  musica: "music",
  music: "music",
  inicio: "home",
  "carpeta personal": "home",
};

/**
 * La ruta de lo que pide: una carpeta conocida por su nombre, o una ruta con ~ o %VARIABLES% (o $HOME). `getPath` es
 * el de Electron; `env`, las variables de entorno.
 */
function resolvePath(p, getPath, env = process.env) {
  const raw = String(p ?? "").trim().replace(/^["']|["']$/g, "");
  if (!raw) return null;
  const known = KNOWN[norm(raw)];
  if (known) return getPath(known);
  let out = raw.replace(/%([^%]+)%/g, (m, v) => env[v] ?? env[v.toUpperCase()] ?? m).replace(/\$(HOME|USERPROFILE)\b/g, (m, v) => env[v] ?? m);
  if (out === "~" || out.startsWith("~/") || out.startsWith("~\\")) out = path.join(getPath("home"), out.slice(1));
  return path.resolve(out);
}

/** Para el nombre de la grabación: sin caracteres que Windows no deja en un fichero. */
function fileSafe(s) {
  return String(s ?? "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/** «2026-12-03 12.05 Reunion Marcos.webm». */
function recordingName(title, now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}.${p(now.getMinutes())}`;
  const t = fileSafe(title);
  return `${stamp}${t ? ` ${t}` : " Grabación"}.webm`;
}

module.exports = { APPS_SCRIPT, norm, bestApp, isRunnable, resolvePath, fileSafe, recordingName };
