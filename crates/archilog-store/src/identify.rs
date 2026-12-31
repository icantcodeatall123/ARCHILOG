//! The queue of images the user's own Claude is asked about, and what it answered (D-171). State
//! of the app, not metadata: applying an answer is a command, and that one can be undone.

use archilog_core::identify::Identification;
use archilog_core::ids::now_iso;
use archilog_core::model::Domain;
use serde::Serialize;
use specta::Type;
use sqlx::SqliteConnection;

use crate::util::placeholders;
use crate::{Store, StoreResult};

/// Where an image is in the queue: `waiting`, `running`, then one of `review` (an answer the user
/// has to look at), `applied`, `unknown` (Claude did not know the work), `failed`, `dismissed`.
#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IdentificationInfo {
    pub asset_id: String,
    pub status: String,
    /// `api` for the user's API key, `app` for their Claude app.
    pub source: Option<String>,
    pub found: Option<Identification>,
    pub error: Option<String>,
    pub model: Option<String>,
    pub requested_at: String,
    pub finished_at: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Type, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdentifyCounts {
    pub waiting: u32,
    pub review: u32,
    pub applied: u32,
    pub unknown: u32,
    pub failed: u32,
}

type Row = (
    String,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    String,
    Option<String>,
);

/// An answer that was used counts as a suggestion again when the image has no work: the user
/// undid it, and undo only knows the metadata.
const STATUS: &str = "CASE WHEN status = 'applied' AND NOT EXISTS (SELECT 1 FROM asset_projects ap WHERE ap.asset_id = identifications.asset_id) THEN 'review' ELSE status END";
/// The same, as a condition on an image `a`: it has a suggestion nobody decided on.
pub(crate) const SUGGESTED: &str = "EXISTS (SELECT 1 FROM identifications i WHERE i.asset_id = a.id AND (i.status = 'review' OR (i.status = 'applied' AND NOT EXISTS (SELECT 1 FROM asset_projects ap WHERE ap.asset_id = a.id))))";
const COLS: &str = "source, result, error, model, requested_at, finished_at";

fn info(r: Row) -> IdentificationInfo {
    IdentificationInfo {
        asset_id: r.0,
        status: r.1,
        source: r.2,
        found: r.3.as_deref().and_then(|j| serde_json::from_str(j).ok()),
        error: r.4,
        model: r.5,
        requested_at: r.6,
        finished_at: r.7,
    }
}

pub(crate) async fn load(
    conn: &mut SqliteConnection,
    asset_id: &str,
) -> StoreResult<Option<IdentificationInfo>> {
    let row: Option<Row> = sqlx::query_as(sqlf!(
        "SELECT asset_id, {STATUS}, {COLS} FROM identifications WHERE asset_id = ?"
    ))
    .bind(asset_id)
    .fetch_optional(&mut *conn)
    .await?;
    Ok(row.map(info))
}

impl Store {
    /// Put images in the queue (again). One that is being looked at right now is left alone.
    pub async fn queue_identify(&self, asset_ids: &[String]) -> StoreResult<u32> {
        let now = now_iso();
        let mut n = 0;
        let mut tx = self.write().await?;
        for id in asset_ids {
            n += sqlx::query(
                "INSERT INTO identifications (asset_id, status, requested_at)
                 SELECT id, 'waiting', ?2 FROM assets WHERE id = ?1
                 ON CONFLICT (asset_id) DO UPDATE SET status = 'waiting', source = NULL, result = NULL,
                   error = NULL, model = NULL, requested_at = ?2, finished_at = NULL
                 WHERE status <> 'running'",
            )
            .bind(id)
            .bind(&now)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        }
        tx.commit().await?;
        Ok(n as u32)
    }

    /// Take the image that has waited longest out of the queue to work on it.
    pub async fn take_waiting(&self, source: &str) -> StoreResult<Option<String>> {
        Ok(sqlx::query_scalar(
            "UPDATE identifications SET status = 'running', source = ?
             WHERE asset_id = (SELECT asset_id FROM identifications WHERE status = 'waiting' ORDER BY requested_at, asset_id LIMIT 1)
             RETURNING asset_id",
        )
        .bind(source)
        .fetch_optional(&self.pool)
        .await?)
    }

    /// Back in the queue: what was running when Archilog closed, or when the queue was stopped.
    pub async fn requeue_running(&self) -> StoreResult<()> {
        sqlx::query("UPDATE identifications SET status = 'waiting' WHERE status = 'running'")
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Empty the queue. Images with an answer keep it.
    pub async fn clear_waiting(&self) -> StoreResult<()> {
        sqlx::query("DELETE FROM identifications WHERE status IN ('waiting', 'running')")
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Note that an image is being looked at now, by a Claude the queue did not ask. What an
    /// answer adds is told from what was there by this time (see `reject_identification`).
    pub async fn begin_identify(&self, asset_id: &str, source: &str) -> StoreResult<()> {
        sqlx::query(
            "INSERT INTO identifications (asset_id, status, source, requested_at)
             SELECT id, 'running', ?, ? FROM assets WHERE id = ? ON CONFLICT (asset_id) DO NOTHING",
        )
        .bind(source)
        .bind(now_iso())
        .bind(asset_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The user sorted these images themselves: no need to ask, and no suggestion to show.
    /// Returns whether that changed anything.
    pub async fn sorted_by_hand(&self, asset_ids: &[String]) -> StoreResult<bool> {
        let mut n = 0;
        for id in asset_ids {
            n += sqlx::query(
                "UPDATE identifications SET status = 'dismissed'
                 WHERE asset_id = ? AND status NOT IN ('running', 'dismissed')",
            )
            .bind(id)
            .execute(&self.pool)
            .await?
            .rows_affected();
        }
        Ok(n > 0)
    }

    pub async fn finish_identify(
        &self,
        asset_id: &str,
        status: &str,
        source: &str,
        found: Option<&Identification>,
        error: Option<&str>,
        model: Option<&str>,
    ) -> StoreResult<()> {
        let json = found.map(serde_json::to_string).transpose()?;
        let now = now_iso();
        sqlx::query(
            "INSERT INTO identifications (asset_id, status, source, result, error, model, requested_at, finished_at)
             SELECT id, ?2, ?3, ?4, ?5, ?6, ?7, ?7 FROM assets WHERE id = ?1
             ON CONFLICT (asset_id) DO UPDATE SET status = ?2, source = ?3, result = ?4, error = ?5, model = ?6, finished_at = ?7",
        )
        .bind(asset_id)
        .bind(status)
        .bind(source)
        .bind(json)
        .bind(error)
        .bind(model)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Change only where an image is in the queue: an answer was used, or set aside.
    pub async fn set_identify_status(&self, asset_ids: &[String], status: &str) -> StoreResult<()> {
        for chunk in asset_ids.chunks(500) {
            let sql = format!(
                "UPDATE identifications SET status = ? WHERE asset_id IN ({})",
                placeholders(chunk.len())
            );
            let mut q = sqlx::query(::sqlx::AssertSqlSafe(sql)).bind(status);
            for id in chunk {
                q = q.bind(id);
            }
            q.execute(&self.pool).await?;
        }
        Ok(())
    }

    pub async fn identification(&self, asset_id: &str) -> StoreResult<Option<IdentificationInfo>> {
        let mut conn = self.pool.acquire().await?;
        load(&mut conn, asset_id).await
    }

    /// Images in one of these states, the newest answer first.
    pub async fn identifications(&self, statuses: &[&str]) -> StoreResult<Vec<IdentificationInfo>> {
        let sql = format!(
            "SELECT asset_id, {STATUS}, {COLS} FROM identifications WHERE {STATUS} IN ({}) ORDER BY coalesce(finished_at, requested_at) DESC, asset_id",
            placeholders(statuses.len())
        );
        let mut q = sqlx::query_as::<_, Row>(::sqlx::AssertSqlSafe(sql));
        for s in statuses {
            q = q.bind(*s);
        }
        Ok(q.fetch_all(&self.pool)
            .await?
            .into_iter()
            .map(info)
            .collect())
    }

    pub async fn identify_counts(&self) -> StoreResult<IdentifyCounts> {
        let rows: Vec<(String, i64)> = sqlx::query_as(sqlf!(
            "SELECT {STATUS}, COUNT(*) FROM identifications GROUP BY 1"
        ))
        .fetch_all(&self.pool)
        .await?;
        let mut c = IdentifyCounts::default();
        for (status, n) in rows {
            let n = n as u32;
            match status.as_str() {
                "waiting" | "running" => c.waiting += n,
                "review" => c.review += n,
                "applied" => c.applied += n,
                "unknown" => c.unknown += n,
                "failed" => c.failed += n,
                _ => {}
            }
        }
        Ok(c)
    }

    /// Images no one has named: in no work, not set as an element, and not asked about before.
    /// The queue comes first, in its own order, then the newest images. Images whose file can't be
    /// opened are left out, since there is nothing to look at. Also returns how many there are.
    pub async fn unidentified(
        &self,
        domain: Option<Domain>,
        limit: u32,
    ) -> StoreResult<(Vec<String>, u32)> {
        const OPEN: &str = "FROM assets a LEFT JOIN identifications i ON i.asset_id = a.id
             WHERE (?1 IS NULL OR a.domain = ?1)
               AND (i.status = 'waiting' OR (i.asset_id IS NULL AND a.anonymous = 0
                 AND NOT EXISTS (SELECT 1 FROM asset_projects ap WHERE ap.asset_id = a.id)))
               AND EXISTS (SELECT 1 FROM files f WHERE f.asset_id = a.id AND f.status = 'ok')";
        let domain = domain.map(Domain::as_str);
        let ids = sqlx::query_scalar(sqlf!(
            "SELECT a.id {OPEN}
             ORDER BY i.status IS NULL, i.requested_at, a.added_at DESC, a.id LIMIT ?2"
        ))
        .bind(domain)
        .bind(i64::from(limit))
        .fetch_all(&self.pool)
        .await?;
        let total: i64 = sqlx::query_scalar(sqlf!("SELECT COUNT(*) {OPEN}"))
            .bind(domain)
            .fetch_one(&self.pool)
            .await?;
        Ok((ids, total as u32))
    }

    pub async fn asset_domain(&self, asset_id: &str) -> StoreResult<Option<Domain>> {
        let d: Option<String> = sqlx::query_scalar("SELECT domain FROM assets WHERE id = ?")
            .bind(asset_id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(d.as_deref().and_then(Domain::parse))
    }

    /// Of these images, the ones in no work: what an automatic run asks about.
    pub async fn without_work(&self, asset_ids: &[String]) -> StoreResult<Vec<String>> {
        let mut out = Vec::new();
        for id in asset_ids {
            let free: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM assets a WHERE a.id = ? AND a.anonymous = 0
                 AND NOT EXISTS (SELECT 1 FROM asset_projects ap WHERE ap.asset_id = a.id)",
            )
            .bind(id)
            .fetch_one(&self.pool)
            .await?;
            if free > 0 {
                out.push(id.clone());
            }
        }
        Ok(out)
    }
}
