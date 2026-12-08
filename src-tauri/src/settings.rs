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
    /// The library sidebar's sections in the order the user put them (facet keys), saved whole
    /// once they arrange it. Empty: the default order. A section not named here (a facet made
    /// later) takes its default place and default visibility (D-145).
    pub sidebar_order: Vec<String>,
    /// Sections of `sidebar_order` the user turned off.
    pub sidebar_hidden: Vec<String>,
}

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
            sidebar_order: vec![],
            sidebar_hidden: vec![],
        }
    }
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
