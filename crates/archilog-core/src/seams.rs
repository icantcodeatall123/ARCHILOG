//! Future seams: designed now, not built. See docs/ARCHITECTURE.md.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::geometry::NormRect;

/// A suggested tag or box from a local model. Suggestions always need the user's approval.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    pub tag_id: String,
    pub rect: Option<NormRect>,
    pub confidence: f32,
}

/// Input for a suggester: the asset id and a path to a decoded preview in the app cache.
#[derive(Debug, Clone)]
pub struct SuggestInput {
    pub asset_id: String,
    pub preview_path: std::path::PathBuf,
}

/// A local tag and box suggester (for example a CLIP or detection model through ONNX Runtime).
/// Local only, no cloud. Not implemented yet.
pub trait Suggester: Send + Sync {
    fn name(&self) -> &str;
    fn suggest(&self, input: &SuggestInput) -> Result<Vec<Suggestion>, String>;
}

/// A source of assets other than image files (for example pages of a PDF drawing set).
pub trait AssetSource: Send + Sync {
    /// File extensions this source handles (lowercase, no dot).
    fn extensions(&self) -> &[&str];
    /// Number of assets inside one file (pages, sheets).
    fn count(&self, bytes: &[u8]) -> Result<u32, String>;
}
