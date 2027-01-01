//! What the user adds to their Claude app so it can reach the library (D-172): an MCP bundle, made
//! on this computer because it names the program that is installed here.

use std::io::Write as _;
use std::path::{Path, PathBuf};

use serde_json::json;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{AppError, AppResult};
use crate::paths;
use crate::state::AppState;

const ICON: &[u8] = include_bytes!("../icons/icon.png");

/// The Claude app runs bundles with its own Node, so nothing else has to be installed. Archilog's
/// program is started once for each message: a copy that stayed open would keep the updater from
/// replacing it.
const LAUNCHER: &str = r#""use strict";
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");

const GONE = "Archilog is no longer where it was. Open Archilog, go to Settings, Claude, and add it to the Claude app again.";

function gone(line) {
  try {
    const { id } = JSON.parse(line);
    if (id !== undefined) return JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: GONE } }) + "\n";
  } catch {}
  return "";
}

function ask(line) {
  return new Promise((done) => {
    const child = spawn(program, ["mcp"], { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
    let reply = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (text) => {
      reply += text;
      if (text.includes("\n")) done(reply);
    });
    child.stdin.on("error", () => {});
    child.on("error", () => done(gone(line)));
    child.on("close", () => done(reply));
    child.stdin.end(line + "\n");
  });
}

(async () => {
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.trim()) process.stdout.write(await ask(line));
  }
})();
"#;

/// The files of the bundle, by their path in it.
fn files(program: &str) -> Vec<(&'static str, Vec<u8>)> {
    let tools: Vec<_> = crate::mcp::tools()
        .as_array()
        .into_iter()
        .flatten()
        .map(|t| json!({ "name": t["name"], "description": t["description"] }))
        .collect();
    let manifest = json!({
        "manifest_version": "0.3",
        "name": "archilog",
        "display_name": archilog_core::APP_NAME,
        "version": env!("CARGO_PKG_VERSION"),
        "description": "Identifies the art and architecture in your own Archilog library.",
        "author": { "name": archilog_core::APP_NAME },
        "icon": "icon.png",
        "server": {
            "type": "node",
            "entry_point": "server/index.js",
            "mcp_config": { "command": "node", "args": ["${__dirname}/server/index.js"] }
        },
        "tools": tools,
        "compatibility": { "platforms": [if cfg!(target_os = "macos") { "darwin" } else { "win32" }] }
    });
    let launcher = LAUNCHER.replacen(
        "\nconst GONE",
        &format!("\nconst program = {};\nconst GONE", json!(program)),
        1,
    );
    vec![
        ("manifest.json", format!("{manifest:#}").into_bytes()),
        ("server/index.js", launcher.into_bytes()),
        ("icon.png", ICON.to_vec()),
    ]
}

/// Write the bundle into Archilog's own folder, and return where it is.
fn write(data: &Path, program: &str) -> std::io::Result<PathBuf> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, bytes) in files(program) {
        zip.start_file(name, stored)?;
        zip.write_all(&bytes)?;
    }
    let path = data.join("claude").join("Archilog.mcpb");
    paths::write_private(&path, zip.finish()?.get_ref())?;
    Ok(path)
}

fn program() -> AppResult<String> {
    Ok(std::env::current_exe()?.to_string_lossy().into_owned())
}

fn io(e: impl std::fmt::Display) -> AppError {
    AppError::Io {
        message: e.to_string(),
    }
}

/// Make the bundle and hand it to the Claude app, which asks the user to install it. With `show`
/// it is shown in its folder instead: some copies of the Claude app don't open such files.
#[tauri::command]
#[specta::specta]
pub async fn add_to_claude_app(
    app: AppHandle,
    state: State<'_, AppState>,
    show: bool,
) -> AppResult<()> {
    let path = write(&state.paths.data, &program()?)?;
    if show {
        return app.opener().reveal_item_in_dir(&path).map_err(io);
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(io)
}

/// The line that adds Archilog to Claude Code, for users who work there.
#[tauri::command]
#[specta::specta]
pub async fn claude_code_command() -> AppResult<String> {
    Ok(format!(
        "claude mcp add --scope user archilog -- \"{}\" {}",
        program()?,
        crate::mcp::ARG
    ))
}

/// Open the Claude app with this message ready to send. The user sends it.
#[tauri::command]
#[specta::specta]
pub async fn ask_claude_app(app: AppHandle, message: String) -> AppResult<()> {
    app.opener()
        .open_url(message_link(&message)?, None::<&str>)
        .map_err(io)
}

fn message_link(message: &str) -> AppResult<String> {
    let link =
        tauri::Url::parse_with_params("claude://claude.ai/new", [("q", message)]).map_err(|e| {
            AppError::Internal {
                message: e.to_string(),
            }
        })?;
    // A plus means a space only to some readers of a link. One in the message is %2B by now.
    Ok(link.to_string().replace('+', "%20"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bundle_names_the_installed_program() {
        let dir = tempfile::tempdir().unwrap();
        let program = r"C:\Users\Ada\AppData\Local\Archilog\archilog.exe";
        let path = write(dir.path(), program).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
        let mut read = |name: &str| std::io::read_to_string(zip.by_name(name).unwrap()).unwrap();
        let manifest: serde_json::Value = serde_json::from_str(&read("manifest.json")).unwrap();
        assert_eq!(manifest["server"]["entry_point"], "server/index.js");
        assert_eq!(manifest["tools"].as_array().unwrap().len(), 3);
        let launcher = read("server/index.js");
        assert!(launcher.contains(r#"const program = "C:\\Users\\Ada\\"#));
        assert!(zip.by_name("icon.png").is_ok());
    }

    #[test]
    fn a_message_goes_into_the_link_whole() {
        assert_eq!(
            message_link("Art & 1 + 1?").unwrap(),
            "claude://claude.ai/new?q=Art%20%26%201%20%2B%201%3F"
        );
    }
}
