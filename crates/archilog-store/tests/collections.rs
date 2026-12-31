//! Phase 6: collections keep order and notes, smart collections save their query, duplicate
//! detection, and combination entries for the index.

use archilog_core::command::{Command, ItemRef, ProjectInput, Target};
use archilog_core::geometry::NormRect;
use archilog_core::model::CollectionKind;
use archilog_store::Store;
use archilog_store::assets::{insert_test_asset, insert_test_root};
use archilog_store::search::SearchRequest;

async fn open() -> (Store, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("library.db")).await.unwrap();
    (store, dir)
}

async fn run(store: &Store, cmd: Command) -> Vec<String> {
    store
        .execute(&cmd)
        .await
        .unwrap_or_else(|e| panic!("{cmd:?}: {e}"))
        .created
}

async fn tag(store: &Store, seed_key: &str) -> String {
    sqlx::query_scalar("SELECT id FROM tags WHERE seed_key = ?")
        .bind(seed_key)
        .fetch_one(&store.pool)
        .await
        .unwrap_or_else(|_| panic!("seed tag {seed_key}"))
}

#[tokio::test]
async fn manual_collections_keep_order_and_notes() {
    let (s, _dir) = open().await;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "D:\\Refs").await.unwrap();
    let a = insert_test_asset(&mut conn, &root, "a.jpg", 3000, 2000)
        .await
        .unwrap();
    let b = insert_test_asset(&mut conn, &root, "b.jpg", 2000, 3000)
        .await
        .unwrap();
    let c = insert_test_asset(&mut conn, &root, "c.jpg", 1000, 1000)
        .await
        .unwrap();
    drop(conn);
    let r = run(
        &s,
        Command::CreateRegion {
            asset_id: b.clone(),
            rect: NormRect {
                x: 0.1,
                y: 0.1,
                w: 0.5,
                h: 0.25,
            },
            tag_ids: vec![],
            label: None,
        },
    )
    .await;
    let coll = run(
        &s,
        Command::CreateCollection {
            name: "Lecture".into(),
            kind: CollectionKind::Manual,
            query: None,
        },
    )
    .await[0]
        .clone();
    let items = run(
        &s,
        Command::AddToCollection {
            collection_id: coll.clone(),
            items: vec![
                ItemRef::Asset(a.clone()),
                ItemRef::Region(r[0].clone()),
                ItemRef::Asset(c.clone()),
            ],
        },
    )
    .await;
    let v = s.collection(&coll, 0.0).await.unwrap();
    assert_eq!(v.result.kinds, "ara");
    assert_eq!(v.result.ids, vec![a.clone(), r[0].clone(), c.clone()]);
    assert_eq!(v.result.asset_ids[1], b);
    // A snip's aspect is its box: 0.5 × 2000 by 0.25 × 3000.
    assert!((v.result.aspects[1] - (1000.0 / 750.0)).abs() < 0.01);

    run(
        &s,
        Command::MoveCollectionItem {
            item_id: items[2].clone(),
            before_item_id: Some(items[0].clone()),
        },
    )
    .await;
    run(
        &s,
        Command::SetCollectionItemNote {
            item_id: items[0].clone(),
            note: Some("Opening slide".into()),
        },
    )
    .await;
    let v = s.collection(&coll, 0.0).await.unwrap();
    assert_eq!(v.result.ids, vec![c.clone(), a.clone(), r[0].clone()]);
    assert_eq!(v.notes[1].as_deref(), Some("Opening slide"));

    let all = s.collections().await.unwrap();
    let info = all.iter().find(|x| x.id == coll).unwrap();
    assert_eq!(info.item_count, 3);
    assert_eq!(
        info.cover.as_ref().map(|c| c.asset_id.clone()),
        Some(c.clone())
    );

    // A smart collection keeps its query and reopens with it.
    let smart = run(
        &s,
        Command::CreateCollection {
            name: "Beams".into(),
            kind: CollectionKind::Smart,
            query: Some("element:beam".into()),
        },
    )
    .await[0]
        .clone();
    let v = s.collection(&smart, 0.0).await.unwrap();
    assert_eq!(v.info.kind, "smart");
    assert_eq!(v.info.query.as_deref(), Some("element:beam"));
}

#[tokio::test]
async fn duplicates_exact_and_near() {
    let (s, _dir) = open().await;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "D:\\Refs").await.unwrap();
    let a = insert_test_asset(&mut conn, &root, "a.jpg", 100, 100)
        .await
        .unwrap();
    let b = insert_test_asset(&mut conn, &root, "b.jpg", 100, 100)
        .await
        .unwrap();
    let c = insert_test_asset(&mut conn, &root, "c.jpg", 100, 100)
        .await
        .unwrap();
    for (id, h) in [
        (&a, "0000000000000000"),
        (&b, "0000000000000003"),
        (&c, "ffffffffffffffff"),
    ] {
        sqlx::query("UPDATE assets SET phash = ? WHERE id = ?")
            .bind(h)
            .bind(id)
            .execute(&mut *conn)
            .await
            .unwrap();
    }
    // A second copy of c, in another folder.
    sqlx::query("CREATE TEMP TABLE f2 AS SELECT * FROM files WHERE asset_id = ?")
        .bind(&c)
        .execute(&mut *conn)
        .await
        .unwrap();
    sqlx::query("UPDATE temp.f2 SET id = 'copy', rel_path = 'Copies\\c.jpg', rel_path_lower = 'copies\\c.jpg', win_file_id = NULL, is_primary = 0")
        .execute(&mut *conn)
        .await
        .unwrap();
    sqlx::query("INSERT INTO files SELECT * FROM temp.f2")
        .execute(&mut *conn)
        .await
        .unwrap();
    drop(conn);

    let groups = s.duplicates(4).await.unwrap();
    let exact: Vec<_> = groups.iter().filter(|g| g.kind == "exact").collect();
    let near: Vec<_> = groups.iter().filter(|g| g.kind == "near").collect();
    assert_eq!(exact.len(), 1);
    assert_eq!(exact[0].members[0].asset_id, c);
    assert_eq!(exact[0].members[0].files.len(), 2);
    assert_eq!(near.len(), 1);
    let ids: Vec<_> = near[0]
        .members
        .iter()
        .map(|m| (m.asset_id.clone(), m.distance))
        .collect();
    assert_eq!(ids, vec![(a.clone(), 0), (b.clone(), 2)]);
    // Stricter than their distance: no near group.
    assert!(
        s.duplicates(1)
            .await
            .unwrap()
            .iter()
            .all(|g| g.kind == "exact")
    );
}

#[tokio::test]
async fn combination_entries_pair_drawings_with_building_types() {
    let (s, _dir) = open().await;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "D:\\Refs").await.unwrap();
    let plan = insert_test_asset(&mut conn, &root, "plan.jpg", 2000, 1400)
        .await
        .unwrap();
    let photo = insert_test_asset(&mut conn, &root, "photo.jpg", 2000, 1400)
        .await
        .unwrap();
    drop(conn);
    let museum = tag(&s, "types.culture.museum").await;
    let plan_tag = tag(&s, "media.drawing.plan").await;
    let building = run(
        &s,
        Command::CreateProject {
            input: ProjectInput {
                name: "Kolumba".into(),
                ..Default::default()
            },
            credits: vec![],
        },
    )
    .await[0]
        .clone();
    run(
        &s,
        Command::AddTags {
            targets: vec![Target::Project(building.clone())],
            tag_ids: vec![museum],
        },
    )
    .await;
    run(
        &s,
        Command::SetBuilding {
            asset_ids: vec![plan.clone(), photo.clone()],
            project_id: Some(building),
        },
    )
    .await;
    run(
        &s,
        Command::AddTags {
            targets: vec![Target::Asset(plan.clone())],
            tag_ids: vec![plan_tag],
        },
    )
    .await;

    let combos = s.index_combinations(None).await.unwrap();
    let entry = combos
        .iter()
        .find(|c| c.label == "Plans of museums")
        .expect("Plans of museums");
    assert_eq!(entry.count, 1);
    let r = s
        .search(&SearchRequest {
            query: entry.clause.clone(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(r.ids, vec![plan]);
}

#[tokio::test]
async fn smart_collections_refuse_broken_searches() {
    let (s, _dir) = open().await;
    let bad = s
        .execute(&Command::CreateCollection {
            name: "Broken".into(),
            kind: CollectionKind::Smart,
            query: Some("element:\"beam".into()),
        })
        .await;
    assert!(bad.is_err());
    let id = run(
        &s,
        Command::CreateCollection {
            name: "Beams".into(),
            kind: CollectionKind::Smart,
            query: Some("element:beam".into()),
        },
    )
    .await[0]
        .clone();
    let bad = s
        .execute(&Command::UpdateCollection {
            collection_id: id,
            name: None,
            note: None,
            query: Some(Some("nosuchfield:x".into())),
        })
        .await;
    assert!(bad.is_err());
}
