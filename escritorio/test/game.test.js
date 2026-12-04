const { test } = require("node:test");
const assert = require("node:assert/strict");
const game = require("../lib/game.js");

const priv = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

test("el nombre del juego: los conocidos, la carpeta de Steam o el programa", () => {
  assert.equal(game.gameName({ proc: "VALORANT-Win64-Shipping", path: "C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe" }), "Valorant");
  assert.equal(game.gameName({ proc: "hollow_knight", path: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Hollow Knight\\hollow_knight.exe" }), "Hollow Knight");
  assert.equal(game.gameName({ proc: "Lies_of_P-Win64-Shipping", path: "" }), "Lies of P");
});

test("la gráfica (nvidia-smi) y el procesador", () => {
  assert.deepEqual(game.parseGpu("64, 91\r\n"), { temp: 64, use: 91 });
  assert.equal(game.parseGpu(""), null);
  const t = (idle, user) => ({ times: { user, nice: 0, sys: 0, idle, irq: 0 } });
  assert.equal(game.cpuUse([t(100, 100)], [t(150, 250)]), 75);
});

test("la presencia de Valorant: el formato nuevo y el de antes", () => {
  const nuevo = game.valorantState(priv({ matchPresenceData: { sessionLoopState: "INGAME", matchMap: "/Game/Maps/Bonsai/Bonsai", queueId: "competitive" }, partyOwnerMatchScoreAllyTeam: 7, partyOwnerMatchScoreEnemyTeam: 5 }));
  assert.deepEqual(nuevo, { loop: "INGAME", map: "Split", queue: "Competitiva", custom: false, ally: 7, enemy: 5 });
  const viejo = game.valorantState(priv({ sessionLoopState: "PREGAME", matchMap: "/Game/Maps/Triad/Triad", queueId: "unrated" }));
  assert.equal(viejo.map, "Haven");
  assert.equal(viejo.queue, "Normal");
  assert.equal(game.valorantState("no es base64 de nada"), null);
});

test("lo que enseña la isla: en partida, eligiendo, en el menú y al terminar", () => {
  const pc = { gpu: { temp: 64, use: 91 }, cpu: 33 };
  const v = { loop: "INGAME", map: "Split", queue: "Competitiva", custom: false, ally: 7, enemy: 5 };
  const a = game.gameAct({ name: "Valorant", ...pc, val: v });
  assert.equal(a.title, "Split · Competitiva");
  assert.equal(a.trail, "7–5");
  assert.equal(a.sub, "Gráfica 64 °C · 91 % · Procesador 33 %");
  assert.equal(game.gameAct({ name: "Valorant", ...pc, val: { ...v, loop: "PREGAME" } }).text, "Eligiendo agente");
  assert.equal(game.gameAct({ name: "Valorant", ...pc, val: { ...v, loop: "MENUS" } }).text, "En el menú");
  const won = game.gameAct({ name: "Valorant", ...pc, val: { ...v, loop: "MENUS" }, ended: { ...v, ally: 13, enemy: 9 } });
  assert.equal(won.text, "¡Victoria!");
  assert.equal(won.result, "win");
  // Empatados en lo último que vio (la última ronda no llegó a verse): no se sabe quién ganó.
  const tie = game.gameAct({ name: "Valorant", ...pc, ended: { ...v, ally: 12, enemy: 12 } });
  assert.equal(tie.text, "Partida terminada");
  assert.equal(tie.result, undefined);
  // Otro juego: cómo va el PC, con la temperatura al lado de Mito.
  const other = game.gameAct({ name: "Hollow Knight", ...pc });
  assert.equal(other.trail, "64°");
  assert.equal(other.text, "Jugando");
});
