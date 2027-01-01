//! Collections (manual and smart) and duplicate detection, read side. Edits go through
//! `commands` like everything else.

use std::collections::{BTreeMap, HashMap};

use archilog_core::geometry::NormRect;
use serde::Serialize;
use specta::Type;

use crate::search::SearchResult;
use crate::{Store, StoreError, StoreResult};

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionCover {
    pub asset_id: String,
    pub content_hash: String,
    pub region_id: Option<String>,
    pub region_version: Option<i64>,
    /// Version of the frame around the piece, when the image has one (D-170).
    pub crop_version: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionInfo {
    pub id: String,
    pub name: String,
    /// "manual" or "smart".
    pub kind: String,
    /// The saved query of a smart collection.
    pub query: Option<String>,
    pub note: Option<String>,
    /// Items in a manual collection (smart collections are counted by running their query).
    pub item_count: u32,
    pub cover: Option<CollectionCover>,
    pub updated_at: String,
}

/// A manual collection's items in their order, in the same column layout as search results.
#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CollectionView {
    pub info: CollectionInfo,
    pub result: SearchResult,
    /// The collection item id of each result entry (for reorder, notes, removal).
    pub item_ids: Vec<String>,
    pub notes: Vec<Option<String>>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateFile {
    pub file_id: String,
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateMember {
    pub asset_id: String,
    pub content_hash: String,
    pub width: u32,
    pub height: u32,
    pub files: Vec<DuplicateFile>,
    /// Hash distance to the first member (0 for identical files).
    pub distance: u32,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    /// "exact": one image stored in several files. "near": visually similar images.
    pub kind: String,
    pub members: Vec<DuplicateMember>,
}

type CollRow = (
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    i64,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<i64>,
    String,
    Option<String>,
);

const COLL_SELECT: &str = "SELECT c.id, c.name, c.kind, c.query, c.note,
       (SELECT COUNT(*) FROM collection_items i WHERE i.collection_id = c.id),
       coalesce(c.cover_asset_id, cr.asset_id, fa.id, fr.asset_id),
       coalesce(ca.content_hash, cra.content_hash, fa.content_hash, fra.content_hash),
       coalesce(c.cover_region_id, CASE WHEN c.cover_asset_id IS NULL AND fa.id IS NULL THEN fr.id END),
       coalesce(cr.version, CASE WHEN c.cover_asset_id IS NULL AND fa.id IS NULL THEN fr.version END),
       c.updated_at,
       CASE WHEN c.cover_asset_id IS NULL THEN fa.crop ELSE ca.crop END
FROM collections c
LEFT JOIN assets ca ON ca.id = c.cover_asset_id
LEFT JOIN regions cr ON cr.id = c.cover_region_id
LEFT JOIN assets cra ON cra.id = cr.asset_id
LEFT JOIN collection_items fi ON fi.id = (SELECT i.id FROM collection_items i WHERE i.collection_id = c.id ORDER BY i.position LIMIT 1)
LEFT JOIN assets fa ON fa.id = fi.asset_id
LEFT JOIN regions fr ON fr.id = fi.region_id
LEFT JOIN assets fra ON fra.id = fr.asset_id";

fn info(r: CollRow) -> CollectionInfo {
    let cover = match (r.6, r.7) {
        (Some(asset_id), Some(content_hash)) => Some(CollectionCover {
            asset_id,
            content_hash,
            region_id: r.8,
            region_version: r.9,
            crop_version: crate::read::crop_rect(r.11.as_deref()).map(NormRect::version),
        }),
        _ => None,
    };
    CollectionInfo {
        id: r.0,
        name: r.1,
        kind: r.2,
        query: r.3,
        note: r.4,
        item_count: r.5.max(0) as u32,
        cover,
        updated_at: r.10,
    }
}

impl Store {
    pub async fn collections(&self) -> StoreResult<Vec<CollectionInfo>> {
        let rows: Vec<CollRow> =
            sqlx::query_as(sqlf!("{COLL_SELECT} ORDER BY c.sort_order, c.name_fold"))
                .fetch_all(&self.pool)
                .await?;
        Ok(rows.into_iter().map(info).collect())
    }

    pub async fn collection(&self, id: &str, padding: f64) -> StoreResult<CollectionView> {
        let row: Option<CollRow> = sqlx::query_as(sqlf!("{COLL_SELECT} WHERE c.id = ?"))
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        let info = info(row.ok_or(StoreError::NotFound {
            entity: "collection",
            id: id.to_string(),
        })?);
        let items: Vec<(String, Option<String>, Option<String>, Option<String>, i64, i64, Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<String>, Option<String>)> =
            sqlx::query_as(
                "SELECT i.id, i.asset_id, i.region_id, coalesce(i.asset_id, r.asset_id), coalesce(a.width, ra.width, 0), coalesce(a.height, ra.height, 0),
                        r.x, r.y, r.w, r.h, i.note, a.crop
                 FROM collection_items i
                 LEFT JOIN assets a ON a.id = i.asset_id
                 LEFT JOIN regions r ON r.id = i.region_id
                 LEFT JOIN assets ra ON ra.id = r.asset_id
                 WHERE i.collection_id = ? ORDER BY i.position, i.created_at",
            )
            .bind(id)
            .fetch_all(&self.pool)
            .await?;
        let padding = if padding.is_finite() {
            padding.clamp(0.0, 0.5)
        } else {
            0.0
        };
        let mut result = SearchResult::default();
        let mut item_ids = Vec::with_capacity(items.len());
        let mut notes = Vec::with_capacity(items.len());
        for (item_id, asset_id, region_id, parent, aw, ah, rx, ry, rw, rh, note, crop) in items {
            let Some(parent) = parent else { continue };
            let (w, h) = (aw.max(1) as u32, ah.max(1) as u32);
            let aspect = match (&region_id, rx, ry, rw, rh) {
                (Some(_), Some(x), Some(y), Some(rw), Some(rh)) => {
                    result.snip_count += 1;
                    result.kinds.push('r');
                    NormRect { x, y, w: rw, h: rh }
                        .context(padding, w, h)
                        .aspect(w, h)
                }
                _ => {
                    result.image_count += 1;
                    result.kinds.push('a');
                    if aw <= 0 || ah <= 0 {
                        1.5
                    } else {
                        crate::read::crop_rect(crop.as_deref())
                            .map_or(aw as f64 / ah as f64, |piece| piece.aspect(w, h))
                    }
                }
            };
            result
                .ids
                .push(region_id.or(asset_id).unwrap_or_else(|| parent.clone()));
            result.asset_ids.push(parent);
            result.aspects.push(aspect.clamp(0.05, 20.0) as f32);
            item_ids.push(item_id);
            notes.push(note);
        }
        Ok(CollectionView {
            info,
            result,
            item_ids,
            notes,
        })
    }

    /// Exact duplicates (one image in several files) and near duplicates (perceptual hash within
    /// `threshold` bits). Each asset appears in at most one near-duplicate group.
    pub async fn duplicates(&self, threshold: u32) -> StoreResult<Vec<DuplicateGroup>> {
        let threshold = threshold.min(32);
        let files: Vec<(String, String, String, String, String)> = sqlx::query_as(
            "SELECT f.asset_id, f.id, ro.path, f.rel_path, f.status FROM files f JOIN roots ro ON ro.id = f.root_id
             WHERE f.asset_id IS NOT NULL AND f.status != 'excluded' ORDER BY ro.label, f.rel_path_lower",
        )
        .fetch_all(&self.pool)
        .await?;
        let mut by_asset: HashMap<String, Vec<DuplicateFile>> = HashMap::new();
        for (asset_id, file_id, root, rel, status) in files {
            by_asset.entry(asset_id).or_default().push(DuplicateFile {
                file_id,
                path: archilog_core::paths::join(&root, &rel),
                status,
            });
        }
        let assets: Vec<(String, String, i64, i64, Option<String>)> = sqlx::query_as(
            "SELECT id, content_hash, width, height, phash FROM assets ORDER BY added_at, id",
        )
        .fetch_all(&self.pool)
        .await?;
        let member =
            |id: &str,
             hash: &str,
             w: i64,
             h: i64,
             distance: u32,
             files: &HashMap<String, Vec<DuplicateFile>>| DuplicateMember {
                asset_id: id.to_string(),
                content_hash: hash.to_string(),
                width: w.max(0) as u32,
                height: h.max(0) as u32,
                files: files.get(id).cloned().unwrap_or_default(),
                distance,
            };

        let mut out = Vec::new();
        for (id, hash, w, h, _) in &assets {
            if by_asset.get(id).is_some_and(|f| f.len() > 1) {
                out.push(DuplicateGroup {
                    kind: "exact".into(),
                    members: vec![member(id, hash, *w, *h, 0, &by_asset)],
                });
            }
        }

        // Near duplicates: BK-tree over 64-bit hashes.
        let hashes: Vec<(usize, u64)> = assets
            .iter()
            .enumerate()
            .filter_map(|(i, a)| {
                a.4.as_deref()
                    .and_then(|p| u64::from_str_radix(p, 16).ok())
                    .map(|v| (i, v))
            })
            .collect();
        let mut tree = BkTree::default();
        for &(i, v) in &hashes {
            tree.insert(v, i);
        }
        let mut grouped = vec![false; assets.len()];
        let mut groups: BTreeMap<usize, Vec<(usize, u32)>> = BTreeMap::new();
        for &(i, v) in &hashes {
            if grouped[i] {
                continue;
            }
            let mut near: Vec<(usize, u32)> = tree
                .within(v, threshold)
                .into_iter()
                .filter(|&(j, _)| j != i && !grouped[j])
                .collect();
            if near.is_empty() {
                continue;
            }
            near.sort_by_key(|&(j, d)| (d, j));
            grouped[i] = true;
            for &(j, _) in &near {
                grouped[j] = true;
            }
            let mut members = vec![(i, 0)];
            members.extend(near);
            groups.insert(i, members);
        }
        for members in groups.into_values() {
            out.push(DuplicateGroup {
                kind: "near".into(),
                members: members
                    .into_iter()
                    .map(|(j, d)| {
                        let a = &assets[j];
                        member(&a.0, &a.1, a.2, a.3, d, &by_asset)
                    })
                    .collect(),
            });
        }
        Ok(out)
    }
}

/// A BK-tree on Hamming distance for near-duplicate lookup.
#[derive(Default)]
pub struct BkTree {
    nodes: Vec<(u64, usize, Vec<(u32, usize)>)>,
}

impl BkTree {
    pub fn insert(&mut self, hash: u64, item: usize) {
        if self.nodes.is_empty() {
            self.nodes.push((hash, item, Vec::new()));
            return;
        }
        let mut at = 0;
        loop {
            let d = (self.nodes[at].0 ^ hash).count_ones();
            match self.nodes[at].2.iter().find(|(k, _)| *k == d) {
                Some(&(_, child)) => at = child,
                None => {
                    let idx = self.nodes.len();
                    self.nodes.push((hash, item, Vec::new()));
                    self.nodes[at].2.push((d, idx));
                    return;
                }
            }
        }
    }

    /// Items within `max` bits of `hash`, with their distance.
    pub fn within(&self, hash: u64, max: u32) -> Vec<(usize, u32)> {
        let mut out = Vec::new();
        if self.nodes.is_empty() {
            return out;
        }
        let mut stack = vec![0usize];
        while let Some(at) = stack.pop() {
            let (h, item, children) = &self.nodes[at];
            let d = (h ^ hash).count_ones();
            if d <= max {
                out.push((*item, d));
            }
            for &(k, child) in children {
                if k + max >= d && k <= d + max {
                    stack.push(child);
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bk_tree_finds_hashes_within_the_threshold() {
        let mut t = BkTree::default();
        let hashes = [0u64, 0b1, 0b11, 0b1111_0000, u64::MAX];
        for (i, h) in hashes.iter().enumerate() {
            t.insert(*h, i);
        }
        let mut near: Vec<usize> = t.within(0, 2).into_iter().map(|(i, _)| i).collect();
        near.sort();
        assert_eq!(near, vec![0, 1, 2]);
        assert_eq!(t.within(u64::MAX, 0), vec![(4, 0)]);
        assert!(t.within(0b1010_1010_1010, 1).is_empty());
    }
}
