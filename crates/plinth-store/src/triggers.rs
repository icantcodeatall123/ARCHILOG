//! Generated triggers, rebuilt at every open from `pragma_table_info`:
//! - `cap_*`: row capture for undo/redo while `capture_state.active = 1` (D-014)
//! - `cs_*`: change sequence numbers on metadata tables (sync seam)
//! - `ts_*`: tombstones for deleted metadata rows (sync seam, D-016)

use sqlx::SqliteConnection;

use crate::StoreResult;

/// Metadata tables: captured for undo, carry change_seq, write tombstones.
pub const METADATA_TABLES: &[&str] = &[
    "assets",
    "people",
    "firm_members",
    "projects",
    "project_credits",
    "asset_projects",
    "asset_credits",
    "facets",
    "tags",
    "asset_tags",
    "project_tags",
    "regions",
    "region_tags",
    "collections",
    "collection_items",
    "folder_rules",
    "exclusions",
    "keyword_mappings",
];

/// Captured for undo but not part of the metadata change feed.
pub const CAPTURE_ONLY_TABLES: &[&str] = &["files", "seed_tombstones"];

#[derive(Debug, Clone)]
pub struct TableInfo {
    pub name: String,
    pub columns: Vec<String>,
    /// Primary key columns in key order.
    pub pk: Vec<String>,
}

pub async fn table_info(conn: &mut SqliteConnection, table: &str) -> StoreResult<TableInfo> {
    let rows: Vec<(String, i64)> =
        sqlx::query_as("SELECT name, pk FROM pragma_table_info(?) ORDER BY cid")
            .bind(table)
            .fetch_all(&mut *conn)
            .await?;
    let columns = rows.iter().map(|(n, _)| n.clone()).collect();
    let mut pk: Vec<(i64, String)> = rows
        .iter()
        .filter(|(_, p)| *p > 0)
        .map(|(n, p)| (*p, n.clone()))
        .collect();
    pk.sort();
    Ok(TableInfo {
        name: table.to_string(),
        columns,
        pk: pk.into_iter().map(|(_, n)| n).collect(),
    })
}

fn json_object(cols: &[String], prefix: &str) -> String {
    let parts: Vec<String> = cols
        .iter()
        .map(|c| format!("'{c}', {prefix}.\"{c}\""))
        .collect();
    format!("json_object({})", parts.join(", "))
}

fn pk_expr(pk: &[String], prefix: &str) -> String {
    pk.iter()
        .map(|c| format!("{prefix}.\"{c}\""))
        .collect::<Vec<_>>()
        .join(" || '|' || ")
}

fn pk_match(pk: &[String], prefix: &str) -> String {
    pk.iter()
        .map(|c| format!("\"{c}\" = {prefix}.\"{c}\""))
        .collect::<Vec<_>>()
        .join(" AND ")
}

const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const BUMP: &str = "UPDATE counters SET value = value + 1 WHERE name = 'change_seq';";
const SEQ: &str = "(SELECT value FROM counters WHERE name = 'change_seq')";
const ACTIVE: &str = "(SELECT active FROM capture_state WHERE id = 1) = 1";

/// Drop and recreate all generated triggers.
pub async fn install(conn: &mut SqliteConnection) -> StoreResult<()> {
    let existing: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE type = 'trigger' AND (name LIKE 'cap\\_%' ESCAPE '\\' OR name LIKE 'cs\\_%' ESCAPE '\\' OR name LIKE 'ts\\_%' ESCAPE '\\')",
    )
    .fetch_all(&mut *conn)
    .await?;
    for name in existing {
        sqlx::query(sqlf!("DROP TRIGGER IF EXISTS \"{name}\""))
            .execute(&mut *conn)
            .await?;
    }

    for table in METADATA_TABLES.iter().chain(CAPTURE_ONLY_TABLES) {
        let info = table_info(conn, table).await?;
        let t = &info.name;
        let new_obj = json_object(&info.columns, "NEW");
        let old_obj = json_object(&info.columns, "OLD");

        // Capture for undo.
        let sql = [
            format!(
                "CREATE TRIGGER cap_i_{t} AFTER INSERT ON {t} WHEN {ACTIVE} BEGIN \
                 INSERT INTO capture_log (tbl, op, new_row) VALUES ('{t}', 'I', {new_obj}); END"
            ),
            format!(
                "CREATE TRIGGER cap_u_{t} AFTER UPDATE ON {t} WHEN {ACTIVE} BEGIN \
                 INSERT INTO capture_log (tbl, op, old_row, new_row) VALUES ('{t}', 'U', {old_obj}, {new_obj}); END"
            ),
            format!(
                "CREATE TRIGGER cap_d_{t} AFTER DELETE ON {t} WHEN {ACTIVE} BEGIN \
                 INSERT INTO capture_log (tbl, op, old_row) VALUES ('{t}', 'D', {old_obj}); END"
            ),
        ];
        for s in sql {
            sqlx::query(::sqlx::AssertSqlSafe(s.clone()))
                .execute(&mut *conn)
                .await?;
        }

        if METADATA_TABLES.contains(table) && info.columns.iter().any(|c| c == "change_seq") {
            let m_new = pk_match(&info.pk, "NEW");
            let k_new = pk_expr(&info.pk, "NEW");
            let k_old = pk_expr(&info.pk, "OLD");
            let sql = [
                format!(
                    "CREATE TRIGGER cs_i_{t} AFTER INSERT ON {t} BEGIN {BUMP} \
                     UPDATE {t} SET change_seq = {SEQ} WHERE {m_new}; \
                     DELETE FROM sync_tombstones WHERE tbl = '{t}' AND pk = {k_new}; END"
                ),
                format!(
                    "CREATE TRIGGER cs_u_{t} AFTER UPDATE ON {t} WHEN NEW.change_seq = OLD.change_seq BEGIN {BUMP} \
                     UPDATE {t} SET change_seq = {SEQ} WHERE {m_new}; END"
                ),
                format!(
                    "CREATE TRIGGER ts_d_{t} AFTER DELETE ON {t} BEGIN {BUMP} \
                     INSERT OR REPLACE INTO sync_tombstones (tbl, pk, change_seq, deleted_at) \
                     VALUES ('{t}', {k_old}, {SEQ}, {NOW}); END"
                ),
            ];
            for s in sql {
                sqlx::query(::sqlx::AssertSqlSafe(s.clone()))
                    .execute(&mut *conn)
                    .await?;
            }
        }
    }
    Ok(())
}
