//! Build a demo library: generate images, scan them into a separate library file (never your
//! real library), and add random buildings, people, tags, and boxes.

use std::path::Path;
use std::sync::Arc;

use archilog_core::command::{Command, CreditInput, PersonInput, ProjectInput, Target};
use archilog_core::geometry::NormRect;
use archilog_core::model::{CreditRole, ProjectStatus};
use archilog_index::jobs::{JobControl, ScanReport};
use archilog_index::{Indexer, Scope};
use archilog_media::cache::DiskCache;
use archilog_store::Store;

use super::synthetic::{self, Profile, Rng};

pub struct DemoReport {
    pub dir: std::path::PathBuf,
    pub written: usize,
    pub scan: ScanReport,
    pub buildings: usize,
    pub boxes: usize,
    /// Query timings in ms (best of three).
    pub timings: Vec<(String, f64)>,
}

pub async fn build(profile: Profile) -> Result<DemoReport, Box<dyn std::error::Error>> {
    let dir = synthetic::demo_dir(profile);
    let images_dir = dir.join("images");
    let written = {
        let d = dir.clone();
        tokio::task::spawn_blocking(move || synthetic::write_images(profile, &d)).await??
    };
    let data = dir.join("data");
    let cache_dir = dir.join("cache");
    synthetic::ensure_dir(&data)?;
    let store = Store::open(&data.join("library.db")).await?;
    let root = match store.roots().await?.into_iter().next() {
        Some(r) => r,
        None => {
            let id = archilog_index::roots::add_root(&store, &images_dir, &[]).await?;
            store.root(&id).await?
        }
    };
    let cache = Arc::new(DiskCache::new(cache_dir));
    cache.set_library_roots(vec![root.path.clone()]);
    let indexer = Indexer::new(store.clone(), cache, Arc::new(archilog_index::build_pool()));
    let scan = indexer
        .reconcile(&root, Scope::All, &JobControl::default(), |_, _| {})
        .await?;

    let (buildings, boxes) = if store.projects().await?.is_empty() {
        decorate(&store, profile).await?
    } else {
        (0, 0)
    };
    store.optimize().await?;
    let timings = bench(&store).await?;
    Ok(DemoReport {
        dir,
        written,
        scan,
        buildings,
        boxes,
        timings,
    })
}

/// Random metadata on top of the scanned images.
async fn decorate(
    store: &Store,
    profile: Profile,
) -> Result<(usize, usize), Box<dyn std::error::Error>> {
    let mut rng = Rng::new(42);
    let assets: Vec<String> =
        sqlx::query_scalar("SELECT id FROM assets ORDER BY sort_folder, sort_file_name")
            .fetch_all(&store.pool)
            .await?;
    let element_tags: Vec<String> =
        sqlx::query_scalar("SELECT id FROM tags WHERE seed_key LIKE 'elements.%.%'")
            .fetch_all(&store.pool)
            .await?;
    let material_tags: Vec<String> =
        sqlx::query_scalar("SELECT id FROM tags WHERE seed_key LIKE 'materiality.%.%'")
            .fetch_all(&store.pool)
            .await?;
    let type_tags: Vec<String> =
        sqlx::query_scalar("SELECT id FROM tags WHERE seed_key LIKE 'types.%.%'")
            .fetch_all(&store.pool)
            .await?;
    let pick = |rng: &mut Rng, v: &[String]| v[rng.below(v.len() as u64) as usize].clone();

    let n_people = (assets.len() / 100).clamp(6, 300);
    let mut people = Vec::new();
    for i in 0..n_people {
        let out = store
            .execute(&Command::CreatePerson {
                input: PersonInput {
                    name: format!("Architect {i:03}"),
                    ..Default::default()
                },
            })
            .await?;
        people.push(out.created[0].clone());
    }
    let n_buildings = (assets.len() / 25).clamp(8, 4000);
    let mut buildings = Vec::new();
    for i in 0..n_buildings {
        let year = 1900 + rng.below(125) as i32;
        let out = store
            .execute(&Command::CreateProject {
                input: ProjectInput {
                    name: format!("Building {i:04}"),
                    year_end: Some(year),
                    status: Some(ProjectStatus::Built),
                    city: Some(format!("City {}", rng.below(40))),
                    country: Some(
                        [
                            "Switzerland",
                            "Japan",
                            "Portugal",
                            "Finland",
                            "Mexico",
                            "India",
                        ][rng.below(6) as usize]
                            .into(),
                    ),
                    ..Default::default()
                },
                credits: vec![CreditInput {
                    person_id: pick(&mut rng, &people),
                    role: CreditRole::Architect,
                }],
            })
            .await?;
        let b = out.created[0].clone();
        store
            .execute(&Command::AddTags {
                targets: vec![Target::Project(b.clone())],
                tag_ids: vec![pick(&mut rng, &type_tags), pick(&mut rng, &material_tags)],
            })
            .await?;
        buildings.push(b);
    }
    // Buildings for most images, in runs (like real folders of one project).
    for chunk in assets.chunks(25) {
        if rng.below(10) < 8 {
            let b = pick(&mut rng, &buildings);
            store
                .execute(&Command::SetBuilding {
                    asset_ids: chunk.to_vec(),
                    project_id: Some(b),
                })
                .await?;
        }
    }
    // Boxes on about one image in five.
    let mut boxes = 0;
    let max_boxes = match profile {
        Profile::Stress => 20_000,
        _ => usize::MAX,
    };
    for a in &assets {
        if boxes >= max_boxes {
            break;
        }
        if rng.below(5) != 0 {
            continue;
        }
        for _ in 0..(1 + rng.below(3)) {
            let w = 0.1 + rng.unit() * 0.4;
            let h = 0.1 + rng.unit() * 0.4;
            let rect = NormRect {
                x: rng.unit() * (1.0 - w),
                y: rng.unit() * (1.0 - h),
                w,
                h,
            };
            store
                .execute(&Command::CreateRegion {
                    asset_id: a.clone(),
                    rect,
                    tag_ids: vec![pick(&mut rng, &element_tags)],
                    label: None,
                })
                .await?;
            boxes += 1;
        }
    }
    Ok((buildings.len(), boxes))
}

pub fn print(
    report: &DemoReport,
    profile: Profile,
    out: &mut impl std::io::Write,
) -> std::io::Result<()> {
    writeln!(
        out,
        "Demo library ({}) at {}",
        profile.name(),
        report.dir.display()
    )?;
    writeln!(out, "  images written: {}", report.written)?;
    writeln!(
        out,
        "  scan: found {}, new {}, unchanged {}, errors {}, {:.1} s, {:.0} files/s",
        report.scan.found,
        report.scan.new,
        report.scan.unchanged,
        report.scan.errors,
        report.scan.elapsed_ms as f64 / 1000.0,
        report.scan.files_per_second
    )?;
    writeln!(
        out,
        "  buildings: {}, boxes: {}",
        report.buildings, report.boxes
    )?;
    writeln!(
        out,
        "  timings (best of 3, target < 150 ms for search and counts):"
    )?;
    for (what, ms) in &report.timings {
        writeln!(out, "    {ms:>8.1} ms  {what}")?;
    }
    let data = report.dir.join("data");
    let cache = report.dir.join("cache");
    writeln!(out, "Run the app on it:")?;
    writeln!(
        out,
        "  $env:ARCHILOG_DATA_DIR='{}'; $env:ARCHILOG_CACHE_DIR='{}'; pnpm tauri dev",
        data.display(),
        cache.display()
    )?;
    Ok(())
}

pub fn exists(profile: Profile) -> bool {
    Path::new(&synthetic::demo_dir(profile))
        .join("data")
        .join("library.db")
        .exists()
}

/// Best of three timings (ms) of the queries behind the performance targets (docs/PLAN.md):
/// search and facet counts under 150 ms at 100k images.
pub async fn bench(store: &Store) -> Result<Vec<(String, f64)>, Box<dyn std::error::Error>> {
    use archilog_store::search::{ResultMode, SearchRequest};
    macro_rules! best_of_3 {
        ($e:expr) => {{
            let mut best = f64::MAX;
            for _ in 0..3 {
                let t = std::time::Instant::now();
                let _ = $e.await?;
                best = best.min(t.elapsed().as_secs_f64() * 1000.0);
            }
            best
        }};
    }
    let element: Option<String> = sqlx::query_scalar(
        "SELECT t.name FROM region_tags rt JOIN tags t ON t.id = rt.tag_id GROUP BY t.id ORDER BY COUNT(*) DESC LIMIT 1",
    )
    .fetch_optional(&store.pool)
    .await?;
    let el = element
        .map(|n| format!("element:{}", archilog_core::facets::quote_value(&n)))
        .unwrap_or_else(|| "element:beam".into());
    let all = SearchRequest::default();
    let snips = SearchRequest {
        query: el.clone(),
        ..Default::default()
    };
    let images = SearchRequest {
        query: format!("{el} type:museum"),
        mode: ResultMode::FullImages,
        ..Default::default()
    };
    let words = SearchRequest {
        query: "concrete".into(),
        ..Default::default()
    };
    let mut out = vec![
        (
            "search: whole library".to_string(),
            best_of_3!(store.search(&all)),
        ),
        (
            format!("search: {el} (snips)"),
            best_of_3!(store.search(&snips)),
        ),
        (
            format!("search: {el} type:museum (images)"),
            best_of_3!(store.search(&images)),
        ),
        (
            "search: text \"concrete\"".to_string(),
            best_of_3!(store.search(&words)),
        ),
        (
            "facet counts: whole library".to_string(),
            best_of_3!(store.facet_counts("", None, 40)),
        ),
        (
            format!("facet counts: {el}"),
            best_of_3!(store.facet_counts(&el, None, 40)),
        ),
        (
            "index counts".to_string(),
            best_of_3!(store.index_counts(None)),
        ),
    ];
    let first = store.search(&all).await?;
    let n = first.ids.len().min(300);
    let kinds: String = first.kinds.chars().take(n).collect();
    let ids = first.ids[..n].to_vec();
    out.push((
        format!("cards: {n} (one screen ahead)"),
        best_of_3!(store.cards(&kinds, &ids)),
    ));
    if let Some(a) = first.asset_ids.first() {
        out.push(("viewer item".to_string(), best_of_3!(store.viewer_item(a))));
    }
    Ok(out)
}
