const test = require("node:test");
const assert = require("node:assert/strict");
const media = require("../lib/media");
const { mediaPosition, mediaContent, peekContent } = require("../ui/text.js");

test("lo que suena, de los controles multimedia de Windows", () => {
  const line = 'np {"app":"Spotify.exe","title":"Ikusi Arte","artist":"Berri Txarrak","album":"Ikasten","playing":true,"position":65.3,"duration":164.2,"updated":1796291799852,"canPrev":true,"canNext":false}';
  assert.deepEqual(media.parse(line), {
    kind: "np",
    now: { app: "Spotify.exe", title: "Ikusi Arte", artist: "Berri Txarrak", album: "Ikasten", playing: true, position: 65.3, duration: 164.2, updated: 1796291799852, canPrev: true, canNext: false },
  });
  assert.deepEqual(media.parse("np null"), { kind: "np", now: null });
  // Sin título (un vídeo que se acaba de cerrar) es como si no sonara nada.
  assert.deepEqual(media.parse('np {"title":"","playing":true}'), { kind: "np", now: null });
  assert.deepEqual(media.parse("art iVBORw0K"), { kind: "art", data: "iVBORw0K" });
  assert.deepEqual(media.parse("art "), { kind: "art", data: null });
  assert.equal(media.parse("np {roto"), null);
  assert.equal(media.parse("otra cosa"), null);
  assert.equal(media.appName("Spotify.exe"), "Spotify");
  assert.equal(media.appName("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic"), "Microsoft.ZuneMusic");
  assert.equal(media.appName("chrome.exe"), "chrome");
});

test("Ubuntu: lo mismo, de playerctl", () => {
  const out = "Playing\tIkusi Arte\tBerri Txarrak\tIkasten\t65300000\t164200000\thttps://i.scdn.co/image/abc\tspotify\n";
  assert.deepEqual(media.parsePlayerctl(out, 1000), {
    now: { app: "spotify", title: "Ikusi Arte", artist: "Berri Txarrak", album: "Ikasten", playing: true, position: 65.3, duration: 164.2, updated: 1000, canPrev: true, canNext: true },
    artUrl: "https://i.scdn.co/image/abc",
  });
  assert.equal(media.parsePlayerctl("Paused\tX\t\t\t0\t0\tfile:///tmp/a.png\tvlc", 1).artUrl, null);
  assert.deepEqual(media.parsePlayerctl("", 1), { now: null, artUrl: null });
});

test("por dónde va: sigue contando mientras suena, y se para en pausa", () => {
  const m = { title: "Ikusi Arte", artist: "Berri Txarrak", playing: true, position: 60, duration: 164, updated: 1_000_000 };
  assert.equal(mediaPosition(m, 1_010_000), 70);
  assert.equal(mediaPosition({ ...m, playing: false }, 1_010_000), 60);
  assert.equal(mediaPosition(m, 9_000_000), 164);
  const c = mediaContent(m, new Date(1_010_000));
  assert.deepEqual([c.title, c.artist, c.elapsed, c.left, c.playing], ["Ikusi Arte", "Berri Txarrak", "1:10", "-1:34", true]);
  assert.equal(c.pct, 70 / 164);
});

test("al estirarse: lo que suena, salvo que algo empiece en nada", () => {
  const now = new Date("2026-11-09T10:00:00Z");
  const m = { title: "Ikusi Arte", artist: "Berri Txarrak", playing: true, position: 60, duration: 164, updated: now.getTime() };
  assert.equal(peekContent({ next: [] }, now, null, { media: m }).kind, "media");
  assert.equal(peekContent({ next: [{ kind: "event", text: "Cena", at: "2026-11-09T19:00:00Z" }] }, now, null, { media: m }).kind, "media");
  assert.equal(peekContent({ next: [{ kind: "event", text: "Daily", at: "2026-11-09T10:10:00Z" }] }, now, null, { media: m }).kind, undefined);
  // Una reunión en curso o una llamada van antes.
  const meeting = { current: { text: "Daily", start: "2026-11-09T09:45:00Z", end: "2026-11-09T10:15:00Z" }, next: [] };
  assert.equal(peekContent(meeting, now, null, { media: m }).kind, undefined);
});

test("el latido del vigilante no cambia lo que suena", () => {
  assert.equal(media.parse("alive"), null);
});

test("el vigilante no se queda colgado esperando a Windows", () => {
  // Leer .Result de una tarea sin acabar espera para siempre: con Wait sin cumplir, null.
  assert.match(media.SCRIPT, /if \(-not \$t\.Wait\(5000\)\) \{ return \$null \}/);
  // Prefiere lo que suena (YouTube sonando) a Spotify en pausa.
  assert.match(media.SCRIPT, /PlaybackStatus -eq 'Playing'/);
});
