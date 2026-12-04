const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parse, classify, doing, gameOpen } = require("../lib/activity.js");
const { reaction, REACTION_FACE, night } = require("../ui/text.js");

test("lee la línea del vigilante", () => {
  assert.deepEqual(parse("fg Code\tC:\\Apps\\Code.exe\tisland.js - anselmo\t0"), { proc: "Code", path: "C:\\Apps\\Code.exe", title: "island.js - anselmo", away: false, fullGame: false });
  assert.equal(parse("fg algo\t\t\t0\t1").fullGame, true);
  assert.deepEqual(parse("ps Code|C:\\Apps\\Code.exe<VALORANT-Win64-Shipping|D:\\Riot Games\\VALORANT\\live\\x.exe").apps, [
    { proc: "Code", path: "C:\\Apps\\Code.exe" },
    { proc: "VALORANT-Win64-Shipping", path: "D:\\Riot Games\\VALORANT\\live\\x.exe" },
  ]);
  assert.equal(parse("fg \t\t\t1\r").away, true);
  assert.equal(parse("otra cosa"), null);
});

test("los juegos: por su nombre o por dónde están instalados, pero no sus lanzadores", () => {
  assert.equal(classify({ proc: "VALORANT-Win64-Shipping" }), "game");
  assert.equal(classify({ proc: "hades2", path: "D:\\SteamLibrary\\steamapps\\common\\Hades II\\Hades2.exe" }), "game");
  assert.equal(classify({ proc: "EpicGamesLauncher", path: "C:\\Program Files\\Epic Games\\Launcher\\EpicGamesLauncher.exe" }), null);
  // Cualquiera de Unreal, aunque no esté en la lista; y los clientes que están siempre abiertos, no.
  assert.equal(classify({ proc: "Marvel-WinGDK-Shipping" }), "game");
  assert.equal(classify({ proc: "OtroJuego-Win64-Shipping", path: "E:\\Juegos\\Otro\\Binaries\\OtroJuego-Win64-Shipping.exe" }), "game");
  assert.equal(classify({ proc: "Riot Client", path: "C:\\Riot Games\\Riot Client\\Riot Client.exe" }), null);
  assert.equal(classify({ proc: "steam", path: "C:\\Program Files (x86)\\Steam\\steam.exe" }), null);
  assert.equal(classify({ proc: "RocketLeague", path: "C:\\Program Files\\Epic Games\\rocketleague\\Binaries\\Win64\\RocketLeague.exe" }), "game");
  assert.equal(classify({ proc: "RDR2", path: "C:\\Program Files\\Rockstar Games\\Red Dead Redemption 2\\RDR2.exe" }), "game");
  assert.equal(classify({ proc: "JuegoNuevo", path: "C:\\Program Files\\Rockstar Games\\Juego Nuevo\\JuegoNuevo.exe" }), "game");
  assert.equal(classify({ proc: "PlayRDR2", path: "C:\\Program Files\\Rockstar Games\\Red Dead Redemption 2\\PlayRDR2.exe" }), null);
  assert.equal(classify({ proc: "SocialClubHelper", path: "C:\\Program Files\\Rockstar Games\\Social Club\\SocialClubHelper.exe" }), null);
  assert.equal(classify({ proc: "UnityCrashHandler64", path: "D:\\SteamLibrary\\steamapps\\common\\Hades II\\UnityCrashHandler64.exe" }), null);
});

test("con un juego abierto juega, aunque mire otra cosa; con un vídeo delante, el vídeo", () => {
  const valorant = [{ proc: "Code", path: "" }, { proc: "VALORANT-Win64-Shipping", path: "" }];
  assert.equal(doing({ proc: "brave", title: "Wiki de Valorant" }, valorant), "game");
  assert.equal(doing({ proc: "Code" }, valorant), "game");
  assert.equal(doing({ proc: "chrome", title: "Vídeo - YouTube" }, valorant), "video");
  assert.equal(doing({ proc: "Mito" }, valorant), "self");
  assert.equal(doing({ proc: "Code" }, [{ proc: "Riot Client", path: "C:\\Riot Games\\Riot Client\\Riot Client.exe" }]), "code");
  // Un juego que no conoce, a pantalla completa delante: juega.
  assert.equal(doing({ proc: "juegoraro", fullGame: true }, []), "game");
  assert.equal(gameOpen(valorant).proc, "VALORANT-Win64-Shipping");
});

test("vídeo: los reproductores y el navegador con YouTube, Netflix o Twitch (YouTube Music no)", () => {
  assert.equal(classify({ proc: "vlc" }), "video");
  assert.equal(classify({ proc: "chrome", title: "Lo-fi beats - YouTube - Google Chrome" }), "video");
  assert.equal(classify({ proc: "msedge", title: "Netflix" }), "video");
  assert.equal(classify({ proc: "chrome", title: "Lo-fi beats - YouTube Music" }), null);
});

test("programar, trabajar y chatear; una web cualquiera o el escritorio, nada", () => {
  assert.equal(classify({ proc: "Code" }), "code");
  assert.equal(classify({ proc: "WindowsTerminal" }), "code");
  assert.equal(classify({ proc: "chrome", title: "gontzi/anselmo · GitHub" }), "code");
  assert.equal(classify({ proc: "WINWORD" }), "work");
  assert.equal(classify({ proc: "firefox", title: "Presupuesto - Google Sheets" }), "work");
  assert.equal(classify({ proc: "WhatsApp.Root" }), "chat");
  assert.equal(classify({ proc: "brave", title: "(3) WhatsApp" }), "chat");
  assert.equal(classify({ proc: "chrome", title: "El País" }), null);
  assert.equal(classify({ proc: "explorer" }), null);
  assert.equal(classify({ proc: "" }), null);
});

test("Mito delante no cuenta (sigue con lo de antes)", () => {
  assert.equal(classify({ proc: "Mito" }), "self");
  assert.equal(classify({ proc: "electron", path: "C:\\Dev\\anselmo\\escritorio\\node_modules\\electron\\dist\\electron.exe" }), "self");
});

test("la reacción: la llamada manda, luego jugar, el vídeo y la música", () => {
  const music = { playing: true };
  assert.equal(reaction({ call: true, fg: "game", media: music }), "call");
  assert.equal(reaction({ fg: "game", media: music }), "game");
  assert.equal(reaction({ fg: "video", media: music }), "video");
  assert.equal(reaction({ fg: "code", media: music }), "music");
  assert.equal(reaction({ fg: "code", media: { playing: false } }), "code");
  assert.equal(reaction({ fg: "chat" }), "chat");
  assert.equal(reaction({}), null);
});

test("la batería y cuando se ha ido", () => {
  assert.equal(reaction({ battery: { level: 12, charging: false } }), "tired");
  assert.equal(reaction({ battery: { level: 12, charging: true } }), "charge");
  assert.equal(reaction({ battery: { level: 80, charging: false } }), null);
  assert.equal(reaction({ away: true }), "away");
  // Con música sonando no se duerme aunque no toque nada.
  assert.equal(reaction({ away: true, media: { playing: true } }), "music");
});

test("cada reacción tiene su cara, y de noche es de 0 a 7 en Madrid", () => {
  for (const r of ["call", "game", "video", "music", "code", "work", "chat", "maps", "photo", "tired", "charge", "away"]) assert.ok(REACTION_FACE[r], r);
  assert.equal(night(new Date("2026-12-03T23:30:00Z")), true); // 00:30 en Madrid
  assert.equal(night(new Date("2026-12-03T06:30:00Z")), false); // 07:30
});
