//! Identifying images with the user's own Claude (D-171): the queue, what happens with an answer,
//! and the commands behind the Claude page in Settings and the suggestions.
//!
//! The answers come from two places and are handled the same way: from the API, asked by the
//! workers here with the user's key, and from their Claude app through `link.rs`.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use plinth_core::command::{ChangeSet, Command, EntityKind};
use plinth_core::identify::{Confidence, Identification};
use plinth_core::model::Domain;
use plinth_index::jobs::JobControl;
use plinth_store::Store;
use plinth_store::identify::{IdentificationInfo, IdentifyCounts};
use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, State};
use tokio::sync::watch;

use crate::ask;
use crate::claude::{self, ClaudeProblem, Trouble};
use crate::commands::{self, CommandResult};
use crate::error::{AppError, AppResult};
use crate::events::JobProgress;
use crate::keychain;
use crate::link::AppLink;
use crate::premium::{Feature, Premium};
use crate::settings::AppSettings;
use crate::state::AppState;

/// Photos asked about at the same time. New accounts may send 50 requests a minute, and an answer
/// takes some 10 seconds, so three stay well under that.
const WORKERS: usize = 3;
/// More new images than this at once are not sent before the user agrees to the cost: a memory
/// card with a day of photos goes through, a folder with years of them asks.
const ASK_ABOVE: usize = 100;
/// The first wait after Claude could not be reached. It doubles up to the longest.
const RETRY_AFTER: Duration = Duration::from_secs(60);
const RETRY_AT_MOST: Duration = Duration::from_secs(15 * 60);
pub const JOB_ID: &str = "identify";

/// What the queue tells the app. A callback, so the queue runs without a window in tests.
pub enum Notice {
    Changed(ChangeSet),
    Job(JobProgress),
}

type Notify = Box<dyn Fn(Notice) + Send + Sync>;

struct Linked {
    client: anthropic::Client,
    /// The last characters of the key, to tell which one it is.
    ends: String,
}

struct Rules {
    model: String,
    new_art: bool,
    new_architecture: bool,
    file_sure: bool,
}

#[derive(Default)]
struct Batch {
    done: u32,
    errors: u32,
    control: JobControl,
}

pub struct Identifier {
    store: Store,
    notify: Notify,
    linked: Mutex<Option<Arc<Linked>>>,
    rules: Mutex<Rules>,
    problem: Mutex<Option<ClaudeProblem>>,
    retry: Mutex<Duration>,
    /// New images that wait for the user to agree to the cost.
    offered: Mutex<Vec<String>>,
    batch: Mutex<Batch>,
    /// Bumped when there may be work. A watch and not a Notify: a bump that comes while a worker
    /// is on its way to sleep still wakes it.
    wake: watch::Sender<u64>,
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeState {
    /// The end of the linked key, or None when no key is linked.
    pub key_ends: Option<String>,
    pub problem: Option<ClaudeProblem>,
    pub counts: IdentifyCounts,
    /// New images that wait for a yes, because there are many.
    pub offered: u32,
    /// The user's Claude app may reach the library, and has done so.
    pub app_link: bool,
    pub app_seen: bool,
}

fn rules(s: &AppSettings) -> Rules {
    Rules {
        // A model that was retired since it was picked would fail every image.
        model: if claude::MODELS.contains(&s.claude_model.as_str()) {
            s.claude_model.clone()
        } else {
            crate::settings::DEFAULT_MODEL.into()
        },
        new_art: s.identify_new_art,
        new_architecture: s.identify_new_architecture,
        file_sure: s.file_sure_answers,
    }
}

fn ends(key: &str) -> String {
    let n = key.chars().count();
    key.chars().skip(n.saturating_sub(4)).collect()
}

fn about(asset_ids: &[String]) -> ChangeSet {
    let mut cs = ChangeSet::default();
    for id in asset_ids {
        cs.add(EntityKind::Identification, id.clone());
    }
    cs
}

/// A photo as it is shown to Claude, with its size in pixels. None when it can't be read now.
pub async fn picture(
    store: &Store,
    asset_id: &str,
    max_tokens: u32,
) -> Option<plinth_media::Encoded> {
    let file = store.primary_file(asset_id).await.ok()??;
    if file.status != "ok" {
        return None;
    }
    tokio::task::spawn_blocking(move || {
        let bytes = plinth_index::source::read_all(Path::new(&file.path), false).ok()?;
        let (w, h) = plinth_media::probe(&bytes, &file.ext)
            .map(|i| (i.width, i.height))
            .ok()?;
        plinth_media::render_resized(&bytes, &file.ext, ask::long_edge(w, h, max_tokens), 85).ok()
    })
    .await
    .ok()?
}

impl Identifier {
    pub fn start(store: Store, settings: &AppSettings, notify: Notify) -> Arc<Self> {
        let me = Self::new(store, settings, notify);
        if let Some(key) = keychain::claude_key() {
            match claude::client(&key) {
                Ok(client) => me.link(client, &key),
                Err(e) => tracing::warn!("the linked Claude key can't be used: {e}"),
            }
        }
        let s = me.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = s.store.requeue_running().await {
                tracing::warn!("could not take up the Claude queue: {e}");
            }
            s.work_on();
            for _ in 0..WORKERS {
                tauri::async_runtime::spawn(s.clone().work());
            }
        });
        me
    }

    fn new(store: Store, settings: &AppSettings, notify: Notify) -> Arc<Self> {
        Arc::new(Self {
            store,
            notify,
            linked: Mutex::default(),
            rules: Mutex::new(rules(settings)),
            problem: Mutex::default(),
            retry: Mutex::new(RETRY_AFTER),
            offered: Mutex::default(),
            batch: Mutex::default(),
            wake: watch::Sender::new(0),
        })
    }

    pub fn settings_changed(&self, settings: &AppSettings) {
        let before = std::mem::replace(&mut *self.rules.lock(), rules(settings)).model;
        if before != self.rules.lock().model {
            self.work_on();
        }
    }

    fn link(&self, client: anthropic::Client, key: &str) {
        *self.linked.lock() = Some(Arc::new(Linked {
            client,
            ends: ends(key),
        }));
    }

    /// There may be something to do, and nothing known stands in the way.
    fn work_on(&self) {
        *self.problem.lock() = None;
        self.wake.send_modify(|n| *n += 1);
    }

    async fn state(&self, link: Option<&AppLink>) -> AppResult<ClaudeState> {
        let counts = self.store.identify_counts().await?;
        Ok(ClaudeState {
            key_ends: self.linked.lock().as_ref().map(|l| l.ends.clone()),
            problem: *self.problem.lock(),
            counts,
            offered: self.offered.lock().len() as u32,
            app_link: link.is_some_and(AppLink::is_on),
            app_seen: link.is_some_and(AppLink::is_seen),
        })
    }

    // ---- into the queue ---------------------------------------------------------------------

    /// New images arrived from a folder or a card. Those the settings name go in the queue, unless
    /// there are so many that the cost is the user's to decide.
    pub async fn arrived(&self, asset_ids: &[String]) {
        if self.linked.lock().is_none() || asset_ids.is_empty() {
            return;
        }
        let (art, architecture) = {
            let r = self.rules.lock();
            (r.new_art, r.new_architecture)
        };
        let mut wanted = Vec::new();
        for id in self.store.without_work(asset_ids).await.unwrap_or_default() {
            let domain = self.store.asset_domain(&id).await.ok().flatten();
            if match domain {
                Some(Domain::Art) => art,
                Some(Domain::Architecture) => architecture,
                None => false,
            } {
                wanted.push(id);
            }
        }
        if wanted.len() > ASK_ABOVE {
            {
                let mut offered = self.offered.lock();
                offered.extend(wanted);
                offered.sort();
                offered.dedup();
            }
            self.changed(&[]);
        } else if let Err(e) = self.queue(&wanted).await {
            tracing::warn!("could not queue new images for Claude: {e}");
        }
    }

    pub async fn queue(&self, asset_ids: &[String]) -> AppResult<u32> {
        if asset_ids.is_empty() {
            return Ok(0);
        }
        let n = self.store.queue_identify(asset_ids).await?;
        self.changed(asset_ids);
        self.report("running").await;
        self.work_on();
        Ok(n)
    }

    /// Stop asking. What is with Claude right now still comes back, since it is paid for.
    async fn stop(&self) -> AppResult<()> {
        self.batch.lock().control.cancel();
        self.store.clear_waiting().await?;
        self.report("cancelled").await;
        self.changed(&[]);
        Ok(())
    }

    // ---- out of it --------------------------------------------------------------------------

    async fn work(self: Arc<Self>) {
        let mut wake = self.wake.subscribe();
        loop {
            while let Some((id, linked)) = self.next().await {
                self.look_at(&id, &linked).await;
            }
            if wake.changed().await.is_err() {
                return;
            }
        }
    }

    async fn next(&self) -> Option<(String, Arc<Linked>)> {
        let control = self.batch.lock().control.clone();
        control.checkpoint().await;
        let linked = self.linked.lock().clone()?;
        if self.problem.lock().is_some() {
            return None;
        }
        let id = self.store.take_waiting("api").await.ok().flatten()?;
        Some((id, linked))
    }

    async fn look_at(self: &Arc<Self>, id: &str, linked: &Linked) {
        let model = self.rules.lock().model.clone();
        let asked = match self.question(id).await {
            Some((q, size)) => claude::identify(&linked.client, &model, &q)
                .await
                .map(|(answer, model)| (answer.read(size.0, size.1), model))
                .map_err(Some),
            None => Err(None),
        };
        let failed = match asked {
            Ok((found, model)) => {
                *self.retry.lock() = RETRY_AFTER;
                self.settle(id, "api", found, Some(&model))
                    .await
                    .inspect_err(|e| tracing::warn!("could not keep an answer of Claude's: {e}"))
                    .is_err()
                    .then_some("failed")
            }
            Err(Some(Trouble::Claude(p))) => {
                let one = std::slice::from_ref(&id.to_owned()).to_vec();
                let _ = self.store.set_identify_status(&one, "waiting").await;
                self.pause(p).await;
                return;
            }
            Err(Some(Trouble::Image(n))) => Some(n.code()),
            Err(None) => Some("unreadable"),
        };
        if let Some(code) = failed {
            let _ = self
                .store
                .finish_identify(id, "failed", "api", None, Some(code), Some(&model))
                .await;
            self.changed(&[id.to_owned()]);
        }
        {
            let mut b = self.batch.lock();
            b.done += 1;
            b.errors += u32::from(failed.is_some());
        }
        self.report("running").await;
    }

    async fn question(&self, id: &str) -> Option<(claude::Question, (u32, u32))> {
        let item = self.store.viewer_item(id).await.ok()?;
        let photo = picture(&self.store, id, ask::TOKENS_API).await?;
        let tags = ask::tag_list(&self.store.tags(None).await.ok()?);
        let size = (photo.width, photo.height);
        let q = claude::Question {
            facts: ask::facts(&item, size.0, size.1),
            mime: photo.mime,
            photo: photo.bytes,
            tags,
        };
        Some((q, size))
    }

    /// Asking about anything would fail now. A key or a balance waits for the user; a busy or
    /// unreachable Claude is tried again by itself.
    async fn pause(self: &Arc<Self>, p: ClaudeProblem) {
        if self.problem.lock().replace(p).is_some() {
            return; // another worker met it first and has set the clock
        }
        self.report("paused").await;
        self.changed(&[]);
        if matches!(p, ClaudeProblem::Busy | ClaudeProblem::Offline) {
            let wait = {
                let mut r = self.retry.lock();
                let now = *r;
                *r = (now * 2).min(RETRY_AT_MOST);
                now
            };
            let s = self.clone();
            tokio::spawn(async move {
                tokio::time::sleep(wait).await;
                if *s.problem.lock() == Some(p) {
                    s.work_on();
                    s.changed(&[]);
                }
            });
        }
    }

    /// Keep an answer: file it when it is sure and the image is free, else hold it as a
    /// suggestion. The frame around the piece is used either way. Returns where it went:
    /// `applied`, `review` or `unknown`.
    pub async fn settle(
        &self,
        asset_id: &str,
        source: &str,
        found: Identification,
        model: Option<&str>,
    ) -> AppResult<&'static str> {
        let id = [asset_id.to_owned()];
        self.store.begin_identify(asset_id, source).await?;
        let free = !self.store.without_work(&id).await?.is_empty();
        let sure = found.confidence == Confidence::Sure && self.rules.lock().file_sure;
        let status = match &found.work {
            None => "unknown",
            Some(_) if sure && free => "applied",
            Some(_) => "review",
        };
        let use_now = if status == "applied" {
            found.clone()
        } else {
            Identification {
                piece: found.piece,
                ..Default::default()
            }
        };
        // Not an edit of the user's, so not on their undo stack: Ctrl+Z must take back what they
        // did last, not what arrived in the meantime. "Not this work" takes it back.
        let out = self
            .store
            .execute(&Command::ApplyIdentification {
                asset_id: asset_id.into(),
                found: use_now,
            })
            .await?;
        self.store
            .finish_identify(asset_id, status, source, Some(&found), None, model)
            .await?;
        let mut cs = out.changes;
        cs.merge(about(&id));
        (self.notify)(Notice::Changed(cs));
        Ok(status)
    }

    // ---- telling the app --------------------------------------------------------------------

    /// With no images named: only the state of the link changed.
    pub fn changed(&self, asset_ids: &[String]) {
        (self.notify)(Notice::Changed(if asset_ids.is_empty() {
            about(&[JOB_ID.to_owned()])
        } else {
            about(asset_ids)
        }));
    }

    async fn report(&self, status: &str) {
        // Without a key nothing here works on the queue: it waits for the Claude app to ask.
        if self.linked.lock().is_none() {
            return;
        }
        let waiting = self
            .store
            .identify_counts()
            .await
            .map(|c| c.waiting)
            .unwrap_or_default();
        let finished = waiting == 0;
        let (done, errors) = {
            let mut b = self.batch.lock();
            let now = (b.done, b.errors);
            if finished || status == "cancelled" {
                *b = Batch::default();
            }
            now
        };
        if done + waiting == 0 && status != "cancelled" {
            return;
        }
        (self.notify)(Notice::Job(JobProgress {
            id: JOB_ID.into(),
            kind: JOB_ID.into(),
            status: if finished && status == "running" {
                "done".into()
            } else {
                status.into()
            },
            label: "Identifying with Claude".into(),
            root_id: None,
            total: done + waiting,
            done,
            errors,
            cloud_only: 0,
            unsupported: 0,
            left_out: 0,
            files_per_second: 0.0,
            message: None,
        }));
    }

    /// Pause, resume or cancel, from the jobs panel.
    pub async fn control(&self, action: &str) -> bool {
        match action {
            "pause" => {
                self.batch.lock().control.pause();
                self.report("paused").await;
            }
            "resume" => {
                self.batch.lock().control.resume();
                self.report("running").await;
                self.work_on();
            }
            "cancel" => return self.stop().await.is_ok(),
            _ => return false,
        }
        true
    }
}

// ---- commands ---------------------------------------------------------------------------------

fn identifier(state: &AppState) -> AppResult<Arc<Identifier>> {
    crate::files::svc(state)?
        .identifier()
        .ok_or_else(|| AppError::Internal {
            message: "the Claude queue is not running".into(),
        })
}

/// Whether a Claude is linked, and what it is doing.
#[tauri::command]
#[specta::specta]
pub async fn claude_state(state: State<'_, AppState>) -> AppResult<ClaudeState> {
    let link = crate::files::svc(&state)?.app_link();
    identifier(&state)?.state(link.as_deref()).await
}

/// Link the user's own Claude with their API key. The key is checked first, which is free.
#[tauri::command]
#[specta::specta]
pub async fn link_claude(
    state: State<'_, AppState>,
    premium: State<'_, Premium>,
    key: String,
) -> AppResult<Option<ClaudeProblem>> {
    premium.require(Feature::Identify)?;
    let me = identifier(&state)?;
    let key = key.trim();
    let Ok(client) = claude::client(key) else {
        return Ok(Some(ClaudeProblem::Key));
    };
    let model = me.rules.lock().model.clone();
    if let Err(p) = claude::check(&client, &model).await {
        return Ok(Some(p));
    }
    keychain::save_claude_key(key)?;
    me.link(client, key);
    me.work_on();
    me.changed(&[]);
    tracing::info!("a Claude key was linked");
    Ok(None)
}

/// The page of the Claude Console where the user makes a key, in their browser.
#[tauri::command]
#[specta::specta]
pub async fn open_console(app: AppHandle) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(claude::KEYS_PAGE, None::<&str>)
        .map_err(|e| AppError::Io {
            message: e.to_string(),
        })
}

/// Forget the key. Answers that are here stay.
#[tauri::command]
#[specta::specta]
pub async fn unlink_claude(state: State<'_, AppState>) -> AppResult<()> {
    let me = identifier(&state)?;
    keychain::delete_claude_key()?;
    me.offered.lock().clear();
    // First, since the end of the job is only told while a key is linked.
    me.stop().await?;
    *me.linked.lock() = None;
    *me.problem.lock() = None;
    me.changed(&[]);
    Ok(())
}

/// Ask Claude about these images, whatever they are set to now. Returns how many are queued.
#[tauri::command]
#[specta::specta]
pub async fn identify(
    state: State<'_, AppState>,
    premium: State<'_, Premium>,
    asset_ids: Vec<String>,
) -> AppResult<u32> {
    premium.require(Feature::Identify)?;
    identifier(&state)?.queue(&asset_ids).await
}

/// Yes or no to asking about a large number of new images.
#[tauri::command]
#[specta::specta]
pub async fn answer_identify_offer(
    state: State<'_, AppState>,
    premium: State<'_, Premium>,
    accept: bool,
) -> AppResult<()> {
    if accept {
        premium.require(Feature::Identify)?;
    }
    let me = identifier(&state)?;
    let ids = std::mem::take(&mut *me.offered.lock());
    if accept {
        // Some may have been sorted by hand since they were offered.
        let free = me.store.without_work(&ids).await?;
        me.queue(&free).await?;
    }
    me.changed(&[]);
    Ok(())
}

/// Try again after a problem was solved: credit was added, or the network is back.
#[tauri::command]
#[specta::specta]
pub async fn retry_identify(
    state: State<'_, AppState>,
    premium: State<'_, Premium>,
) -> AppResult<()> {
    premium.require(Feature::Identify)?;
    let me = identifier(&state)?;
    me.report("running").await;
    me.work_on();
    me.changed(&[]);
    Ok(())
}

/// Images with an answer in one of these states, the newest first.
#[tauri::command]
#[specta::specta]
pub async fn identifications(
    state: State<'_, AppState>,
    statuses: Vec<String>,
) -> AppResult<Vec<IdentificationInfo>> {
    let statuses: Vec<&str> = statuses.iter().map(String::as_str).collect();
    Ok(state.store.identifications(&statuses).await?)
}

/// Use a suggestion. An edit of the user's: it can be undone.
#[tauri::command]
#[specta::specta]
pub async fn use_identification(
    app: AppHandle,
    state: State<'_, AppState>,
    asset_id: String,
) -> AppResult<CommandResult> {
    let me = identifier(&state)?;
    let found = state
        .store
        .identification(&asset_id)
        .await?
        .and_then(|i| i.found)
        .filter(|f| f.work.is_some())
        .ok_or_else(|| AppError::NotFound {
            entity: "suggestion".into(),
            id: asset_id.clone(),
        })?;
    let ids = [asset_id.clone()];
    state.store.set_identify_status(&ids, "applied").await?;
    let out = commands::run(
        &app,
        &state,
        Command::ApplyIdentification {
            asset_id,
            // The frame was used when the answer came; since then it may have been set by hand.
            found: Identification {
                piece: None,
                ..found
            },
        },
    )
    .await?;
    me.changed(&ids);
    Ok(out)
}

/// The answer is wrong. A suggestion is set aside; a work that was already set is taken back,
/// with what was only added for it.
#[tauri::command]
#[specta::specta]
pub async fn reject_identification(
    app: AppHandle,
    state: State<'_, AppState>,
    asset_id: String,
) -> AppResult<Option<CommandResult>> {
    let me = identifier(&state)?;
    let applied = state
        .store
        .identification(&asset_id)
        .await?
        .is_some_and(|i| i.status == "applied");
    let ids = [asset_id.clone()];
    let out = if applied {
        let undo = Command::RejectIdentification { asset_id };
        Some(commands::run(&app, &state, undo).await?)
    } else {
        None
    };
    state.store.set_identify_status(&ids, "dismissed").await?;
    me.changed(&ids);
    Ok(out)
}

#[cfg(test)]
pub(crate) mod tests {
    use anthropic::transport::mock::MockHttpClient;
    use plinth_index::{Indexer, Scope};
    use serde_json::json;

    use super::*;

    pub(crate) struct Desk {
        pub me: Arc<Identifier>,
        api: MockHttpClient,
        pub images: Vec<String>,
        pub store: Store,
        pub dir: tempfile::TempDir,
    }

    /// A library with `n` photos of a painting on a wall, and a linked Claude that is a mock.
    pub(crate) async fn desk(n: u8) -> Desk {
        let dir = tempfile::tempdir().unwrap();
        let photos = dir.path().join("Museum");
        std::fs::create_dir_all(&photos).unwrap();
        for i in 0..n {
            let img = image::RgbImage::from_fn(600, 400, |x, y| {
                let on = (200..400).contains(&x) && (100..300).contains(&y);
                image::Rgb(if on {
                    [i * 9, 60, 140]
                } else {
                    [225, 224, 220]
                })
            });
            img.save(photos.join(format!("p{i}.png"))).unwrap();
        }
        let store = Store::open(&dir.path().join("library.db")).await.unwrap();
        let root = plinth_index::roots::add_root(&store, &photos, &[])
            .await
            .unwrap();
        store.set_root_domain(&root, Domain::Art).await.unwrap();
        let indexer = Indexer::new(
            store.clone(),
            Arc::new(plinth_media::cache::DiskCache::new(
                dir.path().join("cache"),
            )),
            Arc::new(plinth_index::build_pool()),
        );
        let root = store.root(&root).await.unwrap();
        let report = indexer
            .reconcile(&root, Scope::All, &JobControl::default(), |_, _| {})
            .await
            .unwrap();
        let api = MockHttpClient::new();
        let me = Identifier::new(store.clone(), &AppSettings::default(), Box::new(|_| {}));
        me.link(api.client(), "sk-ant-test-wxyz");
        Desk {
            me,
            api,
            images: report.added,
            store,
            dir,
        }
    }

    impl Desk {
        fn answers(&self, title: &str, confidence: &str) {
            let answer = json!({
                "what": "art", "title": title,
                "creators": [{ "name": "Ada Painter", "role": "artist" }], "kind": "painting",
                "year_start": 0, "year_end": 1901, "medium": "Oil on canvas", "dimensions": "",
                "held_at": "", "city": "", "region": "", "country": "", "tags": ["Oil"],
                "confidence": confidence, "reason": "Its composition.",
                "piece": { "left": 210, "top": 110, "right": 390, "bottom": 290 }
            });
            let reply = json!({
                "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-6",
                "content": [{ "type": "text", "text": answer.to_string() }],
                "stop_reason": "end_turn", "stop_sequence": null,
                "usage": { "input_tokens": 1, "output_tokens": 1 }
            });
            self.api.push_json(200, reply.to_string());
        }
        async fn empty_the_queue(&self) {
            while let Some((id, linked)) = self.me.next().await {
                self.me.look_at(&id, &linked).await;
            }
        }
        async fn status(&self, i: usize) -> String {
            let info = self.store.identification(&self.images[i]).await.unwrap();
            info.map(|i| i.status).unwrap_or_default()
        }
    }

    #[tokio::test]
    async fn new_images_are_asked_about_and_only_sure_answers_are_filed() {
        let d = desk(3).await;
        d.me.arrived(&d.images).await;
        d.answers("The Red Room", "sure");
        d.answers("The Blue Room", "likely");
        d.answers("", "sure");
        d.empty_the_queue().await;

        let mut got = vec![];
        for (i, id) in d.images.iter().enumerate() {
            let item = d.store.viewer_item(id).await.unwrap();
            let work = item.buildings.first().map(|w| w.name.clone());
            got.push((d.status(i).await, work));
            // Claude's frame replaces the guess on every one of them, filed or not.
            let crop = item.crop.unwrap();
            assert!((crop.x - 0.35).abs() < 0.01, "{crop:?}");
        }
        got.sort();
        assert_eq!(
            got,
            [
                ("applied".into(), Some("The Red Room".into())),
                ("review".into(), None),
                ("unknown".into(), None)
            ]
        );
        // Nothing arrives twice, and what has a work is not asked about.
        d.me.arrived(&d.images[..0]).await;
        assert!(d.store.take_waiting("api").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn many_new_images_wait_for_a_yes() {
        let d = desk(1).await;
        // The same image many times stands in for many; the count is what is asked about.
        let many = vec![d.images[0].clone(); ASK_ABOVE + 1];
        d.me.arrived(&many).await;
        assert_eq!(d.store.identify_counts().await.unwrap().waiting, 0);
        assert_eq!(d.me.state(None).await.unwrap().offered, 1);
    }

    #[tokio::test]
    async fn a_problem_with_the_account_stops_the_queue_and_loses_nothing() {
        let d = desk(2).await;
        d.me.queue(&d.images).await.unwrap();
        let no = json!({ "type": "error", "error": { "type": "authentication_error", "message": "invalid x-api-key" } });
        d.api.push_json(401, no.to_string());
        d.empty_the_queue().await;
        let s = d.me.state(None).await.unwrap();
        assert_eq!((s.problem, s.counts.waiting), (Some(ClaudeProblem::Key), 2));
        assert_eq!(s.key_ends.as_deref(), Some("wxyz"));
        assert_eq!(d.api.requests().len(), 1);

        d.answers("The Red Room", "likely");
        d.answers("The Red Room", "likely");
        d.me.work_on();
        d.empty_the_queue().await;
        assert_eq!(d.store.identify_counts().await.unwrap().review, 2);
    }

    #[tokio::test]
    async fn an_image_with_a_work_only_gets_a_suggestion() {
        let d = desk(1).await;
        d.me.queue(&d.images).await.unwrap();
        d.answers("The Red Room", "sure");
        d.empty_the_queue().await;
        assert_eq!(d.status(0).await, "applied");
        d.me.queue(&d.images).await.unwrap();
        d.answers("The Green Room", "sure");
        d.empty_the_queue().await;
        assert_eq!(d.status(0).await, "review");
        let item = d.store.viewer_item(&d.images[0]).await.unwrap();
        assert_eq!(item.buildings[0].name, "The Red Room");
    }
}
