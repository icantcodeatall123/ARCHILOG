//! Folder rules: map a folder glob in a root to actions (set building, add tags, add credits).
//! Tags from rules have source `folder_rule`, so they can be seen and removed.

use std::collections::HashMap;

use archilog_core::command::RuleActions;
use archilog_core::ids::now_iso;
use archilog_core::text::fold;
use globset::{GlobBuilder, GlobMatcher};
use serde::Serialize;
use specta::Type;
use sqlx::SqliteConnection;

use crate::{Store, StoreError, StoreResult};

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderRuleInfo {
    pub id: String,
    pub root_id: String,
    pub root_label: String,
    pub path_glob: String,
    pub actions: RuleActions,
    pub enabled: bool,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RulePreview {
    pub file_count: u32,
    pub asset_count: u32,
    /// Up to 20 matching relative paths.
    pub sample: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RuleSuggestion {
    pub root_id: String,
    pub root_label: String,
    /// Folder relative to the root, e.g. `Zumthor\Therme Vals`.
    pub folder: String,
    pub path_glob: String,
    pub project: Option<crate::read::NameRef>,
    pub person: Option<crate::read::NameRef>,
    pub file_count: u32,
}

/// Compile a rule glob. Rules match relative paths with backslashes or slashes, any case.
/// A bare folder (`Zumthor\Therme Vals`) means everything under it.
pub fn matcher(path_glob: &str) -> StoreResult<GlobMatcher> {
    let mut g = path_glob.trim().replace('\\', "/");
    if !g.contains('*') && !g.contains('?') {
        g = format!("{}/**", g.trim_end_matches('/'));
    }
    GlobBuilder::new(&g)
        .case_insensitive(true)
        .literal_separator(false)
        .build()
        .map(|gl| gl.compile_matcher())
        .map_err(|e| StoreError::Invalid(format!("Invalid folder pattern: {e}")))
}

/// Strip a leading root path from an absolute glob (`D:\Refs\Zumthor\**` → `Zumthor\**`).
pub fn relative_glob(root_path: &str, glob: &str) -> String {
    let r = root_path
        .trim_end_matches(['\\', '/'])
        .replace('/', "\\")
        .to_lowercase();
    let g = glob.replace('/', "\\");
    if g.to_lowercase().starts_with(&format!("{r}\\")) {
        g[r.len() + 1..].to_string()
    } else {
        g
    }
}

/// (asset id, rel path) of files under a root that match a glob.
pub async fn matching(
    conn: &mut SqliteConnection,
    root_id: &str,
    path_glob: &str,
) -> StoreResult<Vec<(String, String)>> {
    let m = matcher(path_glob)?;
    let rows: Vec<(Option<String>, String)> =
        sqlx::query_as("SELECT asset_id, rel_path FROM files WHERE root_id = ?")
            .bind(root_id)
            .fetch_all(&mut *conn)
            .await?;
    Ok(rows
        .into_iter()
        .filter(|(_, rel)| m.is_match(rel.replace('\\', "/")))
        .filter_map(|(a, rel)| a.map(|a| (a, rel)))
        .collect())
}

/// Apply actions to assets (inside the caller's transaction).
pub async fn apply_actions(
    conn: &mut SqliteConnection,
    assets: &[String],
    actions: &RuleActions,
) -> StoreResult<()> {
    let now = now_iso();
    for a in assets {
        if let Some(p) = &actions.project_id {
            sqlx::query("DELETE FROM asset_projects WHERE asset_id = ? AND project_id <> ?")
                .bind(a)
                .bind(p)
                .execute(&mut *conn)
                .await?;
            sqlx::query("INSERT OR IGNORE INTO asset_projects (asset_id, project_id, is_primary, created_at) VALUES (?, ?, 1, ?)")
                .bind(a)
                .bind(p)
                .bind(&now)
                .execute(&mut *conn)
                .await?;
        }
        for t in &actions.tag_ids {
            sqlx::query("INSERT OR IGNORE INTO asset_tags (asset_id, tag_id, source, created_at) VALUES (?, ?, 'folder_rule', ?)")
                .bind(a)
                .bind(t)
                .bind(&now)
                .execute(&mut *conn)
                .await?;
        }
        for c in &actions.credits {
            sqlx::query("INSERT OR IGNORE INTO asset_credits (asset_id, person_id, role, created_at) VALUES (?, ?, ?, ?)")
                .bind(a)
                .bind(&c.person_id)
                .bind(c.role.as_str())
                .bind(&now)
                .execute(&mut *conn)
                .await?;
        }
    }
    Ok(())
}

/// Apply the enabled rules of a root to newly scanned assets (scanner hook, not undoable).
pub async fn apply_to_new(
    conn: &mut SqliteConnection,
    root_id: &str,
    assets: &[(String, String)],
) -> StoreResult<()> {
    if assets.is_empty() {
        return Ok(());
    }
    let rules: Vec<(String, String)> = sqlx::query_as(
        "SELECT path_glob, actions FROM folder_rules WHERE root_id = ? AND enabled = 1 ORDER BY sort_order",
    )
    .bind(root_id)
    .fetch_all(&mut *conn)
    .await?;
    for (glob, actions) in rules {
        let Ok(m) = matcher(&glob) else { continue };
        let actions: RuleActions = serde_json::from_str(&actions).unwrap_or_default();
        let hits: Vec<String> = assets
            .iter()
            .filter(|(_, rel)| m.is_match(rel.replace('\\', "/")))
            .map(|(a, _)| a.clone())
            .collect();
        apply_actions(conn, &hits, &actions).await?;
    }
    Ok(())
}

impl Store {
    pub async fn folder_rules(&self) -> StoreResult<Vec<FolderRuleInfo>> {
        let rows: Vec<(String, String, String, String, String, i64, i64)> = sqlx::query_as(
            "SELECT fr.id, fr.root_id, ro.label, fr.path_glob, fr.actions, fr.enabled, fr.sort_order FROM folder_rules fr JOIN roots ro ON ro.id = fr.root_id ORDER BY ro.label, fr.sort_order",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| FolderRuleInfo {
                id: r.0,
                root_id: r.1,
                root_label: r.2,
                path_glob: r.3,
                actions: serde_json::from_str(&r.4).unwrap_or_default(),
                enabled: r.5 != 0,
                sort_order: r.6,
            })
            .collect())
    }

    /// What a rule would touch, before it is applied.
    pub async fn preview_rule(&self, root_id: &str, path_glob: &str) -> StoreResult<RulePreview> {
        let mut conn = self.pool.acquire().await?;
        let hits = matching(&mut conn, root_id, path_glob).await?;
        let mut assets: Vec<&String> = hits.iter().map(|(a, _)| a).collect();
        assets.sort();
        assets.dedup();
        Ok(RulePreview {
            file_count: hits.len() as u32,
            asset_count: assets.len() as u32,
            sample: hits.iter().take(20).map(|(_, r)| r.clone()).collect(),
        })
    }

    /// Folders whose names match a building or an architect, as rule suggestions.
    pub async fn suggest_rules(&self) -> StoreResult<Vec<RuleSuggestion>> {
        let files: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT f.root_id, ro.label, f.rel_path FROM files f JOIN roots ro ON ro.id = f.root_id",
        )
        .fetch_all(&self.pool)
        .await?;
        let projects: Vec<(String, String, String, String)> =
            sqlx::query_as("SELECT id, name, name_fold, aliases_fold FROM projects")
                .fetch_all(&self.pool)
                .await?;
        let people: Vec<(String, String, String, String)> =
            sqlx::query_as("SELECT id, name, name_fold, aliases_fold FROM people")
                .fetch_all(&self.pool)
                .await?;
        let existing: Vec<(String, String)> =
            sqlx::query_as("SELECT root_id, lower(path_glob) FROM folder_rules")
                .fetch_all(&self.pool)
                .await?;
        // Count files under every folder prefix.
        let mut folders: HashMap<(String, String), (String, u32)> = HashMap::new();
        for (root, label, rel) in &files {
            let parts: Vec<&str> = rel.split(['\\', '/']).collect();
            for i in 1..parts.len() {
                let folder = parts[..i].join("\\");
                let e = folders
                    .entry((root.clone(), folder))
                    .or_insert((label.clone(), 0));
                e.1 += 1;
            }
        }
        let matches = |name: &str,
                       list: &[(String, String, String, String)]|
         -> Option<crate::read::NameRef> {
            let f = fold(name);
            if f.len() < 3 {
                return None;
            }
            list.iter()
                .find(|(_, _, nf, af)| *nf == f || af.split(" | ").any(|a| a == f))
                .map(|(id, n, _, _)| crate::read::NameRef {
                    id: id.clone(),
                    name: n.clone(),
                })
        };
        let mut out = Vec::new();
        for ((root, folder), (label, count)) in folders {
            let last = folder.rsplit('\\').next().unwrap_or(&folder);
            let project = matches(last, &projects);
            let person = if project.is_none() {
                matches(last, &people)
            } else {
                None
            };
            if project.is_none() && person.is_none() {
                continue;
            }
            let path_glob = format!("{folder}\\**");
            if existing
                .iter()
                .any(|(r, g)| *r == root && *g == path_glob.to_lowercase())
            {
                continue;
            }
            out.push(RuleSuggestion {
                root_id: root,
                root_label: label,
                folder,
                path_glob,
                project,
                person,
                file_count: count,
            });
        }
        out.sort_by(|a, b| {
            b.file_count
                .cmp(&a.file_count)
                .then(a.folder.cmp(&b.folder))
        });
        out.truncate(100);
        Ok(out)
    }

    /// For batch tagging: how many of these assets carry each tag directly.
    pub async fn tag_states(&self, asset_ids: &[String]) -> StoreResult<Vec<(String, u32)>> {
        let mut counts: HashMap<String, u32> = HashMap::new();
        for chunk in asset_ids.chunks(500) {
            let sql = format!(
                "SELECT tag_id, COUNT(DISTINCT asset_id) FROM asset_tags WHERE asset_id IN ({}) GROUP BY tag_id",
                crate::util::placeholders(chunk.len())
            );
            let mut q = sqlx::query_as::<_, (String, i64)>(::sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(id);
            }
            for (t, n) in q.fetch_all(&self.pool).await? {
                *counts.entry(t).or_default() += n as u32;
            }
        }
        Ok(counts.into_iter().collect())
    }
}
