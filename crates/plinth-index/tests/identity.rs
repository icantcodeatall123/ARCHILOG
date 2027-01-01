//! File identity matrix: rename, move in a root, move between roots, copy, edit in place, edit
//! with a size change, delete, root offline and back, drive letter change with a root remap,
//! cloud-only file, watcher-scope moves, and remove-from-library exclusions.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use plinth_core::command::{Command, Target};
use plinth_core::geometry::NormRect;
use plinth_index::jobs::{JobControl, ScanReport};
use plinth_index::{Indexer, Scope};
use plinth_media::cache::DiskCache;
use plinth_store::Store;
use plinth_store::index_db::RootInfo;

struct World {
    _tmp: tempfile::TempDir,
    base: PathBuf,
    store: Store,
    indexer: Indexer,
}

fn png(w: u32, h: u32, shade: u8) -> Vec<u8> {
    let img = image::RgbImage::from_fn(w, h, |x, y| {
        image::Rgb([shade, (x % 255) as u8, (y % 255) as u8])
    });
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

async fn world() -> World {
    let tmp = tempfile::tempdir().unwrap();
    let base = tmp.path().to_path_buf();
    std::fs::create_dir_all(base.join("data")).unwrap();
    let store = Store::open(&base.join("data").join("library.db"))
        .await
        .unwrap();
    let cache = Arc::new(DiskCache::new(base.join("cache")));
    let pool = Arc::new(plinth_index::build_pool());
    let indexer = Indexer::new(store.clone(), cache, pool);
    World {
        _tmp: tmp,
        base,
        store,
        indexer,
    }
}

impl World {
    async fn add_root(&self, name: &str) -> RootInfo {
        let dir = self.base.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let id = plinth_index::roots::add_root(&self.store, &dir, &[])
            .await
            .unwrap();
        self.store.root(&id).await.unwrap()
    }
    async fn scan(&self, root: &RootInfo) -> ScanReport {
        let root = self.store.root(&root.id).await.unwrap();
        self.indexer
            .reconcile(&root, Scope::All, &JobControl::default(), |_, _| {})
            .await
            .unwrap()
    }
    async fn scan_paths(&self, root: &RootInfo, paths: Vec<PathBuf>) -> ScanReport {
        let root = self.store.root(&root.id).await.unwrap();
        self.indexer
            .reconcile(
                &root,
                Scope::Paths(paths),
                &JobControl::default(),
                |_, _| {},
            )
            .await
            .unwrap()
    }
    async fn files(&self) -> Vec<(String, String, String, Option<String>)> {
        sqlx::query_as("SELECT root_id, rel_path, status, asset_id FROM files ORDER BY rel_path")
            .fetch_all(&self.store.pool)
            .await
            .unwrap()
    }
    async fn assets(&self) -> Vec<String> {
        sqlx::query_scalar("SELECT id FROM assets ORDER BY id")
            .fetch_all(&self.store.pool)
            .await
            .unwrap()
    }
}

fn write(p: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, bytes).unwrap();
}

#[tokio::test]
async fn new_rename_move_copy_edit_delete() {
    let w = world().await;
    let a = w.add_root("RootA").await;
    let b = w.add_root("RootB").await;
    let ra = PathBuf::from(&a.path);
    let rb = PathBuf::from(&b.path);

    // New file
    write(&ra.join("x.png"), &png(60, 40, 10));
    let r = w.scan(&a).await;
    assert_eq!((r.new, r.errors), (1, 0), "{r:?}");
    let asset = w.assets().await[0].clone();
    let files = w.files().await;
    assert_eq!(
        files,
        vec![(
            a.id.clone(),
            "x.png".into(),
            "ok".into(),
            Some(asset.clone())
        )]
    );
    let dims: (i64, i64) = sqlx::query_as("SELECT width, height FROM assets")
        .fetch_one(&w.store.pool)
        .await
        .unwrap();
    assert_eq!(dims, (60, 40));
    // Tag it, so we can see metadata survive.
    let beam: String =
        sqlx::query_scalar("SELECT id FROM tags WHERE seed_key = 'elements.structure.beam'")
            .fetch_one(&w.store.pool)
            .await
            .unwrap();
    w.store
        .execute(&Command::AddTags {
            targets: vec![Target::Asset(asset.clone())],
            tag_ids: vec![beam.clone()],
        })
        .await
        .unwrap();

    // Unchanged rescan reads nothing.
    let r = w.scan(&a).await;
    assert_eq!((r.unchanged, r.new, r.changed), (1, 0, 0));

    // Rename in place: same asset, by Windows file ID.
    std::fs::rename(ra.join("x.png"), ra.join("y.png")).unwrap();
    let r = w.scan(&a).await;
    assert_eq!((r.moved, r.missing, r.new), (1, 0, 0), "{r:?}");
    assert_eq!(
        w.files().await,
        vec![(
            a.id.clone(),
            "y.png".into(),
            "ok".into(),
            Some(asset.clone())
        )]
    );

    // Move into a subfolder of the root.
    std::fs::create_dir_all(ra.join("sub")).unwrap();
    std::fs::rename(ra.join("y.png"), ra.join("sub").join("y.png")).unwrap();
    let r = w.scan(&a).await;
    assert_eq!((r.moved, r.missing), (1, 0));
    assert_eq!(w.files().await[0].1, "sub\\y.png");

    // Move to another root (same volume here, so the file ID matches).
    std::fs::rename(ra.join("sub").join("y.png"), rb.join("y.png")).unwrap();
    let r = w.scan(&b).await;
    assert_eq!(r.moved, 1, "{r:?}");
    let r = w.scan(&a).await;
    assert_eq!(r.missing, 0);
    assert_eq!(
        w.files().await,
        vec![(
            b.id.clone(),
            "y.png".into(),
            "ok".into(),
            Some(asset.clone())
        )]
    );

    // Copy: same asset, two locations.
    std::fs::copy(rb.join("y.png"), ra.join("copy.png")).unwrap();
    w.scan(&a).await;
    let files = w.files().await;
    assert_eq!(files.len(), 2);
    assert!(files.iter().all(|f| f.3.as_deref() == Some(asset.as_str())));
    assert_eq!(w.assets().await.len(), 1);
    let primaries: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM files WHERE is_primary = 1")
        .fetch_one(&w.store.pool)
        .await
        .unwrap();
    assert_eq!(primaries, 1);

    // Edit in place, same size: asset kept, hash changes, tags kept.
    let old_hash: String = sqlx::query_scalar("SELECT content_hash FROM assets")
        .fetch_one(&w.store.pool)
        .await
        .unwrap();
    std::fs::remove_file(ra.join("copy.png")).unwrap();
    w.scan(&a).await;
    std::thread::sleep(std::time::Duration::from_millis(20));
    write(&rb.join("y.png"), &png(60, 40, 200));
    let r = w.scan(&b).await;
    assert_eq!(r.changed, 1, "{r:?}");
    let (hash, w_, h_): (String, i64, i64) =
        sqlx::query_as("SELECT content_hash, width, height FROM assets WHERE id = ?")
            .bind(&asset)
            .fetch_one(&w.store.pool)
            .await
            .unwrap();
    assert_ne!(hash, old_hash);
    assert_eq!((w_, h_), (60, 40));
    let tagged: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM asset_tags WHERE asset_id = ?")
        .bind(&asset)
        .fetch_one(&w.store.pool)
        .await
        .unwrap();
    assert_eq!(tagged, 1);

    // Edit with a size change: boxes need review.
    w.store
        .execute(&Command::CreateRegion {
            asset_id: asset.clone(),
            rect: NormRect {
                x: 0.1,
                y: 0.1,
                w: 0.3,
                h: 0.3,
            },
            tag_ids: vec![beam.clone()],
            label: None,
        })
        .await
        .unwrap();
    std::thread::sleep(std::time::Duration::from_millis(20));
    write(&rb.join("y.png"), &png(80, 40, 120));
    w.scan(&b).await;
    let review: i64 = sqlx::query_scalar("SELECT needs_review FROM regions")
        .fetch_one(&w.store.pool)
        .await
        .unwrap();
    assert_eq!(review, 1);
    let r = w
        .store
        .search(&plinth_store::search::SearchRequest {
            query: "needs:review".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(r.ids, vec![asset.clone()]);

    // Delete: missing, metadata kept.
    std::fs::remove_file(rb.join("y.png")).unwrap();
    let r = w.scan(&b).await;
    assert_eq!(r.missing, 1);
    assert_eq!(w.files().await[0].2, "missing");
    let tagged: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM asset_tags WHERE asset_id = ?")
        .bind(&asset)
        .fetch_one(&w.store.pool)
        .await
        .unwrap();
    assert_eq!(tagged, 1);

    // It comes back from elsewhere with the same bytes (moved across volumes): relinked.
    write(&ra.join("back.png"), &png(80, 40, 120));
    let r = w.scan(&a).await;
    assert_eq!(r.moved, 1, "{r:?}");
    let files = w.files().await;
    assert!(
        files.contains(&(
            a.id.clone(),
            "back.png".into(),
            "ok".into(),
            Some(asset.clone())
        )),
        "{files:?}"
    );
    // The copy deleted earlier stays as a missing location of the same asset (never auto-deleted).
    assert!(
        files.contains(&(
            a.id.clone(),
            "copy.png".into(),
            "missing".into(),
            Some(asset.clone())
        )),
        "{files:?}"
    );
}

#[tokio::test]
async fn offline_root_and_drive_letter_remap() {
    let w = world().await;
    let a = w.add_root("Drive").await;
    let ra = PathBuf::from(&a.path);
    write(&ra.join("one.png"), &png(30, 30, 1));
    write(&ra.join("deep").join("two.png"), &png(30, 20, 2));
    w.scan(&a).await;
    let assets = w.assets().await;

    // Unplug: the folder disappears. Nothing becomes missing.
    let moved_to = w.base.join("Elsewhere");
    std::fs::rename(&ra, &moved_to).unwrap();
    let root = w.store.root(&a.id).await.unwrap();
    let err = w
        .indexer
        .reconcile(&root, Scope::All, &JobControl::default(), |_, _| {})
        .await
        .unwrap_err();
    assert!(matches!(err, plinth_index::ScanError::Offline(_)));
    assert_eq!(w.store.root(&a.id).await.unwrap().status, "offline");
    assert!(w.files().await.iter().all(|f| f.2 == "ok"));

    // Plug back in: online, all ok.
    std::fs::rename(&moved_to, &ra).unwrap();
    w.scan(&a).await;
    assert_eq!(w.store.root(&a.id).await.unwrap().status, "online");

    // Drive letter change: remap the root to the new location; files stay linked.
    std::fs::rename(&ra, &moved_to).unwrap();
    plinth_index::roots::remap_root(&w.store, &a.id, &moved_to)
        .await
        .unwrap();
    let r = w.scan(&a).await;
    assert_eq!((r.unchanged, r.missing, r.new), (2, 0, 0), "{r:?}");
    assert_eq!(w.assets().await, assets);
}

/// A library is carried from a PC to a Mac, or back, with its photos. Its folder is at a path this
/// system can't have, and a file's number on one disk means nothing on the other (D-176).
#[tokio::test]
async fn a_library_from_the_other_system_is_pointed_to_its_folder() {
    let w = world().await;
    let a = w.add_root("Refs").await;
    let here = PathBuf::from(&a.path);
    write(&here.join("one.png"), &png(30, 30, 1));
    write(
        &here.join("Kahn").join("Salk").join("two.png"),
        &png(30, 20, 2),
    );
    w.scan(&a).await;
    let (assets, files) = (w.assets().await, w.files().await);
    assert!(files.iter().any(|f| f.1 == "Kahn\\Salk\\two.png"));
    let there = if cfg!(windows) {
        "/Users/ada/Refs"
    } else {
        "D:\\Refs"
    };
    for sql in [
        &format!("UPDATE roots SET path = '{there}', volume_serial = 1234"),
        "UPDATE files SET volume_serial = 1234, win_file_id = 'other-' || id",
    ] {
        sqlx::query(sqlx::AssertSqlSafe(sql.to_string()))
            .execute(&w.store.pool)
            .await
            .unwrap();
    }

    let root = w.store.root(&a.id).await.unwrap();
    let err = w
        .indexer
        .reconcile(&root, Scope::All, &JobControl::default(), |_, _| {})
        .await
        .unwrap_err();
    assert!(matches!(err, plinth_index::ScanError::Offline(_)));
    assert_eq!(w.files().await, files);

    plinth_index::roots::remap_root(&w.store, &a.id, &here)
        .await
        .unwrap();
    let r = w.scan(&a).await;
    assert_eq!((r.missing, r.new), (0, 0), "{r:?}");
    assert_eq!(w.files().await, files);
    assert_eq!(w.assets().await, assets);
}

#[tokio::test]
async fn watcher_scope_rename_and_cross_root_move() {
    let w = world().await;
    let a = w.add_root("A").await;
    let b = w.add_root("B").await;
    let (ra, rb) = (PathBuf::from(&a.path), PathBuf::from(&b.path));
    write(&ra.join("p.png"), &png(40, 30, 7));
    w.scan(&a).await;
    let asset = w.assets().await[0].clone();

    // Rename event: both ends.
    std::fs::rename(ra.join("p.png"), ra.join("q.png")).unwrap();
    let r = w
        .scan_paths(&a, vec![ra.join("p.png"), ra.join("q.png")])
        .await;
    assert_eq!((r.moved, r.missing), (1, 0), "{r:?}");

    // Delete in A and create the same bytes in B (a different file): treated as a move.
    let bytes = std::fs::read(ra.join("q.png")).unwrap();
    std::fs::remove_file(ra.join("q.png")).unwrap();
    write(&rb.join("q.png"), &bytes);
    let r = w.scan_paths(&b, vec![rb.join("q.png")]).await;
    assert_eq!(r.moved, 1, "{r:?}");
    let r = w.scan_paths(&a, vec![ra.join("q.png")]).await;
    assert_eq!(r.missing, 0, "{r:?}");
    assert_eq!(
        w.files().await,
        vec![(b.id.clone(), "q.png".into(), "ok".into(), Some(asset))]
    );
}

#[tokio::test]
async fn remove_from_library_adds_an_exclusion() {
    let w = world().await;
    let a = w.add_root("Lib").await;
    let ra = PathBuf::from(&a.path);
    write(&ra.join("keep.png"), &png(20, 20, 1));
    write(&ra.join("drop.png"), &png(20, 20, 2));
    w.scan(&a).await;
    let drop_asset: String =
        sqlx::query_scalar("SELECT asset_id FROM files WHERE rel_path = 'drop.png'")
            .fetch_one(&w.store.pool)
            .await
            .unwrap();
    w.store
        .execute(&Command::RemoveFromLibrary {
            asset_ids: vec![drop_asset],
        })
        .await
        .unwrap();
    let r = w.scan(&a).await;
    assert_eq!(r.new, 0, "{r:?}");
    assert_eq!(w.assets().await.len(), 1);
    assert!(ra.join("drop.png").exists(), "the file itself is untouched");
}

#[cfg(windows)]
#[tokio::test]
async fn cloud_only_files_are_indexed_without_reading() {
    use windows::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_ARCHIVE, FILE_ATTRIBUTE_OFFLINE, SetFileAttributesW,
    };
    use windows::core::HSTRING;
    let w = world().await;
    let a = w.add_root("OneDrive").await;
    let ra = PathBuf::from(&a.path);
    let p = ra.join("cloud.png");
    write(&p, &png(20, 20, 3));
    // SAFETY: plain Win32 call on a test file.
    unsafe {
        SetFileAttributesW(
            &HSTRING::from(p.as_os_str()),
            FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_ARCHIVE,
        )
        .unwrap()
    };
    let r = w.scan(&a).await;
    assert_eq!(r.cloud_only, 1, "{r:?}");
    let files = w.files().await;
    assert_eq!(files[0].2, "cloud_only");
    let rs = w
        .store
        .search(&plinth_store::search::SearchRequest {
            query: "is:cloud".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(rs.ids.len(), 1);
    // Rescans don't read it either.
    let r = w.scan(&a).await;
    assert_eq!(r.unchanged, 1, "{r:?}");
}

#[tokio::test]
async fn folder_rules_apply_to_new_files() {
    use plinth_core::command::{PersonInput, ProjectInput, RuleActions};
    let w = world().await;
    let a = w.add_root("Refs").await;
    let ra = PathBuf::from(&a.path);
    let out = w
        .store
        .execute(&Command::CreatePerson {
            input: PersonInput {
                name: "Peter Zumthor".into(),
                ..Default::default()
            },
        })
        .await
        .unwrap();
    let _ = out;
    let b = w
        .store
        .execute(&Command::CreateProject {
            input: ProjectInput {
                name: "Therme Vals".into(),
                ..Default::default()
            },
            credits: vec![],
        })
        .await
        .unwrap()
        .created[0]
        .clone();
    let stone: String = sqlx::query_scalar(
        "SELECT id FROM tags WHERE seed_key = 'materiality.masonry-and-earth.stone'",
    )
    .fetch_one(&w.store.pool)
    .await
    .unwrap();
    // An absolute glob is stored relative to the root.
    let glob = format!("{}\\Zumthor\\Therme Vals", a.path);
    w.store
        .execute(&Command::CreateFolderRule {
            root_id: a.id.clone(),
            path_glob: glob,
            actions: RuleActions {
                project_id: Some(b.clone()),
                tag_ids: vec![stone.clone()],
                credits: vec![],
            },
        })
        .await
        .unwrap();
    write(
        &ra.join("Zumthor").join("Therme Vals").join("pool.png"),
        &png(30, 20, 1),
    );
    write(
        &ra.join("Zumthor").join("Kolumba").join("hall.png"),
        &png(30, 20, 2),
    );
    w.scan(&a).await;
    let r = w
        .store
        .search(&plinth_store::search::SearchRequest {
            query: format!("building:{b} material:stone"),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(r.ids.len(), 1);
    let src: String = sqlx::query_scalar("SELECT source FROM asset_tags")
        .fetch_one(&w.store.pool)
        .await
        .unwrap();
    assert_eq!(src, "folder_rule");
    let preview = w.store.preview_rule(&a.id, "Zumthor\\**").await.unwrap();
    assert_eq!(preview.file_count, 2);
    let sugg = w.store.suggest_rules().await.unwrap();
    assert!(
        sugg.iter().any(|s| s.folder.ends_with("Kolumba")
            || s.folder.ends_with("Therme Vals")
            || s.person.is_some()),
        "{sugg:?}"
    );
}

#[tokio::test]
async fn a_full_library_keeps_what_it_has_and_takes_no_new_images() {
    use std::sync::atomic::{AtomicU32, Ordering};
    let mut w = world().await;
    let limit = Arc::new(AtomicU32::new(3));
    let l = limit.clone();
    w.indexer.image_limit = Box::new(move || match l.load(Ordering::Relaxed) {
        0 => None,
        n => Some(n),
    });
    let a = w.add_root("RootA").await;
    let ra = PathBuf::from(&a.path);
    for i in 0..5u32 {
        write(
            &ra.join(format!("{i}.png")),
            &png(40 + i * 10, 40, i as u8 * 40),
        );
    }
    let r = w.scan(&a).await;
    assert_eq!((r.new, r.left_out, r.done, r.found), (3, 2, 5, 5), "{r:?}");
    assert_eq!(w.files().await.len(), 3);

    // Later scans say the same, without opening the files they leave out.
    let r = w.scan(&a).await;
    assert_eq!((r.unchanged, r.left_out, r.errors), (3, 2, 0), "{r:?}");

    // What the library has can still be renamed, copied and edited.
    let kept = ra.join(&w.files().await[0].1);
    let (first, assets) = (w.files().await[0].3.clone(), w.assets().await);
    std::fs::rename(&kept, ra.join("renamed.png")).unwrap();
    std::fs::copy(ra.join("renamed.png"), ra.join("copy.png")).unwrap();
    let r = w.scan(&a).await;
    assert_eq!((r.new, r.left_out, r.missing), (0, 2, 0), "{r:?}");
    let named = |f: &[(String, String, String, Option<String>)], n: &str| {
        f.iter().find(|x| x.1 == n).unwrap().3.clone()
    };
    let files = w.files().await;
    assert_eq!(named(&files, "renamed.png"), first);
    assert_eq!(named(&files, "copy.png"), first);
    write(&ra.join("renamed.png"), &png(200, 90, 7));
    w.scan(&a).await;
    assert_eq!(w.assets().await, assets);

    // A lower limit takes nothing away, and without one the rest comes in.
    limit.store(1, Ordering::Relaxed);
    w.scan(&a).await;
    assert_eq!(w.assets().await, assets);
    limit.store(0, Ordering::Relaxed);
    let r = w.scan(&a).await;
    assert_eq!((r.new, r.left_out), (2, 0), "{r:?}");
    assert_eq!(w.assets().await.len(), 5);
}
