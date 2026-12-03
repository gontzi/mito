// «Hey Mito»: el reconocedor de voz de Windows (System.Speech, sin internet: el audio no sale del PC) escucha solo
// esas palabras. Junto a ellas tiene el dictado, para que lo demás que se diga caiga ahí y no cuente como «Hey Mito».
// No escribe lo que oye: solo «wake <confianza>» cuando cree que le llaman.

/** Lo que vale como «Hey Mito» (el reconocedor es el de español). */
const PHRASES = ["hey mito", "ey mito", "oye mito"];

/** Por debajo de esta confianza no se despierta (lo que se dice cerca de «Mito» sin llamarle). */
const MIN_CONFIDENCE = 0.55;

const SCRIPT = `Add-Type -AssemblyName System.Speech
$all = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$info = ($all | Where-Object { $_.Culture.Name -eq 'es-ES' } | Select-Object -First 1)
if (-not $info) { $info = ($all | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq 'es' } | Select-Object -First 1) }
if (-not $info) { [Console]::Out.WriteLine('error: no hay reconocedor de voz en español'); [Console]::Out.Flush(); exit 2 }
$r = New-Object System.Speech.Recognition.SpeechRecognitionEngine($info)
$ch = New-Object System.Speech.Recognition.Choices
foreach ($p in @(${PHRASES.map((p) => `'${p}'`).join(", ")})) { $ch.Add($p) }
$gb = New-Object System.Speech.Recognition.GrammarBuilder($ch)
$gb.Culture = $info.Culture
$g = New-Object System.Speech.Recognition.Grammar($gb)
$g.Name = 'wake'
$r.LoadGrammar($g)
$d = New-Object System.Speech.Recognition.DictationGrammar
$d.Name = 'otro'
$r.LoadGrammar($d)
while ($true) {
  try { $r.SetInputToDefaultAudioDevice(); break } catch { [Console]::Out.WriteLine('error: sin micrófono'); [Console]::Out.Flush(); Start-Sleep -Seconds 15 }
}
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
while ($true) {
  $res = $r.Recognize([TimeSpan]::FromSeconds(5))
  if ($res -and $res.Grammar.Name -eq 'wake') { [Console]::Out.WriteLine(('wake {0}' -f $res.Confidence.ToString([Globalization.CultureInfo]::InvariantCulture))); [Console]::Out.Flush() }
}`;

/** Una línea del reconocedor → {kind: "ready" | "wake" | "error", ...}, o null. */
function parse(line) {
  const l = String(line).trim();
  if (l === "ready") return { kind: "ready" };
  if (l.startsWith("error:")) return { kind: "error", message: l.slice(6).trim() };
  const m = l.match(/^wake ([\d.]+)$/);
  if (!m) return null;
  const confidence = Number(m[1]);
  return { kind: "wake", confidence, accepted: confidence >= MIN_CONFIDENCE };
}

module.exports = { SCRIPT, PHRASES, MIN_CONFIDENCE, parse };
