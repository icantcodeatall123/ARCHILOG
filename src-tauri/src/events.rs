//! Typed events from the backend. The frontend maps entity kinds to query keys and invalidates
//! only those.

use plinth_core::command::ChangeSet;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::Manager;
use tauri_specta::Event;

use crate::state::AppState;

/// Emitted after every committed change (commands, undo, redo, scans, jobs).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[tauri_specta(event_name = "plinth://changed")]
#[serde(rename_all = "camelCase")]
pub struct ChangedEvent {
    pub changes: ChangeSet,
}

/// Progress of background jobs (scan, thumbnails, hashes, relink).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[tauri_specta(event_name = "plinth://jobs")]
#[serde(rename_all = "camelCase")]
pub struct JobsEvent {
    pub jobs: Vec<JobProgress>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JobProgress {
    pub id: String,
    pub kind: String,
    pub status: String,
    pub label: String,
    pub root_id: Option<String>,
    pub total: u32,
    pub done: u32,
    pub errors: u32,
    pub cloud_only: u32,
    pub unsupported: u32,
    /// Not added, because the library holds as many images as it takes without premium.
    pub left_out: u32,
    pub files_per_second: f32,
    pub message: Option<String>,
}

pub fn emit_changed(app: &tauri::AppHandle, changes: ChangeSet) {
    if changes.is_empty() {
        return;
    }
    // Every change passes here, undone ones too, so here is where imported files follow (D-173).
    if let Some(service) = app.try_state::<AppState>().and_then(|s| s.index.get()) {
        service.follow(&changes);
    }
    if let Err(e) = (ChangedEvent { changes }).emit(app) {
        tracing::warn!("emit changed: {e}");
    }
}
