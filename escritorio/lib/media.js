// Lo que suena (Spotify, o lo que use los controles multimedia de Windows: el navegador, otro reproductor): la
// canción, el artista, la carátula, si va o está en pausa y por dónde va; y pausar, siguiente y anterior. Lo da
// Windows (GlobalSystemMediaTransportControls, lo mismo que el panel de volumen): sin cuentas ni claves de Spotify.

/**
 * Un PowerShell que se queda: cada segundo mira lo que suena y escribe una línea cuando cambia
 * («np {json}», «np null»; la carátula, aparte, «art <base64>» al cambiar de canción). Por la entrada recibe
 * «toggle», «next» o «prev».
 */
const SCRIPT = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
# Si Windows (o la app: Spotify, el navegador) no contesta en 5 s, null. Leer .Result de una tarea sin acabar se queda
# esperando para siempre: el vigilante seguía vivo pero ya no contaba nada (Mito dejaba de ver lo que suena).
function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if (-not $t.Wait(5000)) { return $null }; $t.Result }
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))
$MgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
# Al entrar en Windows (Mito arranca con él) el servicio multimedia a veces aún no está: sin él no se ve nada nunca.
# Si no llega, se vuelve a pedir en la siguiente vuelta.
# Y cada dos minutos se pide otro: si el servicio multimedia se reinicia, el de antes se queda vacío para siempre.
$mgr = $null
$mgrAge = [Diagnostics.Stopwatch]::StartNew()
function Manager() { if ($script:mgr -and $script:mgrAge.ElapsedMilliseconds -gt 120000) { $script:mgr = $null }; if (-not $script:mgr) { $script:mgrAge.Restart(); $script:mgr = Await ($MgrType::RequestAsync()) ($MgrType) }; $script:mgr }
function Say($l) { [Console]::Out.WriteLine($l); [Console]::Out.Flush() }
# Lo que suena de verdad: primero Spotify si suena, luego cualquiera que suene (un vídeo de YouTube en el navegador),
# y si nada suena, Spotify en pausa o el que diga Windows. Antes Spotify en pausa tapaba a YouTube sonando.
# Las que no contestan (una app colgada) se dejan un rato de lado, para que no tapen a las demás.
$muted = @{}
$clock = [Diagnostics.Stopwatch]::StartNew()
function Pick() {
  $m = Manager
  if (-not $m) { throw 'sin servicio multimedia' }
  $all = @($m.GetSessions() | Where-Object { $u = $muted[$_.SourceAppUserModelId]; -not $u -or $clock.ElapsedMilliseconds -gt $u })
  $on = @($all | Where-Object { try { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' } catch { $false } })
  $s = $on | Where-Object { $_.SourceAppUserModelId -like '*Spotify*' } | Select-Object -First 1
  if (-not $s) { $s = $on | Select-Object -First 1 }
  if (-not $s) { $s = $all | Where-Object { $_.SourceAppUserModelId -like '*Spotify*' } | Select-Object -First 1 }
  if (-not $s) { $s = $all | Select-Object -First 1 }
  $s
}
$beat = [Diagnostics.Stopwatch]::StartNew()
function Art($p) {
  try {
    if (-not $p.Thumbnail) { return '' }
    $st = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    # Como flujo de .NET (el tamaño a veces viene a 0, así que se copia entero; como mucho 2 MB).
    # Por reflexión: PowerShell no sabe pasarle el objeto de Windows tal cual.
    $net = $asStream.Invoke($null, @($st))
    $ms = New-Object IO.MemoryStream
    $net.CopyTo($ms)
    $net.Dispose()
    if ($ms.Length -eq 0 -or $ms.Length -gt 2000000) { return '' }
    [Convert]::ToBase64String($ms.ToArray())
  } catch { '' }
}
$fails = 0
$last = ''
$lastSong = ''
# La entrada, de verdad sin esperar (Console.In.ReadLineAsync se queda esperando en PowerShell 5).
$in = New-Object IO.StreamReader([Console]::OpenStandardInput())
$cmd = $in.ReadLineAsync()
while ($true) {
  try {
    if ($cmd.IsCompleted) {
      $c = $cmd.Result
      if ($null -eq $c) { exit 0 }
      $s = Pick
      if ($s) {
        if ($c -eq 'toggle') { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
        elseif ($c -eq 'next') { $null = Await ($s.TrySkipNextAsync()) ([bool]) }
        elseif ($c -eq 'prev') { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }
      }
      $cmd = $in.ReadLineAsync()
    }
    $s = Pick
    if (-not $s) { $line = 'np null' }
    else {
      $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      # Sin respuesta a tiempo: esta vuelta no cuenta nada (ni «no suena nada»); se mira otra vez en la siguiente.
      if (-not $p) { $muted[$s.SourceAppUserModelId] = $clock.ElapsedMilliseconds + 30000; throw 'sin respuesta' }
      $tl = $s.GetTimelineProperties()
      $pb = $s.GetPlaybackInfo()
      $song = "$($s.SourceAppUserModelId)|$($p.Title)|$($p.Artist)"
      if ($song -ne $lastSong) { $lastSong = $song; $a = Art $p; Say "art $a" }
      $o = [ordered]@{
        app = $s.SourceAppUserModelId
        title = $p.Title
        artist = $p.Artist
        album = $p.AlbumTitle
        playing = ($pb.PlaybackStatus -eq 'Playing')
        position = [math]::Round($tl.Position.TotalSeconds, 1)
        duration = [math]::Round(($tl.EndTime - $tl.StartTime).TotalSeconds, 1)
        updated = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
        canPrev = $pb.Controls.IsPreviousEnabled
        canNext = $pb.Controls.IsNextEnabled
      }
      $line = 'np ' + ($o | ConvertTo-Json -Compress)
    }
    if ($line -ne $last) { $last = $line; Say $line }
    $fails = 0
  } catch {
    # Muchas vueltas seguidas sin poder mirar: otro servicio multimedia y, si ni así, fuera (Mito lo vuelve a lanzar).
    $fails++
    if ($fails % 10 -eq 0) { $mgr = $null }
    if ($fails -ge 40) { exit 3 }
  }
  # Latido: Mito sabe que el vigilante sigue mirando (si se calla un minuto, lo reinicia).
  if ($beat.ElapsedMilliseconds -gt 20000) { $beat.Restart(); Say 'alive' }
  Start-Sleep -Milliseconds 700
}`;

/** Una línea del vigilante → {kind: "np", now} | {kind: "art", data} | null. */
function parse(line) {
  const l = String(line).trim();
  if (l === "np null") return { kind: "np", now: null };
  if (l.startsWith("art")) return { kind: "art", data: l.slice(3).trim() || null };
  if (!l.startsWith("np {")) return null;
  try {
    const o = JSON.parse(l.slice(3));
    if (typeof o.title !== "string" || !o.title.trim()) return { kind: "np", now: null };
    const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    return {
      kind: "np",
      now: {
        app: String(o.app ?? ""),
        title: o.title.trim(),
        artist: typeof o.artist === "string" ? o.artist.trim() : "",
        album: typeof o.album === "string" ? o.album.trim() : "",
        playing: o.playing === true,
        position: num(o.position),
        duration: num(o.duration),
        updated: num(o.updated) || Date.now(),
        canPrev: o.canPrev !== false,
        canNext: o.canNext !== false,
      },
    };
  } catch {
    return null;
  }
}

/** El nombre del reproductor para enseñarlo: «Spotify.exe» → «Spotify»; «Chrome» de un id de la tienda. */
function appName(id) {
  const base = String(id).split(/[\\/!]/).pop().replace(/\.exe$/i, "").replace(/_[a-z0-9]{10,}$/i, "");
  return /spotify/i.test(base) ? "Spotify" : base;
}

// ── Ubuntu: playerctl (MPRIS), si está instalado ──
/** Lo que se le pide a playerctl: separado por tabuladores. */
const PLAYERCTL_FORMAT = "{{status}}\t{{title}}\t{{artist}}\t{{album}}\t{{position}}\t{{mpris:length}}\t{{mpris:artUrl}}\t{{playerName}}";

/** La salida de `playerctl metadata --format PLAYERCTL_FORMAT` → lo mismo que en Windows, y la dirección de la carátula. */
function parsePlayerctl(out, nowMs) {
  const [status, title, artist, album, pos, len, artUrl, player] = String(out).replace(/\r?\n$/, "").split("\t");
  if (!title || !title.trim() || !status) return { now: null, artUrl: null };
  const us = (v) => (Number.isFinite(Number(v)) ? Number(v) / 1e6 : 0);
  return {
    now: {
      app: player || "",
      title: title.trim(),
      artist: (artist ?? "").trim(),
      album: (album ?? "").trim(),
      playing: status === "Playing",
      position: Math.round(us(pos) * 10) / 10,
      duration: Math.round(us(len) * 10) / 10,
      updated: nowMs,
      canPrev: true,
      canNext: true,
    },
    artUrl: /^https:\/\//.test(artUrl ?? "") ? artUrl : null,
  };
}

/** play-pause / next / previous de playerctl para lo que pide la isla. */
const PLAYERCTL_CMD = { toggle: "play-pause", next: "next", prev: "previous" };

module.exports = { SCRIPT, parse, appName, PLAYERCTL_FORMAT, parsePlayerctl, PLAYERCTL_CMD };
