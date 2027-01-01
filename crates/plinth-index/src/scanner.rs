//! Reconcile a root (or part of it) with the index. One routine serves full scans, rescans,
//! the start-up fast check, polling, and watcher events.
//!
//! For each file found: unchanged (same size, mtime, status) → touch; otherwise read it through
//! `source`, analyze it, and resolve its identity:
//! - same path, new content → same asset, new hash (boxes get "needs review" if the size changed)
//! - new path, same Windows file ID → rename or move on the same volume, same asset
//! - new path, same hash as a file whose path is gone → move across volumes, same asset
//! - new path, same hash as an existing asset → another location of that asset (a copy)
//! - otherwise → new asset
//!
//! Rows in scope whose files are gone become `missing`. Metadata is never deleted.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use plinth_core::command::{ChangeSet, EntityKind};
use plinth_core::model::Domain;
use plinth_core::paths;
use plinth_media::cache::DiskCache;
use plinth_media::{Analysis, AnalyzeOptions, MediaError};
use plinth_store::assets::{self, AssetFacts};
use plinth_store::index_db::{self, DiskFile, FileRow, RootInfo};
use plinth_store::{Store, StoreError};
use rayon::prelude::*;
use sqlx::SqliteConnection;

use crate::jobs::{Counters, JobControl, ScanReport, inc};
use crate::source::{self, FileIdentity, Stat};
use crate::walk::{self, Filter, Found};

#[derive(Debug, thiserror::Error)]
pub enum ScanError {
    #[error("folder is offline: {0}")]
    Offline(String),
    #[error(transparent)]
    Store(#[from] StoreError),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
}

/// What to reconcile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Scope {
    /// The whole root.
    All,
    /// Specific absolute paths (files or folders) under the root, from watcher events.
    Paths(Vec<PathBuf>),
}

/// Shared indexer resources.
pub struct Indexer {
    pub store: Store,
    pub cache: Arc<DiskCache>,
    pub pool: Arc<rayon::ThreadPool>,
    pub analyze: AnalyzeOptions,
    /// Files analyzed per commit batch.
    pub batch: usize,
    /// Frame new art to the piece as it is added (D-170).
    pub frame_art: AtomicBool,
    /// How many images the library takes, or None: as many as there are (D-183). Asked during a
    /// scan, since it can change in the middle of one.
    pub image_limit: Box<dyn Fn() -> Option<u32> + Send + Sync>,
}

/// One file to (re)read.
struct Work {
    found: Found,
    existing: Option<FileRow>,
}

enum Outcome {
    Cloud {
        found: Found,
        existing: Option<FileRow>,
    },
    Analyzed {
        found: Found,
        existing: Option<FileRow>,
        identity: Option<FileIdentity>,
        analysis: Box<Analysis>,
    },
    /// Could not decode, but the bytes were hashed (shown as a placeholder card).
    Undecodable {
        found: Found,
        existing: Option<FileRow>,
        identity: Option<FileIdentity>,
        hash: String,
        status: &'static str,
        error: String,
    },
    /// Could not read the file at all.
    Unreadable {
        found: Found,
        existing: Option<FileRow>,
        error: String,
    },
}

/// Build the bounded CPU pool: leaves at least 2 cores free and runs at low priority.
pub fn build_pool() -> rayon::ThreadPool {
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    let threads = cores.saturating_sub(2).max(1);
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .thread_name(|i| format!("plinth-cpu-{i}"))
        .start_handler(|_| crate::priority::lower_current_thread())
        .build()
        .expect("rayon pool")
}

fn ext_of(rel: &str) -> String {
    rel.rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default()
}

fn disk_file(f: &Found, id: Option<&FileIdentity>) -> DiskFile {
    DiskFile {
        rel_path: f.rel.clone(),
        size: f.stat.size as i64,
        mtime: f.stat.mtime_ms,
        attributes: i64::from(f.stat.attributes),
        win_file_id: id.map(|i| i.file_id.clone()),
        volume_serial: id.map(|i| i.volume_serial as i64),
    }
}

fn analyze_one(w: Work, read_cloud: bool, opts: &AnalyzeOptions) -> Outcome {
    let Work { found, existing } = w;
    if found.stat.is_cloud_placeholder() && !read_cloud {
        return Outcome::Cloud { found, existing };
    }
    let bytes = match source::read_all(&found.abs, read_cloud) {
        Ok(b) => b,
        Err(e) => {
            return Outcome::Unreadable {
                found,
                existing,
                error: e.to_string(),
            };
        }
    };
    let identity = source::identity(&found.abs).ok();
    let ext = ext_of(&found.rel);
    match plinth_media::analyze(&bytes, &ext, opts) {
        Ok(analysis) => Outcome::Analyzed {
            found,
            existing,
            identity,
            analysis: Box::new(analysis),
        },
        Err(e) => {
            let (status, error) = match &e {
                MediaError::CodecMissing(_) => ("unsupported", "Codec not installed".to_string()),
                MediaError::Unsupported(_) => ("unsupported", e.to_string()),
                MediaError::Empty => ("error", "Empty file".to_string()),
                _ => ("error", e.to_string()),
            };
            Outcome::Undecodable {
                found,
                existing,
                identity,
                hash: plinth_media::hash::content_hash(&bytes),
                status,
                error,
            }
        }
    }
}

/// The next batch for a full library: files it has, and files that may be one of its images in
/// another place, which have the same size. The rest is left out without being opened, or every
/// start would read a large folder again for nothing. Returns how many were left out.
fn next_known(
    queue: &mut impl Iterator<Item = Work>,
    sizes: &HashSet<i64>,
    batch: usize,
) -> (Vec<Work>, u32) {
    let (mut chunk, mut out) = (Vec::new(), 0);
    for w in queue {
        if w.existing.is_none() && !sizes.contains(&(w.found.stat.size as i64)) {
            out += 1;
            continue;
        }
        chunk.push(w);
        if chunk.len() == batch {
            break;
        }
    }
    (chunk, out)
}

impl Indexer {
    pub fn new(store: Store, cache: Arc<DiskCache>, pool: Arc<rayon::ThreadPool>) -> Self {
        Self {
            store,
            cache,
            pool,
            analyze: AnalyzeOptions::default(),
            batch: 32,
            frame_art: AtomicBool::new(true),
            image_limit: Box::new(|| None),
        }
    }

    /// Reconcile `scope` of `root`. `on_progress` is called after each committed batch with the
    /// running report and the entities changed by that batch.
    pub async fn reconcile(
        &self,
        root: &RootInfo,
        scope: Scope,
        control: &JobControl,
        mut on_progress: impl FnMut(&ScanReport, ChangeSet) + Send,
    ) -> Result<ScanReport, ScanError> {
        let started = Instant::now();
        let counters = Counters::default();
        let root_path = PathBuf::from(&root.path);
        if !source::exists(&root_path) {
            if self.store.set_root_status(&root.id, "offline").await? {
                let mut cs = ChangeSet::default();
                cs.add(EntityKind::Root, root.id.clone());
                on_progress(&counters.report(started, 0), cs);
            }
            return Err(ScanError::Offline(root.path.clone()));
        }
        if self.store.set_root_status(&root.id, "online").await? {
            let mut cs = ChangeSet::default();
            cs.add(EntityKind::Root, root.id.clone());
            on_progress(&counters.report(started, 0), cs);
        }

        let file_types = if root.file_types.is_empty() {
            plinth_media::DEFAULT_EXTENSIONS
                .iter()
                .map(|s| s.to_string())
                .collect()
        } else {
            root.file_types.clone()
        };
        let (excluded_paths, rule_globs) = self.store.exclusions(&root.id).await?;
        let globs: Vec<String> = root.exclusions.iter().cloned().chain(rule_globs).collect();
        let excluded: HashSet<String> = excluded_paths.into_iter().collect();

        // 1. Walk the disk.
        let mut walk_errors = Vec::new();
        let (found, gone_prefixes, existing_rows) = {
            let filter = Filter::new(&file_types, &globs);
            let rp = root_path.clone();
            let scope2 = scope.clone();
            let picks = root.picks.clone();
            let (found, gone, errors) = tokio::task::spawn_blocking(move || {
                let mut errors = Vec::new();
                let mut found = Vec::new();
                let mut gone: Vec<String> = Vec::new();
                match (&scope2, &picks) {
                    // Picked photos: look at each listed file in scope. The folder is never
                    // walked, so nothing else in it enters the library.
                    (_, Some(picks)) => {
                        let scoped: Option<Vec<String>> = match &scope2 {
                            Scope::All => None,
                            Scope::Paths(paths) => Some(
                                paths
                                    .iter()
                                    .map(|p| paths::key(&paths::relative(&rp, p)))
                                    .collect(),
                            ),
                        };
                        for name in picks {
                            let key = paths::key(name);
                            let in_scope = scoped.as_ref().is_none_or(|s| {
                                s.iter().any(|p| {
                                    p.is_empty() || *p == key || key.starts_with(&format!("{p}\\"))
                                })
                            });
                            if !in_scope {
                                continue;
                            }
                            let abs = PathBuf::from(paths::join(&rp.to_string_lossy(), name));
                            if let Ok(s) = source::stat(&abs)
                                && !s.is_dir
                            {
                                let file_name = abs
                                    .file_name()
                                    .map(|n| n.to_string_lossy().to_string())
                                    .unwrap_or_default();
                                if filter.wants_file(name, &file_name, &s) {
                                    found.push(Found {
                                        abs,
                                        rel: name.clone(),
                                        stat: s,
                                    });
                                }
                            }
                            gone.push(key);
                        }
                    }
                    (Scope::All, None) => found = walk::walk(&rp, &rp, &filter, &mut errors),
                    (Scope::Paths(paths), None) => {
                        for p in paths {
                            let rel = paths::relative(&rp, p);
                            match source::stat(p) {
                                Ok(s) if s.is_dir => {
                                    if walk::reaches(&rp, p, &filter) {
                                        found.extend(walk::walk(&rp, p, &filter, &mut errors));
                                    }
                                    gone.push(paths::key(&rel));
                                }
                                Ok(s) => {
                                    let name = p
                                        .file_name()
                                        .map(|n| n.to_string_lossy().to_string())
                                        .unwrap_or_default();
                                    let reached =
                                        walk::reaches(&rp, p.parent().unwrap_or(p), &filter);
                                    if reached && filter.wants_file(&rel, &name, &s) {
                                        found.push(Found {
                                            abs: p.clone(),
                                            rel: rel.clone(),
                                            stat: s,
                                        });
                                    }
                                    gone.push(paths::key(&rel));
                                }
                                Err(_) => gone.push(paths::key(&rel)),
                            }
                        }
                    }
                }
                (found, gone, errors)
            })
            .await
            .map_err(|e| std::io::Error::other(e.to_string()))?;
            walk_errors.extend(errors);
            // Rows in scope: the whole root, or each path (as a file or a folder prefix).
            let rows = match &scope {
                Scope::All => self.store.files_under(&root.id, "").await?,
                Scope::Paths(_) => {
                    let mut rows = Vec::new();
                    let mut seen = HashSet::new();
                    for prefix in &gone {
                        for r in self.store.files_under(&root.id, prefix).await? {
                            if seen.insert(r.id.clone()) {
                                rows.push(r);
                            }
                        }
                    }
                    rows
                }
            };
            (found, gone, rows)
        };
        let _ = gone_prefixes;
        inc(&counters.found, found.len() as u32);

        // 2. Classify.
        let by_path: HashMap<String, FileRow> = existing_rows
            .iter()
            .map(|r| (paths::key(&r.rel_path), r.clone()))
            .collect();
        let mut seen_rows: HashSet<String> = HashSet::new();
        let mut unchanged = Vec::new();
        let mut work = Vec::new();
        for f in found {
            let key = paths::key(&f.rel);
            if excluded.contains(&key) {
                continue;
            }
            match by_path.get(&key) {
                Some(row) => {
                    seen_rows.insert(row.id.clone());
                    let same = row.size == f.stat.size as i64 && row.mtime == f.stat.mtime_ms;
                    let settled = matches!(row.status.as_str(), "ok" | "error" | "unsupported")
                        || (row.status == "cloud_only"
                            && f.stat.is_cloud_placeholder()
                            && !root.read_cloud_only);
                    if same && settled && row.asset_id.is_some() {
                        unchanged.push(row.id.clone());
                    } else {
                        work.push(Work {
                            found: f,
                            existing: Some(row.clone()),
                        });
                    }
                }
                None => work.push(Work {
                    found: f,
                    existing: None,
                }),
            }
        }
        inc(&counters.unchanged, unchanged.len() as u32);
        inc(&counters.done, unchanged.len() as u32);
        if !unchanged.is_empty() {
            let mut conn = self.store.pool.acquire().await.map_err(StoreError::from)?;
            index_db::touch_files(&mut conn, &unchanged).await?;
        }

        // 3. Read, analyze, and commit in batches.
        let mut analyzed = 0u32;
        let mut added: Vec<String> = Vec::new();
        let mut moved_rows: HashSet<String> = HashSet::new();
        let read_cloud = root.read_cloud_only;
        let mut cancelled = false;
        let mut queue = work.into_iter().peekable();
        let mut known_sizes: Option<HashSet<i64>> = None;
        while queue.peek().is_some() {
            if !control.checkpoint().await {
                cancelled = true;
                break;
            }
            let chunk = if self
                .is_full(&mut *self.store.pool.acquire().await.map_err(StoreError::from)?)
                .await?
            {
                let known = match &known_sizes {
                    Some(k) => k,
                    None => known_sizes.insert(self.store.file_sizes().await?),
                };
                let (chunk, out) = next_known(&mut queue, known, self.batch);
                inc(&counters.done, out);
                inc(&counters.left_out, out);
                chunk
            } else {
                queue.by_ref().take(self.batch).collect()
            };
            let pool = self.pool.clone();
            let opts = AnalyzeOptions {
                find_piece: root.domain == Domain::Art && self.frame_art.load(Ordering::Relaxed),
                ..self.analyze
            };
            let outcomes: Vec<Outcome> = tokio::task::spawn_blocking(move || {
                pool.install(|| {
                    chunk
                        .into_par_iter()
                        .map(|w| analyze_one(w, read_cloud, &opts))
                        .collect()
                })
            })
            .await
            .map_err(|e| std::io::Error::other(e.to_string()))?;
            analyzed += outcomes
                .iter()
                .filter(|o| matches!(o, Outcome::Analyzed { .. }))
                .count() as u32;
            let changes = self
                .commit(
                    root,
                    outcomes,
                    &counters,
                    &mut seen_rows,
                    &mut moved_rows,
                    &mut walk_errors,
                    &mut added,
                )
                .await?;
            on_progress(&counters.report(started, analyzed), changes);
        }

        // 4. Rows in scope that were not found and not moved → missing.
        if !cancelled {
            let gone: Vec<String> = existing_rows
                .iter()
                .filter(|r| !seen_rows.contains(&r.id) && !moved_rows.contains(&r.id))
                .filter(|r| !source::exists(Path::new(&paths::join(&root.path, &r.rel_path))))
                .map(|r| r.id.clone())
                .collect();
            if !gone.is_empty() {
                let mut tx = self.store.write().await?;
                let assets = index_db::mark_missing(&mut tx, &gone).await?;
                tx.commit().await.map_err(StoreError::from)?;
                inc(&counters.missing, gone.len() as u32);
                let mut cs = ChangeSet::default();
                for a in assets {
                    cs.add(EntityKind::Asset, a);
                }
                cs.kind(EntityKind::File);
                on_progress(&counters.report(started, analyzed), cs);
            }
            if scope == Scope::All {
                self.store.mark_scanned(&root.id).await?;
            }
        }

        let mut report = counters.report(started, analyzed);
        report.error_list = walk_errors;
        report.cancelled = cancelled;
        report.added = added;
        Ok(report)
    }

    async fn commit(
        &self,
        root: &RootInfo,
        outcomes: Vec<Outcome>,
        counters: &Counters,
        seen_rows: &mut HashSet<String>,
        moved_rows: &mut HashSet<String>,
        errors: &mut Vec<(String, String)>,
        added: &mut Vec<String>,
    ) -> Result<ChangeSet, ScanError> {
        let mut cs = ChangeSet::default();
        let mut touched_assets: Vec<String> = Vec::new();
        let mut cache_writes: Vec<(String, Box<Analysis>)> = Vec::new();
        // Brand-new files (not renames or moves) get the root's folder rules.
        let mut fresh: Vec<(String, String)> = Vec::new();
        let mut tx = self.store.write().await?;
        for o in outcomes {
            inc(&counters.done, 1);
            match o {
                Outcome::Cloud { found, existing } => {
                    inc(&counters.cloud_only, 1);
                    let hash = format!("cloud:{}:{}", root.id, paths::key(&found.rel));
                    let facts = AssetFacts {
                        content_hash: hash.clone(),
                        format: Some(ext_of(&found.rel)),
                        domain: Some(root.domain),
                        ..Default::default()
                    };
                    let df = disk_file(&found, None);
                    let asset_id = match existing.as_ref().and_then(|e| e.asset_id.clone()) {
                        Some(a) => a,
                        None => match self.image(&mut tx, &facts, &found.rel).await? {
                            Some((a, _)) => a,
                            None => {
                                inc(&counters.left_out, 1);
                                continue;
                            }
                        },
                    };
                    match existing {
                        Some(row) => {
                            index_db::update_file(
                                &mut tx,
                                &row.id,
                                &root.id,
                                &df,
                                row.content_hash.as_deref(),
                                "cloud_only",
                                None,
                                Some(&asset_id),
                            )
                            .await?;
                        }
                        None => {
                            index_db::insert_file(
                                &mut tx,
                                &root.id,
                                &df,
                                Some(&hash),
                                "cloud_only",
                                None,
                                Some(&asset_id),
                            )
                            .await?;
                            inc(&counters.new, 1);
                        }
                    }
                    touched_assets.push(asset_id);
                }
                Outcome::Unreadable {
                    found,
                    existing,
                    error,
                } => {
                    inc(&counters.errors, 1);
                    errors.push((found.abs.display().to_string(), error.clone()));
                    let df = disk_file(&found, None);
                    match existing {
                        Some(row) => {
                            index_db::update_file(
                                &mut tx,
                                &row.id,
                                &root.id,
                                &df,
                                row.content_hash.as_deref(),
                                "error",
                                Some(&error),
                                row.asset_id.as_deref(),
                            )
                            .await?;
                        }
                        None => {
                            // Without bytes there is no hash and no asset; the file row records the error.
                            index_db::insert_file(
                                &mut tx,
                                &root.id,
                                &df,
                                None,
                                "error",
                                Some(&error),
                                None,
                            )
                            .await?;
                        }
                    }
                }
                Outcome::Undecodable {
                    found,
                    existing,
                    identity,
                    hash,
                    status,
                    error,
                } => {
                    if status == "unsupported" {
                        inc(&counters.unsupported, 1);
                    } else {
                        inc(&counters.errors, 1);
                    }
                    errors.push((found.abs.display().to_string(), error.clone()));
                    let facts = AssetFacts {
                        content_hash: hash.clone(),
                        format: Some(ext_of(&found.rel)),
                        domain: Some(root.domain),
                        ..Default::default()
                    };
                    let is_new = existing.is_none();
                    let moved_before = moved_rows.len();
                    let rel = found.rel.clone();
                    let placed = self
                        .place(
                            &mut tx,
                            root,
                            &found,
                            existing,
                            identity.as_ref(),
                            &facts,
                            status,
                            Some(&error),
                            counters,
                            seen_rows,
                            moved_rows,
                        )
                        .await?;
                    let Some(asset) = placed else {
                        inc(&counters.left_out, 1);
                        continue;
                    };
                    if is_new && moved_rows.len() == moved_before {
                        fresh.push((asset.clone(), rel));
                    }
                    touched_assets.push(asset);
                }
                Outcome::Analyzed {
                    found,
                    existing,
                    identity,
                    analysis,
                } => {
                    let a = &analysis;
                    let facts = AssetFacts {
                        content_hash: a.content_hash.clone(),
                        width: a.info.width,
                        height: a.info.height,
                        orientation: a.info.orientation.0,
                        format: Some(a.info.format.clone()),
                        taken_at: a.taken_at.clone(),
                        camera: a.camera.clone(),
                        lens: a.lens.clone(),
                        gps_lat: a.gps_lat,
                        gps_lon: a.gps_lon,
                        phash: a.phash.clone(),
                        xmp_keywords: a
                            .xmp
                            .subjects
                            .iter()
                            .chain(&a.xmp.hierarchical)
                            .cloned()
                            .collect(),
                        title: a.xmp.title.clone(),
                        domain: Some(root.domain),
                    };
                    let is_new = existing.is_none();
                    let moved_before = moved_rows.len();
                    let rel = found.rel.clone();
                    let placed = self
                        .place(
                            &mut tx,
                            root,
                            &found,
                            existing,
                            identity.as_ref(),
                            &facts,
                            "ok",
                            None,
                            counters,
                            seen_rows,
                            moved_rows,
                        )
                        .await?;
                    let Some(asset) = placed else {
                        inc(&counters.left_out, 1);
                        continue;
                    };
                    if is_new && moved_rows.len() == moved_before {
                        fresh.push((asset.clone(), rel));
                    }
                    if let Some(rect) = analysis.piece {
                        assets::frame_piece(&mut tx, &asset, rect).await?;
                    }
                    apply_keyword_mappings(&mut tx, &asset, &facts.xmp_keywords).await?;
                    cache_writes.push((asset.clone(), analysis));
                    touched_assets.push(asset);
                }
            }
        }
        plinth_store::rules::apply_to_new(&mut tx, &root.id, &fresh).await?;
        added.extend(fresh.into_iter().map(|(asset, _)| asset));
        touched_assets.sort();
        touched_assets.dedup();
        for a in &touched_assets {
            assets::ensure_primary(&mut tx, a).await?;
            assets::refresh_sort_names(&mut tx, a).await?;
        }
        plinth_store::fts::reindex(&mut tx, &touched_assets).await?;
        // Cache images are written before commit so a visible asset always has its thumbnail.
        for (asset_id, a) in &cache_writes {
            self.write_cache(&mut tx, asset_id, a).await?;
        }
        tx.commit().await.map_err(StoreError::from)?;
        for a in touched_assets {
            cs.add(EntityKind::Asset, a);
        }
        cs.kind(EntityKind::File);
        Ok(cs)
    }

    /// Whether the library takes no new image now.
    async fn is_full(&self, conn: &mut SqliteConnection) -> Result<bool, ScanError> {
        let Some(limit) = (self.image_limit)() else {
            return Ok(false);
        };
        Ok(assets::count(conn).await? >= i64::from(limit))
    }

    /// The image with this content: the one the library has, or a new one. None: it is full.
    async fn image(
        &self,
        tx: &mut SqliteConnection,
        facts: &AssetFacts,
        rel: &str,
    ) -> Result<Option<(String, bool)>, ScanError> {
        if self.is_full(tx).await?
            && index_db::asset_by_hash(tx, &facts.content_hash)
                .await?
                .is_none()
        {
            return Ok(None);
        }
        Ok(Some(assets::upsert_asset(tx, facts, rel).await?))
    }

    /// Resolve identity and write the file + asset rows. Returns the asset id, or None when it
    /// would be a new image and the library is full.
    #[allow(clippy::too_many_arguments)]
    async fn place(
        &self,
        tx: &mut SqliteConnection,
        root: &RootInfo,
        found: &Found,
        existing: Option<FileRow>,
        identity: Option<&FileIdentity>,
        facts: &AssetFacts,
        status: &str,
        error: Option<&str>,
        counters: &Counters,
        seen_rows: &mut HashSet<String>,
        moved_rows: &mut HashSet<String>,
    ) -> Result<Option<String>, ScanError> {
        let df = disk_file(found, identity);
        let hash = facts.content_hash.as_str();

        // Same path, possibly new content.
        if let Some(row) = existing {
            seen_rows.insert(row.id.clone());
            let asset_id = match (&row.asset_id, row.content_hash.as_deref()) {
                (Some(a), Some(old)) if old == hash => {
                    assets::update_asset_facts(tx, a, facts).await?;
                    a.clone()
                }
                (Some(a), _) => {
                    // Content changed at the same path.
                    match index_db::asset_by_hash(tx, hash).await? {
                        Some(other) if &other != a => other,
                        _ => {
                            assets::update_asset_facts(tx, a, facts).await?;
                            a.clone()
                        }
                    }
                }
                (None, _) => match self.image(tx, facts, &found.rel).await? {
                    Some((a, _)) => a,
                    None => return Ok(None),
                },
            };
            index_db::update_file(
                tx,
                &row.id,
                &root.id,
                &df,
                Some(hash),
                status,
                error,
                Some(&asset_id),
            )
            .await?;
            inc(&counters.changed, 1);
            return Ok(Some(asset_id));
        }

        // Rename or move on the same volume: same Windows file ID somewhere else.
        if let Some(id) = identity
            && let Some(row) =
                index_db::file_by_identity(tx, id.volume_serial as i64, &id.file_id).await?
            && !moved_rows.contains(&row.id)
            && !self.path_of_row_exists(tx, &row).await?
        {
            let asset_id = match &row.asset_id {
                Some(a) if row.content_hash.as_deref() == Some(hash) => a.clone(),
                Some(a) => {
                    assets::update_asset_facts(tx, a, facts).await?;
                    a.clone()
                }
                None => match self.image(tx, facts, &found.rel).await? {
                    Some((a, _)) => a,
                    None => return Ok(None),
                },
            };
            index_db::update_file(
                tx,
                &row.id,
                &root.id,
                &df,
                Some(hash),
                status,
                error,
                Some(&asset_id),
            )
            .await?;
            moved_rows.insert(row.id.clone());
            inc(&counters.moved, 1);
            return Ok(Some(asset_id));
        }

        // Move across volumes: a file with this hash whose path is gone.
        let candidates: Vec<(String, String, String, Option<String>)> = sqlx::query_as(
            "SELECT f.id, ro.path, f.rel_path, f.asset_id FROM files f JOIN roots ro ON ro.id = f.root_id WHERE f.content_hash = ?",
        )
        .bind(hash)
        .fetch_all(&mut *tx)
        .await
        .map_err(StoreError::from)?;
        for (fid, rpath, rel, asset) in candidates {
            if moved_rows.contains(&fid) || source::exists(Path::new(&paths::join(&rpath, &rel))) {
                continue;
            }
            let asset_id = match asset {
                Some(a) => a,
                None => match self.image(tx, facts, &found.rel).await? {
                    Some((a, _)) => a,
                    None => return Ok(None),
                },
            };
            index_db::update_file(
                tx,
                &fid,
                &root.id,
                &df,
                Some(hash),
                status,
                error,
                Some(&asset_id),
            )
            .await?;
            moved_rows.insert(fid);
            inc(&counters.moved, 1);
            return Ok(Some(asset_id));
        }

        // A copy of a known asset, or a new asset.
        let Some((asset_id, created)) = self.image(tx, facts, &found.rel).await? else {
            return Ok(None);
        };
        index_db::insert_file(
            tx,
            &root.id,
            &df,
            Some(hash),
            status,
            error,
            Some(&asset_id),
        )
        .await?;
        if created {
            inc(&counters.new, 1);
        } else {
            inc(&counters.changed, 1);
        }
        Ok(Some(asset_id))
    }

    async fn path_of_row_exists(
        &self,
        tx: &mut SqliteConnection,
        row: &FileRow,
    ) -> Result<bool, ScanError> {
        let root: Option<String> = sqlx::query_scalar("SELECT path FROM roots WHERE id = ?")
            .bind(&row.root_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(StoreError::from)?;
        Ok(match root {
            Some(r) => source::exists(Path::new(&paths::join(&r, &row.rel_path))),
            None => false,
        })
    }

    async fn write_cache(
        &self,
        tx: &mut SqliteConnection,
        asset_id: &str,
        a: &Analysis,
    ) -> Result<(), ScanError> {
        let short = &a.content_hash[..12.min(a.content_hash.len())];
        let thumb_rel = DiskCache::relative_path(
            "thumbs",
            asset_id,
            &format!(
                "{asset_id}-{short}-{}.{}",
                self.analyze.thumb_long_edge, a.thumb.ext
            ),
        );
        if let Err(e) = self.cache.write(&thumb_rel, &a.thumb.bytes) {
            tracing::warn!("thumb cache write: {e}");
        } else {
            index_db::cache_put(
                tx,
                "thumb",
                asset_id,
                self.analyze.thumb_long_edge,
                0,
                0,
                &a.content_hash,
                &thumb_rel.to_string_lossy(),
                a.thumb.bytes.len() as u64,
            )
            .await?;
        }
        if let Some(p) = &a.preview {
            let rel = DiskCache::relative_path(
                "previews",
                asset_id,
                &format!(
                    "{asset_id}-{short}-{}.{}",
                    self.analyze.preview_long_edge, p.ext
                ),
            );
            if let Err(e) = self.cache.write(&rel, &p.bytes) {
                tracing::warn!("preview cache write: {e}");
            } else {
                index_db::cache_put(
                    tx,
                    "preview",
                    asset_id,
                    self.analyze.preview_long_edge,
                    0,
                    0,
                    &a.content_hash,
                    &rel.to_string_lossy(),
                    p.bytes.len() as u64,
                )
                .await?;
            }
        }
        Ok(())
    }
}

/// Apply saved keyword → tag mappings to an asset (source `xmp_import`).
async fn apply_keyword_mappings(
    tx: &mut SqliteConnection,
    asset_id: &str,
    keywords: &[String],
) -> Result<(), ScanError> {
    for k in keywords {
        let fold = plinth_core::text::fold(k);
        let tag: Option<String> =
            sqlx::query_scalar("SELECT tag_id FROM keyword_mappings WHERE keyword_fold = ?")
                .bind(&fold)
                .fetch_optional(&mut *tx)
                .await
                .map_err(StoreError::from)?;
        if let Some(t) = tag {
            sqlx::query("INSERT OR IGNORE INTO asset_tags (asset_id, tag_id, source, created_at) VALUES (?, ?, 'xmp_import', ?)")
                .bind(asset_id)
                .bind(t)
                .bind(plinth_core::ids::now_iso())
                .execute(&mut *tx)
                .await
                .map_err(StoreError::from)?;
        }
    }
    Ok(())
}

/// Stat helper re-exported for callers that need "is this path still there".
pub fn stat(path: &Path) -> std::io::Result<Stat> {
    source::stat(path)
}
