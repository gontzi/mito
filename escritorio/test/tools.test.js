const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const tools = require("../lib/tools.js");
const { lanAddress, qrRows } = require("../lib/apk.js");

test("plan: con gráfica, Whisper con CUDA; sin ella, el de procesador; lo pequeño primero", () => {
  const gpu = tools.plan(true).map((p) => p.id);
  const cpu = tools.plan(false).map((p) => p.id);
  assert.equal(gpu[0], "whisperGpu");
  assert.equal(cpu[0], "whisperCpu");
  assert.deepEqual(gpu.slice(1), cpu.slice(1));
  assert.equal(cpu.at(-1), "model");
});

test("plan: van donde las busca callrec.findEngine", () => {
  const where = Object.fromEntries(tools.plan(false).map((p) => [p.id, p.check ?? p.file]));
  assert.equal(where.whisperCpu, "whisper/bin/Release/whisper-cli.exe");
  assert.equal(where.vad, "whisper/ggml-silero-v5.1.2.bin");
  assert.match(where.model, /^whisper\/ggml-.*\.bin$/);
  assert.equal(where.voices, "diarizacion/voz.onnx");
  assert.equal(where.turns, "diarizacion/sherpa-onnx-pyannote-segmentation-3-0/model.onnx");
  assert.match(where.sherpa, /^diarizacion\/sherpa-onnx-v[\d.]+-win-x64.*\/bin\/sherpa-onnx-offline-speaker-diarization\.exe$/);
});

test("missing: solo lo que no está", () => {
  const items = tools.plan(false);
  const root = path.join("C:", "u");
  const have = new Set([path.join(root, "whisper/ggml-silero-v5.1.2.bin"), path.join(root, "diarizacion/voz.onnx")]);
  const left = tools.missing(root, items, (f) => have.has(f)).map((p) => p.id);
  assert.deepEqual(left, ["whisperCpu", "turns", "sherpa", "model"]);
  assert.equal(tools.missing(root, items, () => true).length, 0);
});

test("bytes y sizeLabel", () => {
  assert.equal(tools.bytes([{ size: 2 }, { size: 3 }]), 5);
  assert.equal(tools.sizeLabel(1_388_000_000), "1,4 GB");
  assert.equal(tools.sizeLabel(574_041_195), "574 MB");
  assert.equal(tools.sizeLabel(885_098), "885 KB");
  assert.equal(tools.sizeLabel(10), "1 KB");
  // Lo que pesa todo: unos 650 MB sin gráfica, 1,4 GB con ella.
  assert.equal(tools.sizeLabel(tools.bytes(tools.plan(false))), "650 MB");
  assert.equal(tools.sizeLabel(tools.bytes(tools.plan(true))), "1,4 GB");
});

test("hasNvidia", () => {
  assert.equal(tools.hasNvidia("Intel(R) UHD Graphics 770\r\nNVIDIA GeForce RTX 3060\r\n"), true);
  assert.equal(tools.hasNvidia("AMD Radeon RX 7800 XT"), false);
  assert.equal(tools.hasNvidia(""), false);
  assert.equal(tools.hasNvidia(null), false);
});

test("lanAddress: la Wi-Fi de casa, no la de una máquina virtual ni la de fuera", () => {
  const ifaces = {
    "vEthernet (WSL)": [{ family: "IPv4", address: "172.20.16.1", internal: false }],
    Loopback: [{ family: "IPv4", address: "127.0.0.1", internal: true }],
    "Wi-Fi": [
      { family: "IPv6", address: "fe80::1", internal: false },
      { family: "IPv4", address: "192.168.1.34", internal: false },
    ],
  };
  assert.equal(lanAddress(ifaces), "192.168.1.34");
  assert.equal(lanAddress({ Ethernet: [{ family: 4, address: "10.0.0.7", internal: false }] }), "10.0.0.7");
  assert.equal(lanAddress({ Ethernet: [{ family: "IPv4", address: "84.12.3.4", internal: false }] }), null);
  assert.equal(lanAddress({}), null);
});

test("qrRows: cuadrado, con las tres esquinas de un QR", () => {
  const rows = qrRows("http://192.168.1.34:51234/mito.apk");
  const n = rows.length;
  assert.ok(n >= 21);
  assert.ok(rows.every((r) => r.length === n && /^[01]+$/.test(r)));
  for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) assert.equal(rows[r].slice(c, c + 7), "1111111");
});
