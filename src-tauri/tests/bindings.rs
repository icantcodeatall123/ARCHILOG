//! Fails when `src/ipc/bindings.ts` is out of date with the Rust commands. Fix: `pnpm bindings`.

#[test]
fn typescript_bindings_are_up_to_date() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let committed = std::fs::read_to_string(root.join(archilog_app::ipc::BINDINGS_PATH))
        .expect("src/ipc/bindings.ts is missing; run `pnpm bindings`");
    let dir = tempfile::tempdir().unwrap();
    let fresh_path = dir.path().join("bindings.ts");
    archilog_app::ipc::export_bindings(&fresh_path).unwrap();
    let fresh = std::fs::read_to_string(fresh_path).unwrap();
    assert!(
        committed.replace("\r\n", "\n") == fresh.replace("\r\n", "\n"),
        "src/ipc/bindings.ts is stale; run `pnpm bindings`"
    );
}
