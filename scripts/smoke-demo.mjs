// End-to-end smoke against a demo library: the built app starts on the demo data, searches,
// and loads a thumbnail through the archilog:// scheme. Run `pnpm demo small` first.
//   pnpm smoke:demo [small|medium|stress]
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const profile = process.argv[2] ?? "small";
const dir = join(tmpdir(), "archilog-demo", profile);
if (!existsSync(join(dir, "data", "library.db"))) {
  console.error(`No demo library at ${dir}. Run: pnpm demo ${profile}`);
  process.exit(2);
}
const isWin = process.platform === "win32";
const exe = join("target", "debug", isWin ? "archilog.exe" : "archilog");
if (!existsSync(exe) || process.argv.includes("--build")) {
  const b = spawnSync("pnpm", ["tauri", "build", "--debug", "--no-bundle"], { stdio: "inherit", shell: isWin });
  if (b.status !== 0) process.exit(b.status ?? 1);
}
const r = spawnSync(exe, [], {
  stdio: "inherit",
  env: { ...process.env, ARCHILOG_SMOKE: "1", ARCHILOG_DATA_DIR: join(dir, "data"), ARCHILOG_CACHE_DIR: join(dir, "cache") },
});
console.log(r.status === 0 ? "Demo smoke passed." : `Demo smoke failed (exit ${r.status}).`);
process.exit(r.status ?? 1);
