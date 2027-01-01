//! Row-level changesets for undo and redo (D-014). While a command runs, generated triggers log
//! every insert, update, and delete on metadata tables. The log becomes a [`RowChanges`]; undo
//! applies it backward, redo forward.

use std::collections::{BTreeMap, HashMap};

use serde_json::{Map, Value};
use sqlx::SqliteConnection;

use crate::StoreResult;
use crate::triggers::{TableInfo, table_info};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Insert,
    Update,
    Delete,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RowChange {
    pub table: String,
    pub op: Op,
    /// Full row before (update, delete).
    pub old: Option<Map<String, Value>>,
    /// Full row after (insert, update).
    pub new: Option<Map<String, Value>>,
}

/// The inverse of a command: every row it touched, in order.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct RowChanges {
    pub rows: Vec<RowChange>,
}

impl RowChanges {
    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }

    /// Ids of rows in `table` (by column) that this changeset touched, from old and new images.
    pub fn values(&self, table: &str, column: &str) -> Vec<String> {
        let mut out = Vec::new();
        for r in self.rows.iter().filter(|r| r.table == table) {
            for img in [&r.old, &r.new].into_iter().flatten() {
                if let Some(Value::String(s)) = img.get(column)
                    && !out.contains(s)
                {
                    out.push(s.clone());
                }
            }
        }
        out
    }

    pub fn touches(&self, table: &str) -> bool {
        self.rows.iter().any(|r| r.table == table)
    }
}

/// Columns that never count as a user change.
const IGNORED: &[&str] = &["change_seq"];

pub async fn begin_capture(conn: &mut SqliteConnection) -> StoreResult<()> {
    sqlx::query("DELETE FROM capture_log")
        .execute(&mut *conn)
        .await?;
    sqlx::query("UPDATE capture_state SET active = 1 WHERE id = 1")
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// Stop capturing and return the captured changes, with no-op updates dropped.
pub async fn end_capture(conn: &mut SqliteConnection) -> StoreResult<RowChanges> {
    sqlx::query("UPDATE capture_state SET active = 0 WHERE id = 1")
        .execute(&mut *conn)
        .await?;
    let rows: Vec<(String, String, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT tbl, op, old_row, new_row FROM capture_log ORDER BY seq")
            .fetch_all(&mut *conn)
            .await?;
    sqlx::query("DELETE FROM capture_log")
        .execute(&mut *conn)
        .await?;

    let parse = |s: Option<String>| -> Option<Map<String, Value>> {
        s.and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| match v {
                Value::Object(m) => Some(m),
                _ => None,
            })
    };
    let mut out = Vec::with_capacity(rows.len());
    for (tbl, op, old, new) in rows {
        let op = match op.as_str() {
            "I" => Op::Insert,
            "U" => Op::Update,
            _ => Op::Delete,
        };
        let old = parse(old);
        let new = parse(new);
        if op == Op::Update
            && let (Some(o), Some(n)) = (&old, &new)
            && changed_columns(o, n).is_empty()
        {
            continue;
        }
        out.push(RowChange {
            table: tbl,
            op,
            old,
            new,
        });
    }
    Ok(RowChanges { rows: out })
}

fn changed_columns<'a>(old: &'a Map<String, Value>, new: &'a Map<String, Value>) -> Vec<&'a str> {
    old.iter()
        .filter(|(k, v)| !IGNORED.contains(&k.as_str()) && new.get(*k) != Some(*v))
        .map(|(k, _)| k.as_str())
        .collect()
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Backward,
    Forward,
}

/// Apply a changeset backward (undo) or forward (redo) inside the caller's transaction.
/// Foreign keys are deferred to commit so row order does not matter.
pub async fn apply(
    conn: &mut SqliteConnection,
    changes: &RowChanges,
    dir: Direction,
) -> StoreResult<()> {
    sqlx::query("PRAGMA defer_foreign_keys = ON")
        .execute(&mut *conn)
        .await?;
    let mut infos: HashMap<String, TableInfo> = HashMap::new();
    let mut ordered: Vec<&RowChange> = changes.rows.iter().collect();
    if dir == Direction::Backward {
        ordered.reverse();
    }
    for change in ordered {
        if !infos.contains_key(&change.table) {
            let info = table_info(conn, &change.table).await?;
            infos.insert(change.table.clone(), info);
        }
        let info = &infos[&change.table];
        match (change.op, dir) {
            (Op::Insert, Direction::Backward) | (Op::Delete, Direction::Forward) => {
                let img = change.new.as_ref().or(change.old.as_ref());
                if let Some(img) = img {
                    delete_row(conn, info, img).await?;
                }
            }
            (Op::Delete, Direction::Backward) | (Op::Insert, Direction::Forward) => {
                let img = change.old.as_ref().or(change.new.as_ref());
                if let Some(img) = img {
                    insert_row(conn, info, img).await?;
                }
            }
            (Op::Update, _) => {
                if let (Some(old), Some(new)) = (&change.old, &change.new) {
                    let (from, to) = match dir {
                        Direction::Backward => (new, old),
                        Direction::Forward => (old, new),
                    };
                    update_row(conn, info, from, to).await?;
                }
            }
        }
    }
    Ok(())
}

fn bind_value<'q>(
    q: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments>,
    v: &Value,
) -> sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments> {
    match v {
        Value::Null => q.bind(None::<String>),
        Value::Bool(b) => q.bind(i64::from(*b)),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                q.bind(i)
            } else {
                q.bind(n.as_f64().unwrap_or(0.0))
            }
        }
        Value::String(s) => q.bind(s.clone()),
        other => q.bind(other.to_string()),
    }
}

async fn delete_row(
    conn: &mut SqliteConnection,
    info: &TableInfo,
    img: &Map<String, Value>,
) -> StoreResult<()> {
    let where_sql = info
        .pk
        .iter()
        .map(|c| format!("\"{c}\" = ?"))
        .collect::<Vec<_>>()
        .join(" AND ");
    let sql = format!("DELETE FROM \"{}\" WHERE {where_sql}", info.name);
    let mut q = sqlx::query(::sqlx::AssertSqlSafe(sql.clone()));
    for c in &info.pk {
        q = bind_value(q, img.get(c).unwrap_or(&Value::Null));
    }
    q.execute(&mut *conn).await?;
    Ok(())
}

async fn insert_row(
    conn: &mut SqliteConnection,
    info: &TableInfo,
    img: &Map<String, Value>,
) -> StoreResult<()> {
    let cols: Vec<&String> = info
        .columns
        .iter()
        .filter(|c| img.contains_key(*c))
        .collect();
    let col_sql = cols
        .iter()
        .map(|c| format!("\"{c}\""))
        .collect::<Vec<_>>()
        .join(", ");
    let ph = vec!["?"; cols.len()].join(", ");
    // Plain INSERT: a conflict means the library changed since; the whole undo rolls back.
    let sql = format!("INSERT INTO \"{}\" ({col_sql}) VALUES ({ph})", info.name);
    let mut q = sqlx::query(::sqlx::AssertSqlSafe(sql.clone()));
    for c in cols {
        q = bind_value(q, &img[c]);
    }
    q.execute(&mut *conn).await?;
    Ok(())
}

async fn update_row(
    conn: &mut SqliteConnection,
    info: &TableInfo,
    from: &Map<String, Value>,
    to: &Map<String, Value>,
) -> StoreResult<()> {
    let changed: BTreeMap<&str, &Value> = to
        .iter()
        .filter(|(k, v)| {
            !IGNORED.contains(&k.as_str()) && !info.pk.contains(k) && from.get(*k) != Some(*v)
        })
        .map(|(k, v)| (k.as_str(), v))
        .collect();
    if changed.is_empty() {
        return Ok(());
    }
    let set_sql = changed
        .keys()
        .map(|c| format!("\"{c}\" = ?"))
        .collect::<Vec<_>>()
        .join(", ");
    let where_sql = info
        .pk
        .iter()
        .map(|c| format!("\"{c}\" = ?"))
        .collect::<Vec<_>>()
        .join(" AND ");
    let sql = format!("UPDATE \"{}\" SET {set_sql} WHERE {where_sql}", info.name);
    let mut q = sqlx::query(::sqlx::AssertSqlSafe(sql.clone()));
    for v in changed.values() {
        q = bind_value(q, v);
    }
    for c in &info.pk {
        q = bind_value(q, to.get(c).unwrap_or(&Value::Null));
    }
    q.execute(&mut *conn).await?;
    Ok(())
}
