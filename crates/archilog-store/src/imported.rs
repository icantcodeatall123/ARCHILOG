//! Files Archilog brought in itself (D-173): what they were called, where they are filed, and
//! what their work says about their name.

use std::collections::HashMap;

use archilog_core::command::{ChangeSet, EntityKind};
use archilog_core::ids::now_iso;
use archilog_core::model::Domain;
use archilog_core::naming::NameFacts;
use archilog_core::paths::key;

use crate::read::{ARCHITECT_ROLES, domain};
use crate::{Store, StoreResult};

/// A file Archilog may rename and move.
#[derive(Debug, Clone, PartialEq)]
pub struct ImportedFile {
    pub id: String,
    pub root_id: String,
    pub root_path: String,
    pub rel_path: String,
    /// The import folder, relative to the root. '' is the root itself.
    pub base: String,
    /// What it was called on the card.
    pub name: String,
    pub asset_id: String,
    pub domain: Domain,
    /// None when the image is in no work.
    pub facts: Option<NameFacts>,
}

/// Which imported files to look at: those of these images, works and people.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Touched {
    pub everything: bool,
    pub assets: Vec<String>,
    pub projects: Vec<String>,
    pub people: Vec<String>,
}

impl Touched {
    pub fn everything() -> Self {
        Self {
            everything: true,
            ..Default::default()
        }
    }

    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Add what a change was about. A kind without ids stands for all of that kind.
    pub fn add(&mut self, changes: &ChangeSet) {
        for e in &changes.entities {
            let list = match e.kind {
                EntityKind::Asset => &mut self.assets,
                EntityKind::Project => &mut self.projects,
                EntityKind::Person => &mut self.people,
                _ => continue,
            };
            self.everything |= e.ids.is_empty();
            list.extend(e.ids.iter().cloned());
        }
    }
}

type Row = (
    String,
    String,
    String,
    String,
    String,
    String,
    String,
    String,
    Option<String>,
    Option<String>,
);
type Work = (
    String,
    String,
    Option<i64>,
    Option<i64>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

impl Store {
    /// Remember that these files (paths relative to the root, with the name each had) came in
    /// through Archilog.
    pub async fn mark_imported(
        &self,
        root_id: &str,
        base: &str,
        files: &[(String, String)],
    ) -> StoreResult<()> {
        let mut tx = self.write().await?;
        for (rel, name) in files {
            sqlx::query("UPDATE files SET imported_name = ?, import_base = ?, filed_as = rel_path_lower WHERE root_id = ? AND rel_path_lower = ?")
                .bind(name)
                .bind(base)
                .bind(root_id)
                .bind(key(rel))
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Imported files that are where Archilog put them, in the order they were taken.
    pub async fn imported_files(&self, of: &Touched) -> StoreResult<Vec<ImportedFile>> {
        let list = |v: &[String]| serde_json::to_string(v);
        // An image goes by one work, the one its title shows.
        let rows: Vec<Row> = sqlx::query_as(sqlf!(
            "WITH f AS (
               SELECT f.*, (SELECT ap.project_id FROM asset_projects ap WHERE ap.asset_id = f.asset_id
                 ORDER BY ap.is_primary DESC, ap.created_at LIMIT 1) AS project_id
               FROM files f WHERE f.imported_name IS NOT NULL AND f.filed_as = f.rel_path_lower
                 AND f.status IN ('ok', 'unsupported'))
             SELECT f.id, f.root_id, r.path, f.rel_path, COALESCE(f.import_base, ''), f.imported_name,
               a.id, a.domain, a.taken_at, f.project_id
             FROM f JOIN roots r ON r.id = f.root_id JOIN assets a ON a.id = f.asset_id
             WHERE r.status <> 'offline' AND (?1
               OR a.id IN (SELECT value FROM json_each(?2))
               OR f.project_id IN (SELECT value FROM json_each(?3))
               OR f.project_id IN (SELECT project_id FROM project_credits
                    WHERE person_id IN (SELECT value FROM json_each(?4))))
             ORDER BY a.taken_at, f.imported_name, f.id"
        ))
        .bind(of.everything)
        .bind(list(&of.assets)?)
        .bind(list(&of.projects)?)
        .bind(list(&of.people)?)
        .fetch_all(&self.pool)
        .await?;

        let mut works: Vec<&String> = rows.iter().filter_map(|r| r.9.as_ref()).collect();
        works.sort();
        works.dedup();
        let works = serde_json::to_string(&works)?;
        let projects: Vec<Work> = sqlx::query_as(
            "SELECT id, name, year_start, year_end, kind, medium, held_at, city, country
             FROM projects WHERE id IN (SELECT value FROM json_each(?))",
        )
        .bind(&works)
        .fetch_all(&self.pool)
        .await?;
        let credits: Vec<(String, String)> = sqlx::query_as(sqlf!(
            "SELECT pc.project_id, pe.name FROM project_credits pc JOIN people pe ON pe.id = pc.person_id
             WHERE pc.role IN {ARCHITECT_ROLES} AND pc.project_id IN (SELECT value FROM json_each(?))
             ORDER BY pc.project_id, pc.sort_order"
        ))
        .bind(&works)
        .fetch_all(&self.pool)
        .await?;
        let mut makers: HashMap<String, Vec<String>> = HashMap::new();
        for (project, name) in credits {
            let list = makers.entry(project).or_default();
            // One person can have two parts in a work.
            if !list.contains(&name) {
                list.push(name);
            }
        }
        let works: HashMap<String, NameFacts> = projects
            .into_iter()
            .map(|p| {
                let facts = NameFacts {
                    title: p.1,
                    makers: makers.remove(&p.0).unwrap_or_default(),
                    year: p.3.or(p.2).map(|y| y as i32),
                    kind: p.4,
                    medium: p.5,
                    museum: p.6,
                    city: p.7,
                    country: p.8,
                    date: None,
                    original: String::new(),
                };
                (p.0, facts)
            })
            .collect();
        Ok(rows
            .into_iter()
            .map(|r| ImportedFile {
                facts: r.9.as_ref().and_then(|p| works.get(p)).map(|w| NameFacts {
                    date: r.8.as_ref().map(|t| t.chars().take(10).collect()),
                    original: stem(&r.5).to_owned(),
                    ..w.clone()
                }),
                id: r.0,
                root_id: r.1,
                root_path: r.2,
                rel_path: r.3,
                base: r.4,
                name: r.5,
                asset_id: r.6,
                domain: domain(&r.7),
            })
            .collect())
    }

    /// An imported file has a new place. It keeps its row, and with it everything about the image.
    pub async fn file_moved(
        &self,
        id: &str,
        root_id: &str,
        base: &str,
        rel_path: &str,
        disk: Option<(u64, String)>,
    ) -> StoreResult<()> {
        let (volume, file_id) = disk.map(|(v, i)| (v as i64, i)).unzip();
        let mut tx = self.write().await?;
        sqlx::query(
            "UPDATE files SET root_id = ?1, import_base = ?2, rel_path = ?3, rel_path_lower = ?4,
               filed_as = ?4, volume_serial = COALESCE(?5, volume_serial),
               win_file_id = COALESCE(?6, win_file_id), updated_at = ?7 WHERE id = ?8",
        )
        .bind(root_id)
        .bind(base)
        .bind(rel_path)
        .bind(key(rel_path))
        .bind(volume)
        .bind(file_id)
        .bind(now_iso())
        .bind(id)
        .execute(&mut *tx)
        .await?;
        // A photo removed from the library may have had this name before.
        sqlx::query("DELETE FROM exclusions WHERE root_id = ? AND rel_path_lower = ?")
            .bind(root_id)
            .bind(key(rel_path))
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Size and date of every file that is there, to tell which photos on a card came in before.
    pub async fn file_stamps(&self) -> StoreResult<HashMap<i64, Vec<i64>>> {
        let rows: Vec<(i64, i64)> =
            sqlx::query_as("SELECT size, mtime FROM files WHERE status IN ('ok', 'unsupported')")
                .fetch_all(&self.pool)
                .await?;
        let mut out: HashMap<i64, Vec<i64>> = HashMap::new();
        for (size, time) in rows {
            out.entry(size).or_default().push(time);
        }
        Ok(out)
    }

    /// Paths of the files of this size: what a photo on a card may be a copy of.
    pub async fn files_of_size(&self, size: i64) -> StoreResult<Vec<String>> {
        let rows: Vec<(String, String)> = sqlx::query_as(
            "SELECT r.path, f.rel_path FROM files f JOIN roots r ON r.id = f.root_id
             WHERE f.size = ? AND f.status IN ('ok', 'unsupported') AND r.status <> 'offline'",
        )
        .bind(size)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(|(root, rel)| archilog_core::paths::join(root, rel))
            .collect())
    }
}

/// A file name without its extension.
fn stem(name: &str) -> &str {
    name.rsplit_once('.').map_or(name, |(s, _)| s)
}
