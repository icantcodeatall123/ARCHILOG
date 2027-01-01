//! Writes the TypeScript IPC bindings to `src/ipc/bindings.ts`. Run with `pnpm bindings`.

fn main() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(plinth_app::ipc::BINDINGS_PATH);
    if let Err(e) = plinth_app::ipc::export_bindings(&path) {
        eprintln!("failed to export bindings: {e}");
        std::process::exit(1);
    }
    eprintln!("wrote {}", path.display());
}
