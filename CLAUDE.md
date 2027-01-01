# Archilog

A local desktop app for Windows and macOS: a visual database of architecture and art: images, elements, works, and the people who made them. Tauri 2 (Rust backend, React in WebView2, or in WebKit on a Mac). No telemetry, no accounts and no server (except premium's, which is built and switched off, D-181), and no network use except what rule 8 lists.

## Hard rules (these come first)

1. **The user's files are read-only.** Archilog never writes, renames, moves, or deletes anything inside a root, with one exception: photos it imported itself (D-173), which are copied into the import folders and moved to their work's folder. A file the user moved or renamed by hand is theirs again. Only `archilog-index::source` reads files in roots, with share flags (read, write, delete) so other apps are never locked out. Only `archilog-index::filing` writes there: it never overwrites, and it deletes a file only when a copy was read back and is the same.
2. Everything Archilog writes goes to `%APPDATA%\Archilog` (db, backups, settings, logs) or `%LOCALAPPDATA%\Archilog\cache` (thumbnails, previews, crops); on a Mac to `~/Library/Application Support/Archilog` and `~/Library/Caches/Archilog`. Paths come from `src-tauri/src/paths.rs`. One exception: the in-app updater (`src-tauri/src/update.rs`) replaces Archilog's own program files in its install folder, from `updates\pending` there (D-063), or by running a signed release installer it downloaded (D-160), or on a Mac by putting the signed app it downloaded in its place (D-178).
3. Never re-encode, rotate, or strip metadata of an original. Apply EXIF orientation only when reading or displaying.
4. "Remove from library" removes the index entry and adds an exclusion. No feature deletes a user's file, except that moving photos off a memory card takes them off the card once their copies are checked (D-173).
5. Files outside Archilog's folders are created only for an explicit export with a save dialog, or an import into the import folders (D-173).
6. Cloud placeholders (OneDrive etc.) are never hydrated during a scan unless the user enables it for that root.
7. `crates/archilog-index/tests/read_only.rs` scans the source for write calls and fails if one appears outside the allowlist (see docs/DATA_SAFETY.md). Never weaken it.
8. No network calls in the app, with four exceptions. The update check (`src-tauri/src/update.rs`, D-160) reads `latest.json` from the releases of the public `plinth-releases` repo (D-175) once at each start of an installed copy, and downloads the release it names when it is newer; it sends nothing about the library or the user, and the installer runs only when the user presses Restart to update. And the work lookup (`src-tauri/src/lookup.rs`, D-082; new work and Edit work, D-129) reaches Wikidata only when the user presses Look up, and sends the name they typed; the city and state typed in the same form are sent only when no work by that name is there (D-131). And the linked Claude (`src-tauri/src/claude.rs`, D-171) reaches api.anthropic.com only with the key the user gave, and sends a smaller copy of the photo, its file name, date and place, and the names of the tags. And premium (`src-tauri/src/premium.rs`, D-181) reaches the membership server (`server/`) only in a build that has its address, which none has yet: when the user links a Google account or buys, and once at each start while linked. It sends the name of this computer and its system, nothing about the library, and while it waits for the browser it listens on 127.0.0.1. Nothing else goes online. No remote fonts. No analytics. The Claude app's link (`src-tauri/src/link.rs`, D-172) listens on 127.0.0.1 only, only while it is switched on, and only for requests with this start's token.

## Stack

- Rust workspace (edition 2024; MSVC on Windows): `crates/archilog-core` (pure domain), `archilog-store` (sqlx + SQLite, FTS5), `archilog-media` (decode, EXIF/XMP, thumbs, crops), `archilog-index` (roots, scan, watch, identity, memory cards, filing), `src-tauri` (commands, events, URI scheme).
- Frontend in `src/`: React 19, TypeScript strict (TS 6.0.x, see D-003), Vite, TanStack Router/Query/Virtual, Zustand (UI state only), Tailwind v4 + shadcn/ui restyled by tokens, Motion (`motion/react`) for all animation.
- Rust owns all data logic (queries, facet counts, hierarchy, inheritance, crop math, file identity). The UI shows data and sends edits.
- Windows and macOS are the same app (D-176 to D-179). Code that differs goes in the file's `platform` module, or behind `isMac` and `command(e)` from `src/lib/platform.ts`; text that differs is chosen in `src/strings.ts`. Paths of the library go through `archilog_core::paths`. Type-check the Mac code on any system with `cargo clippy --target aarch64-apple-darwin`.
- Typed IPC: tauri-specta generates `src/ipc/bindings.ts`. Regenerate with `pnpm bindings` after changing commands, events, or IPC types.

## Commands

- `pnpm tauri dev` run the app
- `pnpm dev` browser mode (mock IPC + fixtures) at http://localhost:1520
- `pnpm check` full quality gate (fmt, clippy -D warnings, cargo test, typecheck, lint, vitest, bindings fresh, smoke start). Runs only when the user agrees; commits and `pnpm push:update` go out after each edit without it, and every untested change is listed in `docs/UNTESTED.md` until a run passes (D-084).
- `pnpm check:fast` same without the smoke start
- `pnpm push:update` build and stage an update for the installed app on this PC (it applies on restart; no installer). Run it from PowerShell. Windows only: on a Mac, `pnpm install:app --build` (D-178)
- `pnpm release <version>` set the version, commit and tag; pushing the tag makes `.github/workflows/release.yml` build, sign and publish it in the public `plinth-releases` repo (D-175), and every installed copy updates at its next start (D-160). People install Archilog with `Archilog-Setup.exe` or `Archilog.dmg` from the latest release, never with a command (D-165, D-179)
- `pnpm bindings` regenerate TypeScript bindings

## Design

- Visual language: Orderful (getdesign.md): red `#e42b0c` on white. Type is Space Mono (headings and the wordmark, bold) and Plus Jakarta Sans (everything else), both bundled; nothing in the UI is set in capitals (D-087). Navigation structure: Divisare-style typographic index. Light is default, dark is the alternate, the viewer is always black.
- All visual values are CSS variables in `src/styles/tokens.css`. No raw hex, radius, or shadow in components (ESLint blocks hex literals).
- Layers: tokens → primitives in `src/components/ui` → screens that compose primitives.
- Motion values follow `.claude/skills/apple-design/SKILL.md`, with one override: every transition is a strong ease-out tween (`glide*` in `src/lib/motion.ts`); only the settle after a flick is a spring (D-107), and the light/dark sweep has its own slower ease-out (D-127). Read the skill before writing motion, gesture, zoom, pan, or skeleton code. After a UI phase, run review-animations on new motion and break-ui on new screens.
- Like things look alike and sit in the same place everywhere (D-106). Use the shared pieces: `Count` (`src/components/ui/count.tsx`) for any count of what a name stands for (red, just after the name, on its baseline and as tall as it: a title, a list line, the name under an image; the row is `items-baseline` and carries the name's text size; D-124, D-147); `WorkLink`, `PersonLink`, `PlaceLink`, `LocationLinks`, `QueryLink` (`src/components/Links.tsx`) for names, which lead to the library filtered by the name; `usePlaceText` for a place in text ("City, State"); `workFacts` for a work's facts line; the three heading levels (page title, section, group label); dialog footers "ghost Cancel, then the action"; `dangerQuiet` for a destructive action that is not the main one. Anything outlined in red is `al-redline` (a border) or `al-redring` (an outline), never a ring, so the line has one width, `--al-accent-line` (D-124).
- Every image and work is art or architecture (D-169). The switch in the top bar scopes every screen that shows the library; pass the scope on (`useScope`, `domain`) in anything new that lists or counts.
- The logo is `Mark` (`src/components/ui/mark.tsx`). The app icon is the same shape, drawn by `node scripts/make-icon.mjs`, never by `tauri icon` (D-180).
- There are no pages for one work, person, place or tag: the library, filtered, is where each is seen (D-119). Collections keep their own page.
- All UI copy lives in `src/strings.ts`, in sentence case. Headers (page, section, panel, facet and dialog titles) are shown in title case through `titleCase()` in `src/lib/titleCase.ts` (D-094); names the user typed are not changed.

## Code comments

- Code shows what it does. A comment says why: intent and constraints.
- No comment when the code, the names, or the types already make the purpose clear.
- Inline comments only for what is not obvious: a kernel or library bug workaround (cite the issue), a concurrency invariant, how a threshold or constant was derived, an alternative that was rejected.

## Docs

`docs/PLAN.md` phases and acceptance, `docs/ARCHITECTURE.md`, `docs/DATA_SAFETY.md`, `docs/TAXONOMY.md`, `docs/PREMIUM.md` (how premium works and how to turn it on), `docs/DECISIONS.md` (add an entry for every decision), `docs/PROGRESS.md` (update at the end of each phase), `docs/UNTESTED.md` (what is committed but not yet tested).

## Git

Commit at the end of each slice. Never commit a library database, caches, thumbnails, or user images.

## Two-computer rules
- Run `git pull` before you start work.
- Work on `main`, not on a branch. If a cloud session can only push its own branch, merge that branch to `main` when the work is done.
- Commit and push `main` at the end of each session.
- Change the version number only when I ask for a release.
