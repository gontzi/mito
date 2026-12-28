// El vigía: un solo PowerShell que mira, por todos, lo que Windows no avisa. Antes eran cuatro (la pantalla completa,
// el micrófono y la cámara, la ventana de delante y la tecla del atajo), cada uno con su medio centenar de megas y sus
// consultas lentas; aquí es un bucle en C# que cada segundo y medio pregunta lo justo.
//
// Se le habla por la entrada, una orden por línea:
//   «on fs fg mic»  qué mirar (lo que no está, no se mira)
//   «key 77»        avisar cuando se suelte esa tecla
// y contesta por la salida, solo cuando algo cambia:
//   «fs 0» / «fs 1 x y ancho alto»   hay algo a pantalla completa y en qué monitor
//   «fg …», «ps …»                   la ventana de delante y los programas con ventana (activity.js, parse)
//   «mic=a.exe;cam=b.exe»            quién tiene el micrófono o la cámara (devices.js, parseWindows)
//   «who exe\tnombre\truta\tpaquete\tcuándo»  un programa que usa o ha usado el micrófono o la cámara (micapps.js)
//   «up»                             se ha soltado la tecla
//   «ok»                             cada medio minuto: sigue vivo
// Si Mito se cierra de golpe, la entrada se corta y se va con él.

const SCRIPT = `Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Diagnostics; using System.IO; using System.Runtime.InteropServices; using System.Text; using System.Threading; using Microsoft.Win32;
namespace MitoVigia {
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection devs); }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection { [PreserveSig] int GetCount(out uint n); [PreserveSig] int Item(uint i, out IMMDevice d); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 { [PreserveSig] int GetAudioSessionControl(IntPtr a, int b, out IntPtr c); [PreserveSig] int GetSimpleAudioVolume(IntPtr a, int b, out IntPtr c); [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e); }
  [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, out IAudioSessionControl2 s); }
  [ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int s); [PreserveSig] int GetDisplayName(out IntPtr n); [PreserveSig] int SetDisplayName(string n, ref Guid g); [PreserveSig] int GetIconPath(out IntPtr p); [PreserveSig] int SetIconPath(string p, ref Guid g);
    [PreserveSig] int GetGroupingParam(out Guid g); [PreserveSig] int SetGroupingParam(ref Guid g, ref Guid c); [PreserveSig] int RegisterAudioSessionNotification(IntPtr n); [PreserveSig] int UnregisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int GetSessionIdentifier(out IntPtr s); [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr s); [PreserveSig] int GetProcessId(out uint pid);
  }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}

  public static class Vigia {
    [StructLayout(LayoutKind.Sequential)] struct R { public int L, T, Rt, B; }
    [StructLayout(LayoutKind.Sequential)] struct MI { public int Size; public R Mon; public R Work; public int Flags; }
    [StructLayout(LayoutKind.Sequential)] struct LII { public uint Size; public uint Time; }
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int s);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, int f);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MI i);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder b, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder b, int n);
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII i);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder b, ref int n);

    static readonly TextWriter Out = TextWriter.Synchronized(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
    static readonly AutoResetEvent Wake = new AutoResetEvent(false);
    static volatile string want = ""; static volatile bool fresh;
    static readonly Dictionary<string, string> last = new Dictionary<string, string>();
    static readonly HashSet<string> told = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    static bool history;

    static void Say(string k, string line) { string old; if (last.TryGetValue(k, out old) && old == line) return; last[k] = line; Out.WriteLine(line); }
    static string Clean(string s) { return (s ?? "").Replace('\\t', ' ').Replace('\\r', ' ').Replace('\\n', ' '); }

    // La ruta de un programa, sin recorrer todos los que hay (Process.ProcessName los recorre cada vez).
    static string PathOf(uint pid) {
      IntPtr h = OpenProcess(0x1000, false, pid); if (h == IntPtr.Zero) return "";
      try { var b = new StringBuilder(1024); int n = b.Capacity; return QueryFullProcessImageName(h, 0, b, ref n) ? b.ToString() : ""; } finally { CloseHandle(h); }
    }
    static string NameOf(uint pid, out string path) {
      path = PathOf(pid);
      if (path != "") return path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? Path.GetFileNameWithoutExtension(path) : Path.GetFileName(path);
      try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
    }

    static bool Covers(IntPtr w, out MI i) {
      i = new MI(); i.Size = Marshal.SizeOf(typeof(MI)); R r;
      return w != IntPtr.Zero && GetWindowRect(w, out r) && GetMonitorInfo(MonitorFromWindow(w, 2), ref i) && r.L <= i.Mon.L && r.T <= i.Mon.T && r.Rt >= i.Mon.Rt && r.B >= i.Mon.B;
    }
    // Algo a pantalla completa, y en qué monitor: Mito solo se esconde si es el suyo.
    static string Full(IntPtr w, int s) {
      if (s < 2 || s > 4 || w == IntPtr.Zero) return "fs 0";
      var c = new StringBuilder(64); GetClassName(w, c, 64); string k = c.ToString();
      if (k == "Progman" || k == "WorkerW" || k == "Shell_TrayWnd" || (s == 2 && IsZoomed(w))) return "fs 0";
      MI i; if (!Covers(w, out i)) return "fs 0";
      return "fs 1 " + i.Mon.L + " " + i.Mon.T + " " + (i.Mon.Rt - i.Mon.L) + " " + (i.Mon.B - i.Mon.T);
    }
    static string Front(IntPtr w, int s) {
      uint pid = 0; if (w != IntPtr.Zero) GetWindowThreadProcessId(w, out pid);
      string path = "", name = pid == 0 ? "" : NameOf(pid, out path);
      var b = new StringBuilder(256); GetWindowText(w, b, 256);
      var l = new LII(); l.Size = (uint)Marshal.SizeOf(typeof(LII)); GetLastInputInfo(ref l);
      bool away = unchecked((uint)Environment.TickCount - l.Time) >= 600000;
      MI i; bool game = s == 3 && Covers(w, out i);
      return "fg " + name + "\\t" + path + "\\t" + Clean(b.ToString()) + "\\t" + (away ? 1 : 0) + "\\t" + (game ? 1 : 0);
    }
    // Los programas con ventana (también detrás o minimizados).
    static string Open() {
      var pids = new HashSet<uint>();
      EnumWindows((h, l) => { if (IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero) { uint p; GetWindowThreadProcessId(h, out p); if (p != 0) pids.Add(p); } return true; }, IntPtr.Zero);
      var all = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
      foreach (uint p in pids) { string path; string n = NameOf(p, out path); if (n != "") all.Add(n + "|" + path); }
      return "ps " + string.Join("<", all);
    }

    // Un programa que usa el micrófono o la cámara, la primera vez que se ve: su nombre de verdad y, si es de la tienda, su paquete.
    static void Tell(string exe, string path, string pkg, long at) {
      if (exe == "" || !told.Add(exe + (at > 0 ? "|h" : ""))) return;
      string desc = "";
      try { if (path != "") { var v = FileVersionInfo.GetVersionInfo(path); desc = (v.FileDescription ?? "").Trim(); if (desc == "") desc = (v.ProductName ?? "").Trim(); } } catch { }
      if (pkg == "") {
        int k = path.IndexOf("\\\\WindowsApps\\\\", StringComparison.OrdinalIgnoreCase);
        if (k >= 0) { string f = path.Substring(k + 13).Split('\\\\')[0]; int a = f.IndexOf('_'); if (a > 0) pkg = f.Substring(0, a); }
      }
      Out.WriteLine("who " + exe + "\\t" + Clean(desc) + "\\t" + path + "\\t" + pkg + "\\t" + at);
    }
    // Los que tienen una sesión de grabación activa en algún micrófono (el registro ya no lo apunta desde octubre de 2026).
    static void Recording(SortedSet<string> names) {
      object root = new MMDeviceEnumerator(); IMMDeviceCollection devs = null;
      try {
        if (((IMMDeviceEnumerator)root).EnumAudioEndpoints(1, 1, out devs) != 0) return;
        uint n; devs.GetCount(out n); var iid = typeof(IAudioSessionManager2).GUID;
        for (uint i = 0; i < n; i++) {
          IMMDevice d; if (devs.Item(i, out d) != 0) continue;
          object o = null; IAudioSessionEnumerator se = null;
          try {
            if (d.Activate(ref iid, 23, IntPtr.Zero, out o) != 0 || ((IAudioSessionManager2)o).GetSessionEnumerator(out se) != 0) continue;
            int c; se.GetCount(out c);
            for (int j = 0; j < c; j++) {
              IAudioSessionControl2 s; if (se.GetSession(j, out s) != 0) continue;
              try {
                int st; uint pid; s.GetState(out st); if (st != 1) continue;
                s.GetProcessId(out pid); if (pid == 0) continue;
                string path; string name = NameOf(pid, out path); if (name == "") continue;
                names.Add(name + ".exe"); Tell(name + ".exe", path, "", 0);
              } finally { Marshal.ReleaseComObject(s); }
            }
          } finally { if (se != null) Marshal.ReleaseComObject(se); if (o != null) Marshal.ReleaseComObject(o); Marshal.ReleaseComObject(d); }
        }
      } finally { if (devs != null) Marshal.ReleaseComObject(devs); Marshal.ReleaseComObject(root); }
    }
    const string Store = "Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\CapabilityAccessManager\\\\ConsentStore\\\\";
    // El registro: quién tiene la cámara (o el micrófono) ahora y, la primera vez, quién los ha usado alguna vez.
    static void Registry_(string cap, SortedSet<string> names, bool all) {
      using (var k = Registry.CurrentUser.OpenSubKey(Store + cap)) {
        if (k == null) return;
        foreach (string n in k.GetSubKeyNames()) {
          if (n == "NonPackaged") {
            using (var np = k.OpenSubKey(n)) foreach (string m in np.GetSubKeyNames()) using (var e = np.OpenSubKey(m)) One(e, m, false, names, all);
          } else using (var e = k.OpenSubKey(n)) One(e, n, true, names, all);
        }
      }
    }
    static void One(RegistryKey e, string key, bool pkg, SortedSet<string> names, bool all) {
      if (e == null) return;
      object a = e.GetValue("LastUsedTimeStart"), z = e.GetValue("LastUsedTimeStop");
      if (!(a is long) || (long)a == 0) return;
      string path = pkg ? "" : key.Replace('#', '\\\\'), exe = pkg ? key : Path.GetFileName(path);
      if (z is long && (long)z == 0) names.Add(exe);
      if (!all || (!pkg && !File.Exists(path))) return;
      Tell(exe, path, pkg ? key.Split('_')[0] : "", ((long)a - 116444736000000000L) / 10000);
    }
    static string Devices() {
      var mic = new SortedSet<string>(StringComparer.OrdinalIgnoreCase); var cam = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
      bool all = !history; history = true;
      try { Recording(mic); } catch { }
      try { Registry_("microphone", mic, all); } catch { }
      try { Registry_("webcam", cam, all); } catch { }
      return "mic=" + string.Join(",", mic) + ";cam=" + string.Join(",", cam);
    }

    static void Listen() {
      var In = new StreamReader(Console.OpenStandardInput()); string l;
      while ((l = In.ReadLine()) != null) {
        l = l.Trim();
        if (l.StartsWith("on")) { want = l.Substring(2) + " "; fresh = true; Wake.Set(); }
        else if (l.StartsWith("key ")) {
          int vk; if (!int.TryParse(l.Substring(4), out vk)) continue;
          var t = new Thread(() => { var sw = Stopwatch.StartNew(); while ((GetAsyncKeyState(vk) & 0x8000) != 0 && sw.ElapsedMilliseconds < 125000) Thread.Sleep(20); Out.WriteLine("up"); }, 262144);
          t.IsBackground = true; t.Start();
        }
      }
      Environment.Exit(0);
    }
    public static void Run() {
      var t = new Thread(Listen, 262144); t.IsBackground = true; t.Start();
      Out.WriteLine("ok");
      for (int i = 0; ; i++) {
        string w = want;
        // Recién dicho qué mirar: se cuenta todo otra vez, haya cambiado o no.
        if (fresh) { fresh = false; w = want; last.Clear(); }
        try {
          IntPtr f = GetForegroundWindow(); int s; SHQueryUserNotificationState(out s);
          if (w.Contains(" fs ")) Say("fs", Full(f, s));
          if (w.Contains(" fg ")) { Say("fg", Front(f, s)); if (i % 4 == 0 || !last.ContainsKey("ps")) Say("ps", Open()); }
          if (w.Contains(" mic ")) Say("mic", Devices());
        } catch { }
        if (i % 20 == 19) Out.WriteLine("ok");
        Wake.WaitOne(1500);
      }
    }
  }
}
'@
[MitoVigia.Vigia]::Run()`;

/** Lo que dice el vigía: {kind: "fs", busy, monitor}, {kind: "fg", …}, {kind: "dev", apps}, {kind: "who", …}, {kind: "up"} o null. */
function parse(line, { activity, devices }) {
  const l = String(line).replace(/\r$/, "");
  if (l === "up") return { kind: "up" };
  if (l.startsWith("fs ")) {
    const [on, ...m] = l.slice(3).split(" ").map(Number);
    return { kind: "fs", busy: on === 1, monitor: m };
  }
  if (l.startsWith("mic=")) return { kind: "dev", apps: devices.parseWindows(l) };
  if (l.startsWith("who ")) {
    const [exe = "", name = "", path = "", pkg = "", at = "0"] = l.slice(4).split("\t");
    return exe ? { kind: "who", exe, name, path, pkg, at: Number(at) || 0 } : null;
  }
  const fg = activity.parse(l);
  return fg && { kind: "fg", fg };
}

module.exports = { SCRIPT, parse };
