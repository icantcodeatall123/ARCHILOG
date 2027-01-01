//! IPC commands. Thin: validate, call into the library crates, shape view models, emit events.

use std::sync::atomic::Ordering;

use plinth_core::command::{ChangeSet, Command};
use plinth_core::model::Domain;
use plinth_store::read::{
    CardView, EditState, FacetInfo, PersonInfo, ProjectInfo, TagInfo, ViewerItem,
};
use plinth_store::search::{FacetCounts, SearchRequest, SearchResult};
use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::events::emit_changed;
use crate::premium::{Feature, Premium};
use crate::settings::AppSettings;
use crate::state::{AppState, DbHealth, UndoEntry, UndoState};

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    /// The build id ("dev" for local builds).
    pub build: String,
    pub data_dir: String,
    pub cache_dir: String,
    pub logs_dir: String,
    pub library_id: String,
    pub health: DbHealth,
    /// "ask", "loaded", or "declined".
    pub starter_catalog: String,
    /// Started by the quality gate's smoke start: the frontend runs its end-to-end check.
    pub smoke: bool,
}

/// Whether an update is waiting for a restart: staged on this PC, or downloaded online.
#[tauri::command]
#[specta::specta]
pub fn update_status(app: AppHandle) -> crate::update::UpdateStatus {
    crate::update::status(&app)
}

/// Apply the staged update and restart into it.
#[tauri::command]
#[specta::specta]
pub fn restart_to_update(app: AppHandle) -> AppResult<()> {
    crate::update::restart_into_update(&app).map_err(|e| AppError::Invalid {
        message: e.to_string(),
    })
}

/// Basic facts about the running app.
#[tauri::command]
#[specta::specta]
pub async fn app_info(state: State<'_, AppState>) -> AppResult<AppInfo> {
    state.dev_delay().await;
    Ok(AppInfo {
        name: plinth_core::APP_NAME.to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        build: crate::update::BUILD_ID.to_string(),
        data_dir: state.paths.data.display().to_string(),
        cache_dir: state.paths.cache.display().to_string(),
        logs_dir: state.paths.logs.display().to_string(),
        library_id: state.store.library_id().await?,
        health: state.health.clone(),
        starter_catalog: state
            .store
            .get_meta("starter_catalog")
            .await?
            .unwrap_or_else(|| "ask".into()),
        smoke: crate::smoke::enabled(),
    })
}

/// Called by the frontend once the first screen has rendered. In smoke mode the frontend also
/// reports its end-to-end check ("image:ok", "image:none", or "image:fail ..."); a failure exits 3.
#[tauri::command]
#[specta::specta]
pub fn app_ready(app: AppHandle, report: Option<String>) {
    tracing::info!(?report, "frontend ready");
    if crate::smoke::enabled() {
        let failed = report.as_deref().is_some_and(|r| r.contains("fail"));
        eprintln!("smoke: {}", report.as_deref().unwrap_or("no report"));
        app.exit(if failed { 3 } else { 0 });
    }
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CommandResult {
    pub label: String,
    pub created: Vec<String>,
    pub changes: ChangeSet,
    /// Show undo in a toast (remove from library, delete tag, merge tags, delete box, …).
    pub destructive: bool,
    pub undo: UndoState,
}

/// Run one metadata command in one transaction. It goes on the undo stack.
#[tauri::command]
#[specta::specta]
pub async fn execute(
    app: AppHandle,
    state: State<'_, AppState>,
    command: Command,
) -> AppResult<CommandResult> {
    state.dev_delay().await;
    run(&app, &state, command).await
}

/// Run a command as an edit of the user's: on the undo stack, and followed by what depends on it.
pub async fn run(app: &AppHandle, state: &AppState, command: Command) -> AppResult<CommandResult> {
    // Back up before bulk actions (merge tags, apply a folder rule, remove starter data).
    if matches!(
        command,
        Command::MergeTags { .. } | Command::ApplyFolderRule { .. } | Command::RemoveStarterData
    ) {
        if let Err(e) =
            plinth_store::backup::create(&state.store, &state.paths.backups, "bulk").await
        {
            tracing::warn!("bulk backup failed: {e}");
        }
        let _ = plinth_store::backup::prune(&state.paths.backups, "bulk", 30);
    }
    let out = state.store.execute(&command).await?;
    let label = command.label().to_string();
    let undo = {
        let mut stack = state.undo.lock();
        stack.push(UndoEntry {
            label: label.clone(),
            rows: out.rows,
        });
        stack.state()
    };
    emit_changed(app, out.changes.clone());
    if let Some(svc) = state.index.get() {
        svc.edited(&command);
    }
    Ok(CommandResult {
        label,
        created: out.created,
        changes: out.changes,
        destructive: command.is_destructive(),
        undo,
    })
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct UndoResult {
    pub label: String,
    pub changes: ChangeSet,
    pub undo: UndoState,
}

#[tauri::command]
#[specta::specta]
pub async fn undo(app: AppHandle, state: State<'_, AppState>) -> AppResult<UndoResult> {
    let entry = state
        .undo
        .lock()
        .undo
        .pop()
        .ok_or(AppError::NothingToUndo)?;
    match state.store.undo(&entry.rows).await {
        Ok(changes) => {
            let label = entry.label.clone();
            let undo = {
                let mut s = state.undo.lock();
                s.redo.push(entry);
                s.state()
            };
            emit_changed(&app, changes.clone());
            Ok(UndoResult {
                label,
                changes,
                undo,
            })
        }
        Err(e) => Err(AppError::UndoConflict {
            message: e.to_string(),
        }),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn redo(app: AppHandle, state: State<'_, AppState>) -> AppResult<UndoResult> {
    let entry = state
        .undo
        .lock()
        .redo
        .pop()
        .ok_or(AppError::NothingToUndo)?;
    match state.store.redo(&entry.rows).await {
        Ok(changes) => {
            let label = entry.label.clone();
            let undo = {
                let mut s = state.undo.lock();
                s.undo.push(entry);
                s.state()
            };
            emit_changed(&app, changes.clone());
            Ok(UndoResult {
                label,
                changes,
                undo,
            })
        }
        Err(e) => Err(AppError::UndoConflict {
            message: e.to_string(),
        }),
    }
}

#[tauri::command]
#[specta::specta]
pub fn undo_state(state: State<'_, AppState>) -> UndoState {
    state.undo.lock().state()
}

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub async fn search(state: State<'_, AppState>, request: SearchRequest) -> AppResult<SearchResult> {
    state.dev_delay().await;
    Ok(state.store.search(&request).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn facet_counts(
    state: State<'_, AppState>,
    query: String,
    domain: Option<Domain>,
    limit: u32,
) -> AppResult<Vec<FacetCounts>> {
    state.dev_delay().await;
    Ok(state.store.facet_counts(&query, domain, limit).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn index_counts(
    state: State<'_, AppState>,
    domain: Option<Domain>,
) -> AppResult<Vec<FacetCounts>> {
    state.dev_delay().await;
    Ok(state.store.index_counts(domain).await?)
}

/// Library-wide figures for the Insights screen.
#[tauri::command]
#[specta::specta]
pub async fn library_stats(
    state: State<'_, AppState>,
    premium: State<'_, Premium>,
    domain: Option<Domain>,
) -> AppResult<plinth_store::stats::LibraryStats> {
    premium.require(Feature::Insights)?;
    state.dev_delay().await;
    Ok(state.store.library_stats(domain).await?)
}

/// Parse a query without running it. `None` when it is valid.
#[tauri::command]
#[specta::specta]
pub async fn check_query(
    state: State<'_, AppState>,
    query: String,
) -> AppResult<Option<plinth_core::query::QueryError>> {
    let mut conn = state
        .store
        .pool
        .acquire()
        .await
        .map_err(plinth_store::StoreError::from)?;
    match plinth_store::search::compile_text(&mut conn, &query).await {
        Ok(_) => Ok(None),
        Err(plinth_store::StoreError::Query(q)) => Ok(Some(q)),
        Err(e) => Err(e.into()),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn cards(
    state: State<'_, AppState>,
    kinds: String,
    ids: Vec<String>,
) -> AppResult<Vec<CardView>> {
    state.dev_delay().await;
    Ok(state.store.cards(&kinds, &ids).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn viewer_item(state: State<'_, AppState>, asset_id: String) -> AppResult<ViewerItem> {
    state.dev_delay().await;
    Ok(state.store.viewer_item(&asset_id).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn facets(state: State<'_, AppState>) -> AppResult<Vec<FacetInfo>> {
    state.dev_delay().await;
    Ok(state.store.facets().await?)
}

#[tauri::command]
#[specta::specta]
pub async fn tags(state: State<'_, AppState>, facet_id: Option<String>) -> AppResult<Vec<TagInfo>> {
    state.dev_delay().await;
    Ok(state.store.tags(facet_id.as_deref()).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn people(state: State<'_, AppState>) -> AppResult<Vec<PersonInfo>> {
    state.dev_delay().await;
    Ok(state.store.people().await?)
}

#[tauri::command]
#[specta::specta]
pub async fn person(state: State<'_, AppState>, id: String) -> AppResult<PersonInfo> {
    state.dev_delay().await;
    Ok(state.store.person(&id).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn projects(state: State<'_, AppState>) -> AppResult<Vec<ProjectInfo>> {
    state.dev_delay().await;
    Ok(state.store.projects().await?)
}

#[tauri::command]
#[specta::specta]
pub async fn project(state: State<'_, AppState>, id: String) -> AppResult<ProjectInfo> {
    state.dev_delay().await;
    Ok(state.store.project(&id).await?)
}

// ---------------------------------------------------------------------------------------------
// Starter catalog, settings, developer switches
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StarterReport {
    pub people: u32,
    pub buildings: u32,
}

/// Answer the first-run question "Load a starter catalog of architects and buildings?".
#[tauri::command]
#[specta::specta]
pub async fn starter_catalog(
    app: AppHandle,
    state: State<'_, AppState>,
    load: bool,
) -> AppResult<StarterReport> {
    if !load {
        state.store.set_meta("starter_catalog", "declined").await?;
        return Ok(StarterReport {
            people: 0,
            buildings: 0,
        });
    }
    let cat = plinth_core::catalog::default_catalog();
    let r = plinth_store::catalog::load(&state.store, &cat).await?;
    state.store.set_meta("starter_catalog", "loaded").await?;
    let mut cs = ChangeSet::default();
    cs.kind(plinth_core::command::EntityKind::Person);
    cs.kind(plinth_core::command::EntityKind::Project);
    emit_changed(&app, cs);
    Ok(StarterReport {
        people: r.people as u32,
        buildings: r.buildings as u32,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn get_settings(state: State<'_, AppState>) -> AppResult<AppSettings> {
    Ok(crate::settings::load(&state.store).await)
}

#[tauri::command]
#[specta::specta]
pub async fn set_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> AppResult<AppSettings> {
    let ms = match settings.dev_latency_ms {
        0 | 300 | 800 | 2000 => settings.dev_latency_ms,
        _ => 0,
    };
    let mut s = settings;
    s.dev_latency_ms = ms;
    crate::settings::save(&state.store, &s).await?;
    if let Some(svc) = state.index.get() {
        svc.settings_changed(&s);
        svc.follow_app_link(&s).await?;
    }
    state.dev_latency_ms.store(ms, Ordering::Relaxed);
    let mut cs = ChangeSet::default();
    cs.kind(plinth_core::command::EntityKind::Setting);
    emit_changed(&app, cs);
    Ok(s)
}

// ---------------------------------------------------------------------------------------------
// Tagging helpers and folder rules
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct TagState {
    pub tag_id: String,
    /// How many of the given images carry the tag directly.
    pub count: u32,
}

/// For batch tagging: on all, on some, or on none of the selection.
#[tauri::command]
#[specta::specta]
pub async fn tag_states(
    state: State<'_, AppState>,
    asset_ids: Vec<String>,
) -> AppResult<Vec<TagState>> {
    Ok(state
        .store
        .tag_states(&asset_ids)
        .await?
        .into_iter()
        .map(|(tag_id, count)| TagState { tag_id, count })
        .collect())
}

/// What the edit panel shows for one image or a selection: works, tags, credits, and
/// collections, each with how many of the images carry it.
#[tauri::command]
#[specta::specta]
pub async fn edit_state(
    state: State<'_, AppState>,
    asset_ids: Vec<String>,
) -> AppResult<EditState> {
    Ok(state.store.edit_state(&asset_ids).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn folder_rules(
    state: State<'_, AppState>,
) -> AppResult<Vec<plinth_store::rules::FolderRuleInfo>> {
    Ok(state.store.folder_rules().await?)
}

/// What a rule would touch, before it is saved or applied.
#[tauri::command]
#[specta::specta]
pub async fn preview_rule(
    state: State<'_, AppState>,
    root_id: String,
    path_glob: String,
) -> AppResult<plinth_store::rules::RulePreview> {
    let root = state.store.root(&root_id).await?;
    let glob = plinth_store::rules::relative_glob(&root.path, &path_glob);
    Ok(state.store.preview_rule(&root_id, &glob).await?)
}

/// Folders named like a building or an architect.
#[tauri::command]
#[specta::specta]
pub async fn suggest_rules(
    state: State<'_, AppState>,
) -> AppResult<Vec<plinth_store::rules::RuleSuggestion>> {
    Ok(state.store.suggest_rules().await?)
}

// ---- Index combinations, collections, duplicates -------------------------------------------

/// "Plans of museums" and other media × building type entries for the index.
#[tauri::command]
#[specta::specta]
pub async fn index_combinations(
    state: State<'_, AppState>,
    domain: Option<Domain>,
) -> AppResult<Vec<plinth_store::search::FacetValueCount>> {
    state.dev_delay().await;
    Ok(state.store.index_combinations(domain).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn collections(
    state: State<'_, AppState>,
) -> AppResult<Vec<plinth_store::collections::CollectionInfo>> {
    state.dev_delay().await;
    Ok(state.store.collections().await?)
}

/// A collection with its items in order (manual collections; smart ones run their query).
#[tauri::command]
#[specta::specta]
pub async fn collection(
    state: State<'_, AppState>,
    id: String,
    padding: f64,
) -> AppResult<plinth_store::collections::CollectionView> {
    state.dev_delay().await;
    Ok(state.store.collection(&id, padding).await?)
}

/// Exact and near duplicate groups. `threshold` defaults to the setting.
#[tauri::command]
#[specta::specta]
pub async fn duplicates(
    state: State<'_, AppState>,
    premium: State<'_, Premium>,
    threshold: Option<u32>,
) -> AppResult<Vec<plinth_store::collections::DuplicateGroup>> {
    premium.require(Feature::Duplicates)?;
    state.dev_delay().await;
    let t = match threshold {
        Some(t) => t,
        None => {
            crate::settings::load(&state.store)
                .await
                .duplicate_threshold
        }
    };
    Ok(state.store.duplicates(t).await?)
}

/// Open one of Plinth's own folders in Explorer: "data", "backups", "logs", or "cache".
#[tauri::command]
#[specta::specta]
pub async fn open_app_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    which: String,
) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let p = &state.paths;
    let dir = match which.as_str() {
        "data" => &p.data,
        "backups" => &p.backups,
        "logs" => &p.logs,
        "cache" => &p.cache,
        _ => {
            return Err(AppError::Invalid {
                message: format!("unknown folder {which}"),
            });
        }
    };
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::Io {
            message: e.to_string(),
        })
}

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KeywordMapping {
    pub keyword: String,
    /// `None`: the keyword is ignored.
    pub tag_id: Option<String>,
}

/// XMP keyword → tag mappings used during scans.
#[tauri::command]
#[specta::specta]
pub async fn keyword_mappings(state: State<'_, AppState>) -> AppResult<Vec<KeywordMapping>> {
    let rows: Vec<(String, Option<String>)> =
        sqlx::query_as("SELECT keyword, tag_id FROM keyword_mappings ORDER BY keyword_fold")
            .fetch_all(&state.store.pool)
            .await
            .map_err(plinth_store::StoreError::from)?;
    Ok(rows
        .into_iter()
        .map(|(keyword, tag_id)| KeywordMapping { keyword, tag_id })
        .collect())
}
