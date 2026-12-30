//! `archilog.exe mcp`: what the user's Claude app starts to reach the library (D-171). It speaks
//! the Model Context Protocol on stdin and stdout, and passes each tool call on to the running
//! app (`link.rs`), which holds the library. It opens no file but the address of that app.
//!
//! Both kinds of client are served (specification 2026-07-28, "dual-era"): those that open with
//! `initialize`, and those that send the version along with every request.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpStream};
use std::time::Duration;

use serde_json::{Map, Value, json};

use crate::ask::{self, Answer};
use crate::link::{Address, Call, HELLO, LIST, LOOK, Reply, SAVE};

/// The argument that starts this instead of the app.
pub const ARG: &str = "mcp";

const VERSION: &str = "2026-07-28";
const OLDER: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const META_VERSION: &str = "io.modelcontextprotocol/protocolVersion";

const HOW: &str = "\
Archilog is this person's own library of art and architecture photos, on this PC. When they ask \
you to identify their images, call list_unidentified, then for each image call get_image, look at \
the photo, and call save_identification. Go on until the list is empty or they stop you. If you \
can search the web, use it to check a work you are not sure of. What follows is about each photo.

";

/// Answer the Claude app until it closes stdin.
pub fn serve() {
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { return };
        if line.trim().is_empty() {
            continue;
        }
        let Some(reply) = answer(&line, |call| ask_app(&call)) else {
            continue;
        };
        if writeln!(out, "{reply}").and_then(|()| out.flush()).is_err() {
            return;
        }
        // Only the first answer of a conversation has these: the Claude app has just been
        // connected, which Settings can show.
        if reply.pointer("/result/instructions").is_some() {
            ask_app(&Call {
                tool: HELLO.into(),
                arguments: Value::Null,
            });
        }
    }
}

/// The reply to one message, or None for a notification.
fn answer(line: &str, call: impl FnOnce(Call) -> Reply) -> Option<Value> {
    let Ok(msg) = serde_json::from_str::<Value>(line) else {
        return Some(failure(Value::Null, -32700, "Parse error", None));
    };
    let id = msg.get("id")?.clone();
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let params = msg.get("params").unwrap_or(&Value::Null);
    if let Some(asked) = params.pointer("/_meta").and_then(|m| m.get(META_VERSION))
        && asked != VERSION
        && method != "initialize"
    {
        let data = json!({ "supported": [VERSION], "requested": asked });
        return Some(failure(
            id,
            -32022,
            "Unsupported protocol version",
            Some(data),
        ));
    }
    let mut result = match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Value::as_str);
            json!({
                "protocolVersion": asked.filter(|v| OLDER.contains(v)).unwrap_or(OLDER[0]),
                "capabilities": { "tools": {} },
                "serverInfo": server(),
                "instructions": instructions(),
            })
        }
        "server/discover" => json!({
            "supportedVersions": [VERSION],
            "capabilities": { "tools": {} },
            "instructions": instructions(),
            "ttlMs": 3_600_000,
            "cacheScope": "public",
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools(), "ttlMs": 3_600_000, "cacheScope": "public" }),
        "tools/call" => {
            let tool = params.get("name").and_then(Value::as_str).unwrap_or("");
            if ![LIST, LOOK, SAVE].contains(&tool) {
                return Some(failure(id, -32602, "Unknown tool", None));
            }
            let reply = call(Call {
                tool: tool.to_owned(),
                arguments: params.get("arguments").cloned().unwrap_or(json!({})),
            });
            json!({ "content": reply.content, "isError": reply.is_error })
        }
        _ => return Some(failure(id, -32601, "Method not found", None)),
    };
    if let Some(r) = result.as_object_mut() {
        r.insert("resultType".into(), "complete".into());
        r.insert(
            "_meta".into(),
            json!({ "io.modelcontextprotocol/serverInfo": server() }),
        );
    }
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

fn failure(id: Value, code: i32, message: &str, data: Option<Value>) -> Value {
    let mut error = json!({ "code": code, "message": message });
    if let Some(d) = data {
        error["data"] = d;
    }
    json!({ "jsonrpc": "2.0", "id": id, "error": error })
}

fn server() -> Value {
    json!({ "name": "archilog", "title": archilog_core::APP_NAME, "version": env!("CARGO_PKG_VERSION") })
}

fn instructions() -> String {
    format!("{HOW}{}", ask::INSTRUCTIONS)
}

pub fn tools() -> Value {
    let image =
        json!({ "type": "string", "description": "The id of the image, from list_unidentified." });
    // Each part of the answer is described where it is: not every client follows references.
    let mut save = schemars::generate::SchemaSettings::draft2020_12()
        .with(|s| s.inline_subschemas = true)
        .into_generator()
        .into_root_schema_for::<Answer>()
        .to_value();
    let fields = save["properties"].take();
    let mut properties = Map::from_iter([("image_id".to_owned(), image.clone())]);
    properties.extend(fields.as_object().cloned().unwrap_or_default());
    json!([
        {
            "name": LIST,
            "title": "List images to identify",
            "description": "The photos in the library that are filed under no work yet, those the person asked about first. Also gives the tags to pick from.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "domain": { "type": "string", "enum": ["art", "architecture"], "description": "Only one half of the library. Leave out for both." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50, "description": "How many to list. 20 when left out." }
                },
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": LOOK,
            "title": "Look at an image",
            "description": "One photo, with what is known about it.",
            "inputSchema": {
                "type": "object",
                "properties": { "image_id": image },
                "required": ["image_id"],
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": SAVE,
            "title": "Save which work it is",
            "description": "Say which work the photo shows. A sure answer is filed; any other waits for the person to look at it. Also call it when you do not recognize the work, with an empty title, so the image leaves the list.",
            "inputSchema": {
                "type": "object",
                "properties": properties,
                "required": ["image_id", "what", "title", "confidence", "reason"],
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false }
        }
    ])
}

/// Hand a call to the running app, and wait for what it says.
fn ask_app(call: &Call) -> Reply {
    let closed = || {
        Reply::error(
            "Archilog can't be reached. Ask the person to open Archilog and to turn on the Claude app link in Settings, under Claude.",
        )
    };
    let Some(address) = crate::paths::data_dir_alone()
        .and_then(|d| archilog_index::source::read_all(&Address::file(&d), false).ok())
        .and_then(|b| serde_json::from_slice::<Address>(&b).ok())
    else {
        return closed();
    };
    exchange(&address, call).unwrap_or_else(|_| closed())
}

pub(crate) fn exchange(address: &Address, call: &Call) -> std::io::Result<Reply> {
    let to = (Ipv4Addr::LOCALHOST, address.port).into();
    let mut s = TcpStream::connect_timeout(&to, Duration::from_secs(3))?;
    // A photo is read from the disk and scaled down for this, and the disk may have to wake up.
    s.set_read_timeout(Some(Duration::from_secs(60)))?;
    writeln!(s, "{}", json!({ "token": address.token, "call": call }))?;
    let mut line = String::new();
    BufReader::new(s.take(crate::link::MOST_BYTES)).read_line(&mut line)?;
    Ok(serde_json::from_str(&line)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(msg: Value) -> Value {
        answer(&msg.to_string(), |c| {
            Reply::text(format!("{} {}", c.tool, c.arguments))
        })
        .unwrap()
    }

    #[test]
    fn a_client_that_shakes_hands_first() {
        let r = ask(
            json!({ "jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "x", "version": "1" } } }),
        );
        assert_eq!(r["result"]["protocolVersion"], "2025-06-18");
        assert!(
            r["result"]["instructions"]
                .as_str()
                .unwrap()
                .contains("save_identification")
        );
        let done = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
        assert!(answer(done, |_| unreachable!()).is_none());
        // A version from the future gets the newest that starts this way.
        let r = ask(
            json!({ "id": 1, "method": "initialize", "params": { "protocolVersion": "2031-01-01" } }),
        );
        assert_eq!(r["result"]["protocolVersion"], "2025-11-25");
    }

    #[test]
    fn a_client_that_names_the_version_each_time() {
        let meta = |v: &str| json!({ "_meta": { META_VERSION: v } });
        let r = ask(json!({ "id": 1, "method": "server/discover", "params": meta(VERSION) }));
        assert_eq!(r["result"]["supportedVersions"], json!([VERSION]));
        assert_eq!(r["result"]["resultType"], "complete");
        let r = ask(json!({ "id": 2, "method": "tools/list", "params": meta("2030-01-01") }));
        assert_eq!(r["error"]["code"], -32022);
        assert_eq!(r["error"]["data"]["supported"], json!([VERSION]));
    }

    #[test]
    fn tools_are_described_and_called() {
        let r = ask(json!({ "id": "a", "method": "tools/list" }));
        let save = &r["result"]["tools"][2];
        assert_eq!(save["name"], SAVE);
        let props = &save["inputSchema"]["properties"];
        assert!(props["image_id"].is_object() && props["piece"]["properties"]["left"].is_object());
        assert!(!save.to_string().contains("$ref"));
        let r = ask(
            json!({ "id": "b", "method": "tools/call", "params": { "name": LOOK, "arguments": { "image_id": "7" } } }),
        );
        assert_eq!(
            r["result"]["content"][0]["text"],
            r#"get_image {"image_id":"7"}"#
        );
        let r =
            ask(json!({ "id": "c", "method": "tools/call", "params": { "name": "delete_all" } }));
        assert_eq!(r["error"]["code"], -32602);
    }

    #[test]
    fn nonsense_gets_an_error_and_not_silence() {
        assert_eq!(
            answer("{oops", |_| unreachable!()).unwrap()["error"]["code"],
            -32700
        );
        assert_eq!(
            ask(json!({ "id": 1, "method": "resources/list" }))["error"]["code"],
            -32601
        );
    }
}
