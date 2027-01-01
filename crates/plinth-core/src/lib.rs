//! Plinth domain layer. Pure Rust: no IO, no Tauri, no SQL.

pub mod catalog;
pub mod command;
pub mod facets;
pub mod geometry;
pub mod identify;
pub mod ids;
pub mod model;
pub mod naming;
pub mod paths;
pub mod query;
pub mod seams;
pub mod taxonomy;
pub mod text;

/// The display name of the app. Every UI string and path that needs the name reads it from here.
pub const APP_NAME: &str = "Plinth";
/// The app's name up to 0.4.1. Libraries, exports and saved keys from then are still found by it
/// (D-182). The only other place it is written is the installer's `windows/hooks.nsh`.
pub const OLD_NAME: &str = "Archilog";
