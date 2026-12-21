// Prepare a public release (D-160).
//   pnpm release 0.2.0
// Sets the version in tauri.conf.json, package.json and Cargo.toml, commits "Release v0.2.0" and
// tags it. Pushing the tag starts the GitHub workflow that builds, signs and publishes it; every
// installed copy then updates itself at its next start.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const version = process.argv[2]?.replace(/^v/, "");
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Usage: pnpm release <major.minor.patch>, for example pnpm release 0.2.0");
  process.exit(1);
}
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const git = (...args) => spawnSync("git", args, { encoding: "utf8" }).stdout?.trim() ?? "";

if (git("status", "--porcelain")) {
  console.error("Commit or stash your changes first: the release is made from a clean tree.");
  process.exit(1);
}
const tag = `v${version}`;
if (git("tag", "--list", tag)) {
  console.error(`${tag} already exists.`);
  process.exit(1);
}

const json = (path, edit) => {
  const data = JSON.parse(readFileSync(path, "utf8"));
  edit(data);
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
};
json("src-tauri/tauri.conf.json", (c) => (c.version = version));
json("package.json", (p) => (p.version = version));
const cargo = readFileSync("Cargo.toml", "utf8");
writeFileSync("Cargo.toml", cargo.replace(/^(\[workspace\.package\][\s\S]*?^version = )"[^"]*"/m, `$1"${version}"`));
// Brings the workspace crates' versions in Cargo.lock up to date without touching the rest.
run("cargo", ["update", "--workspace", "--offline"]);

run("git", ["add", "src-tauri/tauri.conf.json", "package.json", "Cargo.toml", "Cargo.lock"]);
run("git", ["commit", "-m", `Release ${tag}`]);
run("git", ["tag", "-a", tag, "-m", `Archilog ${tag}`]);
console.log(`\nTagged ${tag}. Publish it with:\n  git push origin HEAD ${tag}`);
