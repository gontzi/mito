// Si está en una llamada: otro programa usa el micrófono o la cámara. En Windows lo dice el registro (lo mismo que
// enseña el icono del micrófono en la barra de tareas); en Ubuntu, PulseAudio/PipeWire (pactl). Y, para hablarle
// manteniendo el atajo, cuándo se suelta la tecla. Sin Electron aquí, para poder probarlo.
const path = require("node:path");
const { GAMES } = require("./activity");

/**
 * Windows: cada 2 s, qué programas están grabando del micrófono y cuáles tienen la cámara. Escribe una línea
 * «mic=a.exe,b.exe;cam=c.exe» solo cuando cambia.
 * El micrófono, por las sesiones de audio de Windows (las de grabación activas de cada micrófono): desde octubre de
 * 2026 Windows ya no apunta en el registro quién lo usa. La cámara (y el micrófono, por si acaso), por el registro.
 */
const WINDOWS_SCRIPT = `Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices;
namespace MitoMic {
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator { int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection devs); }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection { int GetCount(out uint n); int Item(uint i, out IMMDevice d); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 { int GetAudioSessionControl(IntPtr a, int b, out IntPtr c); int GetSimpleAudioVolume(IntPtr a, int b, out IntPtr c); int GetSessionEnumerator(out IAudioSessionEnumerator e); }
  [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator { int GetCount(out int n); int GetSession(int i, out IAudioSessionControl2 s); }
  [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    int GetState(out int s); int GetDisplayName(out IntPtr n); int SetDisplayName(string n, ref Guid g); int GetIconPath(out IntPtr p); int SetIconPath(string p, ref Guid g);
    int GetGroupingParam(out Guid g); int SetGroupingParam(ref Guid g, ref Guid c); int RegisterAudioSessionNotification(IntPtr n); int UnregisterAudioSessionNotification(IntPtr n);
    int GetSessionIdentifier(out IntPtr s); int GetSessionInstanceIdentifier(out IntPtr s); int GetProcessId(out uint pid);
  }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
  public static class Mic {
    // Los programas con una sesión de grabación activa en algún micrófono.
    public static string InUse() {
      var names = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
      var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
      IMMDeviceCollection devs; if (en.EnumAudioEndpoints(1, 1, out devs) != 0) return "";
      uint n; devs.GetCount(out n);
      var iid = typeof(IAudioSessionManager2).GUID;
      for (uint i = 0; i < n; i++) {
        IMMDevice d; if (devs.Item(i, out d) != 0) continue;
        object o; if (d.Activate(ref iid, 23, IntPtr.Zero, out o) != 0) continue;
        IAudioSessionEnumerator se; if (((IAudioSessionManager2)o).GetSessionEnumerator(out se) != 0) continue;
        int c; se.GetCount(out c);
        for (int j = 0; j < c; j++) {
          IAudioSessionControl2 s; if (se.GetSession(j, out s) != 0) continue;
          int st; s.GetState(out st); if (st != 1) continue;
          uint pid; s.GetProcessId(out pid); if (pid == 0) continue;
          try { names.Add(Process.GetProcessById((int)pid).ProcessName + ".exe"); } catch { }
        }
      }
      return string.Join(",", names);
    }
  }
}
'@
$base = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore'
function InUse($cap) {
  $names = @()
  foreach ($k in (Get-ChildItem -Path "$base\\$cap" -Recurse -ErrorAction SilentlyContinue)) {
    $p = Get-ItemProperty -Path $k.PSPath -ErrorAction SilentlyContinue
    if ($p -and $p.LastUsedTimeStart -and ($p.LastUsedTimeStop -eq 0)) { $names += (($k.PSChildName -split '#')[-1]) }
  }
  $names
}
function Mic() { try { @([MitoMic.Mic]::InUse() -split ',' | Where-Object { $_ }) } catch { @() } }
$last = ''
while ($true) {
  $mic = (@(Mic) + @(InUse 'microphone') | Sort-Object -Unique) -join ','
  $cam = (@(InUse 'webcam') | Sort-Object -Unique) -join ','
  $l = "mic=$mic;cam=$cam"
  if ($l -ne $last) { [Console]::Out.WriteLine($l); [Console]::Out.Flush(); $last = $l }
  Start-Sleep -Milliseconds 2000
}`;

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

/**
 * Lo que abre el micrófono sin ser una llamada: hablarle a otra IA (el modo de voz de Claude, ChatGPT, Copilot,
 * Gemini, Perplexity), dictar (Wispr Flow, Superwhisper, el acceso por voz de Windows) o grabar un directo (OBS).
 * Nombre del programa en minúsculas y sin «.exe».
 */
const NOT_CALLS = new Set([
  "claude", "chatgpt", "copilot", "m365copilot", "microsoft.copilot", "gemini", "perplexity",
  "wispr flow", "wisprflow", "superwhisper", "voiceaccess", "voiceaccessapp",
  "obs64", "obs32", "obs", "streamlabs obs", "streamlabs desktop",
]);

/** Sin Mito: su propio micrófono (cuando le habla) no es una llamada. */
function others(apps, execPath) {
  const self = path.basename(String(execPath)).toLowerCase();
  // PowerShell: el que escucha «Hey Mito».
  const mine = new Set([self, self.replace(/\.exe$/, ""), "mito", "mito.exe", "electron", "electron.exe", "powershell.exe"]);
  // Discord no cuenta: está en canales de voz mucho rato y no son reuniones. Los juegos tampoco: su chat de voz
  // (Valorant, el del equipo) tiene el micrófono abierto toda la partida.
  return apps.filter((a) => {
    const n = a.toLowerCase().replace(/\.exe$/, "");
    return !mine.has(a.toLowerCase()) && !/^discord(ptb|canary)?$/.test(n) && !GAMES.has(n) && !NOT_CALLS.has(n) && !/-win64-shipping$/.test(n);
  });
}

/** Los navegadores (Meet, y Zoom o Teams desde la web). Nombre del programa en minúsculas y sin «.exe». */
const BROWSERS = new Set(["chrome", "google-chrome", "google chrome", "chromium", "msedge", "microsoft edge", "brave", "brave-browser", "firefox", "opera", "vivaldi", "arc", "comet", "zen", "librewolf", "waterfox", "thorium", "safari"]);

/** Si una llamada de estos programas puede ser la videollamada de este enlace (Discord no es un Meet). */
function appFitsLink(apps, link) {
  const names = (apps ?? []).map((a) => String(a).toLowerCase().replace(/\.exe$/, ""));
  if (names.some((n) => BROWSERS.has(n))) return true;
  if (/zoom\.us/i.test(link)) return names.some((n) => n === "zoom" || n === "cpthost");
  if (/teams\.(microsoft|live)\.com/i.test(link)) return names.some((n) => n === "ms-teams" || n === "teams" || n === "msteams");
  return false;
}

/**
 * La reunión del calendario que encaja con una llamada que empieza ahora: una con enlace de videollamada (los bloques
 * de trabajo no son reuniones) del programa de la llamada, que está en curso o empieza o acaba de terminar a 10
 * minutos o menos.
 */
function meetingFor(state, now, apps) {
  const t = now.getTime();
  const c = state?.current;
  if (c && Date.parse(c.end) > t && c.link && appFitsLink(apps, c.link)) return { title: c.text, start: c.start, end: c.end, link: c.link };
  const n = (state?.next ?? []).find((x) => x.kind === "event" && x.link && appFitsLink(apps, x.link) && Math.abs(Date.parse(x.at) - t) <= 10 * 60_000);
  return n ? { title: n.text, start: n.at, end: n.end ?? null, link: n.link } : null;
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

module.exports = { WINDOWS_SCRIPT, KEY_SCRIPT, parseWindows, parsePactl, others, meetingFor, appFitsLink, virtualKey };
