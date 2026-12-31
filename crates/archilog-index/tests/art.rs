//! Art that arrives through a scan: filed as art when its folder is, and framed on the piece
//! (D-170).

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::Ordering;

use archilog_core::model::Domain;
use archilog_index::jobs::{JobControl, ScanReport};
use archilog_index::{Indexer, Scope};
use archilog_media::cache::DiskCache;
use archilog_store::Store;

struct World {
    base: PathBuf,
    store: Store,
    indexer: Indexer,
    _tmp: tempfile::TempDir,
}

async fn world() -> World {
    let tmp = tempfile::tempdir().unwrap();
    let base = tmp.path().to_path_buf();
    std::fs::create_dir_all(base.join("data")).unwrap();
    let store = Store::open(&base.join("data").join("library.db"))
        .await
        .unwrap();
    let cache = Arc::new(DiskCache::new(base.join("cache")));
    let pool = Arc::new(archilog_index::build_pool());
    World {
        indexer: Indexer::new(store.clone(), cache, pool),
        base,
        store,
        _tmp: tmp,
    }
}

impl World {
    /// A folder of the demo paintings and a photo of nothing in particular.
    async fn folder(&self, name: &str, domain: Domain) -> String {
        let dir = self.base.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let demo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/fixtures/art-01.png");
        std::fs::copy(demo, dir.join("wall.png")).unwrap();
        image::RgbImage::from_fn(320, 240, |x, y| {
            image::Rgb([
                (x * 7 % 255) as u8,
                (y * 11 % 255) as u8,
                ((x ^ y) % 255) as u8,
            ])
        })
        .save(dir.join("plain.png"))
        .unwrap();
        let id = archilog_index::roots::add_root(&self.store, &dir, &[])
            .await
            .unwrap();
        self.store.set_root_domain(&id, domain).await.unwrap();
        id
    }
    async fn scan(&self, root: &str) -> ScanReport {
        let root = self.store.root(root).await.unwrap();
        self.indexer
            .reconcile(&root, Scope::All, &JobControl::default(), |_, _| {})
            .await
            .unwrap()
    }
    /// (file name, domain, framed, framed by hand)
    async fn images(&self) -> Vec<(String, String, bool, bool)> {
        sqlx::query_as(
            "SELECT f.rel_path, a.domain, a.crop IS NOT NULL, a.crop_by_hand
             FROM assets a JOIN files f ON f.asset_id = a.id ORDER BY f.rel_path",
        )
        .fetch_all(&self.store.pool)
        .await
        .unwrap()
    }
}

fn row(name: &str, domain: &str, framed: bool) -> (String, String, bool, bool) {
    (name.into(), domain.into(), framed, false)
}

#[tokio::test]
async fn art_is_framed_as_it_arrives() {
    let w = world().await;
    let root = w.folder("Museum", Domain::Art).await;
    let report = w.scan(&root).await;
    assert_eq!(
        report.added.len(),
        2,
        "the images that were added are named"
    );
    assert_eq!(
        w.images().await,
        [row("plain.png", "art", false), row("wall.png", "art", true)]
    );
    assert!(w.scan(&root).await.added.is_empty());
}

#[tokio::test]
async fn buildings_are_not_framed_and_the_switch_is_kept() {
    let w = world().await;
    let root = w.folder("Trip", Domain::Architecture).await;
    w.scan(&root).await;
    assert_eq!(
        w.images().await,
        [
            row("plain.png", "architecture", false),
            row("wall.png", "architecture", false)
        ]
    );

    let w = world().await;
    let root = w.folder("Museum", Domain::Art).await;
    w.indexer.frame_art.store(false, Ordering::Relaxed);
    w.scan(&root).await;
    assert!(w.images().await.iter().all(|i| !i.2));
}
