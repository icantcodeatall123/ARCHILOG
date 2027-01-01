// Push an update to the installed app on this PC, with no installer and no network.
//   pnpm push:update            build, then stage the update: the running app shows "Update ready"
//                               and applies it when it restarts (or at its next start)
//   pnpm push:update --restart  also ask the running app to restart into it now
//
// The update is the changed program files plus a manifest, written to
// %LOCALAPPDATA%\Archilog\updates\pending. The app checks each file against the manifest before
// it replaces anything (src-tauri/src/update.rs). The first install still uses the installer.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, relative } from "node:path";

if (process.platform === "darwin") {
  // A Mac app is signed as one thing: changing a file in it breaks it (D-178).
  console.error("A Mac copy can't take a staged update. Install the new build: pnpm install:app --build");
  process.exit(1);
}

const install = join(process.env.LOCALAPPDATA ?? "", "Archilog");
const installedExe = join(install, "archilog.exe");
const git = (...args) => spawnSync("git", args, { encoding: "utf8" }).stdout?.trim() ?? "";

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", ".").slice(0, 15);
const commit = git("rev-parse", "--short", "HEAD") || "nogit";
const dirty = git("status", "--porcelain") ? "+" : "";
const build = `${stamp}.${commit}${dirty}`;
const env = { ...process.env, ARCHILOG_BUILD_ID: build };

// No installed copy yet (or one from before the updater): use the installer once.
if (!existsSync(installedExe) || !existsSync(join(install, "uninstall.exe"))) {
  console.log("Archilog is not installed yet: running the installer once.");
  const r = spawnSync("node", [join("scripts", "install-app.mjs"), "--build"], { stdio: "inherit", env });
  process.exit(r.status ?? 1);
}

console.log(`Building ${build}`);
const b = spawnSync("pnpm", ["tauri", "build", "--no-bundle"], { stdio: "inherit", shell: true, env });
if (b.status !== 0) process.exit(b.status ?? 1);

// CRC-32 (IEEE), the same sum the app computes.
const table = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

// What the installed app is made of: the program, and its resources (the offline map).
const sources = [{ from: join("target", "release", "archilog.exe"), path: "archilog.exe" }];
const resources = join("src-tauri", "resources", "map");
if (existsSync(resources)) for (const f of walk(resources)) sources.push({ from: f, path: `map/${relative(resources, f).replaceAll("\\", "/")}` });

// Stage only what differs from the installed copy (the program always does).
const files = [];
for (const s of sources) {
  const bytes = readFileSync(s.from);
  const entry = { path: s.path, size: bytes.length, crc32: crc32(bytes) };
  const installed = join(install, s.path);
  if (s.path !== "archilog.exe" && existsSync(installed) && statSync(installed).size === entry.size && crc32(readFileSync(installed)) === entry.crc32) continue;
  files.push({ ...entry, from: s.from });
}

// What changed since the last update, from the commit subjects.
const updates = join(install, "updates");
const last = ["pending/manifest.json", "applied.json"]
  .map((f) => join(updates, f))
  .filter(existsSync)
  .map((f) => JSON.parse(readFileSync(f, "utf8")).commit)
  .find(Boolean);
const range = last && git("cat-file", "-t", last) === "commit" ? [`${last}..HEAD`] : ["-1"];
const notes = git("log", "--format=%s", ...range)
  .split("\n")
  .map((line) => line.replace(/^Phase \d+:\s*/, "").trim())
  .filter(Boolean)
  .slice(0, 8);

// Write the whole update beside its final place, then swap it in with one rename, so the app
// never sees half of one.
const staging = join(updates, `staging-${stamp}`);
rmSync(staging, { recursive: true, force: true });
for (const f of files) {
  const dest = join(staging, "files", f.path);
  mkdirSync(join(dest, ".."), { recursive: true });
  cpSync(f.from, dest);
}
const conf = JSON.parse(readFileSync(join("src-tauri", "tauri.conf.json"), "utf8"));
const manifest = { build, version: conf.version, commit, createdAt: new Date().toISOString(), notes: notes.length ? notes : ["Improvements and fixes"], files: files.map(({ path, size, crc32 }) => ({ path, size, crc32 })) };
writeFileSync(join(staging, "manifest.json"), JSON.stringify(manifest, null, 2));
const pending = join(updates, "pending");
rmSync(pending, { recursive: true, force: true });
renameSync(staging, pending);

const running = spawnSync("tasklist", ["/FI", "IMAGENAME eq archilog.exe", "/NH"], { encoding: "utf8" }).stdout?.toLowerCase().includes("archilog.exe");
console.log(`Staged ${build}: ${files.length} file(s), ${(files.reduce((a, f) => a + f.size, 0) / 1048576).toFixed(1)} MB`);
if (process.argv.includes("--restart") && running) {
  // The running copy receives this through its single-instance check and restarts into the update.
  spawnSync(installedExe, ["--apply-update"], { stdio: "ignore" });
  console.log("Asked the running app to restart into the update.");
} else {
  console.log(running ? 'Archilog is running: it shows "Update ready" and applies it on restart.' : "Archilog is closed: the update is applied the next time it starts.");
}
