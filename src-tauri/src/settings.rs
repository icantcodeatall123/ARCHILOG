//! User settings, stored as one JSON value in the `settings` table.

use std::collections::BTreeMap;

use archilog_store::Store;
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    /// "light" (default, Orderful), "dark", or "system".
    pub theme: String,
    /// "system" (follow Windows), "reduce", or "full".
    pub reduced_motion: String,
    pub ui_scale: f32,
    pub captions: bool,
    /// Padding when a snip is copied or exported: 0, 0.05, 0.1, 0.2, or 0.35 of its size.
    pub crop_padding: f64,
    /// How much of the photo shows, faded, around a snip in results: 0 (none), 0.25, 0.5, or 1
    /// (the whole image).
    pub snip_context: f64,
    pub thumb_size: u32,
    pub preview_size: u32,
    pub hide_empty_index_values: bool,
    pub index_hover_preview: bool,
    pub cache_limit_gb: f32,
    /// "justified", "uniform", or "list".
    pub grid_view: String,
    /// Target row height or tile size in px.
    pub grid_size: u32,
    pub show_folder_tree: bool,
    /// Perceptual hash distance (0..64) for near duplicates.
    pub duplicate_threshold: u32,
    /// Shortcut overrides: action id → key combo.
    pub shortcuts: BTreeMap<String, String>,
    /// Pinned tag ids for quick tagging.
    pub pinned_tags: Vec<String>,
    pub file_types: Vec<String>,
    /// Developer: 0, 300, 800, or 2000 ms added to every IPC call and image request.
    pub dev_latency_ms: u32,
    /// The getting-started walkthrough was finished or skipped (it opens once on first run).
    pub tour_done: bool,
    /// What the library shows: "both", "art", or "architecture" (D-169).
    pub library_domain: String,
    /// Frame new art to the piece when the photo shows more than the piece (D-170).
    pub crop_new_art: bool,
    /// The model the user's own Claude key is used with (D-171).
    pub claude_model: String,
    pub identify_new_art: bool,
    pub identify_new_architecture: bool,
    /// Set the work without asking when Claude is sure of it.
    pub file_sure_answers: bool,
    /// Let the Claude app on this computer reach the running app (D-172).
    pub claude_app_link: bool,
    /// Where imported photos go (D-173). None: Art and Architecture in the Documents folder.
    pub art_folder: Option<String>,
    pub architecture_folder: Option<String>,
    /// Take photos off the card once their copy is checked, instead of leaving them on it.
    pub import_moves: bool,
    /// Rename imported photos, and keep them in a folder per work, once their work is set.
    pub file_by_work: bool,
    pub art_folder_pattern: String,
    pub art_file_pattern: String,
    pub architecture_folder_pattern: String,
    pub architecture_file_pattern: String,
}

/// The folder and file name of a work, until the user sets their own (D-173).
pub const DEFAULT_PATTERN: &str = "{artist} - {title} ({year})";
pub const DEFAULT_BUILDING_PATTERN: &str = "{architect} - {title} ({year})";
pub const DEFAULT_MODEL: &str = "claude-opus-5-6";

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "light".into(),
            reduced_motion: "system".into(),
            ui_scale: 1.0,
            captions: true,
            crop_padding: 0.05,
            snip_context: 0.5,
            thumb_size: 512,
            preview_size: 2560,
            hide_empty_index_values: false,
            index_hover_preview: true,
            cache_limit_gb: 5.0,
            grid_view: "justified".into(),
            grid_size: 220,
            show_folder_tree: false,
            duplicate_threshold: 8,
            shortcuts: BTreeMap::new(),
            pinned_tags: vec![],
            file_types: default_file_types(),
            dev_latency_ms: 0,
            tour_done: false,
            library_domain: "both".into(),
            crop_new_art: true,
            claude_model: DEFAULT_MODEL.into(),
            identify_new_art: true,
            identify_new_architecture: false,
            file_sure_answers: true,
            claude_app_link: false,
            art_folder: None,
            architecture_folder: None,
            import_moves: true,
            file_by_work: true,
            art_folder_pattern: DEFAULT_PATTERN.into(),
            art_file_pattern: DEFAULT_PATTERN.into(),
            architecture_folder_pattern: DEFAULT_BUILDING_PATTERN.into(),
            architecture_file_pattern: DEFAULT_BUILDING_PATTERN.into(),
        }
    }
}

const APP_SEEN: &str = "claude_app_seen";

/// Whether a Claude app has ever called (D-172). Kept apart from the user's own settings, which
/// the window saves as a whole and would write over.
pub async fn app_seen(store: &Store) -> bool {
    sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM settings WHERE key = ?")
        .bind(APP_SEEN)
        .fetch_one(&store.pool)
        .await
        .is_ok_and(|n| n > 0)
}

pub async fn save_app_seen(store: &Store) {
    let _ = sqlx::query("INSERT OR IGNORE INTO settings (key, value) VALUES (?, 'true')")
        .bind(APP_SEEN)
        .execute(&store.pool)
        .await;
}

pub fn default_file_types() -> Vec<String> {
    [
        "jpg", "jpeg", "png", "webp", "tif", "tiff", "gif", "bmp", "heic", "heif", "avif",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

pub async fn load(store: &Store) -> AppSettings {
    let raw: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = 'app'")
        .fetch_optional(&store.pool)
        .await
        .ok()
        .flatten();
    raw.and_then(|r| serde_json::from_str(&r).ok())
        .unwrap_or_default()
}

pub async fn save(store: &Store, s: &AppSettings) -> Result<(), archilog_store::StoreError> {
    sqlx::query("INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(serde_json::to_string(s)?)
        .execute(&store.pool)
        .await?;
    Ok(())
}
