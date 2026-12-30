//! Performance diagnostics on a library database: timings for the hot queries, before and after
//! refreshing the planner statistics. Usage:
//! `cargo run --release -p archilog-store --example perf -- <library.db> [--optimize]`

#![allow(clippy::print_stdout)] // a command-line diagnostic: printing is its output

use std::time::Instant;

use archilog_store::Store;
use archilog_store::search::{ResultMode, SearchRequest};

#[tokio::main]
async fn main() {
    let path = std::env::args().nth(1).expect("path to library.db");
    let optimize = std::env::args().any(|a| a == "--optimize");
    let store = Store::open(std::path::Path::new(&path))
        .await
        .expect("open");
    if optimize {
        let t = Instant::now();
        store.optimize().await.expect("optimize");
        println!("optimize: {:.0} ms", t.elapsed().as_secs_f64() * 1000.0);
    }
    let element: String = sqlx::query_scalar(
        "SELECT t.name FROM region_tags rt JOIN tags t ON t.id = rt.tag_id GROUP BY t.id ORDER BY COUNT(*) DESC LIMIT 1",
    )
    .fetch_one(&store.pool)
    .await
    .unwrap();
    let el = format!("element:{}", archilog_core::facets::quote_value(&element));
    let reqs = [
        ("search all", SearchRequest::default()),
        (
            "search element",
            SearchRequest {
                query: el.clone(),
                ..Default::default()
            },
        ),
        (
            "search element+type",
            SearchRequest {
                query: format!("{el} type:museum"),
                mode: ResultMode::FullImages,
                ..Default::default()
            },
        ),
        (
            "search element images",
            SearchRequest {
                query: el.clone(),
                mode: ResultMode::FullImages,
                ..Default::default()
            },
        ),
    ];
    for (name, r) in &reqs {
        let t = Instant::now();
        let n = store.search(r).await.unwrap().ids.len();
        println!(
            "{name:<24} {:>8.1} ms  ({n} results)",
            t.elapsed().as_secs_f64() * 1000.0
        );
    }
    for q in ["", el.as_str()] {
        let t = Instant::now();
        store.facet_counts(q, None, 40).await.unwrap();
        println!(
            "facet counts {q:<12} {:>8.1} ms",
            t.elapsed().as_secs_f64() * 1000.0
        );
    }
    let t = Instant::now();
    store.index_counts(None).await.unwrap();
    println!(
        "index counts             {:>8.1} ms",
        t.elapsed().as_secs_f64() * 1000.0
    );
    // Unchanged library: whole-library counts and search come from the cache.
    let t = Instant::now();
    store.facet_counts("", None, 40).await.unwrap();
    store.index_counts(None).await.unwrap();
    store.search(&SearchRequest::default()).await.unwrap();
    println!(
        "cached: counts x2 + search {:>6.1} ms",
        t.elapsed().as_secs_f64() * 1000.0
    );
    let all = store.search(&SearchRequest::default()).await.unwrap();
    let ids: Vec<String> = all.ids.iter().take(300).cloned().collect();
    let kinds: String = all.kinds.chars().take(300).collect();
    let t = Instant::now();
    store.cards(&kinds, &ids).await.unwrap();
    println!(
        "cards 300                {:>8.1} ms",
        t.elapsed().as_secs_f64() * 1000.0
    );
    if std::env::args().any(|a| a == "--variants") {
        variants(&store).await;
    }
}

#[allow(dead_code)]
async fn variants(store: &Store) {
    let mut conn = store.pool.acquire().await.unwrap();
    let q = |name: &'static str, sql: &'static str| (name, sql);
    for (name, sql) in [
        q(
            "tag hits, no res join (UNION)",
            "WITH hits AS (SELECT asset_id AS aid, tag_id AS tid FROM asset_tags UNION SELECT ap.asset_id, pt.tag_id FROM asset_projects ap JOIN project_tags pt ON pt.project_id = ap.project_id UNION SELECT r.asset_id, rt.tag_id FROM regions r JOIN region_tags rt ON rt.region_id = r.id) SELECT tc.ancestor_id, COUNT(DISTINCT h.aid) FROM hits h JOIN tag_closure tc ON tc.descendant_id = h.tid GROUP BY tc.ancestor_id",
        ),
        q(
            "per tag first, then roll up distinct",
            "WITH hits AS (SELECT asset_id AS aid, tag_id AS tid FROM asset_tags UNION ALL SELECT ap.asset_id, pt.tag_id FROM asset_projects ap JOIN project_tags pt ON pt.project_id = ap.project_id UNION ALL SELECT r.asset_id, rt.tag_id FROM regions r JOIN region_tags rt ON rt.region_id = r.id), pairs AS (SELECT DISTINCT h.aid, tc.ancestor_id AS anc FROM hits h JOIN tag_closure tc ON tc.descendant_id = h.tid) SELECT anc, COUNT(*) FROM pairs GROUP BY anc",
        ),
        q(
            "rows in hits",
            "SELECT COUNT(*), 0 FROM (SELECT asset_id FROM asset_tags UNION ALL SELECT ap.asset_id FROM asset_projects ap JOIN project_tags pt ON pt.project_id = ap.project_id UNION ALL SELECT r.asset_id FROM regions r JOIN region_tags rt ON rt.region_id = r.id)",
        ),
        q(
            "ids by added_at",
            "SELECT id, 0 FROM assets ORDER BY added_at DESC",
        ),
    ] {
        let t = Instant::now();
        let rows: Vec<(String, i64)> = sqlx::query_as::<_, (String, i64)>(sql)
            .fetch_all(&mut *conn)
            .await
            .unwrap_or_else(|e| {
                println!("{name}: {e}");
                vec![]
            });
        println!(
            "{name:<40} {:>8.1} ms  ({} rows)",
            t.elapsed().as_secs_f64() * 1000.0,
            rows.len()
        );
    }
}
