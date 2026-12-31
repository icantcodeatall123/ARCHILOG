//! App state shared by commands.

use std::sync::atomic::{AtomicU32, Ordering};

use archilog_store::{RowChanges, Store};
use parking_lot::Mutex;
use serde::Serialize;
use specta::Type;

use crate::paths::AppPaths;

pub const UNDO_LIMIT: usize = 200;

pub struct UndoEntry {
    pub label: String,
    pub rows: RowChanges,
}

#[derive(Default)]
pub struct UndoStack {
    pub undo: Vec<UndoEntry>,
    pub redo: Vec<UndoEntry>,
}

impl UndoStack {
    pub fn push(&mut self, entry: UndoEntry) {
        if entry.rows.is_empty() {
            return;
        }
        self.undo.push(entry);
        if self.undo.len() > UNDO_LIMIT {
            self.undo.remove(0);
        }
        self.redo.clear();
    }

    pub fn state(&self) -> UndoState {
        UndoState {
            can_undo: !self.undo.is_empty(),
            can_redo: !self.redo.is_empty(),
            undo_label: self.undo.last().map(|e| e.label.clone()),
            redo_label: self.redo.last().map(|e| e.label.clone()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct UndoState {
    pub can_undo: bool,
    pub can_redo: bool,
    pub undo_label: Option<String>,
    pub redo_label: Option<String>,
}

/// Database health found at start.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DbHealth {
    Ok,
    Damaged { message: String },
}

pub struct AppState {
    pub store: Store,
    pub paths: AppPaths,
    pub undo: Mutex<UndoStack>,
    pub dev_latency_ms: AtomicU32,
    pub health: DbHealth,
    pub index: crate::indexing::IndexHandle,
    pub cards: crate::import::CardDesk,
}

impl AppState {
    /// Developer latency switch: delay every IPC call and image request.
    pub async fn dev_delay(&self) {
        let ms = self.dev_latency_ms.load(Ordering::Relaxed);
        if ms > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(u64::from(ms))).await;
        }
    }
}
