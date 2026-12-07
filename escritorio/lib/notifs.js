// Las notificaciones de Windows (WhatsApp, Outlook, Discord, las de las webs…), para que salgan de la isla. Las da
// Windows (UserNotificationListener, lo mismo que el centro de notificaciones). Se quedan en el PC: van a la isla y a
// ningún sitio más (ni a Anselmo ni a Claude).

/**
 * Un PowerShell que se queda: cada segundo y medio mira el centro de notificaciones y escribe una línea por cada
 * notificación nueva («n {json}»: {key, app, aumid, title, text, icon}) y por cada una que se va («gone <id>»). Las
 * que ya estaban al empezar no las cuenta. Por la entrada recibe «rm <id>» (quitarla del centro).
 */
const SCRIPT = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
# Si Windows (o la app: Spotify, el navegador) no contesta en 5 s, null. Leer .Result de una tarea sin acabar se queda
# esperando para siempre: el vigilante seguía vivo pero ya no contaba nada (Mito dejaba de ver lo que suena).
function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if (-not $t.Wait(5000)) { return $null }; $t.Result }
$null = [Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.UI.Notifications.UserNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))
$l = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
if ($l.GetAccessStatus() -ne 'Allowed') {
  $a = Await ($l.RequestAccessAsync()) ([Windows.UI.Notifications.Management.UserNotificationListenerAccessStatus])
  if ($a -ne 'Allowed') { [Console]::Out.WriteLine('denied'); [Console]::Out.Flush(); exit }
}
$listType = [System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]]
$generic = [Windows.UI.Notifications.KnownNotificationBindings]::ToastGeneric
function Say($s) { [Console]::Out.WriteLine($s); [Console]::Out.Flush() }
$icons = @{}
function Icon($info) {
  $k = $info.AppUserModelId
  if ($icons.ContainsKey($k)) { return $icons[$k] }
  $b64 = ''
  try {
    $ref = $info.DisplayInfo.GetLogo((New-Object Windows.Foundation.Size(32, 32)))
    $st = Await ($ref.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    $s = $asStream.Invoke($null, @($st)); $ms = New-Object IO.MemoryStream; $s.CopyTo($ms)
    if ($ms.Length -lt 400000) { $b64 = [Convert]::ToBase64String($ms.ToArray()) }
  } catch {}
  $icons[$k] = $b64
  $b64
}
$seen = @{}
$first = $true
# La entrada, de verdad sin esperar (Console.In.ReadLineAsync se queda esperando en PowerShell 5).
$in = New-Object IO.StreamReader([Console]::OpenStandardInput())
$reading = $in.ReadLineAsync()
while ($true) {
  while ($reading.IsCompleted) {
    $cmd = $reading.Result
    if ($cmd -eq $null) { exit }
    if ($cmd -match '^rm (\\d+)$') { try { $l.RemoveNotification([uint32]$Matches[1]) } catch {} }
    $reading = $in.ReadLineAsync()
  }
  $now = @{}
  try { $list = Await ($l.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)) $listType } catch { $list = @() }
  foreach ($n in $list) {
    $id = [string]$n.Id
    $now[$id] = 1
    if ($seen.ContainsKey($id)) { continue }
    $seen[$id] = 1
    if ($first) { continue }
    try {
      $b = $n.Notification.Visual.GetBinding($generic)
      $texts = @(); if ($b) { $texts = @($b.GetTextElements() | ForEach-Object { $_.Text }) }
      $o = [ordered]@{ key = $id; app = $n.AppInfo.DisplayInfo.DisplayName; aumid = $n.AppInfo.AppUserModelId; texts = $texts; icon = (Icon $n.AppInfo) }
      Say ('n ' + ($o | ConvertTo-Json -Compress -Depth 3))
    } catch {}
  }
  foreach ($id in @($seen.Keys)) { if (-not $now.ContainsKey($id)) { $seen.Remove($id); if (-not $first) { Say "gone $id" } } }
  $first = $false
  # Latido: Mito sabe que el vigilante sigue mirando (si se calla un minuto, lo reinicia).
  if (-not $beat -or $beat.ElapsedMilliseconds -gt 20000) { if ($beat) { $beat.Restart() } else { $beat = [Diagnostics.Stopwatch]::StartNew() }; Say 'alive' }
  Start-Sleep -Milliseconds 1500
}`;

/** Apps cuyas notificaciones no salen en la isla: Mito mismo y las del sistema que no son de nadie. */
const SKIP = /^(mito|anselmo)$|^windows\.systemtoast|^microsoft\.windows\.(shellexperiencehost|securityhealth)|windows\.defender/i;

/**
 * Una línea del vigilante → {kind: "n", notif: {key, app, title, text, icon, canOpen, aumid}}, {kind: "gone", key},
 * {kind: "denied"} o null.
 */
function parse(line) {
  const l = String(line).replace(/\r$/, "");
  if (l === "denied") return { kind: "denied" };
  if (l.startsWith("gone ")) return { kind: "gone", key: l.slice(5).trim() };
  if (!l.startsWith("n ")) return null;
  let o;
  try {
    o = JSON.parse(l.slice(2));
  } catch {
    return null;
  }
  const texts = (Array.isArray(o.texts) ? o.texts : o.texts != null ? [o.texts] : []).map((t) => String(t ?? "").trim()).filter(Boolean);
  const app = String(o.app ?? "").trim();
  const aumid = String(o.aumid ?? "");
  if (!o.key || !texts.length || SKIP.test(app) || SKIP.test(aumid)) return null;
  // El primer texto es el título (quién, o de qué va); los demás, lo que dice.
  const [title, ...rest] = texts;
  const text = rest.join("\n").slice(0, 600);
  return {
    kind: "n",
    notif: {
      key: String(o.key),
      app: app || "Notificación",
      title: (text ? title : "").slice(0, 120),
      text: text || title.slice(0, 600),
      icon: o.icon || null,
      canOpen: Boolean(aumid),
      aumid,
    },
  };
}

module.exports = { SCRIPT, parse };
