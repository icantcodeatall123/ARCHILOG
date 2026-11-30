//! Archilog index: roots, scanning, watching, file identity, relink.
//! Reads library roots through [`source`] and never writes them.

pub mod jobs;
pub mod priority;
pub mod relink;
pub mod roots;
pub mod scanner;
pub mod source;
pub mod walk;
pub mod watcher;

pub use scanner::{Indexer, ScanError, Scope, build_pool};
