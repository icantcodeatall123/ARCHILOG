//! Full-text index: one FTS5 row per asset with file and folder names, title, note, building
//! names and aliases, people names and aliases, tag names and aliases (direct, inherited from
//! buildings, from boxes, plus their ancestors), and box labels and notes. Accent and case
//! folding come from the `unicode61 remove_diacritics 2` tokenizer.

use sqlx::SqliteConnection;

use crate::StoreResult;
use crate::capture::RowChanges;
use crate::util::placeholders;

/// Assets whose index text may have changed because of these row changes.
pub async fn affected_assets(
    conn: &mut SqliteConnection,
    changes: &RowChanges,
) -> StoreResult<Vec<String>> {
    let mut ids: Vec<String> = Vec::new();
    let mut push = |v: Vec<String>| {
        for id in v {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
    };
    push(changes.values("assets", "id"));
    for t in [
        "asset_tags",
        "asset_projects",
        "asset_credits",
        "regions",
        "files",
    ] {
        push(changes.values(t, "asset_id"));
    }
    push(changes.values("collection_items", "asset_id"));

    let regions = changes.values("region_tags", "region_id");
    push(
        query_ids(
            conn,
            "SELECT asset_id FROM regions WHERE id IN ({})",
            &regions,
        )
        .await?,
    );

    let mut projects = changes.values("projects", "id");
    for t in ["project_tags", "project_credits", "asset_projects"] {
        projects.extend(changes.values(t, "project_id"));
    }
    let people: Vec<String> = changes
        .values("people", "id")
        .into_iter()
        .chain(changes.values("project_credits", "person_id"))
        .chain(changes.values("asset_credits", "person_id"))
        .collect();
    projects.extend(
        query_ids(
            conn,
            "SELECT project_id FROM project_credits WHERE person_id IN ({})",
            &people,
        )
        .await?,
    );
    push(
        query_ids(
            conn,
            "SELECT asset_id FROM asset_credits WHERE person_id IN ({})",
            &people,
        )
        .await?,
    );
    push(
        query_ids(
            conn,
            "SELECT asset_id FROM asset_projects WHERE project_id IN ({})",
            &projects,
        )
        .await?,
    );

    let tags = changes.values("tags", "id");
    if !tags.is_empty() {
        // The closure has a depth-0 row for every tag, so this includes the tags themselves.
        let sql = "WITH t AS (SELECT descendant_id AS id FROM tag_closure WHERE ancestor_id IN ({}))
             SELECT asset_id FROM asset_tags WHERE tag_id IN (SELECT id FROM t)
             UNION SELECT ap.asset_id FROM project_tags pt JOIN asset_projects ap ON ap.project_id = pt.project_id WHERE pt.tag_id IN (SELECT id FROM t)
             UNION SELECT r.asset_id FROM region_tags rt JOIN regions r ON r.id = rt.region_id WHERE rt.tag_id IN (SELECT id FROM t)";
        let sql = sql.replace("{}", &placeholders(tags.len()));
        let mut q = sqlx::query_scalar::<_, String>(::sqlx::AssertSqlSafe(sql.clone()));
        for t in &tags {
            q = q.bind(t);
        }
        push(q.fetch_all(&mut *conn).await?);
    }
    Ok(ids)
}

async fn query_ids(
    conn: &mut SqliteConnection,
    sql: &str,
    ids: &[String],
) -> StoreResult<Vec<String>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let sql = sql.replace("{}", &placeholders(ids.len()));
    let mut q = sqlx::query_scalar::<_, String>(::sqlx::AssertSqlSafe(sql.clone()));
    for id in ids {
        q = q.bind(id);
    }
    Ok(q.fetch_all(&mut *conn).await?)
}

const BODY_SQL: &str = "
SELECT a.id,
  coalesce(a.title, '') || ' ' || coalesce(a.note, '') || ' ' ||
  coalesce((SELECT group_concat(f.rel_path, ' ') FROM files f WHERE f.asset_id = a.id), '') || ' ' ||
  coalesce((SELECT group_concat(p.name || ' ' || replace(p.aliases_fold, ' | ', ' '), ' ')
            FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id), '') || ' ' ||
  coalesce((SELECT group_concat(coalesce(p.medium, '') || ' ' || coalesce(p.held_at, ''), ' ')
            FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id), '') || ' ' ||
  coalesce((SELECT group_concat(p.city || ' ' || coalesce(p.country, ''), ' ')
            FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id), '') || ' ' ||
  coalesce((SELECT group_concat(pe.name || ' ' || replace(pe.aliases_fold, ' | ', ' '), ' ')
            FROM asset_projects ap JOIN project_credits pc ON pc.project_id = ap.project_id
            JOIN people pe ON pe.id = pc.person_id WHERE ap.asset_id = a.id), '') || ' ' ||
  coalesce((SELECT group_concat(pe.name || ' ' || replace(pe.aliases_fold, ' | ', ' '), ' ')
            FROM asset_credits ac JOIN people pe ON pe.id = ac.person_id WHERE ac.asset_id = a.id), '') || ' ' ||
  coalesce((SELECT group_concat(t.name || ' ' || replace(t.aliases_fold, ' | ', ' '), ' ') FROM tags t WHERE t.id IN (
      SELECT tc.ancestor_id FROM tag_closure tc WHERE tc.descendant_id IN (
        SELECT tag_id FROM asset_tags WHERE asset_id = a.id
        UNION SELECT pt.tag_id FROM project_tags pt JOIN asset_projects ap ON ap.project_id = pt.project_id WHERE ap.asset_id = a.id
        UNION SELECT rt.tag_id FROM region_tags rt JOIN regions r ON r.id = rt.region_id WHERE r.asset_id = a.id))), '') || ' ' ||
  coalesce((SELECT group_concat(coalesce(r.label, '') || ' ' || coalesce(r.note, ''), ' ') FROM regions r WHERE r.asset_id = a.id), '')
FROM assets a WHERE a.id IN ({})";

/// Rebuild the FTS rows for these assets (deleted assets lose their row).
pub async fn reindex(conn: &mut SqliteConnection, asset_ids: &[String]) -> StoreResult<()> {
    for chunk in asset_ids.chunks(400) {
        let ph = placeholders(chunk.len());
        let mut del = sqlx::query(sqlf!("DELETE FROM assets_fts WHERE asset_id IN ({ph})"));
        for id in chunk {
            del = del.bind(id);
        }
        del.execute(&mut *conn).await?;

        let sql = BODY_SQL.replace("{}", &ph);
        let mut q = sqlx::query_as::<_, (String, String)>(::sqlx::AssertSqlSafe(sql.clone()));
        for id in chunk {
            q = q.bind(id);
        }
        let rows = q.fetch_all(&mut *conn).await?;
        for (id, body) in rows {
            // Folder separators become spaces so folder names are searchable words.
            let body = body.replace(['\\', '/', '_', '.'], " ");
            sqlx::query("INSERT INTO assets_fts (asset_id, body) VALUES (?, ?)")
                .bind(id)
                .bind(body)
                .execute(&mut *conn)
                .await?;
        }
    }
    Ok(())
}

/// Rebuild the whole index (after an import or a restore).
pub async fn reindex_all(conn: &mut SqliteConnection) -> StoreResult<()> {
    let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM assets")
        .fetch_all(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM assets_fts")
        .execute(&mut *conn)
        .await?;
    reindex(conn, &ids).await
}

/// Turn user text into an FTS5 MATCH expression. Bare words become prefix terms; phrases stay
/// phrases. Quotes inside terms are dropped so user input can't break the syntax.
pub fn match_expr(text: &str, prefix: bool) -> String {
    let clean: String = text
        .chars()
        .map(|c| if c == '"' { ' ' } else { c })
        .collect();
    let words: Vec<&str> = clean.split_whitespace().collect();
    if words.is_empty() {
        return "\"\"".into();
    }
    if prefix {
        words
            .iter()
            .map(|w| format!("\"{w}\"*"))
            .collect::<Vec<_>>()
            .join(" AND ")
    } else {
        format!("\"{}\"", words.join(" "))
    }
}
