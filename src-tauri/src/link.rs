//! The link to the user's Claude app (D-172): the side in the running app. While the switch in
//! Settings is on, it listens on this PC only, on a port of its own. The process the Claude app
//! starts (`mcp.rs`) finds the port and a token in a file that only this user can read, and hands
//! over the tool calls. Three things can be asked: which images have no work, one photo, and to
//! keep an answer. Nothing can be deleted, moved or read beyond that.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use archilog_core::model::Domain;
use archilog_store::Store;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

use crate::ask::{self, Answer};
use crate::identify::{self, Identifier};
use crate::paths;

/// Not a tool: only that a Claude app is there.
pub const HELLO: &str = "hello";
pub const LIST: &str = "list_unidentified";
pub const LOOK: &str = "get_image";
pub const SAVE: &str = "save_identification";

/// No message is near this: a photo is some 400 kB.
pub const MOST_BYTES: u64 = 8 * 1024 * 1024;

/// Where the running app listens, and the proof that a caller may read this user's files.
#[derive(Serialize, Deserialize)]
pub struct Address {
    pub port: u16,
    pub token: String,
}

impl Address {
    pub fn file(data: &Path) -> PathBuf {
        data.join("link.json")
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Call {
    pub tool: String,
    pub arguments: Value,
}

#[derive(Deserialize)]
struct Request {
    token: String,
    call: Call,
}

/// What a tool gives back, in the protocol's own shape.
#[derive(Debug, Serialize, Deserialize)]
pub struct Reply {
    pub content: Vec<Value>,
    pub is_error: bool,
}

impl Reply {
    pub fn text(text: impl Into<String>) -> Self {
        Self {
            content: vec![json!({ "type": "text", "text": text.into() })],
            is_error: false,
        }
    }

    pub fn error(text: impl Into<String>) -> Self {
        Self {
            is_error: true,
            ..Self::text(text)
        }
    }
}

pub struct AppLink {
    store: Store,
    identifier: Arc<Identifier>,
    file: PathBuf,
    listening: tokio::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    on: AtomicBool,
    /// A Claude app has called at least once, now or before.
    seen: AtomicBool,
}

impl AppLink {
    pub fn new(store: Store, identifier: Arc<Identifier>, data: &Path) -> Self {
        Self {
            store,
            identifier,
            file: Address::file(data),
            listening: Default::default(),
            on: AtomicBool::new(false),
            seen: AtomicBool::new(false),
        }
    }

    pub fn is_on(&self) -> bool {
        self.on.load(Ordering::Relaxed)
    }

    pub fn is_seen(&self) -> bool {
        self.seen.load(Ordering::Relaxed)
    }

    /// Start as the user left it.
    pub async fn resume(self: &Arc<Self>, on: bool) {
        self.seen.store(
            crate::settings::app_seen(&self.store).await,
            Ordering::Relaxed,
        );
        if let Err(e) = self.set(on).await {
            tracing::warn!("the Claude app link can't start: {e}");
        }
    }

    /// Follow the switch in Settings.
    pub async fn set(self: &Arc<Self>, on: bool) -> std::io::Result<()> {
        let mut listening = self.listening.lock().await;
        if on == listening.is_some() {
            return Ok(());
        }
        if let Some(task) = listening.take() {
            task.abort();
            self.on.store(false, Ordering::Relaxed);
            return paths::remove_own(&self.file);
        }
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let address = Address {
            port: listener.local_addr()?.port(),
            token: format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            ),
        };
        paths::write_private(&self.file, &serde_json::to_vec(&address)?)?;
        let me = self.clone();
        let task = tauri::async_runtime::spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    continue;
                };
                let (me, token) = (me.clone(), address.token.clone());
                tauri::async_runtime::spawn(async move {
                    // A caller that says nothing must not hold a connection open for good.
                    let _ = tokio::time::timeout(Duration::from_secs(90), me.hear(stream, &token))
                        .await;
                });
            }
        });
        *listening = Some(task);
        self.on.store(true, Ordering::Relaxed);
        tracing::info!("the Claude app link is on");
        Ok(())
    }

    async fn hear(&self, mut stream: TcpStream, token: &str) -> std::io::Result<()> {
        let (from, mut to) = stream.split();
        let mut line = String::new();
        BufReader::new(from.take(MOST_BYTES))
            .read_line(&mut line)
            .await?;
        let Ok(request) = serde_json::from_str::<Request>(&line) else {
            return Ok(());
        };
        if request.token != token {
            tracing::warn!("a call to the Claude app link had the wrong token");
            return Ok(());
        }
        if !self.seen.swap(true, Ordering::Relaxed) {
            crate::settings::save_app_seen(&self.store).await;
            self.identifier.changed(&[]);
        }
        let reply = self.run(request.call).await;
        let mut bytes = serde_json::to_vec(&reply)?;
        bytes.push(b'\n');
        to.write_all(&bytes).await
    }

    async fn run(&self, call: Call) -> Reply {
        let done = match call.tool.as_str() {
            HELLO => Ok(Reply::text("")),
            LIST => self.list(&call.arguments).await,
            LOOK => self.look(&call.arguments).await,
            SAVE => self.save(call.arguments).await,
            _ => Ok(Reply::error("Unknown tool")),
        };
        done.unwrap_or_else(|e| Reply::error(e.to_string()))
    }

    async fn list(&self, args: &Value) -> crate::error::AppResult<Reply> {
        let domain = args
            .get("domain")
            .and_then(Value::as_str)
            .and_then(Domain::parse);
        let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(20);
        let limit = limit.clamp(1, 50) as u32;
        let (ids, total) = self.store.unidentified(domain, limit).await?;
        if total == 0 {
            return Ok(Reply::text("Every image is filed or has been looked at."));
        }
        let mut images = Vec::new();
        for id in ids {
            let item = self.store.viewer_item(&id).await?;
            images.push(json!({ "image_id": id, "file_name": item.file_name, "filed_under": item.domain, "taken": item.taken_at }));
        }
        let tags = ask::tag_list(&self.store.tags(None).await?);
        let list = json!({ "total": total, "images": images });
        Ok(Reply::text(format!("{list}\n\n{tags}")))
    }

    /// The id a call names, when there is such an image.
    async fn image(&self, args: &Value) -> Option<archilog_store::read::ViewerItem> {
        let id = args.get("image_id").and_then(Value::as_str)?;
        self.store.viewer_item(id).await.ok()
    }

    async fn look(&self, args: &Value) -> crate::error::AppResult<Reply> {
        let Some(item) = self.image(args).await else {
            return Ok(Reply::error("There is no image with this id."));
        };
        let Some(photo) = identify::picture(&self.store, &item.id, ask::TOKENS_ANY).await else {
            return Ok(Reply::error(
                "The file of this image can't be read right now. Go on with the next one.",
            ));
        };
        let data = base64::engine::general_purpose::STANDARD.encode(&photo.bytes);
        let facts = ask::facts(&item, photo.width, photo.height);
        let mut reply = Reply::text(facts);
        reply.content.insert(
            0,
            json!({ "type": "image", "data": data, "mimeType": photo.mime }),
        );
        Ok(reply)
    }

    async fn save(&self, mut args: Value) -> crate::error::AppResult<Reply> {
        drop_nulls(&mut args);
        let Some(item) = self.image(&args).await else {
            return Ok(Reply::error("There is no image with this id."));
        };
        let answer: Answer = match serde_json::from_value(args) {
            Ok(a) => a,
            Err(e) => {
                return Ok(Reply::error(format!(
                    "The answer does not fit the form: {e}"
                )));
            }
        };
        let (w, h) = (item.width.max(1), item.height.max(1));
        // The size it was shown at, which the box is measured in.
        let scale = f64::from(ask::long_edge(w, h, ask::TOKENS_ANY)) / f64::from(w.max(h));
        let shown = |n: u32| (f64::from(n) * scale).round().max(1.0) as u32;
        let found = answer.read(shown(w), shown(h));
        let status = self.identifier.settle(&item.id, "app", found, None).await?;
        Ok(Reply::text(match status {
            "applied" => "Filed.",
            "review" => "Kept as a suggestion. The person looks at it in Archilog.",
            _ => "Noted that it was not recognized.",
        }))
    }
}

/// "Not known" often comes as null in a tool call, and `Answer` only forgives a missing field.
fn drop_nulls(v: &mut Value) {
    match v {
        Value::Object(fields) => {
            fields.retain(|_, v| !v.is_null());
            fields.values_mut().for_each(drop_nulls);
        }
        Value::Array(items) => {
            items.retain(|v| !v.is_null());
            items.iter_mut().for_each(drop_nulls);
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::identify::tests::desk;

    /// A tool call as `mcp.rs` makes it. None when nothing answers.
    async fn call(address: &Address, tool: &str, arguments: Value) -> Option<Reply> {
        let address = Address {
            port: address.port,
            token: address.token.clone(),
        };
        let call = Call {
            tool: tool.into(),
            arguments,
        };
        tokio::task::spawn_blocking(move || crate::mcp::exchange(&address, &call).ok())
            .await
            .unwrap()
    }

    fn address(data: &Path) -> Option<Address> {
        let bytes = archilog_index::source::read_all(&Address::file(data), false).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    #[tokio::test]
    async fn a_claude_app_finds_looks_and_files() {
        let d = desk(2).await;
        let data = d.dir.path().join("data");
        let link = Arc::new(AppLink::new(d.store.clone(), d.me.clone(), &data));
        link.resume(false).await;
        assert!(address(&data).is_none(), "off until the user turns it on");
        link.set(true).await.unwrap();
        let at = address(&data).unwrap();

        let list = call(&at, LIST, json!({ "domain": "art" })).await.unwrap();
        let text = list.content[0]["text"].as_str().unwrap().to_owned();
        assert!(text.contains("\"total\":2") && text.contains(&d.images[0]));
        assert!(link.is_seen());

        let photo = call(&at, LOOK, json!({ "image_id": d.images[0] }))
            .await
            .unwrap();
        assert_eq!(photo.content[0]["type"], "image");
        assert!(photo.content[0]["data"].as_str().unwrap().len() > 100);

        let answer = json!({
            "image_id": d.images[0], "what": "art", "title": "The Red Room",
            "creators": [{ "name": "Ada Painter", "role": "artist" }],
            "piece": { "left": 210, "top": 110, "right": 390, "bottom": 290 },
            "confidence": "sure", "reason": "Its label."
        });
        let kept = call(&at, SAVE, answer).await.unwrap();
        assert_eq!(kept.content[0]["text"], "Filed.");
        let item = d.store.viewer_item(&d.images[0]).await.unwrap();
        assert_eq!(item.buildings[0].name, "The Red Room");
        assert_eq!(d.store.unidentified(None, 5).await.unwrap().1, 1);

        let none = json!({
            "image_id": d.images[1], "title": null, "creators": [null],
            "piece": { "left": null }, "confidence": "unsure"
        });
        let kept = call(&at, SAVE, none).await.unwrap();
        assert!(!kept.is_error);
        assert_eq!(d.store.unidentified(None, 5).await.unwrap().1, 0);
    }

    #[tokio::test]
    async fn only_with_the_token_and_only_while_on() {
        let d = desk(1).await;
        let data = d.dir.path().join("data");
        let link = Arc::new(AppLink::new(d.store.clone(), d.me.clone(), &data));
        link.set(true).await.unwrap();
        let at = address(&data).unwrap();
        let guess = Address {
            port: at.port,
            token: "x".into(),
        };
        assert!(call(&guess, LIST, json!({})).await.is_none());
        assert!(!link.is_seen());
        let wrong = call(&at, LOOK, json!({ "image_id": "nope" }))
            .await
            .unwrap();
        assert!(wrong.is_error);
        let bad = json!({ "image_id": d.images[0], "confidence": "very" });
        assert!(call(&at, SAVE, bad).await.unwrap().is_error);

        link.set(false).await.unwrap();
        assert!(address(&data).is_none());
        assert!(call(&at, LIST, json!({})).await.is_none());
    }
}
