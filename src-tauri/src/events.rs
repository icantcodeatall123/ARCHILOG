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

/// A command of ours in the menu bar of a Mac. The page carries it out.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Type, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MenuChoice {
    Settings,
    Add,
    Undo,
    Redo,
    Shortcuts,
}

impl MenuChoice {
    const ALL: [Self; 5] = [
        Self::Settings,
        Self::Add,
        Self::Undo,
        Self::Redo,
        Self::Shortcuts,
    ];

    pub fn id(self) -> String {
        format!("{self:?}").to_lowercase()
    }

    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|c| c.id() == id)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[tauri_specta(event_name = "plinth://menu")]
#[serde(rename_all = "camelCase")]
pub struct MenuEvent {
    pub choice: MenuChoice,
}

/// The window of a Mac goes into full screen, or comes out of it: its buttons go and come with it.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[tauri_specta(event_name = "plinth://fullscreen")]
#[serde(rename_all = "camelCase")]
pub struct FullScreenEvent {
    pub full: bool,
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
