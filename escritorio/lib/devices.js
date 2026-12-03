// Si está en una llamada: otro programa usa el micrófono o la cámara. En Windows lo dice el registro (lo mismo que
// enseña el icono del micrófono en la barra de tareas); en Ubuntu, PulseAudio/PipeWire (pactl). Y, para hablarle
// manteniendo el atajo, cuándo se suelta la tecla. Sin Electron aquí, para poder probarlo.
const path = require("node:path");

/**
 * Windows: cada 2 s, qué programas tienen el micrófono y la cámara abiertos (LastUsedTimeStop = 0). Escribe una línea
 * «mic=a.exe,b.exe;cam=c.exe» solo cuando cambia.
 */
const WINDOWS_SCRIPT = `$base = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore'
function InUse($cap) {
  $names = @()
  foreach ($k in (Get-ChildItem -Path "$base\\$cap" -Recurse -ErrorAction SilentlyContinue)) {
    $p = Get-ItemProperty -Path $k.PSPath -ErrorAction SilentlyContinue
    if ($p -and $p.LastUsedTimeStart -and ($p.LastUsedTimeStop -eq 0)) { $names += (($k.PSChildName -split '#')[-1]) }
  }
  ($names | Sort-Object -Unique) -join ','
}
$last = ''
while ($true) { $l = "mic=$(InUse 'microphone');cam=$(InUse 'webcam')"; if ($l -ne $last) { [Console]::Out.WriteLine($l); [Console]::Out.Flush(); $last = $l }; Start-Sleep -Milliseconds 2000 }`;

/** «mic=a.exe,b.exe;cam=» → los programas. Los de la tienda llegan como «Paquete_abc123»: se queda el nombre. */
function parseWindows(line) {
  const out = new Set();
  for (const part of String(line).trim().split(";")) {
    const [, list = ""] = part.split("=");
    for (const raw of list.split(",")) {
      const name = raw.trim().replace(/_[a-z0-9]{10,}$/i, "");
      if (name) out.add(name);
    }
  }
  return [...out];
}

/** Ubuntu: `pactl list source-outputs` (quién está grabando) → los programas. */
function parsePactl(text) {
  const out = new Set();
  for (const block of String(text).split(/\n(?=Source Output #)/)) {
    const bin = block.match(/application\.process\.binary = "([^"]+)"/)?.[1];
    const name = block.match(/application\.name = "([^"]+)"/)?.[1];
    if (bin || name) out.add(bin || name);
  }
  return [...out];
}

/** Sin Mito: su propio micrófono (cuando le habla) no es una llamada. */
function others(apps, execPath) {
  const self = path.basename(String(execPath)).toLowerCase();
  // PowerShell: el que escucha «Hey Mito».
  const mine = new Set([self, self.replace(/\.exe$/, ""), "mito", "mito.exe", "electron", "electron.exe", "powershell.exe"]);
  return apps.filter((a) => !mine.has(a.toLowerCase()));
}

/**
 * La reunión del calendario que encaja con una llamada que empieza ahora: la que está en curso, o la que empieza o
 * acaba de terminar a 10 minutos o menos.
 */
function meetingFor(state, now) {
  const t = now.getTime();
  const c = state?.current;
  if (c && Date.parse(c.end) > t) return { title: c.text, start: c.start, end: c.end };
  const n = (state?.next ?? []).find((x) => x.kind === "event" && Math.abs(Date.parse(x.at) - t) <= 10 * 60_000);
  return n ? { title: n.text, start: n.at, end: n.end ?? null } : null;
}

// ── Mantener el atajo para hablarle (Windows) ──
/** Un PowerShell que espera: se le dice la tecla y contesta «up» cuando se suelta. */
const KEY_SCRIPT = `Add-Type -TypeDefinition 'using System.Runtime.InteropServices;public static class MitoKey{[DllImport("user32.dll")]public static extern short GetAsyncKeyState(int k);}'
while (($l = [Console]::In.ReadLine()) -ne $null) {
  $vk = [int]$l
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ((([MitoKey]::GetAsyncKeyState($vk) -band 0x8000) -ne 0) -and $sw.ElapsedMilliseconds -lt 125000) { Start-Sleep -Milliseconds 20 }
  [Console]::Out.WriteLine("up"); [Console]::Out.Flush()
}`;

/** La tecla de un atajo («Alt+M» → la M), como código de Windows. */
function virtualKey(accel) {
  const key = String(accel).split("+").pop();
  if (key === "Space") return 0x20;
  if (/^[A-Z0-9]$/i.test(key)) return key.toUpperCase().charCodeAt(0);
  return null;
}

module.exports = { WINDOWS_SCRIPT, KEY_SCRIPT, parseWindows, parsePactl, others, meetingFor, virtualKey };
