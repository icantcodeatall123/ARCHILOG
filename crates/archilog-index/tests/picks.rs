//! Single photos added one at a time: only the picked files of a folder join the library, the
//! folder can later be widened to a whole folder, and a folder added around picked photos takes
//! them over with their metadata.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use archilog_core::command::Command;
use archilog_index::jobs::{JobControl, ScanReport};
use archilog_index::roots::{add_files, add_folder};
use archilog_index::{Indexer, Scope};
use archilog_media::cache::DiskCache;
use archilog_store::Store;

struct World {
    _tmp: tempfile::TempDir,
    base: PathBuf,
    store: Store,
    indexer: Indexer,
}

fn png(shade: u8) -> Vec<u8> {
    let img = image::RgbImage::from_fn(20, 20, |x, y| {
        image::Rgb([shade, (x % 255) as u8, (y % 255) as u8])
    });
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

fn write(p: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, bytes).unwrap();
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
    let indexer = Indexer::new(store.clone(), cache, pool);
    World {
        _tmp: tmp,
        base,
        store,
        indexer,
    }
}

impl World {
    async fn scan(&self, root_id: &str, scope: Scope) -> ScanReport {
        let root = self.store.root(root_id).await.unwrap();
        self.indexer
            .reconcile(&root, scope, &JobControl::default(), |_, _| {})
            .await
            .unwrap()
    }
    async fn rel_paths(&self) -> Vec<String> {
        sqlx::query_scalar(
            "SELECT rel_path FROM files WHERE status = 'ok' AND asset_id IS NOT NULL ORDER BY rel_path",
        )
        .fetch_all(&self.store.pool)
        .await
        .unwrap()
    }
}

#[tokio::test]
async fn only_picked_photos_join_the_library() {
    let w = world().await;
    let dir = w.base.join("Downloads");
    for (name, shade) in [("a.png", 1), ("b.png", 2), ("c.png", 3)] {
        write(&dir.join(name), &png(shade));
    }
    write(&dir.join("notes.txt"), b"not a photo");
    write(&dir.join("Sub").join("deep.png"), &png(4));

    let r = add_files(
        &w.store,
        &[
            dir.join("a.png"),
            dir.join("b.png"),
            dir.join("notes.txt"),
            dir.join("Sub"),
        ],
        &[],
    )
    .await
    .unwrap();
    assert_eq!((r.added, r.skipped, r.roots.len()), (2, 2, 1));
    assert!(r.roots[0].created);
    let root_id = r.roots[0].root_id.clone();
    w.scan(&root_id, Scope::All).await;
    assert_eq!(
        w.rel_paths().await,
        ["a.png", "b.png"],
        "the rest of the folder stays out"
    );

    // A change elsewhere in the folder (as the watcher would report it) adds nothing.
    w.scan(&root_id, Scope::Paths(vec![dir.join("c.png"), dir.clone()]))
        .await;
    assert_eq!(w.rel_paths().await, ["a.png", "b.png"]);

    // Another photo from the same folder joins the same root, looked at on its own.
    let r = add_files(&w.store, &[dir.join("c.png"), dir.join("A.PNG")], &[])
        .await
        .unwrap();
    assert_eq!((r.added, r.roots.len()), (1, 1));
    assert!(!r.roots[0].created);
    assert_eq!(r.roots[0].root_id, root_id);
    w.scan(&root_id, Scope::Paths(vec![dir.join("c.png")]))
        .await;
    assert_eq!(w.rel_paths().await, ["a.png", "b.png", "c.png"]);
    assert_eq!(w.store.roots().await.unwrap().len(), 1);

    // Removed from the library, then dropped in again: it comes back.
    let asset: String = sqlx::query_scalar("SELECT asset_id FROM files WHERE rel_path = 'b.png'")
        .fetch_one(&w.store.pool)
        .await
        .unwrap();
    w.store
        .execute(&Command::RemoveFromLibrary {
            asset_ids: vec![asset],
        })
        .await
        .unwrap();
    w.scan(&root_id, Scope::All).await;
    assert_eq!(w.rel_paths().await, ["a.png", "c.png"]);
    add_files(&w.store, &[dir.join("b.png")], &[])
        .await
        .unwrap();
    w.scan(&root_id, Scope::All).await;
    assert_eq!(w.rel_paths().await, ["a.png", "b.png", "c.png"]);

    // Adding the folder itself widens the same root to everything in it.
    let added = add_folder(&w.store, &dir, &[]).await.unwrap();
    assert!(added.widened);
    assert_eq!(added.id, root_id);
    w.scan(&root_id, Scope::All).await;
    assert_eq!(
        w.rel_paths().await,
        ["Sub\\deep.png", "a.png", "b.png", "c.png"]
    );
    assert!(dir.join("notes.txt").exists());
}

#[tokio::test]
async fn a_folder_around_picked_photos_takes_them_over() {
    let w = world().await;
    let outer = w.base.join("Refs");
    let kahn = outer.join("Kahn");
    write(&kahn.join("salk.png"), &png(1));
    write(&kahn.join("other.png"), &png(2));
    write(&outer.join("top.png"), &png(3));

    let r = add_files(&w.store, &[kahn.join("salk.png")], &[])
        .await
        .unwrap();
    let picked = r.roots[0].root_id.clone();
    w.scan(&picked, Scope::All).await;
    let asset: String =
        sqlx::query_scalar("SELECT asset_id FROM files WHERE rel_path = 'salk.png'")
            .fetch_one(&w.store.pool)
            .await
            .unwrap();
    w.store
        .execute(&Command::SetFavorite {
            asset_ids: vec![asset.clone()],
            favorite: true,
        })
        .await
        .unwrap();

    // A folder inside a picked root's folder does not overlap it (picks are direct children).
    let inner = kahn.join("Drawings");
    write(&inner.join("plan.png"), &png(4));
    let inside = add_folder(&w.store, &inner, &[]).await.unwrap();
    assert!(!inside.widened && inside.absorbed.is_empty());
    w.store.remove_root(&inside.id).await.unwrap();

    let added = add_folder(&w.store, &outer, &[]).await.unwrap();
    assert_eq!(added.absorbed, vec![picked]);
    let roots = w.store.roots().await.unwrap();
    assert_eq!(roots.len(), 1);
    assert!(roots[0].picks.is_none());
    let r = w.scan(&added.id, Scope::All).await;
    assert_eq!(r.missing, 0, "{r:?}");
    assert_eq!(
        w.rel_paths().await,
        [
            "Kahn\\Drawings\\plan.png",
            "Kahn\\other.png",
            "Kahn\\salk.png",
            "top.png"
        ]
    );
    // The picked photo is the same asset, with what was set on it.
    let (kept, favorite): (String, i64) = sqlx::query_as(
        "SELECT a.id, a.favorite FROM assets a JOIN files f ON f.asset_id = a.id WHERE f.rel_path = 'Kahn\\salk.png'",
    )
    .fetch_one(&w.store.pool)
    .await
    .unwrap();
    assert_eq!((kept, favorite), (asset, 1));
}
