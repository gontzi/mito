// Compila dev/arranque-store.cs en build/store/mito-arranque.exe con el csc.exe de .NET Framework que trae Windows.
//   node dev/arranque-store.js   (lo hace solo «npm run store»)
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const win = process.env.SystemRoot ?? "C:\\Windows";
const net = path.join(win, "Microsoft.NET", "Framework64", "v4.0.30319");
const meta = path.join(win, "System32", "WinMetadata");
const out = path.join(__dirname, "..", "build", "store", "mito-arranque.exe");
fs.mkdirSync(path.dirname(out), { recursive: true });
execFileSync(
  path.join(net, "csc.exe"),
  [
    "/nologo",
    "/optimize+",
    "/target:exe",
    "/platform:x64",
    `/out:${out}`,
    `/r:${path.join(meta, "Windows.ApplicationModel.winmd")}`,
    `/r:${path.join(meta, "Windows.Foundation.winmd")}`,
    `/r:${path.join(net, "System.Runtime.dll")}`,
    `/r:${path.join(net, "System.Runtime.WindowsRuntime.dll")}`,
    path.join(__dirname, "arranque-store.cs"),
  ],
  { stdio: "inherit" },
);
console.log(`ayudante del arranque en ${out}`);
