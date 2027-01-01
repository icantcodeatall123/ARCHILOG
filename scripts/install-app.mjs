// Install the built app on this computer: runs the NSIS installer silently (per-user, no admin),
// or puts the app in Applications on a Mac. Needed once on Windows. After that,
// `pnpm push:update` updates the installed app from inside (no installer).
// `pnpm install:app` installs the last build; `pnpm install:app --build` builds first.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const conf = JSON.parse(readFileSync(join("src-tauri", "tauri.conf.json"), "utf8"));
const isMac = process.platform === "darwin";
const bundle = join("target", "release", "bundle");
const setup = isMac ? join(bundle, "macos", "Archilog.app") : join(bundle, "nsis", `Archilog_${conf.version}_x64-setup.exe`);

if (process.argv.includes("--build") || !existsSync(setup)) {
  // A build id, so the in-app updater can tell this build from the next one.
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", ".").slice(0, 15);
  const commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).stdout?.trim() || "nogit";
  const env = { ...process.env, ARCHILOG_BUILD_ID: process.env.ARCHILOG_BUILD_ID ?? `${stamp}.${commit}` };
  const b = spawnSync("pnpm", ["tauri", "build", ...(isMac ? ["--bundles", "app"] : [])], { stdio: "inherit", shell: true, env });
  if (b.status !== 0) process.exit(b.status ?? 1);
}

if (isMac) {
  const app = "/Applications/Archilog.app";
  spawnSync("osascript", ["-e", 'quit app "Archilog"'], { stdio: "ignore" });
  rmSync(app, { recursive: true, force: true });
  // Not cpSync: ditto keeps what the signature covers.
  const r = spawnSync("ditto", [setup, app], { stdio: "inherit" });
  if (r.status === 0) console.log(`Installed: ${app}`);
  process.exit(r.status ?? 1);
}

// A running copy would keep its files locked: close it first (it saves as it goes).
spawnSync("taskkill", ["/IM", "archilog.exe", "/F"], { stdio: "ignore" });

console.log(`Installing ${setup}`);
const r = spawnSync(setup, ["/S"], { stdio: "inherit" });
if (r.status !== 0) {
  console.error(`Installer exited with ${r.status}`);
  process.exit(r.status ?? 1);
}
const exe = join(process.env.LOCALAPPDATA ?? "", "Archilog", "archilog.exe");
console.log(existsSync(exe) ? `Installed: ${exe}` : "Installed (location set by the installer).");
