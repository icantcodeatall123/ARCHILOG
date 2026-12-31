//! Library figures for the Insights screen: coverage of the tagging work and capture years.

use archilog_core::command::{Command, ProjectInput, Target};
use archilog_core::geometry::NormRect;
use archilog_store::Store;
use archilog_store::assets::{insert_test_asset, insert_test_root};
use archilog_store::stats::YearCount;

const RECT: NormRect = NormRect {
    x: 0.1,
    y: 0.1,
    w: 0.3,
    h: 0.2,
};

#[tokio::test]
async fn library_stats_count_coverage_and_years() {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("library.db")).await.unwrap();
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let a = insert_test_asset(&mut conn, &root, "a.jpg", 100, 100)
        .await
        .unwrap();
    let b = insert_test_asset(&mut conn, &root, "b.jpg", 100, 100)
        .await
        .unwrap();
    let c = insert_test_asset(&mut conn, &root, "c.jpg", 100, 100)
        .await
        .unwrap();
    sqlx::query("UPDATE assets SET taken_at = '2019-05-01T10:00:00' WHERE id IN (?, ?)")
        .bind(&a)
        .bind(&b)
        .execute(&mut *conn)
        .await
        .unwrap();
    drop(conn);

    let fresh = s.library_stats(None).await.unwrap();
    assert_eq!(
        (
            fresh.images,
            fresh.snips,
            fresh.tagged,
            fresh.with_building,
            fresh.with_boxes
        ),
        (3, 0, 0, 0, 0)
    );
    assert_eq!(
        fresh.taken_by_year,
        vec![YearCount {
            year: 2019,
            count: 2
        }]
    );

    let beam: String =
        sqlx::query_scalar("SELECT id FROM tags WHERE seed_key = 'elements.structure.beam'")
            .fetch_one(&s.pool)
            .await
            .unwrap();
    let run = async |cmd: Command| s.execute(&cmd).await.unwrap().created;
    run(Command::AddTags {
        targets: vec![Target::Asset(a.clone())],
        tag_ids: vec![beam.clone()],
    })
    .await;
    // A tagged box makes its image tagged; an empty box only makes it boxed.
    run(Command::CreateRegion {
        asset_id: b.clone(),
        rect: RECT,
        tag_ids: vec![beam],
        label: None,
    })
    .await;
    run(Command::CreateRegion {
        asset_id: c.clone(),
        rect: RECT,
        tag_ids: vec![],
        label: None,
    })
    .await;
    let building = run(Command::CreateProject {
        input: ProjectInput {
            name: "Therme Vals".into(),
            ..Default::default()
        },
        credits: vec![],
    })
    .await;
    run(Command::SetBuilding {
        asset_ids: vec![a.clone()],
        project_id: Some(building[0].clone()),
    })
    .await;
    run(Command::SetFavorite {
        asset_ids: vec![c.clone()],
        favorite: true,
    })
    .await;

    let st = s.library_stats(None).await.unwrap();
    assert_eq!(
        (
            st.images,
            st.snips,
            st.tagged,
            st.with_building,
            st.with_boxes,
            st.favorites
        ),
        (3, 2, 2, 1, 2, 1)
    );
}
