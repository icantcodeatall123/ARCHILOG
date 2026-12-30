//! Archilog index: roots, scanning, watching, file identity, relink.
//! Reads library roots through [`source`]. Only [`filing`] writes in them, and only for photos
//! Archilog brought in itself (D-172).

pub mod cards;
pub mod filing;
pub mod homes;
pub mod jobs;
pub mod priority;
pub mod relink;
pub mod roots;
pub mod scanner;
pub mod source;
pub mod walk;
pub mod watcher;

pub use scanner::{Indexer, ScanError, Scope, build_pool};
