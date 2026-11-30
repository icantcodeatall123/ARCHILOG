// The quality gate. Every step must pass before a commit.
//   pnpm check              full gate, including a smoke start of the built app
//   pnpm check --skip-start everything except the smoke start
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const skipStart = process.argv.includes("--skip-start");
const isWin = process.platform === "win32";

const steps = [
  ["bindings up to date", "cargo", ["test", "-q", "-p", "archilog-app", "--test", "bindings"]],
  ["cargo fmt --check", "cargo", ["fmt", "--all", "--check"]],
  ["cargo clippy", "cargo", ["clippy", "--workspace", "--all-targets", "--all-features", "--", "-D", "warnings"]],
  ["cargo test", "cargo", ["test", "--workspace", "-q"]],
  ["pnpm typecheck", "pnpm", ["typecheck"]],
  ["pnpm lint", "pnpm", ["lint"]],
  ["pnpm test", "pnpm", ["test"]],
];

function run(label, cmd, args, env = {}) {
  const started = Date.now();
  process.stdout.write(`\n▶ ${label}\n`);
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: isWin, env: { ...process.env, ...env } });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  if (r.status !== 0) {
    process.stdout.write(`✖ ${label} failed (${secs}s)\n`);
    process.exit(r.status ?? 1);
  }
  process.stdout.write(`✔ ${label} (${secs}s)\n`);
}

for (const [label, cmd, args] of steps) run(label, cmd, args);

if (!skipStart) {
  // Build the app with the embedded frontend, then start it in smoke mode with throwaway
  // data and cache folders. The frontend reports ready and the app exits with code 0.
  run("tauri build (debug, no bundle)", "pnpm", ["tauri", "build", "--debug", "--no-bundle"]);
  const tmp = mkdtempSync(join(tmpdir(), "archilog-smoke-"));
  try {
    const exe = join("target", "debug", isWin ? "archilog.exe" : "archilog");
    run("app starts (smoke)", exe, [], {
      ARCHILOG_SMOKE: "1",
      ARCHILOG_DATA_DIR: join(tmp, "data"),
      ARCHILOG_CACHE_DIR: join(tmp, "cache"),
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

process.stdout.write("\nAll checks passed.\n");
