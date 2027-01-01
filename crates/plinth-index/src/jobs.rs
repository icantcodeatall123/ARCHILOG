//! Job control and progress. Jobs are rows in the `jobs` table so they resume after a restart.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Instant;

use plinth_core::ids::{new_id, now_iso};
use plinth_store::Store;
use serde::{Deserialize, Serialize};

/// Pause and cancel flags shared with a running job.
#[derive(Clone, Default)]
pub struct JobControl {
    inner: Arc<Ctl>,
}

#[derive(Default)]
struct Ctl {
    paused: AtomicBool,
    cancelled: AtomicBool,
}

impl JobControl {
    pub fn pause(&self) {
        self.inner.paused.store(true, Ordering::SeqCst);
    }
    pub fn resume(&self) {
        self.inner.paused.store(false, Ordering::SeqCst);
    }
    pub fn cancel(&self) {
        self.inner.cancelled.store(true, Ordering::SeqCst);
    }
    pub fn is_paused(&self) -> bool {
        self.inner.paused.load(Ordering::SeqCst)
    }
    pub fn is_cancelled(&self) -> bool {
        self.inner.cancelled.load(Ordering::SeqCst)
    }
    /// Wait while paused. Returns false when cancelled.
    pub async fn checkpoint(&self) -> bool {
        while self.is_paused() && !self.is_cancelled() {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        !self.is_cancelled()
    }
}

/// Live counters for a scan.
#[derive(Debug, Default)]
pub struct Counters {
    pub found: AtomicU32,
    pub done: AtomicU32,
    pub errors: AtomicU32,
    pub cloud_only: AtomicU32,
    pub unsupported: AtomicU32,
    pub new: AtomicU32,
    pub changed: AtomicU32,
    pub moved: AtomicU32,
    pub missing: AtomicU32,
    pub unchanged: AtomicU32,
    pub left_out: AtomicU32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ScanReport {
    pub found: u32,
    pub done: u32,
    pub errors: u32,
    pub cloud_only: u32,
    pub unsupported: u32,
    pub new: u32,
    pub changed: u32,
    pub moved: u32,
    pub missing: u32,
    pub unchanged: u32,
    /// Not added, because the library is full (`Indexer::image_limit`).
    pub left_out: u32,
    /// Files analyzed (decoded) per second.
    pub files_per_second: f32,
    pub elapsed_ms: u64,
    pub error_list: Vec<(String, String)>,
    pub cancelled: bool,
    /// Images of the files that were not in the library before. Only in the last report.
    pub added: Vec<String>,
}

impl Counters {
    pub fn report(&self, started: Instant, analyzed: u32) -> ScanReport {
        let elapsed = started.elapsed();
        let secs = elapsed.as_secs_f32().max(0.001);
        let g = |a: &AtomicU32| a.load(Ordering::Relaxed);
        ScanReport {
            found: g(&self.found),
            done: g(&self.done),
            errors: g(&self.errors),
            cloud_only: g(&self.cloud_only),
            unsupported: g(&self.unsupported),
            new: g(&self.new),
            changed: g(&self.changed),
            moved: g(&self.moved),
            missing: g(&self.missing),
            unchanged: g(&self.unchanged),
            left_out: g(&self.left_out),
            files_per_second: analyzed as f32 / secs,
            elapsed_ms: elapsed.as_millis() as u64,
            error_list: vec![],
            cancelled: false,
            added: vec![],
        }
    }
}

pub fn inc(a: &AtomicU32, n: u32) {
    a.fetch_add(n, Ordering::Relaxed);
}

/// Persisted job record.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct JobRecord {
    pub id: String,
    pub kind: String,
    pub payload: serde_json::Value,
    pub status: String,
}

pub async fn create_job(
    store: &Store,
    kind: &str,
    payload: &serde_json::Value,
) -> Result<String, plinth_store::StoreError> {
    let id = new_id();
    let now = now_iso();
    sqlx::query("INSERT INTO jobs (id, kind, payload, status, created_at, updated_at) VALUES (?, ?, ?, 'queued', ?, ?)")
        .bind(&id)
        .bind(kind)
        .bind(payload.to_string())
        .bind(&now)
        .bind(&now)
        .execute(&store.pool)
        .await?;
    Ok(id)
}

pub async fn set_job(
    store: &Store,
    id: &str,
    status: &str,
    total: u32,
    done: u32,
    errors: u32,
    error: Option<&str>,
) -> Result<(), plinth_store::StoreError> {
    sqlx::query("UPDATE jobs SET status = ?, total = ?, done = ?, errors = ?, error = ?, updated_at = ? WHERE id = ?")
        .bind(status)
        .bind(i64::from(total))
        .bind(i64::from(done))
        .bind(i64::from(errors))
        .bind(error)
        .bind(now_iso())
        .bind(id)
        .execute(&store.pool)
        .await?;
    Ok(())
}

/// Jobs that were queued, running, or paused when the app last stopped.
pub async fn unfinished_jobs(store: &Store) -> Result<Vec<JobRecord>, plinth_store::StoreError> {
    let rows: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT id, kind, payload, status FROM jobs WHERE status IN ('queued', 'running', 'paused') ORDER BY created_at",
    )
    .fetch_all(&store.pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, kind, payload, status)| JobRecord {
            id,
            kind,
            payload: serde_json::from_str(&payload).unwrap_or(serde_json::Value::Null),
            status,
        })
        .collect())
}

/// Delete finished jobs older than the newest `keep`.
pub async fn prune_jobs(store: &Store, keep: u32) -> Result<(), plinth_store::StoreError> {
    sqlx::query(
        "DELETE FROM jobs WHERE status IN ('done', 'failed', 'cancelled') AND id NOT IN (SELECT id FROM jobs ORDER BY created_at DESC LIMIT ?)",
    )
    .bind(i64::from(keep))
    .execute(&store.pool)
    .await?;
    Ok(())
}
