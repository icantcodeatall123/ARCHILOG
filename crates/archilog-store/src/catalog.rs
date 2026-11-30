//! Loading the starter catalog. Records are marked `is_starter` so they can be removed in one
//! action. Loading twice is a no-op for records already present (matched by seed key).

use std::collections::HashMap;

use archilog_core::catalog::Catalog;
use archilog_core::ids::{new_id, now_iso};
use archilog_core::model::PersonKind;
use archilog_core::text::{fold, person_sort_name};

use crate::util::{aliases_fold, json_list};
use crate::{Store, StoreResult, fts};

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct CatalogReport {
    pub people: usize,
    pub buildings: usize,
}

pub async fn load(store: &Store, cat: &Catalog) -> StoreResult<CatalogReport> {
    let mut tx = store.write().await?;
    let now = now_iso();
    let mut report = CatalogReport::default();
    let mut person_ids: HashMap<String, String> = HashMap::new();

    for p in &cat.people {
        let seed_key = format!("catalog.person.{}", p.key);
        let existing: Option<String> =
            sqlx::query_scalar("SELECT id FROM people WHERE seed_key = ?")
                .bind(&seed_key)
                .fetch_optional(&mut *tx)
                .await?;
        if let Some(id) = existing {
            person_ids.insert(p.key.clone(), id);
            continue;
        }
        let id = new_id();
        let sort_name = p.sort_name.clone().unwrap_or_else(|| match p.kind {
            PersonKind::Person => person_sort_name(&p.name),
            PersonKind::Firm => p.name.clone(),
        });
        let professions: Vec<String> = p
            .professions
            .iter()
            .map(|x| x.as_str().to_string())
            .collect();
        sqlx::query("INSERT INTO people (id, name, name_fold, sort_name, kind, birth_year, death_year, country, website, aliases, aliases_fold, professions, is_starter, seed_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)")
            .bind(&id)
            .bind(&p.name)
            .bind(fold(&p.name))
            .bind(&sort_name)
            .bind(p.kind.as_str())
            .bind(p.birth_year)
            .bind(p.death_year)
            .bind(&p.country)
            .bind(&p.website)
            .bind(json_list(&p.aliases))
            .bind(aliases_fold(&p.aliases))
            .bind(json_list(&professions))
            .bind(&seed_key)
            .bind(&now)
            .bind(&now)
            .execute(&mut *tx)
            .await?;
        person_ids.insert(p.key.clone(), id);
        report.people += 1;
    }
    for p in &cat.people {
        for m in &p.members {
            if let (Some(firm), Some(member)) = (person_ids.get(&p.key), person_ids.get(m)) {
                sqlx::query("INSERT OR IGNORE INTO firm_members (id, firm_id, person_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
                    .bind(new_id())
                    .bind(firm)
                    .bind(member)
                    .bind(&now)
                    .bind(&now)
                    .execute(&mut *tx)
                    .await?;
            }
        }
    }

    let tag_ids: HashMap<String, String> = sqlx::query_as::<_, (String, String)>(
        "SELECT seed_key, id FROM tags WHERE seed_key IS NOT NULL",
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .collect();

    for b in &cat.buildings {
        let seed_key = format!("catalog.building.{}", b.key);
        let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM projects WHERE seed_key = ?")
            .bind(&seed_key)
            .fetch_one(&mut *tx)
            .await?;
        if exists > 0 {
            continue;
        }
        let id = new_id();
        sqlx::query("INSERT INTO projects (id, name, name_fold, aliases, aliases_fold, year_start, year_end, status, city, city_fold, region, country, country_fold, is_starter, seed_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)")
            .bind(&id)
            .bind(&b.name)
            .bind(fold(&b.name))
            .bind(json_list(&b.aliases))
            .bind(aliases_fold(&b.aliases))
            .bind(b.year_start)
            .bind(b.year_end)
            .bind(b.status.map(|s| s.as_str()))
            .bind(&b.city)
            .bind(b.city.as_deref().map(fold))
            .bind(b.region.as_ref().filter(|r| !r.is_empty()))
            .bind(&b.country)
            .bind(b.country.as_deref().map(fold))
            .bind(&seed_key)
            .bind(&now)
            .bind(&now)
            .execute(&mut *tx)
            .await?;
        for (i, c) in b.credits.iter().enumerate() {
            if let Some(pid) = person_ids.get(&c.person) {
                sqlx::query("INSERT OR IGNORE INTO project_credits (id, project_id, person_id, role, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
                    .bind(new_id())
                    .bind(&id)
                    .bind(pid)
                    .bind(c.role.as_str())
                    .bind(i as i64)
                    .bind(&now)
                    .bind(&now)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        for key in b.types.iter().chain(&b.styles).chain(&b.materials) {
            if let Some(tid) = tag_ids.get(key) {
                sqlx::query("INSERT OR IGNORE INTO project_tags (project_id, tag_id, created_at) VALUES (?, ?, ?)")
                    .bind(&id)
                    .bind(tid)
                    .bind(&now)
                    .execute(&mut *tx)
                    .await?;
            } else {
                tracing::warn!(building = %b.key, tag = %key, "catalog tag key not in taxonomy");
            }
        }
        report.buildings += 1;
    }
    // Starter buildings have no images yet, so the FTS index is unaffected; keep the call for
    // libraries that load the catalog after linking images.
    fts::reindex_all(&mut tx).await?;
    tx.commit().await?;
    Ok(report)
}
