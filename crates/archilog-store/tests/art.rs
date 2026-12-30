//! Art next to architecture (D-168), the frame around the piece (D-169), and applying what the
//! user's Claude found (D-170).

use archilog_core::command::{Command, PieceFrame, ProjectInput};
use archilog_core::geometry::NormRect;
use archilog_core::identify::{Confidence, Creator, FoundWork, Identification};
use archilog_core::model::{CreditRole, Domain};
use archilog_store::assets::{insert_test_asset, insert_test_root};
use archilog_store::search::{SearchRequest, SearchResult};
use archilog_store::{RowChanges, Store};

struct Lib {
    s: Store,
    assets: Vec<String>,
    _dir: tempfile::TempDir,
}

async fn lib(n: usize) -> Lib {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("library.db")).await.unwrap();
    let mut conn = s.pool.acquire().await.unwrap();
    let root = insert_test_root(&mut conn, "C:\\Photos").await.unwrap();
    let mut assets = Vec::new();
    for i in 0..n {
        assets.push(
            insert_test_asset(&mut conn, &root, &format!("p{i}.jpg"), 4000, 3000)
                .await
                .unwrap(),
        );
    }
    drop(conn);
    Lib {
        s,
        assets,
        _dir: dir,
    }
}

async fn run(s: &Store, cmd: Command) -> (Vec<String>, RowChanges) {
    let out = s
        .execute(&cmd)
        .await
        .unwrap_or_else(|e| panic!("{cmd:?}: {e}"));
    (out.created, out.rows)
}

async fn find(s: &Store, q: &str, domain: Option<Domain>) -> SearchResult {
    s.search(&SearchRequest {
        query: q.into(),
        domain,
        ..Default::default()
    })
    .await
    .unwrap_or_else(|e| panic!("{q}: {e}"))
}

async fn work(s: &Store, name: &str, domain: Domain) -> String {
    run(
        s,
        Command::CreateProject {
            input: ProjectInput {
                name: name.into(),
                domain: Some(domain),
                ..Default::default()
            },
            credits: vec![],
        },
    )
    .await
    .0
    .remove(0)
}

fn starry() -> FoundWork {
    FoundWork {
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
        dimensions: Some("73.7 × 92.1 cm".into()),
        held_at: Some("Museum of Modern Art".into()),
        city: Some("New York".into()),
        region: Some("New York".into()),
        country: Some("United States".into()),
        tags: vec!["Landscape painting".into(), "no such tag".into()],
    }
}

fn sure(work: FoundWork) -> Identification {
    Identification {
        work: Some(work),
        piece: Some(NormRect {
            x: 0.2,
            y: 0.1,
            w: 0.5,
            h: 0.6,
        }),
        confidence: Confidence::Sure,
        reason: None,
    }
}

#[tokio::test]
async fn an_image_is_where_its_work_is() {
    let l = lib(3).await;
    let [a, b, c] = [&l.assets[0], &l.assets[1], &l.assets[2]];
    let painting = work(&l.s, "Nighthawks", Domain::Art).await;
    let (_, set) = run(
        &l.s,
        Command::SetBuilding {
            asset_ids: vec![a.clone(), b.clone()],
            project_id: Some(painting.clone()),
        },
    )
    .await;
    assert_eq!(find(&l.s, "", Some(Domain::Art)).await.len(), 2);
    assert_eq!(
        find(&l.s, "", Some(Domain::Architecture)).await.ids,
        [c.as_str()]
    );
    assert_eq!(find(&l.s, "", None).await.len(), 3);
    assert_eq!(find(&l.s, "is:art", None).await.len(), 2);
    assert_eq!(
        find(&l.s, "is:architecture", Some(Domain::Art)).await.len(),
        0
    );

    // One image moves its work, and the work its other image.
    run(
        &l.s,
        Command::SetDomain {
            asset_ids: vec![a.clone()],
            domain: Domain::Architecture,
        },
    )
    .await;
    assert_eq!(find(&l.s, "", Some(Domain::Art)).await.len(), 0);
    let p = l.s.project(&painting).await.unwrap();
    assert_eq!(
        (p.domain, p.kind.as_str()),
        (Domain::Architecture, "building")
    );

    // An edit that says nothing of the domain leaves it.
    run(
        &l.s,
        Command::UpdateProject {
            project_id: painting.clone(),
            input: ProjectInput {
                name: "Nighthawks".into(),
                domain: Some(Domain::Art),
                ..Default::default()
            },
        },
    )
    .await;
    run(
        &l.s,
        Command::UpdateProject {
            project_id: painting.clone(),
            input: ProjectInput {
                name: "Nighthawks".into(),
                year_end: Some(1942),
                ..Default::default()
            },
        },
    )
    .await;
    let p = l.s.project(&painting).await.unwrap();
    assert_eq!((p.domain, p.kind.as_str()), (Domain::Art, "artwork"));
    assert_eq!(find(&l.s, "", Some(Domain::Art)).await.len(), 2);

    // Undo of the first step puts the images back in no work, and in architecture.
    l.s.undo(&set).await.unwrap();
    assert_eq!(find(&l.s, "", Some(Domain::Architecture)).await.len(), 3);
}

#[tokio::test]
async fn a_label_is_kept_by_edits_that_do_not_know_it() {
    let l = lib(1).await;
    let id = run(
        &l.s,
        Command::CreateProject {
            input: ProjectInput {
                name: "Nighthawks".into(),
                domain: Some(Domain::Art),
                medium: Some(" Oil on canvas ".into()),
                held_at: Some("Art Institute of Chicago".into()),
                ..Default::default()
            },
            credits: vec![],
        },
    )
    .await
    .0
    .remove(0);
    let edit = |medium: Option<&str>| Command::UpdateProject {
        project_id: id.clone(),
        input: ProjectInput {
            name: "Nighthawks".into(),
            medium: medium.map(str::to_owned),
            ..Default::default()
        },
    };
    run(&l.s, edit(None)).await;
    let p = l.s.project(&id).await.unwrap();
    assert_eq!(p.medium.as_deref(), Some("Oil on canvas"));
    assert_eq!(p.held_at.as_deref(), Some("Art Institute of Chicago"));
    run(&l.s, edit(Some(""))).await;
    assert_eq!(l.s.project(&id).await.unwrap().medium, None);

    run(
        &l.s,
        Command::SetBuilding {
            asset_ids: l.assets.clone(),
            project_id: Some(id),
        },
    )
    .await;
    assert_eq!(
        find(&l.s, "museum:\"art institute of chicago\"", None)
            .await
            .len(),
        1
    );
    assert_eq!(find(&l.s, "museum:louvre", None).await.len(), 0);
    let counts = l.s.facet_counts("", None, 50).await.unwrap();
    let museums = counts.iter().find(|f| f.key == "museums").unwrap();
    assert_eq!(museums.values[0].label, "Art Institute of Chicago");
    assert_eq!(museums.values[0].count, 1);
}

#[tokio::test]
async fn a_frame_shapes_the_card_and_never_replaces_one_by_hand() {
    let l = lib(1).await;
    let a = &l.assets[0];
    let crop = |x: f64, by_hand: bool, on: bool| Command::SetCrop {
        frames: vec![PieceFrame {
            asset_id: a.clone(),
            rect: on.then_some(NormRect {
                x,
                y: 0.0,
                w: 0.3,
                h: 0.8,
            }),
        }],
        by_hand,
    };
    let frame = async || l.s.viewer_item(a).await.unwrap().crop.map(|r| r.x);
    let (_, first) = run(&l.s, crop(0.1, false, true)).await;
    assert_eq!(frame().await, Some(0.1));
    // 0.3 × 4000 by 0.8 × 3000.
    assert_eq!(find(&l.s, "", None).await.aspects, [0.5]);
    let card =
        l.s.cards("a", std::slice::from_ref(a))
            .await
            .unwrap()
            .remove(0);
    assert_eq!(card.crop_version, card.crop.map(NormRect::version));

    l.s.undo(&first).await.unwrap();
    assert_eq!(frame().await, None);
    run(&l.s, crop(0.2, true, true)).await;
    run(&l.s, crop(0.4, false, true)).await;
    assert_eq!(frame().await, Some(0.2), "by hand stays");
    run(&l.s, crop(0.0, true, false)).await;
    run(&l.s, crop(0.4, false, true)).await;
    assert_eq!(frame().await, None, "the whole photo by hand stays too");
}

#[tokio::test]
async fn an_answer_makes_the_work_once_and_undoes_in_one_step() {
    let l = lib(3).await;
    let apply = |i: usize, found: Identification| Command::ApplyIdentification {
        asset_id: l.assets[i].clone(),
        found,
    };
    let (_, first) = run(&l.s, apply(0, sure(starry()))).await;
    let item = l.s.viewer_item(&l.assets[0]).await.unwrap();
    assert_eq!(item.domain, Domain::Art);
    assert!(item.crop.is_some());
    let w = &item.buildings[0];
    assert_eq!(w.name, "The Starry Night");
    assert_eq!(w.kind, "painting");
    assert_eq!(w.credits[0].name, "Vincent van Gogh");
    assert_eq!(w.held_at.as_deref(), Some("Museum of Modern Art"));

    // The same painting again, written a little differently, is the same work.
    let again = FoundWork {
        title: "Starry night".into(),
        ..starry()
    };
    run(&l.s, apply(1, sure(again))).await;
    // Another maker's work of that name is another work, by the same person as before.
    let other = FoundWork {
        creators: vec![Creator {
            name: "Edvard Munch".into(),
            role: CreditRole::Artist,
        }],
        ..starry()
    };
    run(&l.s, apply(2, sure(other))).await;
    let works = l.s.projects().await.unwrap();
    assert_eq!(
        works.iter().map(|w| w.asset_count).collect::<Vec<_>>(),
        [2, 1]
    );
    assert_eq!(
        l.s.people()
            .await
            .unwrap()
            .iter()
            .filter(|p| !p.is_starter)
            .count(),
        2
    );

    let l = lib(1).await;
    let _ = first;
    let (_, rows) = run(
        &l.s,
        Command::ApplyIdentification {
            asset_id: l.assets[0].clone(),
            found: sure(starry()),
        },
    )
    .await;
    l.s.undo(&rows).await.unwrap();
    let item = l.s.viewer_item(&l.assets[0]).await.unwrap();
    assert!(item.buildings.is_empty() && item.crop.is_none());
    assert_eq!(item.domain, Domain::Architecture);
    assert!(
        !l.s.projects()
            .await
            .unwrap()
            .iter()
            .any(|w| w.name == "The Starry Night")
    );
}

#[tokio::test]
async fn the_index_of_one_half_leaves_out_the_other() {
    let l = lib(2).await;
    let house = work(&l.s, "Fallingwater", Domain::Architecture).await;
    run(
        &l.s,
        Command::SetBuilding {
            asset_ids: vec![l.assets[0].clone()],
            project_id: Some(house),
        },
    )
    .await;
    run(
        &l.s,
        Command::ApplyIdentification {
            asset_id: l.assets[1].clone(),
            found: sure(starry()),
        },
    )
    .await;
    let names = |counts: &[archilog_store::search::FacetCounts], key: &str| -> Vec<String> {
        counts
            .iter()
            .find(|f| f.key == key)
            .map(|f| f.values.iter().map(|v| v.label.clone()).collect())
            .unwrap_or_default()
    };
    let art = l.s.index_counts(Some(Domain::Art)).await.unwrap();
    assert_eq!(names(&art, "buildings"), ["The Starry Night"]);
    assert_eq!(names(&art, "museums"), ["Museum of Modern Art"]);
    assert!(
        !names(&art, "medium").is_empty(),
        "tags are listed to pick from"
    );
    assert!(!art.iter().any(|f| f.key == "elements"));
    let arch = l.s.index_counts(Some(Domain::Architecture)).await.unwrap();
    assert_eq!(names(&arch, "buildings"), ["Fallingwater"]);
    assert!(arch.iter().any(|f| f.key == "elements"));
    assert!(!arch.iter().any(|f| f.key == "museums" || f.key == "medium"));
    let both = l.s.index_counts(None).await.unwrap();
    assert!(names(&both, "buildings").len() >= 2);
    assert_eq!(
        l.s.library_stats(Some(Domain::Art)).await.unwrap().images,
        1
    );
    assert_eq!(l.s.library_stats(None).await.unwrap().images, 2);
}

#[tokio::test]
async fn the_queue_goes_from_waiting_to_an_answer() {
    let l = lib(3).await;
    let ids = l.assets.clone();
    assert_eq!(l.s.queue_identify(&ids[..2]).await.unwrap(), 2);
    assert_eq!(l.s.identify_counts().await.unwrap().waiting, 2);
    let first = l.s.take_waiting("api").await.unwrap().unwrap();
    // Asking again about the one in hand changes nothing.
    assert_eq!(
        l.s.queue_identify(std::slice::from_ref(&first))
            .await
            .unwrap(),
        0
    );
    l.s.finish_identify(
        &first,
        "review",
        "api",
        Some(&sure(starry())),
        None,
        Some("m"),
    )
    .await
    .unwrap();
    let info =
        l.s.viewer_item(&first)
            .await
            .unwrap()
            .identification
            .unwrap();
    assert_eq!(info.status, "review");
    assert_eq!(info.found.unwrap().work.unwrap().title, "The Starry Night");

    // Closed in the middle: the second one waits again.
    l.s.take_waiting("api").await.unwrap().unwrap();
    assert!(l.s.take_waiting("api").await.unwrap().is_none());
    l.s.requeue_running().await.unwrap();
    assert_eq!(l.s.identify_counts().await.unwrap().waiting, 1);
    let (open, total) = l.s.unidentified(None, 1).await.unwrap();
    assert_eq!(
        (open.len(), total),
        (1, 2),
        "one waits, one was never asked about"
    );
    assert!(!open.contains(&first));
    // An image removed from the library leaves the queue.
    run(
        &l.s,
        Command::RemoveFromLibrary {
            asset_ids: ids.clone(),
        },
    )
    .await;
    assert_eq!(l.s.identify_counts().await.unwrap(), Default::default());
}

#[tokio::test]
async fn a_wrong_answer_takes_back_what_it_added_and_nothing_else() {
    let l = lib(3).await;
    let id = &l.assets[0];
    let apply = |id: &String, found: Identification| Command::ApplyIdentification {
        asset_id: id.clone(),
        found,
    };
    let works = || async {
        let mut names: Vec<String> =
            l.s.projects()
                .await
                .unwrap()
                .into_iter()
                .filter(|p| !p.is_starter)
                .map(|p| p.name)
                .collect();
        names.sort();
        names
    };
    // A work the user made before keeps its place, with no image left in it.
    work(&l.s, "The Starry Night", Domain::Art).await;
    l.s.queue_identify(&l.assets).await.unwrap();
    run(&l.s, apply(id, sure(starry()))).await;
    let reject = |id: &String| Command::RejectIdentification {
        asset_id: id.clone(),
    };
    run(&l.s, reject(id)).await;
    assert_eq!(works().await, ["The Starry Night"]);

    // One that the answer added goes with it, and so does its maker, unless another image is in it.
    let bird = FoundWork {
        title: "Bird in Space".into(),
        creators: vec![Creator {
            name: "Constantin Brancusi".into(),
            role: CreditRole::Artist,
        }],
        ..starry()
    };
    for id in &l.assets[1..] {
        run(&l.s, apply(id, sure(bird.clone()))).await;
    }
    run(&l.s, reject(&l.assets[1])).await;
    assert_eq!(works().await, ["Bird in Space", "The Starry Night"]);
    let (_, rows) = run(&l.s, reject(&l.assets[2])).await;
    assert_eq!(works().await, ["The Starry Night"]);
    let brancusi = || async {
        let people = l.s.people().await.unwrap();
        people.iter().any(|p| p.name == "Constantin Brancusi")
    };
    assert!(!brancusi().await);
    l.s.undo(&rows).await.unwrap();
    assert_eq!(works().await, ["Bird in Space", "The Starry Night"]);
    assert!(brancusi().await);
}

#[tokio::test]
async fn a_suggestion_waits_in_the_inbox_and_comes_back_when_its_use_is_undone() {
    let l = lib(2).await;
    let id = l.assets[0].clone();
    let count = async |q: &str| find(&l.s, q, None).await.ids.len();
    // Tagged on the way in, so only the suggestion keeps it in the Inbox.
    let tag =
        l.s.tags(None)
            .await
            .unwrap()
            .into_iter()
            .find(|t| t.facet_key == "styles");
    run(
        &l.s,
        Command::AddTags {
            targets: vec![archilog_core::command::Target::Asset(id.clone())],
            tag_ids: vec![tag.unwrap().id],
        },
    )
    .await;
    assert_eq!(count("is:untagged").await, 1);
    let found = sure(starry());
    l.s.finish_identify(&id, "review", "api", Some(&found), None, None)
        .await
        .unwrap();
    assert_eq!(
        (count("is:untagged").await, count("is:suggested").await),
        (2, 1)
    );

    let (_, rows) = run(
        &l.s,
        Command::ApplyIdentification {
            asset_id: id.clone(),
            found,
        },
    )
    .await;
    l.s.set_identify_status(std::slice::from_ref(&id), "applied")
        .await
        .unwrap();
    assert_eq!(
        (count("is:suggested").await, count("is:identified").await),
        (0, 1)
    );
    assert_eq!(l.s.identify_counts().await.unwrap().applied, 1);
    l.s.undo(&rows).await.unwrap();
    assert_eq!(
        (count("is:suggested").await, count("is:identified").await),
        (1, 0)
    );
    assert_eq!(l.s.identify_counts().await.unwrap().review, 1);
}
