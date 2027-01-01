//! Indexing service: roots, scan jobs, the watcher loop, polling, and job events.
//! Scans run one at a time in the background; IPC never waits on them.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use plinth_core::command::{ChangeSet, Command, EntityKind, Target};
use plinth_core::model::Domain;
use plinth_index::jobs::{self, JobControl, ScanReport};
use plinth_index::roots::AddedRoot;
use plinth_index::watcher::{self, RootWatcher, WatchMessage};
use plinth_index::{Indexer, ScanError, Scope};
use plinth_media::cache::DiskCache;
use plinth_store::Store;
use plinth_store::index_db::RootInfo;
use tauri::{AppHandle, Manager as _};
use tauri_specta::Event;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

use crate::events::{JobProgress, JobsEvent, emit_changed};
use crate::identify::{Identifier, Notice};
use crate::import::Follower;
use crate::link::AppLink;
use crate::paths::AppPaths;
use crate::premium::{Feature, Premium};
use crate::settings::AppSettings;

/// How often polling roots and offline roots are checked.
const POLL_EVERY: Duration = Duration::from_secs(60);
const JOB_EMIT_EVERY: Duration = Duration::from_millis(250);
const CHANGE_EMIT_EVERY: Duration = Duration::from_millis(600);
/// How long a finished job stays in the jobs panel.
const KEEP_FINISHED: Duration = Duration::from_secs(30);

#[derive(Default)]
pub struct IndexHandle {
    inner: OnceLock<Arc<IndexService>>,
}

impl IndexHandle {
    pub fn set(&self, s: Arc<IndexService>) {
        let _ = self.inner.set(s);
    }
    pub fn get(&self) -> Option<Arc<IndexService>> {
        self.inner.get().cloned()
    }
}

/// What to set on photos as they are added (chosen in the Add dialog).
#[derive(Debug, Clone, Default)]
pub struct IntakeApply {
    pub project_id: Option<String>,
    pub tag_ids: Vec<String>,
    pub domain: Option<Domain>,
}

impl IntakeApply {
    pub fn is_empty(&self) -> bool {
        self.project_id.is_none() && self.tag_ids.is_empty() && self.domain.is_none()
    }
}

struct LiveJob {
    control: JobControl,
    progress: JobProgress,
}

pub struct IndexService {
    pub(crate) app: AppHandle,
    pub store: Store,
    pub cache: Arc<DiskCache>,
    pub indexer: Arc<Indexer>,
    watchers: Mutex<HashMap<String, RootWatcher>>,
    watch_tx: UnboundedSender<WatchMessage>,
    jobs: Mutex<HashMap<String, LiveJob>>,
    /// One at a time: scans, watcher batches, polling, and what moves files (D-173). A scan in the
    /// middle of a move would see the file gone.
    pub(crate) lane: tokio::sync::Mutex<()>,
    pending: Mutex<(ChangeSet, Instant)>,
    last_jobs_emit: Mutex<Instant>,
    pub cache_limit_bytes: Mutex<u64>,
    /// Set right after the start; it reports through this service (D-171).
    identifier: OnceLock<Arc<Identifier>>,
    app_link: OnceLock<Arc<AppLink>>,
    pub(crate) follower: Follower,
}

impl IndexService {
    pub fn start(
        app: AppHandle,
        store: Store,
        paths: &AppPaths,
        settings: &AppSettings,
    ) -> Arc<Self> {
        let cache = Arc::new(DiskCache::new(paths.cache.clone()));
        let pool = Arc::new(plinth_index::build_pool());
        let mut indexer = Indexer::new(store.clone(), cache.clone(), pool);
        let a = app.clone();
        indexer.image_limit = Box::new(move || a.state::<Premium>().image_limit());
        let indexer = Arc::new(indexer);
        let (tx, rx) = unbounded_channel();
        let svc = Arc::new(Self {
            app,
            store,
            cache,
            indexer,
            watchers: Mutex::new(HashMap::new()),
            watch_tx: tx,
            jobs: Mutex::new(HashMap::new()),
            lane: tokio::sync::Mutex::new(()),
            pending: Mutex::new((ChangeSet::default(), Instant::now())),
            last_jobs_emit: Mutex::new(Instant::now() - JOB_EMIT_EVERY),
            cache_limit_bytes: Mutex::new(0),
            identifier: OnceLock::new(),
            app_link: OnceLock::new(),
            follower: Follower::default(),
        });
        svc.settings_changed(settings);
        let s = svc.clone();
        let identifier = Identifier::start(
            svc.store.clone(),
            settings,
            Box::new(move |notice| match notice {
                Notice::Changed(cs) => {
                    s.push_changes(cs);
                    s.flush_changes(true);
                }
                Notice::Job(p) => s.clone().show_job(p),
            }),
        );
        let link = Arc::new(AppLink::new(
            svc.store.clone(),
            identifier.clone(),
            &paths.data,
        ));
        let _ = svc.app_link.set(link.clone());
        let on = svc.app_link_allowed(settings);
        tauri::async_runtime::spawn(async move { link.resume(on).await });
        let _ = svc.identifier.set(identifier);
        let s = svc.clone();
        tauri::async_runtime::spawn(async move { s.boot(rx).await });
        let s = svc.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                s.app.state::<Premium>().turned().await;
                s.premium_turned().await;
            }
        });
        svc
    }

    /// Take over what the settings say about indexing.
    pub fn settings_changed(&self, settings: &AppSettings) {
        *self.cache_limit_bytes.lock() =
            (f64::from(settings.cache_limit_gb.max(0.25)) * 1_073_741_824.0) as u64;
        self.indexer
            .frame_art
            .store(settings.crop_new_art, Ordering::Relaxed);
        if let Some(i) = self.identifier.get() {
            i.settings_changed(settings);
        }
    }

    /// Set right after the start, before any command can ask.
    pub fn app_link(&self) -> Option<Arc<AppLink>> {
        self.app_link.get().cloned()
    }

    fn app_link_allowed(&self, settings: &AppSettings) -> bool {
        settings.claude_app_link && self.app.state::<Premium>().is_open(Feature::Identify)
    }

    /// Open or close the door to the user's Claude app, as the settings and premium say.
    pub async fn follow_app_link(&self, settings: &AppSettings) -> std::io::Result<()> {
        match self.app_link() {
            Some(link) => link.set(self.app_link_allowed(settings)).await,
            None => Ok(()),
        }
    }

    /// Premium came or went: what waited for it goes on, and the screens ask again.
    async fn premium_turned(self: &Arc<Self>) {
        let settings = crate::settings::load(&self.store).await;
        if let Err(e) = self.follow_app_link(&settings).await {
            tracing::warn!("the Claude app link did not follow premium: {e}");
        }
        let mut cs = ChangeSet::default();
        cs.kind(EntityKind::Setting);
        self.push_changes(cs);
        self.flush_changes(true);
        if self.app.state::<Premium>().image_limit().is_none() {
            for root in self.store.roots().await.unwrap_or_default() {
                self.clone().queue_scan(root.id, "Checking");
            }
        }
    }

    pub fn identifier(&self) -> Option<Arc<Identifier>> {
        self.identifier.get().cloned()
    }

    /// New images are in, and set to what was chosen for them: ask the user's Claude about them.
    pub(crate) fn arrived(self: &Arc<Self>, asset_ids: Vec<String>) {
        if !self.app.state::<Premium>().is_open(Feature::Identify) {
            return;
        }
        if let Some(i) = self.identifier() {
            tauri::async_runtime::spawn(async move { i.arrived(&asset_ids).await });
        }
    }

    async fn boot(self: Arc<Self>, rx: UnboundedReceiver<WatchMessage>) {
        let roots = self.store.roots().await.unwrap_or_default();
        self.cache
            .set_library_roots(roots.iter().map(|r| r.path.clone()).collect());
        // Resume jobs left unfinished by the last session, then run the start-up fast check.
        let unfinished = jobs::unfinished_jobs(&self.store).await.unwrap_or_default();
        for j in &unfinished {
            let _ = jobs::set_job(
                &self.store,
                &j.id,
                "cancelled",
                0,
                0,
                0,
                Some("superseded at start-up"),
            )
            .await;
        }
        for r in &roots {
            // Fast check before the watcher starts: size, mtime, file ID per file.
            self.clone().queue_scan(r.id.clone(), "Checking");
        }
        let s = self.clone();
        tauri::async_runtime::spawn(async move { s.watch_loop(rx).await });
        let s = self.clone();
        tauri::async_runtime::spawn(async move { s.poll_loop().await });
    }

    pub(crate) fn start_watcher(&self, root: &RootInfo) {
        if root.watch_mode != "events" || root.status != "online" {
            return;
        }
        let mut w = self.watchers.lock();
        if w.contains_key(&root.id) {
            return;
        }
        match watcher::watch_root(
            &root.id,
            std::path::Path::new(&root.path),
            root.picks.is_none(),
            self.watch_tx.clone(),
        ) {
            Ok(d) => {
                w.insert(root.id.clone(), d);
            }
            Err(e) => tracing::warn!(root = %root.path, "watcher failed, polling instead: {e}"),
        }
    }

    fn stop_watcher(&self, root_id: &str) {
        if let Some(w) = self.watchers.lock().remove(root_id) {
            w.stop_nonblocking();
        }
    }

    async fn watch_loop(self: Arc<Self>, mut rx: UnboundedReceiver<WatchMessage>) {
        while let Some(msg) = rx.recv().await {
            match msg {
                WatchMessage::Paths { root_id, paths } => {
                    let Ok(root) = self.store.root(&root_id).await else {
                        continue;
                    };
                    let _lane = self.lane.lock().await;
                    let res = self
                        .indexer
                        .reconcile(
                            &root,
                            Scope::Paths(paths),
                            &JobControl::default(),
                            |_, cs| self.push_changes(cs),
                        )
                        .await;
                    match res {
                        Ok(report) => self.arrived(report.added),
                        Err(e) => self.handle_scan_error(&root, e),
                    }
                    self.flush_changes(true);
                }
                WatchMessage::Rescan { root_id, reason } => {
                    tracing::warn!(%root_id, "watcher error, rescanning: {reason}");
                    self.stop_watcher(&root_id);
                    self.clone().queue_scan(root_id, "Rescanning");
                }
            }
        }
    }

    async fn poll_loop(self: Arc<Self>) {
        loop {
            tokio::time::sleep(POLL_EVERY).await;
            let roots = self.store.roots().await.unwrap_or_default();
            for r in roots {
                let back_online = r.status == "offline" && std::path::Path::new(&r.path).exists();
                let polling = r.watch_mode == "polling"
                    || (r.status == "online"
                        && !self.watchers.lock().contains_key(&r.id)
                        && r.watch_mode == "events");
                if back_online || polling {
                    self.clone().queue_scan(
                        r.id.clone(),
                        if back_online {
                            "Reconnecting"
                        } else {
                            "Checking"
                        },
                    );
                }
            }
        }
    }

    fn handle_scan_error(&self, root: &RootInfo, e: ScanError) {
        match e {
            ScanError::Offline(_) => {
                self.stop_watcher(&root.id);
                let mut cs = ChangeSet::default();
                cs.add(EntityKind::Root, root.id.clone());
                self.push_changes(cs);
            }
            other => tracing::error!(root = %root.path, "scan failed: {other}"),
        }
    }

    // ---- what follows from a change ---------------------------------------------------------

    /// After an edit of the user's: images that just became art are framed to their piece, and
    /// what they sorted themselves is not a question for Claude any more.
    pub fn edited(self: Arc<Self>, command: &Command) {
        if let Command::SetBuilding { asset_ids, .. } | Command::SetAnonymous { asset_ids, .. } =
            command
        {
            let (s, ids) = (self.clone(), asset_ids.clone());
            tauri::async_runtime::spawn(async move {
                if s.store.sorted_by_hand(&ids).await.unwrap_or_default() {
                    let mut cs = ChangeSet::default();
                    for id in ids {
                        cs.add(EntityKind::Identification, id);
                    }
                    s.push_changes(cs);
                    s.flush_changes(true);
                }
            });
        }
        let moved = match command {
            Command::SetDomain {
                asset_ids,
                domain: Domain::Art,
            }
            | Command::SetBuilding {
                asset_ids,
                project_id: Some(_),
            } => asset_ids.clone(),
            _ => return,
        };
        tauri::async_runtime::spawn(async move { self.frame_new(&moved).await });
    }

    pub(crate) async fn frame_new(&self, asset_ids: &[String]) {
        if self.indexer.frame_art.load(Ordering::Relaxed) {
            self.push_changes(crate::pieces::frame_new(self, asset_ids).await);
            self.flush_changes(true);
        }
    }

    // ---- change events, throttled -----------------------------------------------------------

    pub(crate) fn push_changes(&self, cs: ChangeSet) {
        {
            let mut p = self.pending.lock();
            p.0.merge(cs);
        }
        self.flush_changes(false);
    }

    pub(crate) fn flush_changes(&self, force: bool) {
        let cs = {
            let mut p = self.pending.lock();
            if p.0.is_empty() || (!force && p.1.elapsed() < CHANGE_EMIT_EVERY) {
                return;
            }
            p.1 = Instant::now();
            std::mem::take(&mut p.0)
        };
        emit_changed(&self.app, cs);
    }

    pub(crate) fn emit_jobs(&self, force: bool) {
        {
            let mut last = self.last_jobs_emit.lock();
            if !force && last.elapsed() < JOB_EMIT_EVERY {
                return;
            }
            *last = Instant::now();
        }
        let jobs = self.job_list();
        if let Err(e) = (JobsEvent { jobs }).emit(&self.app) {
            tracing::warn!("emit jobs: {e}");
        }
    }

    pub fn job_list(&self) -> Vec<JobProgress> {
        self.jobs
            .lock()
            .values()
            .map(|j| j.progress.clone())
            .collect()
    }

    /// A job run elsewhere, for the jobs panel.
    fn show_job(self: Arc<Self>, progress: JobProgress) {
        let id = progress.id.clone();
        let over = matches!(progress.status.as_str(), "done" | "cancelled" | "failed");
        self.jobs.lock().insert(
            id.clone(),
            LiveJob {
                control: JobControl::default(),
                progress: progress.clone(),
            },
        );
        self.emit_jobs(true);
        if over {
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(KEEP_FINISHED).await;
                {
                    let mut jobs = self.jobs.lock();
                    // It may have started again in the meantime.
                    if jobs.get(&id).is_some_and(|j| j.progress == progress) {
                        jobs.remove(&id);
                    }
                }
                self.emit_jobs(true);
            });
        }
    }

    // ---- scan jobs --------------------------------------------------------------------------

    /// Queue a full reconcile of one root as a background job.
    pub fn queue_scan(self: Arc<Self>, root_id: String, label: &'static str) {
        self.queue_reconcile(root_id, label, Scope::All, None);
    }

    /// Queue a look at just these files of a root (photos added one at a time), then set the
    /// building and tags chosen for them.
    pub fn queue_intake(self: Arc<Self>, root_id: String, paths: Vec<PathBuf>, apply: IntakeApply) {
        self.queue_reconcile(
            root_id,
            "Adding photos from",
            Scope::Paths(paths),
            Some(apply),
        );
    }

    fn queue_reconcile(
        self: Arc<Self>,
        root_id: String,
        label: &'static str,
        scope: Scope,
        apply: Option<IntakeApply>,
    ) {
        tauri::async_runtime::spawn(async move {
            let Ok(root) = self.store.root(&root_id).await else {
                return;
            };
            // Don't stack two scans of the same root.
            if scope == Scope::All
                && self.jobs.lock().values().any(|j| {
                    j.progress.root_id.as_deref() == Some(root_id.as_str())
                        && j.progress.kind == "scan"
                        && matches!(j.progress.status.as_str(), "queued" | "running" | "paused")
                })
            {
                return;
            }
            let kind = if scope == Scope::All { "scan" } else { "add" };
            let label = format!("{label} {}", root.label);
            let Some((job_id, control)) = self.begin_job(kind, label, Some(root_id.clone())).await
            else {
                return;
            };
            let _lane = self.lane.lock().await;
            self.run_job(&job_id).await;
            let result = self
                .indexer
                .reconcile(&root, scope.clone(), &control, |report, cs| {
                    self.set_progress(&job_id, |p| apply_report(p, report));
                    self.push_changes(cs);
                    self.emit_jobs(false);
                })
                .await;
            let (status, report, message) = match result {
                Ok(r) if r.cancelled => ("cancelled", r, None),
                Ok(r) => ("done", r, None),
                Err(ScanError::Offline(p)) => (
                    "failed",
                    ScanReport::default(),
                    Some(format!("{p} is offline")),
                ),
                Err(e) => ("failed", ScanReport::default(), Some(e.to_string())),
            };
            if status == "done"
                && let (Scope::Paths(paths), Some(apply)) = (&scope, &apply)
                && !apply.is_empty()
            {
                self.apply_intake(&root, paths, apply).await;
                // The scan has looked at what it added to a folder of art.
                if root.domain != Domain::Art {
                    self.frame_new(&report.added).await;
                }
            }
            if !report.added.is_empty() {
                self.arrived(report.added.clone());
            }
            if status == "done" {
                tracing::info!(root = %root.path, found = report.found, analyzed = report.new + report.changed, files_per_second = report.files_per_second, elapsed_ms = report.elapsed_ms, "scan finished");
                self.start_watcher(&self.store.root(&root_id).await.unwrap_or(root.clone()));
                // Many new rows change the best query plans: refresh the statistics.
                if report.new + report.changed > 500
                    && let Err(e) = self.store.optimize().await
                {
                    tracing::warn!("optimize after scan failed: {e}");
                }
            } else if let Some(m) = &message {
                tracing::warn!(root = %root.path, "scan {status}: {m}");
                if m.ends_with("is offline") {
                    self.handle_scan_error(&root, ScanError::Offline(root.path.clone()));
                }
            }
            self.set_progress(&job_id, |p| apply_report(p, &report));
            let message = message.or_else(|| {
                (!report.error_list.is_empty())
                    .then(|| format!("{} files could not be read", report.error_list.len()))
            });
            self.end_job(&job_id, status, message).await;
        });
    }

    // ---- any job ----------------------------------------------------------------------------

    /// Put a job in the jobs panel, waiting for its turn.
    pub(crate) async fn begin_job(
        &self,
        kind: &str,
        label: String,
        root_id: Option<String>,
    ) -> Option<(String, JobControl)> {
        let payload = serde_json::json!({ "rootId": root_id });
        let id = jobs::create_job(&self.store, kind, &payload).await.ok()?;
        let control = JobControl::default();
        self.jobs.lock().insert(
            id.clone(),
            LiveJob {
                control: control.clone(),
                progress: JobProgress {
                    id: id.clone(),
                    kind: kind.into(),
                    status: "queued".into(),
                    label,
                    root_id,
                    total: 0,
                    done: 0,
                    errors: 0,
                    cloud_only: 0,
                    unsupported: 0,
                    left_out: 0,
                    files_per_second: 0.0,
                    message: None,
                },
            },
        );
        self.emit_jobs(true);
        Some((id, control))
    }

    pub(crate) async fn run_job(&self, id: &str) {
        self.set_progress(id, |p| p.status = "running".into());
        let _ = jobs::set_job(&self.store, id, "running", 0, 0, 0, None).await;
    }

    /// Close a job with the counts it has. It stays in the panel for a moment.
    pub(crate) async fn end_job(
        self: &Arc<Self>,
        id: &str,
        status: &'static str,
        message: Option<String>,
    ) {
        let mut counts = (0, 0, 0);
        self.set_progress(id, |p| {
            p.status = status.into();
            p.message = message.clone();
            counts = (p.total, p.done, p.errors);
        });
        let (total, done, errors) = counts;
        let said = message.as_deref();
        let _ = jobs::set_job(&self.store, id, status, total, done, errors, said).await;
        self.flush_changes(true);
        self.emit_jobs(true);
        let _ = jobs::prune_jobs(&self.store, 50).await;
        self.evict_cache().await;
        let (s, id) = (self.clone(), id.to_owned());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(KEEP_FINISHED).await;
            s.jobs.lock().remove(&id);
            s.emit_jobs(true);
        });
    }

    /// Set the chosen building and tags on the photos just added (those that were indexed).
    pub(crate) async fn apply_intake(
        &self,
        root: &RootInfo,
        paths: &[PathBuf],
        apply: &IntakeApply,
    ) {
        let base = plinth_store::index_db::normalize_root(&root.path);
        let mut assets = Vec::new();
        for p in paths {
            let lower = p.to_string_lossy().to_lowercase().replace('/', "\\");
            let Some(rel) = lower.strip_prefix(&base) else {
                continue;
            };
            let rel = rel.trim_start_matches('\\');
            if let Ok(Some(row)) = self.store.file_by_path(&root.id, rel).await
                && let Some(a) = row.asset_id
            {
                assets.push(a);
            }
        }
        assets.sort();
        assets.dedup();
        if assets.is_empty() {
            return;
        }
        let mut commands = Vec::new();
        if let Some(domain) = apply.domain.filter(|d| *d != root.domain) {
            commands.push(Command::SetDomain {
                asset_ids: assets.clone(),
                domain,
            });
        }
        // After the domain: an image takes the domain of the work it is set to.
        if let Some(p) = &apply.project_id {
            commands.push(Command::SetBuilding {
                asset_ids: assets.clone(),
                project_id: Some(p.clone()),
            });
        }
        if !apply.tag_ids.is_empty() {
            commands.push(Command::AddTags {
                targets: assets.iter().cloned().map(Target::Asset).collect(),
                tag_ids: apply.tag_ids.clone(),
            });
        }
        for c in commands {
            match self.store.execute(&c).await {
                Ok(out) => self.push_changes(out.changes),
                Err(e) => tracing::warn!(root = %root.path, "could not file added photos: {e}"),
            }
        }
    }

    pub(crate) fn set_progress(&self, job_id: &str, f: impl FnOnce(&mut JobProgress)) {
        if let Some(j) = self.jobs.lock().get_mut(job_id) {
            f(&mut j.progress);
        }
    }

    pub fn control_job(&self, job_id: &str, action: &str) -> bool {
        let mut jobs = self.jobs.lock();
        let Some(j) = jobs.get_mut(job_id) else {
            return false;
        };
        match action {
            "pause" => {
                j.control.pause();
                j.progress.status = "paused".into();
            }
            "resume" => {
                j.control.resume();
                j.progress.status = "running".into();
            }
            "cancel" => {
                j.control.cancel();
                j.progress.status = "cancelled".into();
            }
            _ => return false,
        }
        drop(jobs);
        self.emit_jobs(true);
        true
    }

    // ---- roots ------------------------------------------------------------------------------

    pub async fn added_root(self: Arc<Self>, root_id: String) {
        self.refresh_roots().await;
        self.queue_scan(root_id, "Scanning");
    }

    /// Take over a folder that was just added, and scan it. Returns what changed.
    pub async fn take_over(self: &Arc<Self>, added: &AddedRoot) -> ChangeSet {
        let mut cs = ChangeSet::default();
        // Roots of picked photos inside the new folder were merged into it.
        for old in &added.absorbed {
            self.removed_root(old).await;
            cs.add(EntityKind::Root, old.clone());
            cs.kind(EntityKind::File);
        }
        if added.widened
            && let Ok(root) = self.store.root(&added.id).await
        {
            self.widened_root(&root);
        }
        self.clone().added_root(added.id.clone()).await;
        cs.add(EntityKind::Root, added.id.clone());
        cs
    }

    /// Tell the image cache which folders originals may be read from.
    pub async fn refresh_roots(&self) {
        let roots = self.store.roots().await.unwrap_or_default();
        self.cache
            .set_library_roots(roots.iter().map(|r| r.path.clone()).collect());
    }

    /// A folder that held picked photos now covers everything in it: watch its subfolders too.
    pub fn widened_root(&self, root: &RootInfo) {
        if self.watchers.lock().contains_key(&root.id) {
            self.restart_watcher(root);
        }
    }

    pub async fn removed_root(&self, root_id: &str) {
        self.stop_watcher(root_id);
        for j in self.jobs.lock().values() {
            if j.progress.root_id.as_deref() == Some(root_id) {
                j.control.cancel();
            }
        }
        let roots = self.store.roots().await.unwrap_or_default();
        self.cache
            .set_library_roots(roots.iter().map(|r| r.path.clone()).collect());
    }

    pub fn restart_watcher(&self, root: &RootInfo) {
        self.stop_watcher(&root.id);
        self.start_watcher(root);
    }

    async fn evict_cache(&self) {
        let limit = *self.cache_limit_bytes.lock();
        match self.store.cache_evict(limit).await {
            Ok(paths) => {
                for p in paths {
                    let _ = self.cache.remove(std::path::Path::new(&p));
                }
            }
            Err(e) => tracing::warn!("cache eviction: {e}"),
        }
    }
}

fn apply_report(p: &mut JobProgress, r: &ScanReport) {
    p.total = r.found;
    p.done = r.done;
    p.errors = r.errors;
    p.cloud_only = r.cloud_only;
    p.unsupported = r.unsupported;
    p.left_out = r.left_out;
    p.files_per_second = r.files_per_second;
}
