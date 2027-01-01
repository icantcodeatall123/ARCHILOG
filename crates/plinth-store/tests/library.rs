//! Phase 1 acceptance: create a library, add buildings, people, tags, and boxes, run queries
//! with facets and inheritance, and undo and redo all of it.

use plinth_core::command::{
    Command, CreditInput, DeleteTagMode, ItemRef, PersonInput, PieceFrame, ProjectInput,
    RegionPatch, TagPatch, Target,
};
use plinth_core::geometry::NormRect;
use plinth_core::identify::{Creator, FoundWork, Identification};
use plinth_core::model::{
    AppliesTo, AssetCreditRole, CollectionKind, CreditRole, Domain, ProjectStatus,
};
use plinth_store::assets::{insert_test_asset, insert_test_root};
use plinth_store::search::{ResultMode, SearchRequest};
use plinth_store::{RowChanges, Store};

struct Lib {
    store: Store,
    _dir: tempfile::TempDir,
}

async fn open() -> Lib {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("library.db")).await.unwrap();
    Lib { store, _dir: dir }
}

async fn tag(store: &Store, seed_key: &str) -> String {
    sqlx::query_scalar("SELECT id FROM tags WHERE seed_key = ?")
        .bind(seed_key)
        .fetch_one(&store.pool)
        .await
        .unwrap_or_else(|_| panic!("seed tag {seed_key}"))
}

async fn run(store: &Store, cmd: Command) -> (Vec<String>, RowChanges) {
    let out = store
        .execute(&cmd)
        .await
        .unwrap_or_else(|e| panic!("{cmd:?}: {e}"));
    (out.created, out.rows)
}

async fn search(store: &Store, q: &str, mode: ResultMode) -> Vec<(char, String)> {
    let r = store
        .search(&SearchRequest {
            query: q.into(),
            mode,
            ..Default::default()
        })
        .await
        .unwrap_or_else(|e| panic!("{q}: {e}"));
    r.kinds.chars().zip(r.ids).collect()
}

/// Everything users can change, as sorted text, without derived or bookkeeping columns.
async fn dump(store: &Store) -> String {
    let tables = plinth_store::triggers::METADATA_TABLES
        .iter()
        .chain(plinth_store::triggers::CAPTURE_ONLY_TABLES);
    let mut out = String::new();
    for t in tables {
        let rows: Vec<String> = sqlx::query_scalar(::sqlx::AssertSqlSafe(format!(
            "SELECT json_remove(json_object(*), '$.change_seq') FROM (SELECT * FROM {t}) ORDER BY 1"
        )))
        .fetch_all(&store.pool)
        .await
        .unwrap_or_default();
        if rows.is_empty() {
            // json_object(*) is not available everywhere; fall back to a column list.
            let cols: Vec<String> = sqlx::query_scalar(
                "SELECT name FROM pragma_table_info(?) WHERE name <> 'change_seq' ORDER BY cid",
            )
            .bind(*t)
            .fetch_all(&store.pool)
            .await
            .unwrap();
            let obj = cols
                .iter()
                .map(|c| format!("'{c}', \"{c}\""))
                .collect::<Vec<_>>()
                .join(", ");
            let rows: Vec<String> = sqlx::query_scalar(::sqlx::AssertSqlSafe(format!(
                "SELECT json_object({obj}) FROM {t} ORDER BY 1"
            )))
            .fetch_all(&store.pool)
            .await
            .unwrap();
            out.push_str(&format!("## {t}\n{}\n", rows.join("\n")));
        } else {
            out.push_str(&format!("## {t}\n{}\n", rows.join("\n")));
        }
    }
    out
}

#[tokio::test]
async fn seeds_taxonomy_with_hierarchy() {
    let lib = open().await;
    let facets = lib.store.facets().await.unwrap();
    // Eight, Color since D-146, and three for art since D-169.
    assert_eq!(facets.len(), 12);
    let tags = lib.store.tags(None).await.unwrap();
    assert!(tags.len() > 400);
    let beam = tags
        .iter()
        .find(|t| t.seed_key.as_deref() == Some("elements.structure.beam"))
        .unwrap();
    assert_eq!(
        beam.color.as_deref(),
        Some("structure"),
        "beam inherits the group color"
    );
    let n: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM tag_closure tc JOIN tags a ON a.id = tc.ancestor_id JOIN tags d ON d.id = tc.descendant_id
         WHERE a.seed_key = 'elements.structure' AND d.seed_key = 'elements.structure.beam' AND tc.depth = 1",
    )
    .fetch_one(&lib.store.pool)
    .await
    .unwrap();
    assert_eq!(n, 1);
    // Opening again does not seed twice.
    let path = lib.store.path.clone();
    lib.store.close().await;
    let again = Store::open(&path).await.unwrap();
    assert_eq!(again.tags(None).await.unwrap().len(), tags.len());
}

#[tokio::test]
async fn starter_catalog_loads_and_removes_with_undo() {
    let lib = open().await;
    let cat = plinth_core::catalog::default_catalog();
    let report = plinth_store::catalog::load(&lib.store, &cat).await.unwrap();
    assert!(report.people > 60 && report.buildings > 100, "{report:?}");
    // Loading twice adds nothing.
    let again = plinth_store::catalog::load(&lib.store, &cat).await.unwrap();
    assert_eq!(again.people + again.buildings, 0);

    let vals = lib.store.projects().await.unwrap();
    let vals_ = vals
        .iter()
        .find(|p| p.name == "Therme Vals")
        .expect("Therme Vals");
    assert!(vals_.credits.iter().any(|c| c.name == "Peter Zumthor"));

    let before = dump(&lib.store).await;
    let out = lib
        .store
        .execute(&Command::RemoveStarterData)
        .await
        .unwrap();
    assert_eq!(lib.store.projects().await.unwrap().len(), 0);
    lib.store.undo(&out.rows).await.unwrap();
    assert_eq!(dump(&lib.store).await, before);
}

#[tokio::test]
async fn queries_with_inheritance_snips_and_facets() {
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "D:\\Refs").await.unwrap();
    let vals_photo = insert_test_asset(
        &mut conn,
        &root,
        "Zumthor\\Therme Vals\\pool.jpg",
        3000,
        2000,
    )
    .await
    .unwrap();
    let kolumba = insert_test_asset(&mut conn, &root, "Zumthor\\Kolumba\\hall.jpg", 2000, 3000)
        .await
        .unwrap();
    let loose = insert_test_asset(&mut conn, &root, "Japan\\unsorted.jpg", 4000, 1000)
        .await
        .unwrap();
    drop(conn);

    let beam = tag(s, "elements.structure.beam").await;
    let door = tag(s, "elements.openings.door").await;
    let stone = tag(s, "materiality.masonry-and-earth.stone").await;
    let spa = tag(s, "types.health-and-sport.bath-and-spa").await;
    let section = tag(s, "media.drawing.section").await;

    let (ids, _) = run(
        s,
        Command::CreatePerson {
            input: PersonInput {
                name: "Peter Zumthor".into(),
                ..Default::default()
            },
        },
    )
    .await;
    let zumthor = ids[0].clone();
    let (ids, _) = run(
        s,
        Command::CreateProject {
            input: ProjectInput {
                name: "Therme Vals".into(),
                year_start: Some(1993),
                year_end: Some(1996),
                status: Some(ProjectStatus::Built),
                city: Some("Vals".into()),
                country: Some("Switzerland".into()),
                ..Default::default()
            },
            credits: vec![CreditInput {
                person_id: zumthor.clone(),
                role: CreditRole::Architect,
            }],
        },
    )
    .await;
    let therme = ids[0].clone();
    let (ids, _) = run(
        s,
        Command::CreateProject {
            input: ProjectInput {
                name: "Kolumba".into(),
                year_end: Some(2007),
                city: Some("Köln".into()),
                country: Some("Germany".into()),
                ..Default::default()
            },
            credits: vec![CreditInput {
                person_id: zumthor.clone(),
                role: CreditRole::Architect,
            }],
        },
    )
    .await;
    let kol = ids[0].clone();
    run(
        s,
        Command::SetBuilding {
            asset_ids: vec![vals_photo.clone()],
            project_id: Some(therme.clone()),
        },
    )
    .await;
    run(
        s,
        Command::SetBuilding {
            asset_ids: vec![kolumba.clone()],
            project_id: Some(kol.clone()),
        },
    )
    .await;
    run(
        s,
        Command::AddTags {
            targets: vec![Target::Project(therme.clone())],
            tag_ids: vec![stone.clone(), spa.clone()],
        },
    )
    .await;
    run(
        s,
        Command::AddTags {
            targets: vec![Target::Asset(kolumba.clone())],
            tag_ids: vec![section.clone()],
        },
    )
    .await;
    let (ids, _) = run(
        s,
        Command::CreateRegion {
            asset_id: vals_photo.clone(),
            rect: NormRect {
                x: 0.1,
                y: 0.1,
                w: 0.3,
                h: 0.1,
            },
            tag_ids: vec![beam.clone()],
            label: None,
        },
    )
    .await;
    let beam_box = ids[0].clone();
    let (ids, _) = run(
        s,
        Command::CreateRegion {
            asset_id: vals_photo.clone(),
            rect: NormRect {
                x: 0.6,
                y: 0.4,
                w: 0.1,
                h: 0.4,
            },
            tag_ids: vec![door.clone()],
            label: Some("entry".into()),
        },
    )
    .await;
    let door_box = ids[0].clone();

    // Box results show snips, not the image.
    assert_eq!(
        search(s, "element:beam", ResultMode::SnipsAndImages).await,
        vec![('r', beam_box.clone())]
    );
    // The same without a field: typing a box's tag shows the box, not its image.
    assert_eq!(
        search(s, "beam", ResultMode::SnipsAndImages).await,
        vec![('r', beam_box.clone())]
    );
    assert_eq!(
        search(s, "beam", ResultMode::FullImages).await,
        vec![('a', vals_photo.clone())]
    );
    // A parent tag matches its children.
    assert_eq!(
        search(s, "element:structure", ResultMode::SnipsAndImages).await,
        vec![('r', beam_box.clone())]
    );
    // OR inside a field.
    let both = search(s, "element:beam,door", ResultMode::SnipsOnly).await;
    assert_eq!(both.len(), 2);
    // FULL IMAGES shows the image once.
    assert_eq!(
        search(s, "element:beam", ResultMode::FullImages).await,
        vec![('a', vals_photo.clone())]
    );
    // A box inherits its image's building tags: stone (from Therme Vals) + beam box.
    assert_eq!(
        search(s, "element:beam material:stone", ResultMode::SnipsOnly).await,
        vec![('r', beam_box.clone())]
    );
    // An image inherits from its building: material, type, architect, city, year.
    assert_eq!(
        search(s, "material:stone", ResultMode::SnipsAndImages).await,
        vec![('a', vals_photo.clone())]
    );
    assert_eq!(
        search(s, "type:\"bath and spa\"", ResultMode::SnipsAndImages).await,
        vec![('a', vals_photo.clone())]
    );
    let mut z = search(s, "architect:zumthor", ResultMode::SnipsAndImages).await;
    z.sort();
    let mut expected = vec![('a', vals_photo.clone()), ('a', kolumba.clone())];
    expected.sort();
    assert_eq!(z, expected);
    assert_eq!(
        search(s, "year:1990..2000", ResultMode::SnipsAndImages).await,
        vec![('a', vals_photo.clone())]
    );
    assert_eq!(
        search(s, "decade:2000s", ResultMode::SnipsAndImages).await,
        vec![('a', kolumba.clone())]
    );
    assert_eq!(
        search(s, "city:koln", ResultMode::SnipsAndImages).await,
        vec![('a', kolumba.clone())]
    );
    assert_eq!(
        search(s, "status:built", ResultMode::SnipsAndImages).await,
        vec![('a', vals_photo.clone())]
    );
    // Negation looks through boxes.
    let mut not_beam = search(s, "-element:beam", ResultMode::SnipsAndImages).await;
    not_beam.sort();
    let mut expected = vec![('a', kolumba.clone()), ('a', loose.clone())];
    expected.sort();
    assert_eq!(not_beam, expected);
    // States and derived facets.
    assert_eq!(
        search(s, "is:untagged", ResultMode::SnipsAndImages).await,
        vec![('a', loose.clone())]
    );
    assert_eq!(
        search(s, "orientation:panorama", ResultMode::SnipsAndImages).await,
        vec![('a', loose.clone())]
    );
    assert_eq!(
        search(s, "has:boxes", ResultMode::SnipsAndImages).await,
        vec![('a', vals_photo.clone())]
    );
    assert_eq!(
        search(s, "folder:\"D:\\Refs\\Japan\"", ResultMode::SnipsAndImages).await,
        vec![('a', loose.clone())]
    );
    // Free text with accent folding and prefixes: building, architect, folder, box label.
    assert_eq!(
        search(s, "therm", ResultMode::SnipsAndImages).await,
        vec![('a', vals_photo.clone())]
    );
    assert_eq!(
        search(s, "KÖLN", ResultMode::SnipsAndImages).await,
        vec![('a', kolumba.clone())]
    );
    assert_eq!(
        search(s, "entry", ResultMode::SnipsAndImages).await,
        vec![('a', vals_photo.clone())]
    );
    assert_eq!(
        search(s, "unsorted", ResultMode::SnipsAndImages).await,
        vec![('a', loose.clone())]
    );

    // Facet counts roll up the hierarchy and include inherited and box tags.
    let counts = s.facet_counts("architect:zumthor", None, 50).await.unwrap();
    let elements = counts.iter().find(|f| f.key == "elements").unwrap();
    let structure = elements
        .values
        .iter()
        .find(|v| v.label == "Structure")
        .unwrap();
    assert_eq!(structure.count, 1);
    assert_eq!(structure.clause, "element:Structure");
    let materials = counts.iter().find(|f| f.key == "materiality").unwrap();
    assert_eq!(
        materials
            .values
            .iter()
            .find(|v| v.label == "Stone")
            .unwrap()
            .count,
        1
    );
    let buildings = counts.iter().find(|f| f.key == "buildings").unwrap();
    assert_eq!(buildings.values.len(), 2);

    // Viewer model: direct vs inherited tags, boxes with group colors.
    let v = s.viewer_item(&vals_photo).await.unwrap();
    assert!(v.direct_tags.is_empty());
    assert!(
        v.inherited_tags
            .iter()
            .any(|t| t.name == "Stone" && t.source.as_ref().unwrap().name == "Therme Vals")
    );
    assert_eq!(v.regions.len(), 2);
    assert_eq!(v.regions[0].color.as_deref(), Some("structure"));
    assert_eq!(v.regions[1].color.as_deref(), Some("openings"));

    // Cards for a mixed result.
    let cards = s
        .cards("ar", &[kolumba.clone(), door_box.clone()])
        .await
        .unwrap();
    assert_eq!(cards[0].building.as_ref().unwrap().name, "Kolumba");
    assert_eq!(cards[1].element.as_deref(), Some("Door"));
    assert_eq!(cards[1].architect.as_ref().unwrap().name, "Peter Zumthor");

    // Query errors point at the bad token.
    let err = s
        .search(&SearchRequest {
            query: "element:beam yaer:1990".into(),
            ..Default::default()
        })
        .await
        .unwrap_err();
    match err {
        plinth_store::StoreError::Query(q) => assert_eq!((q.span.start, q.span.end), (13, 17)),
        other => panic!("{other}"),
    }
}

#[tokio::test]
async fn every_command_undoes_and_redoes() {
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "E:\\Photos").await.unwrap();
    let a1 = insert_test_asset(&mut conn, &root, "a\\one.jpg", 1200, 800)
        .await
        .unwrap();
    let a2 = insert_test_asset(&mut conn, &root, "a\\two.jpg", 800, 1200)
        .await
        .unwrap();
    drop(conn);
    let beam = tag(s, "elements.structure.beam").await;
    let column = tag(s, "elements.structure.column").await;
    let elements: String = sqlx::query_scalar("SELECT id FROM facets WHERE key = 'elements'")
        .fetch_one(&s.pool)
        .await
        .unwrap();
    let structure = tag(s, "elements.structure").await;

    // Setup that the commands below refer to (not checked here).
    let (p, _) = run(
        s,
        Command::CreatePerson {
            input: PersonInput {
                name: "Alvar Aalto".into(),
                ..Default::default()
            },
        },
    )
    .await;
    let (f, _) = run(
        s,
        Command::CreatePerson {
            input: PersonInput {
                name: "Studio".into(),
                kind: Some(plinth_core::model::PersonKind::Firm),
                ..Default::default()
            },
        },
    )
    .await;
    let (b, _) = run(
        s,
        Command::CreateProject {
            input: ProjectInput {
                name: "Villa Mairea".into(),
                ..Default::default()
            },
            credits: vec![],
        },
    )
    .await;
    let (r, _) = run(
        s,
        Command::CreateRegion {
            asset_id: a1.clone(),
            rect: NormRect {
                x: 0.2,
                y: 0.2,
                w: 0.2,
                h: 0.2,
            },
            tag_ids: vec![beam.clone()],
            label: None,
        },
    )
    .await;
    let (c, _) = run(
        s,
        Command::CreateCollection {
            name: "Stairs".into(),
            kind: CollectionKind::Manual,
            query: None,
        },
    )
    .await;
    let (items, _) = run(
        s,
        Command::AddToCollection {
            collection_id: c[0].clone(),
            items: vec![ItemRef::Asset(a1.clone()), ItemRef::Region(r[0].clone())],
        },
    )
    .await;
    let (t, _) = run(
        s,
        Command::CreateTag {
            facet_id: elements.clone(),
            parent_id: Some(structure.clone()),
            name: "Ridge beam".into(),
        },
    )
    .await;
    let (cf, _) = run(
        s,
        Command::CreateFacet {
            name: "Client".into(),
            hierarchical: false,
            applies_to: AppliesTo::Any,
        },
    )
    .await;

    let commands = vec![
        Command::AddTags {
            targets: vec![Target::Asset(a1.clone()), Target::Asset(a2.clone())],
            tag_ids: vec![beam.clone(), column.clone()],
        },
        Command::RemoveTags {
            targets: vec![Target::Region(r[0].clone())],
            tag_ids: vec![beam.clone()],
        },
        Command::CreateTag {
            facet_id: elements.clone(),
            parent_id: None,
            name: "Brise".into(),
        },
        Command::UpdateTag {
            tag_id: beam.clone(),
            patch: TagPatch {
                name: Some("Beams".into()),
                aliases: Some(vec!["Balken".into()]),
                ..Default::default()
            },
        },
        Command::MoveTag {
            tag_id: t[0].clone(),
            parent_id: None,
        },
        Command::MergeTags {
            from_ids: vec![t[0].clone()],
            into_id: beam.clone(),
        },
        Command::DeleteTag {
            tag_id: column.clone(),
            mode: DeleteTagMode::Untag,
        },
        Command::DeleteTag {
            tag_id: structure.clone(),
            mode: DeleteTagMode::Untag,
        },
        Command::CreateFacet {
            name: "Office projects".into(),
            hierarchical: true,
            applies_to: AppliesTo::Asset,
        },
        Command::UpdateFacet {
            facet_id: cf[0].clone(),
            patch: plinth_core::command::FacetPatch {
                show_in_index: Some(false),
                ..Default::default()
            },
        },
        Command::ReorderFacets {
            facet_ids: vec![cf[0].clone(), elements.clone()],
        },
        Command::DeleteFacet {
            facet_id: cf[0].clone(),
        },
        Command::CreatePerson {
            input: PersonInput {
                name: "Hélène Binet".into(),
                ..Default::default()
            },
        },
        Command::UpdatePerson {
            person_id: p[0].clone(),
            input: PersonInput {
                name: "Alvar Aalto".into(),
                birth_year: Some(1898),
                ..Default::default()
            },
        },
        Command::SetFirmMembers {
            firm_id: f[0].clone(),
            person_ids: vec![p[0].clone()],
        },
        Command::DeletePerson {
            person_id: p[0].clone(),
        },
        Command::CreateProject {
            input: ProjectInput {
                name: "Paimio".into(),
                ..Default::default()
            },
            credits: vec![CreditInput {
                person_id: p[0].clone(),
                role: CreditRole::Architect,
            }],
        },
        Command::UpdateProject {
            project_id: b[0].clone(),
            input: ProjectInput {
                name: "Villa Mairea".into(),
                city: Some("Noormarkku".into()),
                ..Default::default()
            },
        },
        Command::SetProjectCredits {
            project_id: b[0].clone(),
            credits: vec![CreditInput {
                person_id: p[0].clone(),
                role: CreditRole::Architect,
            }],
        },
        Command::SetHeroAsset {
            project_id: b[0].clone(),
            asset_id: Some(a1.clone()),
        },
        Command::SetBuilding {
            asset_ids: vec![a1.clone(), a2.clone()],
            project_id: Some(b[0].clone()),
        },
        Command::DeleteProject {
            project_id: b[0].clone(),
        },
        Command::SetDomain {
            asset_ids: vec![a1.clone(), a2.clone()],
            domain: Domain::Art,
        },
        Command::SetCrop {
            frames: vec![PieceFrame {
                asset_id: a1.clone(),
                rect: Some(NormRect {
                    x: 0.1,
                    y: 0.1,
                    w: 0.5,
                    h: 0.6,
                }),
            }],
            by_hand: true,
        },
        Command::ApplyIdentification {
            asset_id: a1.clone(),
            found: Identification {
                work: Some(FoundWork {
                    domain: Domain::Art,
                    title: "The Starry Night".into(),
                    creators: vec![Creator {
                        name: "Vincent van Gogh".into(),
                        role: CreditRole::Artist,
                    }],
                    kind: Some("Painting".into()),
                    year_start: None,
                    year_end: Some(1889),
                    medium: Some("Oil on canvas".into()),
                    dimensions: None,
                    held_at: Some("Museum of Modern Art".into()),
                    city: Some("New York".into()),
                    region: None,
                    country: None,
                    tags: vec!["Landscape".into()],
                }),
                piece: Some(NormRect {
                    x: 0.2,
                    y: 0.1,
                    w: 0.5,
                    h: 0.6,
                }),
                ..Default::default()
            },
        },
        Command::AddAssetCredit {
            asset_ids: vec![a1.clone()],
            person_id: p[0].clone(),
            role: AssetCreditRole::Photographer,
        },
        Command::RemoveAssetCredit {
            asset_ids: vec![a1.clone()],
            person_id: p[0].clone(),
            role: AssetCreditRole::Photographer,
        },
        Command::SetFavorite {
            asset_ids: vec![a1.clone(), a2.clone()],
            favorite: true,
        },
        Command::UpdateAsset {
            asset_id: a2.clone(),
            patch: plinth_core::command::AssetPatch {
                title: Some(Some("Stair".into())),
                note: Some(Some("Look at the tread".into())),
                ..Default::default()
            },
        },
        Command::CreateRegion {
            asset_id: a2.clone(),
            rect: NormRect {
                x: 0.5,
                y: 0.5,
                w: 0.3,
                h: 0.3,
            },
            tag_ids: vec![beam.clone()],
            label: Some("x".into()),
        },
        Command::UpdateRegion {
            region_id: r[0].clone(),
            patch: RegionPatch {
                rect: Some(NormRect {
                    x: 0.3,
                    y: 0.3,
                    w: 0.2,
                    h: 0.2,
                }),
                label: Some(Some("edge".into())),
                ..Default::default()
            },
        },
        Command::DuplicateRegion {
            region_id: r[0].clone(),
        },
        Command::DeleteRegions {
            region_ids: vec![r[0].clone()],
        },
        Command::CreateCollection {
            name: "Doors".into(),
            kind: CollectionKind::Smart,
            query: Some("element:door".into()),
        },
        Command::UpdateCollection {
            collection_id: c[0].clone(),
            name: Some("Stairs and ramps".into()),
            note: Some(Some("for the lecture".into())),
            query: None,
        },
        Command::AddToCollection {
            collection_id: c[0].clone(),
            items: vec![ItemRef::Asset(a2.clone())],
        },
        Command::MoveCollectionItem {
            item_id: items[1].clone(),
            before_item_id: Some(items[0].clone()),
        },
        Command::SetCollectionItemNote {
            item_id: items[0].clone(),
            note: Some("first".into()),
        },
        Command::RemoveFromCollection {
            collection_id: c[0].clone(),
            item_ids: vec![items[0].clone()],
        },
        Command::DeleteCollection {
            collection_id: c[0].clone(),
        },
        Command::RemoveFromLibrary {
            asset_ids: vec![a1.clone()],
        },
        Command::RemoveStarterData,
    ];

    for cmd in commands {
        let before = dump(s).await;
        let fts_before: Vec<(String, String)> =
            sqlx::query_as("SELECT asset_id, body FROM assets_fts ORDER BY asset_id")
                .fetch_all(&s.pool)
                .await
                .unwrap();
        let out = s
            .execute(&cmd)
            .await
            .unwrap_or_else(|e| panic!("{cmd:?}: {e}"));
        let after = dump(s).await;
        s.undo(&out.rows)
            .await
            .unwrap_or_else(|e| panic!("undo {cmd:?}: {e}"));
        assert_eq!(dump(s).await, before, "undo of {}", cmd.label());
        let fts_undone: Vec<(String, String)> =
            sqlx::query_as("SELECT asset_id, body FROM assets_fts ORDER BY asset_id")
                .fetch_all(&s.pool)
                .await
                .unwrap();
        assert_eq!(fts_undone, fts_before, "fts after undo of {}", cmd.label());
        s.redo(&out.rows)
            .await
            .unwrap_or_else(|e| panic!("redo {cmd:?}: {e}"));
        assert_eq!(dump(s).await, after, "redo of {}", cmd.label());
        // Leave the command undone so later commands see the original setup.
        s.undo(&out.rows).await.unwrap();
    }
}

#[tokio::test]
async fn seed_upgrade_respects_user_changes() {
    use plinth_core::taxonomy::{flatten, parse_taxonomy};
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open_with(
        &dir.path().join("lib.db"),
        plinth_store::OpenOptions { skip_seed: true },
    )
    .await
    .unwrap();
    let v1 = r#"version = 1
[[facet]]
key = "elements"
name = "Elements"
hierarchical = true
applies_to = "any"
show_in_index = true
sort_order = 10
[[facet.group]]
name = "Structure"
tags = ["Beam", "Column", "Truss"]
"#;
    let rows = flatten(&parse_taxonomy(v1).unwrap()).unwrap();
    plinth_store::seed::apply_taxonomy(&store, &rows)
        .await
        .unwrap()
        .unwrap();
    let beam = tag(&store, "elements.structure.beam").await;
    let truss = tag(&store, "elements.structure.truss").await;
    // User renames Beam and deletes Truss.
    store
        .execute(&Command::UpdateTag {
            tag_id: beam.clone(),
            patch: TagPatch {
                name: Some("Main beam".into()),
                ..Default::default()
            },
        })
        .await
        .unwrap();
    store
        .execute(&Command::DeleteTag {
            tag_id: truss,
            mode: DeleteTagMode::Untag,
        })
        .await
        .unwrap();

    // v2 renames Beam and Column, keeps Truss, adds Girder.
    let v2 = v1
        .replace("version = 1", "version = 2")
        .replace("[\"Beam\", \"Column\", \"Truss\"]", "[{ name = \"Beam (structural)\", key = \"beam\" }, { name = \"Columns\", key = \"column\" }, \"Truss\", \"Girder\"]");
    let rows = flatten(&parse_taxonomy(&v2).unwrap()).unwrap();
    let report = plinth_store::seed::apply_taxonomy(&store, &rows)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(report.tags_added, 1, "{report:?}");
    assert_eq!(report.tags_updated, 1, "{report:?}");
    assert_eq!(report.tags_kept, 1, "{report:?}");
    assert_eq!(report.skipped_tombstoned, 1, "{report:?}");
    let names: Vec<String> = sqlx::query_scalar("SELECT name FROM tags ORDER BY name")
        .fetch_all(&store.pool)
        .await
        .unwrap();
    assert_eq!(names, vec!["Columns", "Girder", "Main beam", "Structure"]);
    // Applying the same version again is a no-op.
    assert!(
        plinth_store::seed::apply_taxonomy(&store, &rows)
            .await
            .unwrap()
            .is_none()
    );
}

/// Version 4 rules: a tag nested under another in its group keeps its key and moves; a retired
/// tag folds what is tagged with it into its replacements and is gone for good; a retired tag the
/// user changed stays.
#[tokio::test]
async fn seed_upgrade_nests_and_retires() {
    use plinth_core::taxonomy::{flatten, parse_taxonomy};
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open_with(
        &dir.path().join("lib.db"),
        plinth_store::OpenOptions { skip_seed: true },
    )
    .await
    .unwrap();
    let v1 = r#"version = 1
[[facet]]
key = "elements"
name = "Elements"
hierarchical = true
applies_to = "any"
show_in_index = true
sort_order = 10
[[facet.group]]
name = "Structure"
tags = ["Beam", "Girder", "Cantilever", "Overhang", "Pier"]
"#;
    let rows = flatten(&parse_taxonomy(v1).unwrap()).unwrap();
    plinth_store::seed::apply_taxonomy(&store, &rows)
        .await
        .unwrap()
        .unwrap();
    let overhang = tag(&store, "elements.structure.overhang").await;
    let pier = tag(&store, "elements.structure.pier").await;
    let (created, _) = run(
        &store,
        Command::CreateProject {
            input: ProjectInput {
                name: "Kimbell".into(),
                ..Default::default()
            },
            credits: vec![],
        },
    )
    .await;
    let work = created[0].clone();
    run(
        &store,
        Command::AddTags {
            targets: vec![Target::Project(work.clone())],
            tag_ids: vec![overhang.clone()],
        },
    )
    .await;
    // The user renames Pier: it is theirs now.
    run(
        &store,
        Command::UpdateTag {
            tag_id: pier.clone(),
            patch: TagPatch {
                name: Some("Piers".into()),
                ..Default::default()
            },
        },
    )
    .await;

    let v2 = v1.replace("version = 1", "version = 2").replace(
        "[\"Beam\", \"Girder\", \"Cantilever\", \"Overhang\", \"Pier\"]",
        "[{ name = \"Beam\", tags = [\"Girder\"] }, { name = \"Cantilever\", aliases = [\"Overhang\"] }]",
    ) + "\n[[retire]]\nseed_key = \"elements.structure.overhang\"\ninto = [\"elements.structure.cantilever\"]\n[[retire]]\nseed_key = \"elements.structure.pier\"\ninto = [\"elements.structure.beam\"]\n";
    let rows = flatten(&parse_taxonomy(&v2).unwrap()).unwrap();
    let report = plinth_store::seed::apply_taxonomy(&store, &rows)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(report.tags_retired, 1, "{report:?}");

    let girder_parent: Option<String> = sqlx::query_scalar(
        "SELECT p.seed_key FROM tags t JOIN tags p ON p.id = t.parent_id WHERE t.seed_key = 'elements.structure.girder'",
    )
    .fetch_one(&store.pool)
    .await
    .unwrap();
    assert_eq!(
        girder_parent.as_deref(),
        Some("elements.structure.beam"),
        "nested in place, same key"
    );

    let cantilever = tag(&store, "elements.structure.cantilever").await;
    let on_work: Vec<String> =
        sqlx::query_scalar("SELECT tag_id FROM project_tags WHERE project_id = ?")
            .bind(&work)
            .fetch_all(&store.pool)
            .await
            .unwrap();
    assert_eq!(
        on_work,
        vec![cantilever],
        "the work is tagged with the replacement"
    );
    let gone: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tags WHERE id = ?")
        .bind(&overhang)
        .fetch_one(&store.pool)
        .await
        .unwrap();
    assert_eq!(gone, 0);
    let tombstoned: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM seed_tombstones WHERE seed_key = 'elements.structure.overhang'",
    )
    .fetch_one(&store.pool)
    .await
    .unwrap();
    assert_eq!(tombstoned, 1);
    let kept: String = sqlx::query_scalar("SELECT name FROM tags WHERE id = ?")
        .bind(&pier)
        .fetch_one(&store.pool)
        .await
        .unwrap();
    assert_eq!(kept, "Piers", "a tag the user changed is not retired");
    // Overhang is still found, by the alias.
    let hits = search(&store, "element:overhang", ResultMode::FullImages).await;
    assert!(hits.is_empty(), "no images, but the query resolves");
}

/// Places are one tree, country › state › city, and two cities with one name stay apart (D-135).
#[tokio::test]
async fn places_are_a_tree() {
    let lib = open().await;
    let s = &lib.store;
    for (name, city, state) in [
        ("A", "Portland", "Oregon"),
        ("B", "Portland", "Maine"),
        ("C", "Lyon", ""),
    ] {
        run(
            s,
            Command::CreateProject {
                input: ProjectInput {
                    name: name.into(),
                    city: Some(city.into()),
                    region: (!state.is_empty()).then(|| state.into()),
                    country: Some(
                        if state.is_empty() {
                            "France"
                        } else {
                            "United States"
                        }
                        .into(),
                    ),
                    ..Default::default()
                },
                credits: vec![],
            },
        )
        .await;
    }
    let counts = s.index_counts(None).await.unwrap();
    let places = counts
        .iter()
        .find(|f| f.key == "places")
        .expect("places facet");
    let get = |label: &str| {
        places
            .values
            .iter()
            .filter(|v| v.label == label)
            .collect::<Vec<_>>()
    };
    let us = get("United States");
    assert_eq!(us.len(), 1);
    let oregon = get("Oregon");
    assert_eq!(oregon[0].parent_id.as_deref(), Some(us[0].id.as_str()));
    let portlands = get("Portland");
    assert_eq!(portlands.len(), 2, "one Portland per state");
    assert!(
        portlands
            .iter()
            .any(|p| p.parent_id.as_deref() == Some(oregon[0].id.as_str())
                && p.clause.contains("state:Oregon"))
    );
    // A city with no state sits under its country.
    let lyon = get("Lyon");
    assert_eq!(
        lyon[0].parent_id.as_deref(),
        Some(get("France")[0].id.as_str())
    );
    // The state field resolves.
    search(s, "state:oregon", ResultMode::FullImages).await;
}

/// Grouped by element (the details atlas, D-138): snips sit under the tag right under their
/// group, so a bay window and a window are one run.
#[tokio::test]
async fn snips_group_by_element() {
    use plinth_store::search::GroupBy;
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let a = insert_test_asset(&mut conn, &root, r"House\front.jpg", 3000, 2000)
        .await
        .unwrap();
    drop(conn);
    let rect = NormRect {
        x: 0.1,
        y: 0.1,
        w: 0.3,
        h: 0.3,
    };
    for key in [
        "elements.openings.bay-window",
        "elements.openings.window",
        "elements.structure.beam",
    ] {
        let t = tag(s, key).await;
        run(
            s,
            Command::CreateRegion {
                asset_id: a.clone(),
                rect,
                tag_ids: vec![t],
                label: None,
            },
        )
        .await;
    }
    let r = s
        .search(&SearchRequest {
            query: "element:openings,structure".into(),
            mode: ResultMode::SnipsOnly,
            group: GroupBy::Element,
            ..Default::default()
        })
        .await
        .unwrap();
    let groups: Vec<(String, u32)> = r
        .groups
        .iter()
        .map(|g| (g.label.clone(), g.count))
        .collect();
    assert_eq!(
        groups,
        vec![("Beam".to_string(), 1), ("Window".to_string(), 2)]
    );
}

/// Several values in one field (`+`), and the two arch tags: the structural one and the
/// ornamental one are separate, and typing "arch" finds boxes of either.
#[tokio::test]
async fn plus_in_a_field_and_the_two_arches() {
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let hall = insert_test_asset(&mut conn, &root, r"Union Station\hall.jpg", 3000, 2000)
        .await
        .unwrap();
    let other = insert_test_asset(&mut conn, &root, r"Union Station\other.jpg", 3000, 2000)
        .await
        .unwrap();
    drop(conn);

    let arch = tag(s, "elements.structure.arch").await;
    let ornamental = tag(s, "elements.details-and-junctions.ornamental-arch").await;
    let ceiling = tag(s, "elements.interior.ceiling").await;
    run(
        s,
        Command::AddTags {
            targets: vec![Target::Asset(hall.clone())],
            tag_ids: vec![arch.clone(), ceiling.clone()],
        },
    )
    .await;
    run(
        s,
        Command::AddTags {
            targets: vec![Target::Asset(other.clone())],
            tag_ids: vec![ceiling],
        },
    )
    .await;
    let rect = NormRect {
        x: 0.1,
        y: 0.1,
        w: 0.3,
        h: 0.3,
    };
    let (ids, _) = run(
        s,
        Command::CreateRegion {
            asset_id: other.clone(),
            rect,
            tag_ids: vec![ornamental],
            label: None,
        },
    )
    .await;
    let ornament_box = ids[0].clone();

    // Names come from what an image shows, never from its file name: its own tags, without a
    // parent whose child is also there; a snip is named by its own tags.
    let structure = tag(s, "elements.structure").await;
    run(
        s,
        Command::AddTags {
            targets: vec![Target::Asset(hall.clone())],
            tag_ids: vec![structure],
        },
    )
    .await;
    let cards = s
        .cards("aar", &[hall.clone(), other.clone(), ornament_box.clone()])
        .await
        .unwrap();
    assert_eq!(cards[0].subjects, ["Arch", "Ceiling"]);
    assert_eq!(cards[1].subjects, ["Ceiling"]);
    assert_eq!(cards[2].subjects, ["Ornamental arch"]);
    assert_eq!(
        s.viewer_item(&hall).await.unwrap().subjects,
        ["Arch", "Ceiling"]
    );

    // `+` is AND inside the field, the same as writing the field twice.
    let both = search(s, "element:arch+ceiling", ResultMode::FullImages).await;
    assert_eq!(both, vec![('a', hall.clone())]);
    assert_eq!(
        both,
        search(s, "element:arch element:ceiling", ResultMode::FullImages).await
    );
    // `,` stays OR.
    assert_eq!(
        search(s, "element:arch,ceiling", ResultMode::FullImages)
            .await
            .len(),
        2
    );
    // The field search is exact: the structural arch only.
    assert_eq!(
        search(s, "element:arch", ResultMode::SnipsAndImages).await,
        vec![('a', hall.clone())]
    );
    // Typed as a word, "arch" names both tags: the photo tagged Arch and the ornamental box.
    let mut typed = search(s, "arch", ResultMode::SnipsAndImages).await;
    typed.sort();
    let mut expected = vec![('a', hall), ('r', ornament_box)];
    expected.sort();
    assert_eq!(typed, expected);
    // An alias finds the ornamental one too.
    assert_eq!(
        search(s, "element:\"arch design\"", ResultMode::SnipsOnly)
            .await
            .len(),
        1
    );
}

#[tokio::test]
async fn a_work_is_not_always_a_building() {
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let arc = insert_test_asset(&mut conn, &root, r"Serra\arc.jpg", 3000, 2000)
        .await
        .unwrap();
    let arc2 = insert_test_asset(&mut conn, &root, r"Serra\arc-2.jpg", 3000, 2000)
        .await
        .unwrap();
    let baths = insert_test_asset(&mut conn, &root, r"Vals\baths.jpg", 3000, 2000)
        .await
        .unwrap();
    drop(conn);

    let (ids, _) = run(
        s,
        Command::CreatePerson {
            input: PersonInput {
                name: "Richard Serra".into(),
                ..Default::default()
            },
        },
    )
    .await;
    let serra = ids[0].clone();
    let (ids, _) = run(
        s,
        Command::CreatePerson {
            input: PersonInput {
                name: "Peter Zumthor".into(),
                ..Default::default()
            },
        },
    )
    .await;
    let zumthor = ids[0].clone();

    // A sculpture by an artist, and a building by an architect. The kind is one spelling.
    let (ids, _) = run(
        s,
        Command::CreateProject {
            input: ProjectInput {
                name: "Tilted Arc".into(),
                kind: Some(" Sculpture".into()),
                ..Default::default()
            },
            credits: vec![CreditInput {
                person_id: serra.clone(),
                role: CreditRole::Artist,
            }],
        },
    )
    .await;
    let tilted = ids[0].clone();
    let (ids, _) = run(
        s,
        Command::CreateProject {
            input: ProjectInput {
                name: "Therme Vals".into(),
                ..Default::default()
            },
            credits: vec![CreditInput {
                person_id: zumthor,
                role: CreditRole::Architect,
            }],
        },
    )
    .await;
    let therme = ids[0].clone();
    assert_eq!(s.project(&tilted).await.unwrap().kind, "sculpture");
    assert_eq!(s.project(&therme).await.unwrap().kind, "building");

    run(
        s,
        Command::SetBuilding {
            asset_ids: vec![arc.clone(), arc2.clone()],
            project_id: Some(tilted.clone()),
        },
    )
    .await;
    run(
        s,
        Command::SetBuilding {
            asset_ids: vec![baths.clone()],
            project_id: Some(therme.clone()),
        },
    )
    .await;

    // The kind is a filter, and an artist is found the way an architect is.
    let mut sculptures = search(s, "kind:Sculpture", ResultMode::FullImages).await;
    sculptures.sort();
    let mut expected = vec![('a', arc.clone()), ('a', arc2.clone())];
    expected.sort();
    assert_eq!(sculptures, expected);
    assert_eq!(
        search(s, "kind:building", ResultMode::FullImages).await,
        vec![('a', baths.clone())]
    );
    for q in [
        "artist:serra",
        "by:serra",
        "architect:serra",
        "work:\"tilted arc\"",
    ] {
        assert_eq!(
            search(s, q, ResultMode::FullImages).await.len(),
            2,
            "query {q}"
        );
    }
    // The card's byline is the artist.
    let cards = s.cards("a", std::slice::from_ref(&arc)).await.unwrap();
    assert_eq!(
        cards[0].architect.as_ref().map(|a| a.name.as_str()),
        Some("Richard Serra")
    );

    // Changing other fields leaves the kind alone; naming a kind changes it.
    run(
        s,
        Command::UpdateProject {
            project_id: tilted.clone(),
            input: ProjectInput {
                name: "Tilted Arc".into(),
                year_end: Some(1981),
                ..Default::default()
            },
        },
    )
    .await;
    assert_eq!(s.project(&tilted).await.unwrap().kind, "sculpture");
    run(
        s,
        Command::UpdateProject {
            project_id: tilted.clone(),
            input: ProjectInput {
                name: "Tilted Arc".into(),
                kind: Some("Installation".into()),
                year_end: Some(1981),
                ..Default::default()
            },
        },
    )
    .await;
    assert_eq!(s.project(&tilted).await.unwrap().kind, "installation");

    // The edit panel's state: what the selection carries, and how much of it.
    let stair = tag(s, "elements.interior.ceiling").await;
    run(
        s,
        Command::AddTags {
            targets: vec![Target::Asset(arc.clone())],
            tag_ids: vec![stair.clone()],
        },
    )
    .await;
    run(
        s,
        Command::AddAssetCredit {
            asset_ids: vec![arc.clone(), baths.clone()],
            person_id: serra.clone(),
            role: AssetCreditRole::Photographer,
        },
    )
    .await;
    let (ids, _) = run(
        s,
        Command::CreateCollection {
            name: "Steel".into(),
            kind: CollectionKind::Manual,
            query: None,
        },
    )
    .await;
    let steel = ids[0].clone();
    run(
        s,
        Command::AddToCollection {
            collection_id: steel.clone(),
            items: vec![ItemRef::Asset(arc.clone())],
        },
    )
    .await;

    let state = s
        .edit_state(&[arc.clone(), arc2.clone(), baths.clone(), arc.clone()])
        .await
        .unwrap();
    assert_eq!(state.total, 3);
    assert_eq!(state.works.len(), 2);
    assert_eq!(
        (state.works[0].work.name.as_str(), state.works[0].count),
        ("Tilted Arc", 2)
    );
    assert_eq!(state.works[0].work.kind, "installation");
    assert_eq!(state.works[1].count, 1);
    assert_eq!(state.tags.len(), 1);
    assert_eq!(
        (state.tags[0].tag.id.as_str(), state.tags[0].count),
        (stair.as_str(), 1)
    );
    assert_eq!(state.credits.len(), 1);
    assert_eq!(
        (state.credits[0].role.as_str(), state.credits[0].count),
        ("photographer", 2)
    );
    assert_eq!(state.collections.len(), 1);
    assert_eq!(state.collections[0].id, steel);
    assert_eq!(state.collections[0].item_ids.len(), 1);

    let one = s.edit_state(std::slice::from_ref(&arc2)).await.unwrap();
    assert_eq!(one.total, 1);
    assert_eq!(one.works.len(), 1);
    assert!(one.tags.is_empty() && one.credits.is_empty() && one.collections.is_empty());
}

/// A box drawn on the map (D-140): works placed inside it, with their images; a box across the
/// date line wraps.
#[tokio::test]
async fn area_finds_works_in_a_box() {
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let mut photos = vec![];
    for name in ["vals.jpg", "tokyo.jpg", "fiji.jpg", "nowhere.jpg"] {
        photos.push(
            insert_test_asset(&mut conn, &root, name, 3000, 2000)
                .await
                .unwrap(),
        );
    }
    drop(conn);
    let places = [
        ("Therme Vals", Some((46.62, 9.14))),
        ("Tokyo work", Some((35.68, 139.69))),
        ("Fiji work", Some((-17.71, 178.06))),
        ("No pin", None),
    ];
    for ((name, at), photo) in places.into_iter().zip(&photos) {
        let (ids, _) = run(
            s,
            Command::CreateProject {
                input: ProjectInput {
                    name: name.into(),
                    lat: at.map(|a| a.0),
                    lon: at.map(|a| a.1),
                    ..Default::default()
                },
                credits: vec![],
            },
        )
        .await;
        run(
            s,
            Command::SetBuilding {
                asset_ids: vec![photo.clone()],
                project_id: Some(ids[0].clone()),
            },
        )
        .await;
    }
    let found = |q: &'static str| async move {
        search(s, q, ResultMode::FullImages)
            .await
            .into_iter()
            .map(|(_, id)| id)
            .collect::<Vec<_>>()
    };
    assert_eq!(found(r#"area:"45 8 48 11""#).await, vec![photos[0].clone()]);
    // From Japan east across the date line to Fiji.
    let mut wide = found(r#"area:"-20 130 40 -170""#).await;
    wide.sort();
    let mut want = vec![photos[1].clone(), photos[2].clone()];
    want.sort();
    assert_eq!(wide, want);
    assert!(found(r#"area:"0 0 1 1""#).await.is_empty());
}

/// Colors are set by hand (D-146): tags of the Color facet, searched by `color:` (and its
/// aliases), counted only where an image has one. Nothing is picked from the pixels.
#[tokio::test]
async fn colors_are_set_by_hand() {
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let brick = insert_test_asset(&mut conn, &root, "brick.jpg", 3000, 2000)
        .await
        .unwrap();
    let concrete = insert_test_asset(&mut conn, &root, "concrete.jpg", 3000, 2000)
        .await
        .unwrap();
    drop(conn);
    let colored = |counts: &[plinth_store::search::FacetCounts]| {
        counts
            .iter()
            .find(|f| f.key == "colors")
            .map(|f| f.values.iter().filter(|v| v.count > 0).count())
            .unwrap_or(0)
    };
    // No image has a color until one is given.
    assert_eq!(colored(&s.facet_counts("", None, 50).await.unwrap()), 0);
    assert!(
        search(s, "color:red", ResultMode::FullImages)
            .await
            .is_empty()
    );

    let red = tag(s, "colors.red").await;
    let brown = tag(s, "colors.brown").await;
    let gray = tag(s, "colors.gray").await;
    run(
        s,
        Command::AddTags {
            targets: vec![Target::Asset(brick.clone())],
            tag_ids: vec![red.clone(), brown],
        },
    )
    .await;
    run(
        s,
        Command::AddTags {
            targets: vec![Target::Asset(concrete.clone())],
            tag_ids: vec![gray],
        },
    )
    .await;
    let ids = |r: Vec<(char, String)>| r.into_iter().map(|(_, id)| id).collect::<Vec<_>>();
    assert_eq!(
        ids(search(s, "color:red", ResultMode::FullImages).await),
        vec![brick.clone()]
    );
    assert_eq!(
        ids(search(s, "colour:grey", ResultMode::FullImages).await),
        vec![concrete.clone()]
    );
    assert_eq!(
        ids(search(s, "color:brown -color:red", ResultMode::FullImages).await),
        Vec::<String>::new()
    );
    // Tones were picked from the pixels too: the field is gone.
    assert!(
        s.search(&SearchRequest {
            query: "tone:warm".into(),
            ..Default::default()
        })
        .await
        .is_err()
    );
    let counts = s.facet_counts("color:red", None, 50).await.unwrap();
    let colors = counts
        .iter()
        .find(|f| f.key == "colors")
        .expect("colors facet");
    let value = colors.values.iter().find(|v| v.id == red).unwrap();
    assert_eq!((value.count, value.clause.as_str()), (1, "color:Red"));
}

/// A drawing's scale (D-142): set, read with the image, refused when it measures nothing, and
/// undone like any edit.
#[tokio::test]
async fn drawing_scale() {
    use plinth_core::model::{DrawingScale, LengthUnit};
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let plan = insert_test_asset(&mut conn, &root, "plan.png", 4000, 3000)
        .await
        .unwrap();
    drop(conn);
    assert_eq!(s.viewer_item(&plan).await.unwrap().drawing_scale, None);
    let scale = DrawingScale {
        px: 812.5,
        meters: 6.0,
        unit: LengthUnit::M,
    };
    let (_, rows) = run(
        s,
        Command::SetDrawingScale {
            asset_id: plan.clone(),
            scale: Some(scale),
        },
    )
    .await;
    assert_eq!(
        s.viewer_item(&plan).await.unwrap().drawing_scale,
        Some(scale)
    );
    for bad in [0.0, -1.0, f64::NAN] {
        assert!(
            s.execute(&Command::SetDrawingScale {
                asset_id: plan.clone(),
                scale: Some(DrawingScale {
                    meters: bad,
                    ..scale
                }),
            })
            .await
            .is_err(),
            "{bad}"
        );
    }
    s.undo(&rows).await.unwrap();
    assert_eq!(s.viewer_item(&plan).await.unwrap().drawing_scale, None);
}

/// A work's title image (D-144): grouped by work, the image chosen leads its group, so it is
/// the cover and the first in the tray; clearing it gives the lead back to the sort.
#[tokio::test]
async fn title_image_leads_its_work() {
    use plinth_store::search::GroupBy;
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let mut photos = vec![];
    for name in ["a.jpg", "b.jpg", "c.jpg"] {
        photos.push(
            insert_test_asset(&mut conn, &root, name, 3000, 2000)
                .await
                .unwrap(),
        );
    }
    drop(conn);
    let (ids, _) = run(
        s,
        Command::CreateProject {
            input: ProjectInput {
                name: "The Compton".into(),
                ..Default::default()
            },
            credits: vec![],
        },
    )
    .await;
    let work = ids[0].clone();
    run(
        s,
        Command::SetBuilding {
            asset_ids: photos.clone(),
            project_id: Some(work.clone()),
        },
    )
    .await;
    let grouped = |s: &Store| {
        let s = s.clone();
        async move {
            s.search(&SearchRequest {
                query: String::new(),
                mode: ResultMode::FullImages,
                group: GroupBy::Building,
                ..Default::default()
            })
            .await
            .unwrap()
            .ids
        }
    };
    let before = grouped(s).await;
    assert_eq!(before.len(), 3);
    let chosen = before[2].clone();
    run(
        s,
        Command::SetHeroAsset {
            project_id: work.clone(),
            asset_id: Some(chosen.clone()),
        },
    )
    .await;
    let after = grouped(s).await;
    assert_eq!(after[0], chosen, "the title image leads");
    assert_eq!(after[1..], before[..2], "the rest keep their order");
    run(
        s,
        Command::SetHeroAsset {
            project_id: work,
            asset_id: None,
        },
    )
    .await;
    assert_eq!(grouped(s).await, before);
}

/// Prominent architecture (D-151): marked by hand on a work, found with `is:prominent`, on the
/// work and on its images' cards, and undone like any edit.
#[tokio::test]
async fn prominent_works() {
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let falling = insert_test_asset(&mut conn, &root, "fallingwater.jpg", 3000, 2000)
        .await
        .unwrap();
    let shed = insert_test_asset(&mut conn, &root, "shed.jpg", 3000, 2000)
        .await
        .unwrap();
    drop(conn);
    let mut works = vec![];
    for (name, photo) in [("Fallingwater", &falling), ("A shed", &shed)] {
        let (ids, _) = run(
            s,
            Command::CreateProject {
                input: ProjectInput {
                    name: name.into(),
                    ..Default::default()
                },
                credits: vec![],
            },
        )
        .await;
        run(
            s,
            Command::SetBuilding {
                asset_ids: vec![photo.clone()],
                project_id: Some(ids[0].clone()),
            },
        )
        .await;
        works.push(ids[0].clone());
    }
    let ids = |r: Vec<(char, String)>| r.into_iter().map(|(_, id)| id).collect::<Vec<_>>();
    assert!(
        search(s, "is:prominent", ResultMode::FullImages)
            .await
            .is_empty()
    );
    let (_, rows) = run(
        s,
        Command::SetProminent {
            project_ids: vec![works[0].clone()],
            prominent: true,
        },
    )
    .await;
    assert_eq!(
        ids(search(s, "is:prominent", ResultMode::FullImages).await),
        vec![falling.clone()]
    );
    assert_eq!(
        ids(search(s, "-is:prominent", ResultMode::FullImages).await),
        vec![shed.clone()]
    );
    let projects = s.projects().await.unwrap();
    assert!(
        projects
            .iter()
            .find(|p| p.id == works[0])
            .unwrap()
            .prominent
    );
    assert!(
        !projects
            .iter()
            .find(|p| p.id == works[1])
            .unwrap()
            .prominent
    );
    let cards = s
        .cards("aa", &[falling.clone(), shed.clone()])
        .await
        .unwrap();
    assert!(cards[0].prominent && !cards[1].prominent);
    s.undo(&rows).await.unwrap();
    assert!(
        search(s, "is:prominent", ResultMode::FullImages)
            .await
            .is_empty()
    );
}

/// A nickname (D-153) is the name shown; the full name is kept, and search finds both. An image
/// of no named work (D-154) has no work, is found with `is:element`, groups as its own, leaves
/// the inbox, and a work set on it clears it.
#[tokio::test]
async fn nicknames_and_anonymous_images() {
    let lib = open().await;
    let s = &lib.store;
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let tower = insert_test_asset(&mut conn, &root, "tower.jpg", 3000, 2000)
        .await
        .unwrap();
    let street = insert_test_asset(&mut conn, &root, "street.jpg", 3000, 2000)
        .await
        .unwrap();
    drop(conn);
    let (ids, _) = run(
        s,
        Command::CreateProject {
            input: ProjectInput {
                name: "Fuller Building".into(),
                nickname: Some("Flatiron".into()),
                ..Default::default()
            },
            credits: vec![],
        },
    )
    .await;
    let work = ids[0].clone();
    let info = s
        .projects()
        .await
        .unwrap()
        .into_iter()
        .find(|p| p.id == work)
        .unwrap();
    assert_eq!(info.name, "Flatiron");
    assert_eq!(info.official_name.as_deref(), Some("Fuller Building"));
    run(
        s,
        Command::SetBuilding {
            asset_ids: vec![tower.clone()],
            project_id: Some(work.clone()),
        },
    )
    .await;
    let found = |q: &'static str| async move {
        search(s, q, ResultMode::FullImages)
            .await
            .into_iter()
            .map(|(_, id)| id)
            .collect::<Vec<_>>()
    };
    assert_eq!(
        found(r#"building:"Fuller Building""#).await,
        vec![tower.clone()]
    );
    assert_eq!(found("building:Flatiron").await, vec![tower.clone()]);
    // Without the nickname the full name is shown again.
    run(
        s,
        Command::UpdateProject {
            project_id: work.clone(),
            input: ProjectInput {
                name: "Fuller Building".into(),
                ..Default::default()
            },
        },
    )
    .await;
    let info = s
        .projects()
        .await
        .unwrap()
        .into_iter()
        .find(|p| p.id == work)
        .unwrap();
    assert_eq!(
        (info.name.as_str(), info.official_name),
        ("Fuller Building", None)
    );

    // Set as an element. Without saying which one it stays in the inbox (D-163).
    assert_eq!(found("is:untagged").await, vec![street.clone()]);
    run(
        s,
        Command::SetAnonymous {
            asset_ids: vec![street.clone()],
            anonymous: true,
            tag_id: None,
        },
    )
    .await;
    assert_eq!(found("is:untagged").await, vec![street.clone()]);
    let beam: String = sqlx::query_scalar(
        "SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id WHERE f.key = 'elements' AND t.name = 'Beam'",
    )
    .fetch_one(&s.pool)
    .await
    .unwrap();
    run(
        s,
        Command::SetAnonymous {
            asset_ids: vec![street.clone()],
            anonymous: true,
            tag_id: Some(beam),
        },
    )
    .await;
    assert_eq!(found("is:element").await, vec![street.clone()]);
    // The old name still works (D-161).
    assert_eq!(found("is:anonymous").await, vec![street.clone()]);
    assert!(found("is:untagged").await.is_empty());
    let grouped = s
        .search(&SearchRequest {
            query: String::new(),
            mode: ResultMode::FullImages,
            group: plinth_store::search::GroupBy::Building,
            ..Default::default()
        })
        .await
        .unwrap();
    let anon = grouped
        .groups
        .iter()
        .find(|g| g.anonymous)
        .expect("anonymous group");
    assert_eq!(anon.label, plinth_store::search::ANONYMOUS_GROUP);
    assert_eq!(anon.count, 1);
    let cards = s.cards("a", std::slice::from_ref(&street)).await.unwrap();
    assert!(cards[0].anonymous && !cards[0].favorite);
    assert_eq!(cards[0].element.as_deref(), Some("Beam"));
    // The Details atlas shows it beside the snips; "Snips only" does not.
    let ids_in = |mode| search(s, "element:beam", mode);
    assert_eq!(
        ids_in(ResultMode::Details).await,
        vec![('a', street.clone())]
    );
    assert!(ids_in(ResultMode::SnipsOnly).await.is_empty());
    assert_eq!(
        s.edit_state(std::slice::from_ref(&street))
            .await
            .unwrap()
            .anonymous,
        1
    );
    // Setting a work clears it.
    run(
        s,
        Command::SetBuilding {
            asset_ids: vec![street.clone()],
            project_id: Some(work),
        },
    )
    .await;
    assert!(found("is:element").await.is_empty());
}

/// Once per library, images set as an element before the app asked which one go back to the inbox
/// (D-163). Those that name an element, snips, and images set later are left alone.
#[tokio::test]
async fn unnamed_elements_go_back_to_the_inbox_once() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("library.db");
    let s = Store::open(&path).await.unwrap();
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, r"D:\Refs").await.unwrap();
    let mut ids = Vec::new();
    for name in ["bare.jpg", "styled.jpg", "beam.jpg"] {
        ids.push(
            insert_test_asset(&mut conn, &root, name, 3000, 2000)
                .await
                .unwrap(),
        );
    }
    drop(conn);
    let beam: String = sqlx::query_scalar("SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id WHERE f.key = 'elements' AND t.name = 'Beam'")
        .fetch_one(&s.pool)
        .await
        .unwrap();
    let style: String = sqlx::query_scalar("SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id WHERE f.key = 'styles' AND t.name = 'Brutalism'")
        .fetch_one(&s.pool)
        .await
        .unwrap();
    for (id, tag_id) in [
        (&ids[0], None),
        (&ids[1], Some(style)),
        (&ids[2], Some(beam)),
    ] {
        run(
            &s,
            Command::SetAnonymous {
                asset_ids: vec![id.clone()],
                anonymous: true,
                tag_id,
            },
        )
        .await;
    }
    // As a library from before D-163 opens.
    sqlx::query("DELETE FROM meta WHERE key = 'elements_reset'")
        .execute(&s.pool)
        .await
        .unwrap();
    s.pool.close().await;
    let s = Store::open(&path).await.unwrap();
    let ids_of = async |s: &Store, q: &str| {
        let mut v: Vec<String> = search(s, q, ResultMode::FullImages)
            .await
            .into_iter()
            .map(|(_, id)| id)
            .collect();
        v.sort();
        v
    };
    let mut reset = vec![ids[0].clone(), ids[1].clone()];
    reset.sort();
    assert_eq!(ids_of(&s, "is:untagged").await, reset);
    assert_eq!(ids_of(&s, "is:element").await, vec![ids[2].clone()]);
    assert!(ids_of(&s, "brutalism").await.is_empty());
    // Only once.
    run(
        &s,
        Command::SetAnonymous {
            asset_ids: vec![ids[0].clone()],
            anonymous: true,
            tag_id: None,
        },
    )
    .await;
    s.pool.close().await;
    let s = Store::open(&path).await.unwrap();
    assert_eq!(ids_of(&s, "is:element").await.len(), 2);
}

/// A library made by a build whose migration files had CRLF line endings opens all the same, and
/// one whose migrations really differ is still refused (D-174).
#[tokio::test]
async fn a_library_from_a_build_with_other_line_endings_opens() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("library.db");
    drop(Store::open(&path).await.unwrap());

    let pool = plinth_store::open_pool(&path).await.unwrap();
    let mine: Vec<u8> = sums(&pool).await;
    let text = include_str!("../migrations/0001_init.sql").replace("\r\n", "\n");
    // As it was while the app had its first name (D-182).
    let old = text.replace("Plinth", plinth_core::OLD_NAME);
    assert_ne!(old, text);
    for other in [
        text.clone(),
        text.replace('\n', "\r\n"),
        old.clone(),
        old.replace('\n', "\r\n"),
    ] {
        set_sum(&pool, &other).await;
        drop(Store::open(&path).await.unwrap());
        assert_eq!(sums(&pool).await, mine);
    }

    set_sum(&pool, &format!("{text}-- edited\n")).await;
    assert!(Store::open(&path).await.is_err());

    async fn sums(pool: &sqlx::SqlitePool) -> Vec<u8> {
        sqlx::query_scalar("SELECT checksum FROM _sqlx_migrations WHERE version = 1")
            .fetch_one(pool)
            .await
            .unwrap()
    }
    async fn set_sum(pool: &sqlx::SqlitePool, sql: &str) {
        use sqlx::SqlSafeStr as _;
        let m = sqlx::migrate::Migration::new(
            1,
            "init".into(),
            sqlx::migrate::MigrationType::Simple,
            sqlx::AssertSqlSafe(sql.to_string()).into_sql_str(),
            false,
        );
        sqlx::query("UPDATE _sqlx_migrations SET checksum = ? WHERE version = 1")
            .bind(m.checksum.into_owned())
            .execute(pool)
            .await
            .unwrap();
    }
}
