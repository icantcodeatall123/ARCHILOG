//! Typed errors that cross IPC as a discriminated union (`kind` + fields).

use serde::Serialize;
use specta::Type;

#[derive(Debug, thiserror::Error, Serialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AppError {
    #[error("not found: {entity} {id}")]
    NotFound { entity: String, id: String },
    #[error("invalid input: {message}")]
    Invalid { message: String },
    #[error("query error at {start}..{end}: {message}")]
    Query {
        message: String,
        start: u32,
        end: u32,
    },
    #[error("file missing: {path}")]
    FileMissing { path: String },
    #[error("root offline: {root}")]
    RootOffline { root: String },
    #[error("database error: {message}")]
    Database { message: String },
    #[error("io error: {message}")]
    Io { message: String },
    #[error("internal error: {message}")]
    Internal { message: String },
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        Self::Io {
            message: e.to_string(),
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;
