# Progress

## Phase 0: Setup (done)

- Tools on this PC: Rust 1.99.1 stable MSVC, VS Build Tools 2022 (C++), WebView2 158, Node 24.19, pnpm 12.10, git 2.53. Nothing missing.
- Repo, Cargo workspace (`archilog-core`, `-store`, `-media`, `-index`, `src-tauri`), Tauri 2.12 + React 19.3 + Vite 8 + TypeScript 6.0 strict, Tailwind v4, shadcn config, Motion 14, bundled Inter and Outfit.
- Skills installed in `.claude/skills`: apple-design, review-animations, animation-performance, break-ui. apple-design read; motion tokens follow it (D-012).
- Design: Orderful visual language (D-004) in `src/styles/tokens.css`; light default, dark alternate.
- Typed IPC with tauri-specta; a test fails when bindings are stale. Browser mode uses the generated `mockCommands`.
- FTS5 test passes (accent folding included).
- `pnpm check` runs fmt, clippy -D warnings, cargo test, typecheck, lint, vitest, and a smoke start of the built app. Passing.
- Seed: `seed/taxonomy.toml` (full default taxonomy).

Known gaps: full Orderful DESIGN.md not read (sign-in needed); tokens use the public values plus derived ones.
