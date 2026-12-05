//! Archilog domain layer. Pure Rust: no IO, no Tauri, no SQL.

pub mod catalog;
pub mod color;
pub mod command;
pub mod facets;
pub mod geometry;
pub mod ids;
pub mod model;
pub mod query;
pub mod seams;
pub mod taxonomy;
pub mod text;

/// The display name of the app. Every UI string and path that needs the name reads it from here.
pub const APP_NAME: &str = "Archilog";
