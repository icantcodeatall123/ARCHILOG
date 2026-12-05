//! An image's color words (D-141), kept in `asset_colors` beside the image: written when its
//! file facts are, and filled on open for images indexed before there were color words. Each row
//! says which way of picking colors made the palette, so an older one can be made again (D-144).

use archilog_core::color::PALETTE_VERSION;
use sqlx::SqliteConnection;

use crate::{Store, StoreResult};

/// Write the color words for one image from dominant colors picked the current way. An image
/// with no colors keeps a row too, so it is not looked at again.
pub async fn set(conn: &mut SqliteConnection, asset_id: &str, hexes: &[String]) -> StoreResult<()> {
    let words = archilog_core::color::words(hexes);
    sqlx::query(
        "INSERT INTO asset_colors (asset_id, words, version) VALUES (?, ?, ?)
         ON CONFLICT(asset_id) DO UPDATE SET words = excluded.words, version = excluded.version",
    )
    .bind(asset_id)
    .bind(if words.is_empty() {
        " ".to_string()
    } else {
        words
    })
    .bind(PALETTE_VERSION)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Fill the color words of every image that has dominant colors but no words yet, in batches.
/// The palettes are the ones already stored, so the rows are marked as the first way of picking.
/// Returns how many were filled.
pub async fn fill_missing(conn: &mut SqliteConnection) -> StoreResult<u64> {
    let mut filled = 0;
    loop {
        let rows: Vec<(String, String)> = sqlx::query_as(
            "SELECT a.id, a.dominant_colors FROM assets a
             WHERE a.dominant_colors <> '[]'
               AND NOT EXISTS (SELECT 1 FROM asset_colors c WHERE c.asset_id = a.id)
             LIMIT 2000",
        )
        .fetch_all(&mut *conn)
        .await?;
        if rows.is_empty() {
            return Ok(filled);
        }
        let mut wrote = 0;
        for (id, json) in rows {
            let hexes: Vec<String> = serde_json::from_str(&json).unwrap_or_default();
            // An image whose colors name nothing still gets a row, so it is not read again.
            let words = archilog_core::color::words(&hexes);
            sqlx::query(
                "INSERT OR REPLACE INTO asset_colors (asset_id, words, version) VALUES (?, ?, 1)",
            )
            .bind(&id)
            .bind(if words.is_empty() {
                " ".to_string()
            } else {
                words
            })
            .execute(&mut *conn)
            .await?;
            wrote += 1;
        }
        filled += wrote;
    }
}

impl Store {
    /// Images whose palette was picked an older way (or never), after `after` in id order:
    /// their id and content hash.
    pub async fn palette_stale(
        &self,
        after: &str,
        limit: u32,
    ) -> StoreResult<Vec<(String, String)>> {
        Ok(sqlx::query_as(
            "SELECT a.id, a.content_hash FROM assets a
             LEFT JOIN asset_colors c ON c.asset_id = a.id
             WHERE a.id > ? AND coalesce(c.version, 0) < ?
             ORDER BY a.id LIMIT ?",
        )
        .bind(after)
        .bind(PALETTE_VERSION)
        .bind(i64::from(limit))
        .fetch_all(&self.pool)
        .await?)
    }

    /// Replace an image's palette with one picked the current way. Derived from the file, like
    /// the scan's own facts: not an edit, so not on the undo stack.
    pub async fn palette_refresh(&self, asset_id: &str, hexes: &[String]) -> StoreResult<()> {
        let mut tx = self.write().await?;
        sqlx::query("UPDATE assets SET dominant_colors = ? WHERE id = ?")
            .bind(serde_json::to_string(hexes)?)
            .bind(asset_id)
            .execute(&mut *tx)
            .await?;
        set(&mut tx, asset_id, hexes).await?;
        tx.commit().await?;
        Ok(())
    }
}
