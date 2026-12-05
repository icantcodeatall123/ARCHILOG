//! An image's color words (D-141), kept in `asset_colors` beside the image: written when its
//! file facts are, and filled on open for images indexed before there were color words.

use sqlx::SqliteConnection;

use crate::StoreResult;

/// Write the color words for one image from its dominant colors.
pub async fn set(conn: &mut SqliteConnection, asset_id: &str, hexes: &[String]) -> StoreResult<()> {
    let words = archilog_core::color::words(hexes);
    if words.is_empty() {
        sqlx::query("DELETE FROM asset_colors WHERE asset_id = ?")
            .bind(asset_id)
            .execute(&mut *conn)
            .await?;
    } else {
        sqlx::query(
            "INSERT INTO asset_colors (asset_id, words) VALUES (?, ?)
             ON CONFLICT(asset_id) DO UPDATE SET words = excluded.words",
        )
        .bind(asset_id)
        .bind(words)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// Fill the color words of every image that has dominant colors but no words yet, in batches.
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
            sqlx::query("INSERT OR REPLACE INTO asset_colors (asset_id, words) VALUES (?, ?)")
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
