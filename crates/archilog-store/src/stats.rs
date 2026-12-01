//! Library-wide figures for the Insights screen: how far the tagging work has got, and when the
//! photographs were taken. Read-only aggregates over every image in the library.

use serde::Serialize;
use specta::Type;
use sqlx::SqliteConnection;

use crate::{Store, StoreResult};

#[derive(Debug, Clone, Default, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStats {
    pub images: u32,
    /// Boxes drawn on images.
    pub snips: u32,
    /// Images with a tag on the image itself or on one of its boxes.
    pub tagged: u32,
    pub with_building: u32,
    pub with_boxes: u32,
    pub favorites: u32,
    /// Images per year taken (from the file's capture date), oldest first.
    pub taken_by_year: Vec<YearCount>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct YearCount {
    pub year: i32,
    pub count: u32,
}

pub async fn library_stats(conn: &mut SqliteConnection) -> StoreResult<LibraryStats> {
    let (images, tagged, with_building, with_boxes, favorites): (i64, i64, i64, i64, i64) =
        sqlx::query_as(
            "SELECT COUNT(*),
                coalesce(sum(EXISTS (SELECT 1 FROM asset_tags x WHERE x.asset_id = a.id)
                    OR EXISTS (SELECT 1 FROM regions r JOIN region_tags rt ON rt.region_id = r.id
                               WHERE r.asset_id = a.id)), 0),
                coalesce(sum(EXISTS (SELECT 1 FROM asset_projects ap WHERE ap.asset_id = a.id)), 0),
                coalesce(sum(EXISTS (SELECT 1 FROM regions r WHERE r.asset_id = a.id)), 0),
                coalesce(sum(a.favorite <> 0), 0)
             FROM assets a",
        )
        .fetch_one(&mut *conn)
        .await?;
    let snips: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM regions")
        .fetch_one(&mut *conn)
        .await?;
    let years: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT CAST(substr(taken_at, 1, 4) AS INTEGER) AS y, COUNT(*) FROM assets
         WHERE taken_at IS NOT NULL AND length(taken_at) >= 4
         GROUP BY y HAVING y BETWEEN 1826 AND 2100 ORDER BY y",
    )
    .fetch_all(&mut *conn)
    .await?;
    let n = |v: i64| u32::try_from(v).unwrap_or(u32::MAX);
    Ok(LibraryStats {
        images: n(images),
        snips: n(snips),
        tagged: n(tagged),
        with_building: n(with_building),
        with_boxes: n(with_boxes),
        favorites: n(favorites),
        taken_by_year: years
            .into_iter()
            .map(|(year, count)| YearCount {
                year: year as i32,
                count: n(count),
            })
            .collect(),
    })
}

impl Store {
    pub async fn library_stats(&self) -> StoreResult<LibraryStats> {
        let mut conn = self.pool.acquire().await?;
        library_stats(&mut conn).await
    }
}
