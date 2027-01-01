//! Tag hierarchy closure table (D-015). Derived data: rebuilt after any tag tree change.

use sqlx::SqliteConnection;

use crate::StoreResult;

pub async fn rebuild(conn: &mut SqliteConnection) -> StoreResult<()> {
    sqlx::query("DELETE FROM tag_closure")
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "WITH RECURSIVE c(a, d, depth) AS (
            SELECT id, id, 0 FROM tags
            UNION ALL
            SELECT c.a, t.id, c.depth + 1 FROM c JOIN tags t ON t.parent_id = c.d WHERE c.depth < 64
         )
         INSERT OR IGNORE INTO tag_closure (ancestor_id, descendant_id, depth) SELECT a, d, depth FROM c",
    )
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// True if `candidate` is `tag` or one of its descendants (moving `tag` under it would cycle).
pub async fn is_self_or_descendant(
    conn: &mut SqliteConnection,
    tag: &str,
    candidate: &str,
) -> StoreResult<bool> {
    let n: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM tag_closure WHERE ancestor_id = ? AND descendant_id = ?",
    )
    .bind(tag)
    .bind(candidate)
    .fetch_one(&mut *conn)
    .await?;
    Ok(n > 0)
}
