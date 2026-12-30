//! Phase 7: JSON export and import carry tags, buildings, people, boxes, and collections to
//! another library, matched by content hash; importing twice adds nothing new.

use archilog_core::command::{
    Command, CreditInput, ItemRef, PersonInput, PieceFrame, ProjectInput, Target,
};
use archilog_core::geometry::NormRect;
use archilog_core::model::{CollectionKind, CreditRole, Domain};
use archilog_store::Store;
use archilog_store::assets::{insert_test_asset, insert_test_root};
use archilog_store::interchange::LibraryJson;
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
        .unwrap()
}

async fn count(store: &Store, q: &str) -> usize {
    store
        .search(&SearchRequest {
            query: q.into(),
            ..Default::default()
        })
        .await
        .unwrap()
        .ids
        .len()
}

#[tokio::test]
async fn export_then_import_into_another_library() {
    // Library A: a building by an architect, a tagged image with a box, a custom tag, a collection.
    let (a, _da) = open().await;
    let mut conn = a.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "D:\\Refs").await.unwrap();
    let pool = insert_test_asset(&mut conn, &root, "Vals\\pool.jpg", 3000, 2000)
        .await
        .unwrap();
    let _other = insert_test_asset(&mut conn, &root, "other.jpg", 100, 100)
        .await
        .unwrap();
    drop(conn);
    let person = run(
        &a,
        Command::CreatePerson {
            input: PersonInput {
                name: "Peter Zumthor".into(),
                ..Default::default()
            },
        },
    )
    .await[0]
        .clone();
    let vals = run(
        &a,
        Command::CreateProject {
            input: ProjectInput {
                name: "Therme Vals".into(),
                city: Some("Vals".into()),
                year_end: Some(1996),
                ..Default::default()
            },
            credits: vec![CreditInput {
                person_id: person,
                role: CreditRole::Architect,
            }],
        },
    )
    .await[0]
        .clone();
    run(
        &a,
        Command::AddTags {
            targets: vec![Target::Project(vals.clone())],
            tag_ids: vec![tag(&a, "types.health-and-sport.bath-and-spa").await],
        },
    )
    .await;
    run(
        &a,
        Command::SetBuilding {
            asset_ids: vec![pool.clone()],
            project_id: Some(vals),
        },
    )
    .await;
    let elements: String = sqlx::query_scalar("SELECT id FROM facets WHERE key = 'elements'")
        .fetch_one(&a.pool)
        .await
        .unwrap();
    let custom = run(
        &a,
        Command::CreateTag {
            facet_id: elements,
            parent_id: Some(tag(&a, "elements.structure").await),
            name: "Ridge beam".into(),
        },
    )
    .await[0]
        .clone();
    run(
        &a,
        Command::AddTags {
            targets: vec![Target::Asset(pool.clone())],
            tag_ids: vec![tag(&a, "materiality.concrete").await],
        },
    )
    .await;
    run(
        &a,
        Command::SetFavorite {
            asset_ids: vec![pool.clone()],
            favorite: true,
        },
    )
    .await;
    let r = run(
        &a,
        Command::CreateRegion {
            asset_id: pool.clone(),
            rect: NormRect {
                x: 0.1,
                y: 0.2,
                w: 0.3,
                h: 0.1,
            },
            tag_ids: vec![custom],
            label: None,
        },
    )
    .await[0]
        .clone();
    let coll = run(
        &a,
        Command::CreateCollection {
            name: "Lecture".into(),
            kind: CollectionKind::Manual,
            query: None,
        },
    )
    .await[0]
        .clone();
    run(
        &a,
        Command::AddToCollection {
            collection_id: coll,
            items: vec![ItemRef::Region(r), ItemRef::Asset(pool.clone())],
        },
    )
    .await;

    let json = a.export_json().await.unwrap();
    // Through text, like a file on disk.
    let text = serde_json::to_string_pretty(&json).unwrap();
    let data: LibraryJson = serde_json::from_str(&text).unwrap();
    assert_eq!(
        data.images.len(),
        1,
        "only images with something added are exported"
    );

    // Library B: the same photo (same content hash) in another folder, nothing else.
    let (b, _db) = open().await;
    let mut conn = b.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "E:\\Elsewhere").await.unwrap();
    // insert_test_asset derives the hash from the relative path: keep the same one.
    let pool_b = insert_test_asset(&mut conn, &root, "Vals\\pool.jpg", 3000, 2000)
        .await
        .unwrap();
    drop(conn);
    let report = b.import_json(&data).await.unwrap();
    assert_eq!(report.images_matched, 1);
    assert_eq!(report.images_not_found, 0);
    assert_eq!(report.buildings_created, 1);
    assert_eq!(report.people_created, 1);
    assert_eq!(report.boxes_added, 1);
    assert_eq!(report.collections_created, 1);
    assert!(report.tags_created >= 1, "the custom tag is created");

    assert_eq!(count(&b, "building:\"therme vals\"").await, 1);
    assert_eq!(count(&b, "architect:\"peter zumthor\"").await, 1);
    assert_eq!(
        count(&b, "type:\"bath and spa\"").await,
        1,
        "building tags inherited"
    );
    assert_eq!(count(&b, "material:concrete").await, 1);
    assert_eq!(
        count(&b, "element:\"ridge beam\"").await,
        count(&a, "element:\"ridge beam\"").await,
        "the snip"
    );
    assert_eq!(count(&b, "is:favorite").await, 1);
    let colls = b.collections().await.unwrap();
    let lecture = colls.iter().find(|c| c.name == "Lecture").unwrap();
    let view = b.collection(&lecture.id, 0.0).await.unwrap();
    assert_eq!(view.result.kinds, "ra");
    assert_eq!(view.result.asset_ids, vec![pool_b.clone(), pool_b]);

    // Importing again adds nothing.
    let again = b.import_json(&data).await.unwrap();
    assert_eq!(
        (
            again.buildings_created,
            again.people_created,
            again.boxes_added,
            again.collections_created,
            again.tags_created
        ),
        (0, 0, 0, 0, 0)
    );
    assert_eq!(
        count(&b, "element:\"ridge beam\"").await,
        count(&a, "element:\"ridge beam\"").await
    );
}

#[tokio::test]
async fn art_its_label_and_its_frame_travel() {
    let (a, _da) = open().await;
    let mut conn = a.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "D:\\Art").await.unwrap();
    let night = insert_test_asset(&mut conn, &root, "night.jpg", 3000, 2000)
        .await
        .unwrap();
    drop(conn);
    let work = run(
        &a,
        Command::CreateProject {
            input: ProjectInput {
                name: "The Starry Night".into(),
                domain: Some(Domain::Art),
                medium: Some("Oil on canvas".into()),
                held_at: Some("Museum of Modern Art".into()),
                ..Default::default()
            },
            credits: vec![],
        },
    )
    .await[0]
        .clone();
    run(
        &a,
        Command::SetBuilding {
            asset_ids: vec![night.clone()],
            project_id: Some(work),
        },
    )
    .await;
    let piece = NormRect {
        x: 0.25,
        y: 0.1,
        w: 0.5,
        h: 0.75,
    };
    run(
        &a,
        Command::SetCrop {
            frames: vec![PieceFrame {
                asset_id: night,
                rect: Some(piece),
            }],
            by_hand: true,
        },
    )
    .await;
    let text = serde_json::to_string(&a.export_json().await.unwrap()).unwrap();

    let (b, _db) = open().await;
    let mut conn = b.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "E:\\Elsewhere").await.unwrap();
    let copy = insert_test_asset(&mut conn, &root, "night.jpg", 3000, 2000)
        .await
        .unwrap();
    drop(conn);
    b.import_json(&serde_json::from_str(&text).unwrap())
        .await
        .unwrap();
    let view = b.viewer_item(&copy).await.unwrap();
    assert_eq!(view.domain, Domain::Art);
    assert_eq!((view.crop, view.crop_by_hand), (Some(piece), true));
    let projects = b.projects().await.unwrap();
    let found = projects
        .iter()
        .find(|p| p.name == "The Starry Night")
        .unwrap();
    assert_eq!(found.domain, Domain::Art);
    assert_eq!(found.medium.as_deref(), Some("Oil on canvas"));
    assert_eq!(found.held_at.as_deref(), Some("Museum of Modern Art"));
}

#[tokio::test]
async fn rejects_other_files() {
    let (s, _d) = open().await;
    let data = LibraryJson {
        format: "something-else".into(),
        ..Default::default()
    };
    assert!(s.import_json(&data).await.is_err());
}
