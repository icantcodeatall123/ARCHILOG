fn main() {
    // Test binaries that link Tauri need the Common Controls v6 manifest too, or Windows
    // refuses to start them (STATUS_ENTRYPOINT_NOT_FOUND for TaskDialogIndirect).
    // tauri-build only embeds the manifest into bins. See DECISIONS.md D-009.
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os == "windows" && target_env == "msvc" {
        let manifest = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap())
            .join("windows-test-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg-tests=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-tests=/MANIFESTINPUT:{}",
            manifest.display()
        );
    }
    // The icon is compiled into the executable's resources here. Without this line a changed
    // icon file does not rerun the script, and the old icon stays in the binary.
    println!("cargo:rerun-if-changed=icons");
    // The build id the in-app updater compares (set by `pnpm push:update`; "dev" otherwise).
    println!("cargo:rerun-if-env-changed=ARCHILOG_BUILD_ID");
    let build_id = std::env::var("ARCHILOG_BUILD_ID").unwrap_or_else(|_| "dev".into());
    println!("cargo:rustc-env=ARCHILOG_BUILD_ID={build_id}");
    tauri_build::build();
}
