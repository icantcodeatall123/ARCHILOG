//! Library metadata as JSON: export everything users made (tags on images and buildings, boxes,
//! people, buildings, collections, keyword mappings), and import it into another library.
//! Images are matched by content hash, so the same photos in different folders line up.
//! Import runs ordinary commands, so every rule the editor follows applies.

use std::collections::HashMap;

use plinth_core::command::{
    AssetPatch, Command, CreditInput, ItemRef, PersonInput, PieceFrame, ProjectInput, Target,
};
use plinth_core::geometry::NormRect;
use plinth_core::model::{CollectionKind, Domain};
use plinth_core::text::fold;
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::{Store, StoreError, StoreResult};

pub const FORMAT: &str = "plinth-library";
pub const VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct TagPath {
    pub facet: String,
    pub path: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PersonJ {
    pub name: String,
    pub kind: Option<String>,
    pub birth_year: Option<i32>,
    pub death_year: Option<i32>,
    pub country: Option<String>,
    pub website: Option<String>,
    pub note: Option<String>,
    pub aliases: Vec<String>,
    pub professions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CreditJ {
    pub person: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BuildingJ {
    pub name: String,
    /// What the work is; missing in older exports, where everything was a building.
    pub kind: Option<String>,
    pub aliases: Vec<String>,
    pub year_start: Option<i32>,
    pub year_end: Option<i32>,
    pub status: Option<String>,
    pub city: Option<String>,
    pub region: Option<String>,
    pub country: Option<String>,
    pub address: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub website: Option<String>,
    pub note: Option<String>,
    /// The full name, when `name` is a nickname (D-153).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub official_name: Option<String>,
    /// Marked prominent architecture (D-151); missing in older exports.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub prominent: bool,
    /// Art or architecture (D-169); missing in older exports, where everything was architecture.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<Domain>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medium: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dimensions: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub held_at: Option<String>,
    pub credits: Vec<CreditJ>,
    pub tags: Vec<TagPath>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoxJ {
    pub rect: NormRect,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub tags: Vec<TagPath>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageJ {
    pub content_hash: String,
    /// A file path, for people reading the export (not used to match).
    pub file: Option<String>,
    pub title: Option<String>,
    pub note: Option<String>,
    pub favorite: bool,
    /// Of no named work (D-154); missing in older exports.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub anonymous: bool,
    pub source_url: Option<String>,
    /// The scale the image is measured with (D-142).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scale: Option<plinth_core::model::DrawingScale>,
    /// Art or architecture (D-169); missing in older exports.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<Domain>,
    /// The piece in the photo (D-170), and whether it was framed by hand.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub crop: Option<NormRect>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub crop_by_hand: bool,
    pub buildings: Vec<String>,
    pub tags: Vec<TagPath>,
    pub credits: Vec<CreditJ>,
    pub boxes: Vec<BoxJ>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CollectionItemJ {
    pub content_hash: String,
    /// Index into the image's `boxes` for a snip.
    pub box_index: Option<usize>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CollectionJ {
    pub name: String,
    pub kind: String,
    pub query: Option<String>,
    pub note: Option<String>,
    pub items: Vec<CollectionItemJ>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct KeywordJ {
    pub keyword: String,
    pub tag: Option<TagPath>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LibraryJson {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    pub people: Vec<PersonJ>,
    pub buildings: Vec<BuildingJ>,
    pub images: Vec<ImageJ>,
    pub collections: Vec<CollectionJ>,
    pub keyword_mappings: Vec<KeywordJ>,
}

#[derive(Debug, Clone, Serialize, Type, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub images_matched: u32,
    pub images_not_found: u32,
    pub tags_created: u32,
    pub people_created: u32,
    pub buildings_created: u32,
    pub boxes_added: u32,
    pub collections_created: u32,
    pub skipped: u32,
}

fn json_list(s: &str) -> Vec<String> {
    serde_json::from_str(s).unwrap_or_default()
}

impl Store {
    async fn tag_paths(&self) -> StoreResult<HashMap<String, TagPath>> {
        let rows: Vec<(String, String, Option<String>, String)> = sqlx::query_as(
            "SELECT t.id, f.key, t.parent_id, t.name FROM tags t JOIN facets f ON f.id = t.facet_id",
        )
        .fetch_all(&self.pool)
        .await?;
        let by_id: HashMap<&str, (&str, Option<&str>, &str)> = rows
            .iter()
            .map(|(id, f, p, n)| (id.as_str(), (f.as_str(), p.as_deref(), n.as_str())))
            .collect();
        let mut out = HashMap::new();
        for (id, (facet, _, _)) in &by_id {
            let mut path = Vec::new();
            let mut cur = Some(*id);
            let mut guard = 0;
            while let Some(c) = cur {
                let Some((_, parent, name)) = by_id.get(c) else {
                    break;
                };
                path.push(name.to_string());
                cur = *parent;
                guard += 1;
                if guard > 64 {
                    break;
                }
            }
            path.reverse();
            out.insert(
                id.to_string(),
                TagPath {
                    facet: facet.to_string(),
                    path,
                },
            );
        }
        Ok(out)
    }

    /// Everything users made, keyed by names and content hashes (no ids, no paths to match).
    pub async fn export_json(&self) -> StoreResult<LibraryJson> {
        let paths = self.tag_paths().await?;
        let tp = |id: &String| paths.get(id).cloned();
        let names: HashMap<String, String> =
            sqlx::query_as::<_, (String, String)>("SELECT id, name FROM people")
                .fetch_all(&self.pool)
                .await?
                .into_iter()
                .collect();

        let people = sqlx::query_as::<_, (String, String, Option<i64>, Option<i64>, Option<String>, Option<String>, Option<String>, String, String)>(
            "SELECT name, kind, birth_year, death_year, country, website, note, aliases, professions FROM people ORDER BY sort_name",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|(name, kind, b, d, country, website, note, aliases, professions)| PersonJ {
            name,
            kind: Some(kind),
            birth_year: b.map(|v| v as i32),
            death_year: d.map(|v| v as i32),
            country,
            website,
            note,
            aliases: json_list(&aliases),
            professions: json_list(&professions),
        })
        .collect();

        let credits: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT project_id, person_id, role FROM project_credits ORDER BY sort_order",
        )
        .fetch_all(&self.pool)
        .await?;
        let ptags: Vec<(String, String)> =
            sqlx::query_as("SELECT project_id, tag_id FROM project_tags")
                .fetch_all(&self.pool)
                .await?;
        // Official names apart: a row holds at most 16 columns (D-153).
        let officials: HashMap<String, String> = sqlx::query_as::<_, (String, String)>(
            "SELECT id, official_name FROM projects WHERE official_name IS NOT NULL",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .collect();
        // The labels of works of art, apart for the same reason (D-169).
        type Label = (
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
        );
        let labels: HashMap<String, Label> = sqlx::query_as::<_, Label>(
            "SELECT id, domain, medium, dimensions, held_at FROM projects",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|l| (l.0.clone(), l))
        .collect();
        let mut project_names = HashMap::new();
        let mut buildings = Vec::new();
        for (id, name, kind, aliases, ys, ye, status, city, region, country, address, lat, lon, website, note, prominent) in sqlx::query_as::<
            _,
            (String, String, String, String, Option<i64>, Option<i64>, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, Option<f64>, Option<f64>, Option<String>, Option<String>, i64),
        >(
            "SELECT id, name, kind, aliases, year_start, year_end, status, city, region, country, address, lat, lon, website, note, prominent FROM projects ORDER BY name_fold",
        )
        .fetch_all(&self.pool)
        .await?
        {
            project_names.insert(id.clone(), name.clone());
            let label = labels.get(&id);
            buildings.push(BuildingJ {
                domain: label.and_then(|l| Domain::parse(&l.1)),
                medium: label.and_then(|l| l.2.clone()),
                dimensions: label.and_then(|l| l.3.clone()),
                held_at: label.and_then(|l| l.4.clone()),
                name,
                kind: Some(kind),
                aliases: json_list(&aliases),
                year_start: ys.map(|v| v as i32),
                year_end: ye.map(|v| v as i32),
                status,
                city,
                region,
                country,
                address,
                lat,
                lon,
                website,
                note,
                official_name: officials.get(&id).cloned(),
                prominent: prominent != 0,
                credits: credits
                    .iter()
                    .filter(|c| c.0 == id)
                    .filter_map(|c| names.get(&c.1).map(|n| CreditJ { person: n.clone(), role: c.2.clone() }))
                    .collect(),
                tags: ptags.iter().filter(|t| t.0 == id).filter_map(|t| tp(&t.1)).collect(),
            });
        }

        // Images with anything a person added.
        #[allow(clippy::type_complexity)]
        let assets: Vec<(String, String, Option<String>, Option<String>, i64, Option<String>, Option<String>, i64, String, Option<String>, i64)> = sqlx::query_as(
            "SELECT a.id, a.content_hash, a.title, a.note, a.favorite, a.source_url, a.drawing_scale, a.anonymous, a.domain, a.crop, a.crop_by_hand FROM assets a
             WHERE a.favorite = 1 OR a.anonymous = 1 OR a.title IS NOT NULL OR a.note IS NOT NULL OR a.source_url IS NOT NULL
                OR a.drawing_scale IS NOT NULL OR a.domain <> 'architecture' OR a.crop IS NOT NULL OR a.crop_by_hand = 1
                OR EXISTS (SELECT 1 FROM asset_tags x WHERE x.asset_id = a.id AND x.source = 'manual')
                OR EXISTS (SELECT 1 FROM asset_projects x WHERE x.asset_id = a.id)
                OR EXISTS (SELECT 1 FROM asset_credits x WHERE x.asset_id = a.id)
                OR EXISTS (SELECT 1 FROM regions x WHERE x.asset_id = a.id)
                OR EXISTS (SELECT 1 FROM collection_items x WHERE x.asset_id = a.id)
             ORDER BY a.added_at",
        )
        .fetch_all(&self.pool)
        .await?;
        let atags: Vec<(String, String)> =
            sqlx::query_as("SELECT asset_id, tag_id FROM asset_tags WHERE source = 'manual'")
                .fetch_all(&self.pool)
                .await?;
        let aprojects: Vec<(String, String)> = sqlx::query_as(
            "SELECT asset_id, project_id FROM asset_projects ORDER BY is_primary DESC",
        )
        .fetch_all(&self.pool)
        .await?;
        let acredits: Vec<(String, String, String)> =
            sqlx::query_as("SELECT asset_id, person_id, role FROM asset_credits")
                .fetch_all(&self.pool)
                .await?;
        let regions: Vec<(String, String, f64, f64, f64, f64, Option<String>, Option<String>)> =
            sqlx::query_as("SELECT id, asset_id, x, y, w, h, label, note FROM regions ORDER BY asset_id, z_index, created_at").fetch_all(&self.pool).await?;
        let rtags: Vec<(String, String)> =
            sqlx::query_as("SELECT region_id, tag_id FROM region_tags")
                .fetch_all(&self.pool)
                .await?;
        let files: HashMap<String, String> = sqlx::query_as::<_, (String, String, String)>(
            "SELECT f.asset_id, ro.path, f.rel_path FROM files f JOIN roots ro ON ro.id = f.root_id WHERE f.asset_id IS NOT NULL ORDER BY f.is_primary",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|(a, root, rel)| (a, plinth_core::paths::join(&root, &rel)))
        .collect();
        let group = |v: &[(String, String)]| {
            let mut m: HashMap<String, Vec<String>> = HashMap::new();
            for (a, b) in v {
                m.entry(a.clone()).or_default().push(b.clone());
            }
            m
        };
        let (atags, aprojects, rtags) = (group(&atags), group(&aprojects), group(&rtags));
        // Box index per region, for collection items.
        let mut box_index: HashMap<String, (String, usize)> = HashMap::new();
        let mut boxes_of: HashMap<String, Vec<BoxJ>> = HashMap::new();
        for (rid, aid, x, y, w, h, label, note) in &regions {
            let list = boxes_of.entry(aid.clone()).or_default();
            box_index.insert(rid.clone(), (aid.clone(), list.len()));
            list.push(BoxJ {
                rect: NormRect {
                    x: *x,
                    y: *y,
                    w: *w,
                    h: *h,
                },
                label: label.clone(),
                note: note.clone(),
                tags: rtags
                    .get(rid)
                    .map(|ts| ts.iter().filter_map(&tp).collect())
                    .unwrap_or_default(),
            });
        }
        let hash_of: HashMap<String, String> =
            assets.iter().map(|a| (a.0.clone(), a.1.clone())).collect();
        let images = assets
            .into_iter()
            .map(
                |(
                    id,
                    hash,
                    title,
                    note,
                    fav,
                    source_url,
                    scale,
                    anonymous,
                    domain,
                    crop,
                    by_hand,
                )| ImageJ {
                    domain: Domain::parse(&domain),
                    crop: crate::read::crop_rect(crop.as_deref()),
                    crop_by_hand: by_hand != 0,
                    file: files.get(&id).cloned(),
                    title,
                    note,
                    favorite: fav != 0,
                    anonymous: anonymous != 0,
                    source_url,
                    scale: scale.as_deref().and_then(|j| serde_json::from_str(j).ok()),
                    buildings: aprojects
                        .get(&id)
                        .map(|ps| {
                            ps.iter()
                                .filter_map(|p| project_names.get(p).cloned())
                                .collect()
                        })
                        .unwrap_or_default(),
                    tags: atags
                        .get(&id)
                        .map(|ts| ts.iter().filter_map(&tp).collect())
                        .unwrap_or_default(),
                    credits: acredits
                        .iter()
                        .filter(|c| c.0 == id)
                        .filter_map(|c| {
                            names.get(&c.1).map(|n| CreditJ {
                                person: n.clone(),
                                role: c.2.clone(),
                            })
                        })
                        .collect(),
                    boxes: boxes_of.remove(&id).unwrap_or_default(),
                    content_hash: hash,
                },
            )
            .collect();

        let mut collections = Vec::new();
        for (cid, name, kind, query, note) in sqlx::query_as::<
            _,
            (String, String, String, Option<String>, Option<String>),
        >(
            "SELECT id, name, kind, query, note FROM collections ORDER BY sort_order, name_fold",
        )
        .fetch_all(&self.pool)
        .await?
        {
            let items: Vec<(Option<String>, Option<String>, Option<String>)> =
                sqlx::query_as("SELECT asset_id, region_id, note FROM collection_items WHERE collection_id = ? ORDER BY position")
                    .bind(&cid)
                    .fetch_all(&self.pool)
                    .await?;
            collections.push(CollectionJ {
                name,
                kind,
                query,
                note,
                items: items
                    .into_iter()
                    .filter_map(|(a, r, note)| match (a, r) {
                        (Some(a), _) => hash_of.get(&a).map(|h| CollectionItemJ {
                            content_hash: h.clone(),
                            box_index: None,
                            note,
                        }),
                        (None, Some(r)) => box_index.get(&r).and_then(|(a, i)| {
                            hash_of.get(a).map(|h| CollectionItemJ {
                                content_hash: h.clone(),
                                box_index: Some(*i),
                                note,
                            })
                        }),
                        _ => None,
                    })
                    .collect(),
            });
        }

        let keyword_mappings = sqlx::query_as::<_, (String, Option<String>)>(
            "SELECT keyword, tag_id FROM keyword_mappings ORDER BY keyword_fold",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .map(|(keyword, tag)| KeywordJ {
            keyword,
            tag: tag.as_ref().and_then(tp),
        })
        .collect();

        Ok(LibraryJson {
            format: FORMAT.into(),
            version: VERSION,
            exported_at: chrono::Utc::now().to_rfc3339(),
            people,
            buildings,
            images,
            collections,
            keyword_mappings,
        })
    }

    async fn run(&self, cmd: Command) -> StoreResult<Vec<String>> {
        Ok(self.execute(&cmd).await?.created)
    }

    /// Find or create the tag at a facet path. `None` when the facet doesn't exist here.
    async fn ensure_tag(
        &self,
        t: &TagPath,
        cache: &mut HashMap<TagPath, Option<String>>,
        report: &mut ImportReport,
    ) -> StoreResult<Option<String>> {
        if let Some(hit) = cache.get(t) {
            return Ok(hit.clone());
        }
        let facet: Option<String> = sqlx::query_scalar("SELECT id FROM facets WHERE key = ?")
            .bind(&t.facet)
            .fetch_optional(&self.pool)
            .await?;
        let Some(facet) = facet else {
            cache.insert(t.clone(), None);
            return Ok(None);
        };
        let mut parent: Option<String> = None;
        for name in &t.path {
            let found: Option<String> = sqlx::query_scalar(
                "SELECT id FROM tags WHERE facet_id = ? AND parent_id IS ? AND (name_fold = ? OR instr(' | ' || aliases_fold || ' | ', ?) > 0) ORDER BY name_fold = ? DESC LIMIT 1",
            )
            .bind(&facet)
            .bind(&parent)
            .bind(fold(name))
            .bind(format!(" | {} | ", fold(name)))
            .bind(fold(name))
            .fetch_optional(&self.pool)
            .await?;
            parent = Some(match found {
                Some(id) => id,
                None => {
                    report.tags_created += 1;
                    self.run(Command::CreateTag {
                        facet_id: facet.clone(),
                        parent_id: parent.clone(),
                        name: name.clone(),
                    })
                    .await?
                    .into_iter()
                    .next()
                    .ok_or_else(|| StoreError::Invalid("tag not created".into()))?
                }
            });
        }
        cache.insert(t.clone(), parent.clone());
        Ok(parent)
    }

    async fn ensure_person(
        &self,
        name: &str,
        people: &HashMap<String, PersonJ>,
        cache: &mut HashMap<String, String>,
        report: &mut ImportReport,
    ) -> StoreResult<String> {
        let key = fold(name);
        if let Some(id) = cache.get(&key) {
            return Ok(id.clone());
        }
        let found: Option<String> =
            sqlx::query_scalar("SELECT id FROM people WHERE name_fold = ? LIMIT 1")
                .bind(&key)
                .fetch_optional(&self.pool)
                .await?;
        let id = match found {
            Some(id) => id,
            None => {
                let p = people.get(&key).cloned().unwrap_or(PersonJ {
                    name: name.to_string(),
                    ..Default::default()
                });
                report.people_created += 1;
                let input = PersonInput {
                    name: p.name.clone(),
                    kind: p.kind.as_deref().and_then(|k| {
                        serde_json::from_value(serde_json::Value::String(k.into())).ok()
                    }),
                    birth_year: p.birth_year,
                    death_year: p.death_year,
                    country: p.country.clone(),
                    website: p.website.clone(),
                    note: p.note.clone(),
                    aliases: (!p.aliases.is_empty()).then(|| p.aliases.clone()),
                    professions: Some(
                        p.professions
                            .iter()
                            .filter_map(|x| {
                                serde_json::from_value(serde_json::Value::String(x.clone())).ok()
                            })
                            .collect(),
                    ),
                    ..Default::default()
                };
                self.run(Command::CreatePerson { input })
                    .await?
                    .into_iter()
                    .next()
                    .ok_or_else(|| StoreError::Invalid("person not created".into()))?
            }
        };
        cache.insert(key, id.clone());
        Ok(id)
    }

    /// Merge an export into this library. Nothing is removed or overwritten: existing titles,
    /// notes, and buildings stay; tags, boxes, and collection items are added.
    pub async fn import_json(&self, data: &LibraryJson) -> StoreResult<ImportReport> {
        let old = format!("{}-library", plinth_core::OLD_NAME.to_lowercase());
        if data.format != FORMAT && data.format != old {
            return Err(StoreError::Invalid("not a Plinth library export".into()));
        }
        if data.version > VERSION {
            return Err(StoreError::Invalid(format!(
                "made by a newer Plinth (format {})",
                data.version
            )));
        }
        let mut report = ImportReport::default();
        let mut tags = HashMap::new();
        let mut persons = HashMap::new();
        let people: HashMap<String, PersonJ> = data
            .people
            .iter()
            .map(|p| (fold(&p.name), p.clone()))
            .collect();

        // Buildings by name.
        let mut buildings: HashMap<String, String> = HashMap::new();
        for b in &data.buildings {
            let key = fold(&b.name);
            let found: Option<String> =
                sqlx::query_scalar("SELECT id FROM projects WHERE name_fold = ? LIMIT 1")
                    .bind(&key)
                    .fetch_optional(&self.pool)
                    .await?;
            let id = match found {
                Some(id) => id,
                None => {
                    let mut credits = Vec::new();
                    for c in &b.credits {
                        let Ok(role) =
                            serde_json::from_value(serde_json::Value::String(c.role.clone()))
                        else {
                            report.skipped += 1;
                            continue;
                        };
                        credits.push(CreditInput {
                            person_id: self
                                .ensure_person(&c.person, &people, &mut persons, &mut report)
                                .await?,
                            role,
                        });
                    }
                    report.buildings_created += 1;
                    // A nickname comes as the name, with the official name beside it (D-153).
                    let input = ProjectInput {
                        name: b.official_name.clone().unwrap_or_else(|| b.name.clone()),
                        nickname: b.official_name.as_ref().map(|_| b.name.clone()),
                        kind: b.kind.clone(),
                        aliases: (!b.aliases.is_empty()).then(|| b.aliases.clone()),
                        year_start: b.year_start,
                        year_end: b.year_end,
                        status: b.status.as_deref().and_then(|s| {
                            serde_json::from_value(serde_json::Value::String(s.into())).ok()
                        }),
                        city: b.city.clone(),
                        region: b.region.clone(),
                        country: b.country.clone(),
                        address: b.address.clone(),
                        lat: b.lat,
                        lon: b.lon,
                        website: b.website.clone(),
                        note: b.note.clone(),
                        domain: b.domain,
                        medium: b.medium.clone(),
                        dimensions: b.dimensions.clone(),
                        held_at: b.held_at.clone(),
                    };
                    let id = self
                        .run(Command::CreateProject { input, credits })
                        .await?
                        .into_iter()
                        .next()
                        .ok_or_else(|| StoreError::Invalid("building not created".into()))?;
                    if b.prominent {
                        self.run(Command::SetProminent {
                            project_ids: vec![id.clone()],
                            prominent: true,
                        })
                        .await?;
                    }
                    id
                }
            };
            let mut ids = Vec::new();
            for t in &b.tags {
                if let Some(t) = self.ensure_tag(t, &mut tags, &mut report).await? {
                    ids.push(t);
                }
            }
            if !ids.is_empty() {
                self.run(Command::AddTags {
                    targets: vec![Target::Project(id.clone())],
                    tag_ids: ids,
                })
                .await?;
            }
            buildings.insert(key, id);
        }

        // Images by content hash.
        let mut asset_of: HashMap<String, String> = HashMap::new();
        let mut box_ids: HashMap<(String, usize), String> = HashMap::new();
        for img in &data.images {
            #[allow(clippy::type_complexity)]
            let asset: Option<(String, Option<String>, Option<String>, Option<String>, Option<String>, bool)> =
                sqlx::query_as(
                    "SELECT id, title, note, source_url, drawing_scale, crop IS NULL AND crop_by_hand = 0 FROM assets WHERE content_hash = ?",
                )
                .bind(&img.content_hash)
                .fetch_optional(&self.pool)
                .await?;
            let Some((aid, title, note, source, scale, not_framed)) = asset else {
                report.images_not_found += 1;
                continue;
            };
            report.images_matched += 1;
            asset_of.insert(img.content_hash.clone(), aid.clone());
            // A scale already set here is kept, like a title.
            if scale.is_none()
                && let Some(s) = img.scale.filter(|s| s.is_valid())
            {
                self.run(Command::SetDrawingScale {
                    asset_id: aid.clone(),
                    scale: Some(s),
                })
                .await?;
            }
            if not_framed && (img.crop.is_some() || img.crop_by_hand) {
                self.run(Command::SetCrop {
                    frames: vec![PieceFrame {
                        asset_id: aid.clone(),
                        rect: img.crop,
                    }],
                    by_hand: img.crop_by_hand,
                })
                .await?;
            }
            if img.anonymous && img.buildings.is_empty() {
                self.run(Command::SetAnonymous {
                    asset_ids: vec![aid.clone()],
                    anonymous: true,
                    tag_id: None,
                })
                .await?;
            }
            if img.favorite {
                self.run(Command::SetFavorite {
                    asset_ids: vec![aid.clone()],
                    favorite: true,
                })
                .await?;
            }
            let patch = AssetPatch {
                title: if title.is_none() && img.title.is_some() {
                    Some(img.title.clone())
                } else {
                    None
                },
                note: if note.is_none() && img.note.is_some() {
                    Some(img.note.clone())
                } else {
                    None
                },
                source_url: if source.is_none() && img.source_url.is_some() {
                    Some(img.source_url.clone())
                } else {
                    None
                },
                ..Default::default()
            };
            if patch != AssetPatch::default() {
                self.run(Command::UpdateAsset {
                    asset_id: aid.clone(),
                    patch,
                })
                .await?;
            }
            let mut ids = Vec::new();
            for t in &img.tags {
                if let Some(t) = self.ensure_tag(t, &mut tags, &mut report).await? {
                    ids.push(t);
                }
            }
            if !ids.is_empty() {
                self.run(Command::AddTags {
                    targets: vec![Target::Asset(aid.clone())],
                    tag_ids: ids,
                })
                .await?;
            }
            let has_building: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM asset_projects WHERE asset_id = ?)",
            )
            .bind(&aid)
            .fetch_one(&self.pool)
            .await?;
            // An image in a work is where the work is (D-169).
            if !has_building
                && img.buildings.is_empty()
                && let Some(domain) = img.domain
            {
                self.run(Command::SetDomain {
                    asset_ids: vec![aid.clone()],
                    domain,
                })
                .await?;
            }
            if !has_building
                && let Some(pid) = img.buildings.first().and_then(|n| buildings.get(&fold(n)))
            {
                self.run(Command::SetBuilding {
                    asset_ids: vec![aid.clone()],
                    project_id: Some(pid.clone()),
                })
                .await?;
            }
            for c in &img.credits {
                let Ok(role) = serde_json::from_value(serde_json::Value::String(c.role.clone()))
                else {
                    report.skipped += 1;
                    continue;
                };
                let person_id = self
                    .ensure_person(&c.person, &people, &mut persons, &mut report)
                    .await?;
                self.run(Command::AddAssetCredit {
                    asset_ids: vec![aid.clone()],
                    person_id,
                    role,
                })
                .await?;
            }
            let existing: Vec<(String, f64, f64, f64, f64)> =
                sqlx::query_as("SELECT id, x, y, w, h FROM regions WHERE asset_id = ?")
                    .bind(&aid)
                    .fetch_all(&self.pool)
                    .await?;
            for (i, b) in img.boxes.iter().enumerate() {
                let same = existing.iter().find(|(_, x, y, w, h)| {
                    (x - b.rect.x).abs() < 0.005
                        && (y - b.rect.y).abs() < 0.005
                        && (w - b.rect.w).abs() < 0.005
                        && (h - b.rect.h).abs() < 0.005
                });
                let mut ids = Vec::new();
                for t in &b.tags {
                    if let Some(t) = self.ensure_tag(t, &mut tags, &mut report).await? {
                        ids.push(t);
                    }
                }
                let rid = match same {
                    Some((rid, ..)) => {
                        if !ids.is_empty() {
                            self.run(Command::AddTags {
                                targets: vec![Target::Region(rid.clone())],
                                tag_ids: ids,
                            })
                            .await?;
                        }
                        rid.clone()
                    }
                    None => {
                        report.boxes_added += 1;
                        self.run(Command::CreateRegion {
                            asset_id: aid.clone(),
                            rect: b.rect,
                            tag_ids: ids,
                            label: b.label.clone(),
                        })
                        .await?
                        .into_iter()
                        .next()
                        .ok_or_else(|| StoreError::Invalid("box not created".into()))?
                    }
                };
                box_ids.insert((img.content_hash.clone(), i), rid);
            }
        }

        // Collections by name.
        for c in &data.collections {
            let found: Option<String> =
                sqlx::query_scalar("SELECT id FROM collections WHERE name_fold = ? LIMIT 1")
                    .bind(fold(&c.name))
                    .fetch_optional(&self.pool)
                    .await?;
            let id = match found {
                Some(id) => id,
                None => {
                    report.collections_created += 1;
                    let kind = if c.kind == "smart" {
                        CollectionKind::Smart
                    } else {
                        CollectionKind::Manual
                    };
                    self.run(Command::CreateCollection {
                        name: c.name.clone(),
                        kind,
                        query: c.query.clone(),
                    })
                    .await?
                    .into_iter()
                    .next()
                    .ok_or_else(|| StoreError::Invalid("collection not created".into()))?
                }
            };
            let mut items = Vec::new();
            let mut notes = Vec::new();
            for it in &c.items {
                let item = match it.box_index {
                    Some(i) => box_ids
                        .get(&(it.content_hash.clone(), i))
                        .map(|r| ItemRef::Region(r.clone())),
                    None => asset_of
                        .get(&it.content_hash)
                        .map(|a| ItemRef::Asset(a.clone())),
                };
                match item {
                    Some(i) => {
                        items.push(i);
                        notes.push(it.note.clone());
                    }
                    None => report.skipped += 1,
                }
            }
            if !items.is_empty() {
                let n = items.len();
                let created = self
                    .run(Command::AddToCollection {
                        collection_id: id.clone(),
                        items,
                    })
                    .await?;
                // Notes go on new items; when some already existed the order is unknown, so skip.
                for (item_id, note) in
                    created
                        .iter()
                        .zip(notes)
                        .take(if created.len() == n { n } else { 0 })
                {
                    if note.is_some() {
                        self.run(Command::SetCollectionItemNote {
                            item_id: item_id.clone(),
                            note,
                        })
                        .await?;
                    }
                }
            }
        }

        for k in &data.keyword_mappings {
            let tag_id = match &k.tag {
                Some(t) => self.ensure_tag(t, &mut tags, &mut report).await?,
                None => None,
            };
            self.run(Command::SetKeywordMapping {
                keyword: k.keyword.clone(),
                tag_id,
            })
            .await?;
        }
        Ok(report)
    }
}

fn csv_field(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

impl Store {
    /// A CSV of images (UTF-8 with BOM so Excel reads accents), one row per image, in order.
    pub async fn export_csv(&self, asset_ids: &[String]) -> StoreResult<String> {
        let mut conn = self.pool.acquire().await?;
        sqlx::query(
            "CREATE TEMP TABLE IF NOT EXISTS csv_ids (n INTEGER PRIMARY KEY, id TEXT NOT NULL)",
        )
        .execute(&mut *conn)
        .await?;
        sqlx::query("DELETE FROM temp.csv_ids")
            .execute(&mut *conn)
            .await?;
        for chunk in asset_ids.chunks(400) {
            let mut q = String::from("INSERT INTO temp.csv_ids (id) VALUES ");
            q.push_str(&vec!["(?)"; chunk.len()].join(","));
            let mut query = sqlx::query(sqlx::AssertSqlSafe(q));
            for id in chunk {
                query = query.bind(id);
            }
            query.execute(&mut *conn).await?;
        }
        type Row = (
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<i64>,
            Option<String>,
            i64,
            i64,
            Option<String>,
            Option<String>,
            String,
            i64,
            i64,
        );
        let rows: Vec<Row> = sqlx::query_as(
            "SELECT
               (SELECT ro.path FROM files f JOIN roots ro ON ro.id = f.root_id WHERE f.asset_id = a.id ORDER BY f.is_primary DESC LIMIT 1),
               (SELECT f.rel_path FROM files f WHERE f.asset_id = a.id ORDER BY f.is_primary DESC LIMIT 1),
               p.name,
               (SELECT group_concat(name, '; ') FROM (SELECT DISTINCT pe.name AS name FROM project_credits pc JOIN people pe ON pe.id = pc.person_id
                  WHERE pc.project_id = p.id AND pc.role LIKE '%architect%' ORDER BY pc.sort_order)),
               p.city, p.country, coalesce(p.year_end, p.year_start),
               (SELECT group_concat(name, '; ') FROM (SELECT DISTINCT t.name AS name FROM (
                    SELECT tag_id FROM asset_tags WHERE asset_id = a.id
                    UNION SELECT pt.tag_id FROM asset_projects ap2 JOIN project_tags pt ON pt.project_id = ap2.project_id WHERE ap2.asset_id = a.id
                  ) x JOIN tags t ON t.id = x.tag_id ORDER BY t.name_fold)),
               a.favorite,
               (SELECT COUNT(*) FROM regions r WHERE r.asset_id = a.id),
               a.title, a.note, a.added_at, a.width, a.height
             FROM temp.csv_ids c
             JOIN assets a ON a.id = c.id
             LEFT JOIN asset_projects ap ON ap.asset_id = a.id AND ap.is_primary = 1
             LEFT JOIN projects p ON p.id = ap.project_id
             ORDER BY c.n",
        )
        .fetch_all(&mut *conn)
        .await?;
        let mut out = String::from(
            "\u{feff}file,building,architects,city,country,year,tags,favorite,snips,title,note,width,height,added\r\n",
        );
        for (
            root,
            rel,
            building,
            architects,
            city,
            country,
            year,
            tags,
            fav,
            boxes,
            title,
            note,
            added,
            w,
            h,
        ) in rows
        {
            let file = match (root, rel) {
                (Some(r), Some(rel)) => plinth_core::paths::join(&r, &rel),
                _ => String::new(),
            };
            let fields = [
                file,
                building.unwrap_or_default(),
                architects.unwrap_or_default(),
                city.unwrap_or_default(),
                country.unwrap_or_default(),
                year.map(|y| y.to_string()).unwrap_or_default(),
                tags.unwrap_or_default(),
                if fav != 0 {
                    "yes".into()
                } else {
                    String::new()
                },
                boxes.to_string(),
                title.unwrap_or_default(),
                note.unwrap_or_default(),
                w.to_string(),
                h.to_string(),
                added,
            ];
            out.push_str(
                &fields
                    .iter()
                    .map(|f| csv_field(f))
                    .collect::<Vec<_>>()
                    .join(","),
            );
            out.push_str("\r\n");
        }
        Ok(out)
    }
}
