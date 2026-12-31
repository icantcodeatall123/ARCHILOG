//! Framing art to the piece in the photo (D-170). A scan frames what it adds; this is for images
//! that became art afterwards, and for looking again when the user asks.

use std::path::Path;

use archilog_core::command::{ChangeSet, Command, EntityKind, PieceFrame};
use archilog_core::geometry::NormRect;
use tauri::{AppHandle, State};

use crate::commands::{self, CommandResult};
use crate::error::AppResult;
use crate::indexing::IndexService;
use crate::state::AppState;

/// Edge of the image the search runs on: the grid's thumbnail, which is nearly always cached.
const LOOK_AT: u32 = 512;

/// Look for the piece in one image. None when it can't be read or it is not clear.
async fn look(svc: &IndexService, asset_id: &str) -> Option<NormRect> {
    let hash = svc.store.asset_hash(asset_id).await.ok()??;
    let cached = svc
        .store
        .cache_lookup("thumb", asset_id, LOOK_AT, 0, 0, &hash)
        .await
        .ok()?
        .and_then(|(_, rel)| svc.cache.read(Path::new(&rel)));
    let file = match cached {
        Some(_) => None,
        None => svc.store.primary_file(asset_id).await.ok()?,
    };
    tokio::task::spawn_blocking(move || {
        let small = match (cached, file) {
            (Some(bytes), _) => bytes,
            (None, Some(f)) if f.status == "ok" => {
                let bytes = archilog_index::source::read_all(Path::new(&f.path), false).ok()?;
                archilog_media::render_resized(&bytes, &f.ext, LOOK_AT, 85)
                    .ok()?
                    .bytes
            }
            _ => return None,
        };
        archilog_media::piece::find_in(&small)
    })
    .await
    .ok()?
}

/// Frame those of these images that are art without a frame. Returns what changed.
pub async fn frame_new(svc: &IndexService, asset_ids: &[String]) -> ChangeSet {
    let mut cs = ChangeSet::default();
    for id in svc.store.unframed_art(asset_ids).await.unwrap_or_default() {
        if let Some(rect) = look(svc, &id).await {
            match svc.store.frame_piece(&id, rect).await {
                Ok(()) => cs.add(EntityKind::Asset, id),
                Err(e) => tracing::warn!("could not frame {id}: {e}"),
            }
        }
    }
    cs
}

/// Find the piece again in these images, whatever frame they have now. An edit the user asked
/// for, so it can be undone. None when no piece stood clear in any of them.
#[tauri::command]
#[specta::specta]
pub async fn crop_to_piece(
    app: AppHandle,
    state: State<'_, AppState>,
    asset_ids: Vec<String>,
) -> AppResult<Option<CommandResult>> {
    let svc = crate::files::svc(&state)?;
    let mut frames = Vec::new();
    for asset_id in asset_ids {
        if let Some(rect) = look(&svc, &asset_id).await {
            frames.push(PieceFrame {
                asset_id,
                rect: Some(rect),
            });
        }
    }
    if frames.is_empty() {
        return Ok(None);
    }
    let crop = Command::SetCrop {
        frames,
        by_hand: true,
    };
    commands::run(&app, &state, crop).await.map(Some)
}
