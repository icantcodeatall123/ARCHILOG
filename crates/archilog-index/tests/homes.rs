//! From a card to a folder named after the work (D-173): photos are copied, checked and taken off
//! the card, and their files follow what the library says about them.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use archilog_core::command::{ChangeSet, Command, EntityKind, PersonInput, ProjectInput};
use archilog_core::model::{CreditRole, Domain};
use archilog_index::homes::{Brought, Home, Homes, Pattern, bring_in};
use archilog_index::jobs::JobControl;
use archilog_index::{Indexer, Scope, cards};
use archilog_media::cache::DiskCache;
use archilog_store::Store;
use archilog_store::imported::Touched;

struct World {
    dir: tempfile::TempDir,
    store: Store,
    indexer: Indexer,
}

fn photo(path: &Path, shade: u8) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    image::RgbImage::from_fn(64, 48, |x, y| {
        image::Rgb([shade, (x * 3) as u8, (y * 5) as u8])
    })
    .save_with_format(path, image::ImageFormat::Png)
    .unwrap();
}

/// Every file under a folder, as `folder/name`.
fn tree(dir: &Path) -> Vec<String> {
    fn walk(top: &Path, dir: &Path, out: &mut Vec<String>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            if e.path().is_dir() {
                out.push(format!("{}/", rel(top, &e.path())));
                walk(top, &e.path(), out);
            } else {
                out.push(rel(top, &e.path()));
            }
        }
    }
    fn rel(top: &Path, p: &Path) -> String {
        p.strip_prefix(top)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/")
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out.sort();
    out
}

impl World {
    async fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("library.db")).await.unwrap();
        let indexer = Indexer::new(
            store.clone(),
            Arc::new(DiskCache::new(dir.path().join("cache"))),
            Arc::new(archilog_index::build_pool()),
        );
        Self {
            dir,
            store,
            indexer,
        }
    }

    fn path(&self, p: &str) -> PathBuf {
        self.dir.path().join(p)
    }

    async fn homes(&self) -> Homes {
        let mut homes = Vec::new();
        for (name, domain) in [("Art", Domain::Art), ("Architecture", Domain::Architecture)] {
            homes.push(Some(
                Home::make(&self.store, &self.path(name), domain, &[])
                    .await
                    .unwrap()
                    .0,
            ));
        }
        let usual = Pattern {
            folder: "{by} - {title} ({year})".into(),
            file: "{by} - {title} ({year})".into(),
        };
        Homes {
            architecture: homes.pop().unwrap(),
            art: homes.pop().unwrap(),
            art_names: usual.clone(),
            architecture_names: usual,
        }
    }

    /// What the import does for each photo on the card. Returns the images, oldest first.
    async fn import(&self, home: &Home) -> Vec<String> {
        let mut ids = Vec::new();
        let on_card = cards::contents(&self.path("card"), &["jpg".into()]).unwrap();
        for p in on_card.photos.iter().rev() {
            let (Brought::New { path }, false) = bring_in(p, &[], &home.dir(), true).unwrap()
            else {
                panic!("{} did not go", p.name);
            };
            self.indexer
                .reconcile(
                    &home.root,
                    Scope::Paths(vec![path.clone()]),
                    &JobControl::default(),
                    |_, _| {},
                )
                .await
                .unwrap();
            let rel = archilog_index::walk::rel_path(Path::new(&home.root.path), &path);
            self.store
                .mark_imported(&home.root.id, &home.base, &[(rel.clone(), p.name.clone())])
                .await
                .unwrap();
            let row = self
                .store
                .file_by_path(&home.root.id, &rel.to_lowercase())
                .await
                .unwrap();
            ids.push(row.unwrap().asset_id.unwrap());
        }
        ids
    }

    async fn work(&self, name: &str, by: &str, year: i32, domain: Domain) -> String {
        let role = match domain {
            Domain::Art => CreditRole::Artist,
            Domain::Architecture => CreditRole::Architect,
        };
        let person = self
            .store
            .execute(&Command::CreatePerson {
                input: PersonInput {
                    name: by.into(),
                    ..Default::default()
                },
            })
            .await
            .unwrap()
            .created
            .remove(0);
        self.store
            .execute(&Command::CreateProject {
                input: ProjectInput {
                    name: name.into(),
                    domain: Some(domain),
                    year_end: Some(year),
                    ..Default::default()
                },
                credits: vec![archilog_core::command::CreditInput {
                    person_id: person,
                    role,
                }],
            })
            .await
            .unwrap()
            .created
            .remove(0)
    }

    async fn set(&self, ids: &[String], work: Option<&String>) -> archilog_store::RowChanges {
        self.store
            .execute(&Command::SetBuilding {
                asset_ids: ids.to_vec(),
                project_id: work.cloned(),
            })
            .await
            .unwrap()
            .rows
    }
}

#[tokio::test]
async fn photos_leave_the_card_and_follow_their_work() {
    let w = World::new().await;
    for (i, n) in ["DSC1", "DSC2", "DSC3"].iter().enumerate() {
        photo(&w.path(&format!("card/DCIM/{n}.jpg")), 40 * i as u8);
    }
    std::fs::write(w.path("card/DCIM/DSC2.RAF"), "raw").unwrap();
    let homes = w.homes().await;
    let art = homes.art.clone().unwrap();
    let ids = w.import(&art).await;
    assert_eq!(tree(&w.path("card")), ["DCIM/"]);
    assert_eq!(
        tree(&w.path("Art")),
        ["DSC1.jpg", "DSC2.RAF", "DSC2.jpg", "DSC3.jpg"]
    );
    let all = Touched::everything();
    assert_eq!(homes.file(&w.store, &all).await.unwrap().moved.len(), 0);

    // Two photos of one work share its folder, and the raw file comes along.
    let night = w
        .work("The Starry Night", "Vincent van Gogh", 1889, Domain::Art)
        .await;
    let rows = w.set(&ids[..2], Some(&night)).await;
    assert_eq!(homes.file(&w.store, &all).await.unwrap().moved.len(), 2);
    let n = "Vincent van Gogh - The Starry Night (1889)";
    let filed = [
        "DSC3.jpg".to_owned(),
        format!("{n}/"),
        format!("{n}/{n} 2.RAF"),
        format!("{n}/{n} 2.jpg"),
        format!("{n}/{n}.jpg"),
    ];
    assert_eq!(tree(&w.path("Art")), filed);
    assert!(homes.file(&w.store, &all).await.unwrap().moved.is_empty());

    // A scan finds the same images where they are now.
    let scan = w
        .indexer
        .reconcile(&art.root, Scope::All, &JobControl::default(), |_, _| {})
        .await
        .unwrap();
    assert_eq!((scan.found, scan.unchanged, scan.missing), (3, 3, 0));

    // One leaves: the other keeps its number. Undo brings back the names from the card.
    w.set(&ids[..1], None).await;
    homes.file(&w.store, &all).await.unwrap();
    assert!(tree(&w.path("Art")).contains(&format!("{n}/{n} 2.jpg")));
    assert!(tree(&w.path("Art")).contains(&"DSC1.jpg".to_owned()));
    w.set(&ids[..1], Some(&night)).await;
    homes.file(&w.store, &all).await.unwrap();
    assert_eq!(tree(&w.path("Art")), filed);
    w.store.undo(&rows).await.unwrap();
    homes.file(&w.store, &all).await.unwrap();
    assert_eq!(
        tree(&w.path("Art")),
        ["DSC1.jpg", "DSC2.RAF", "DSC2.jpg", "DSC3.jpg"],
        "and the empty folder is gone"
    );
}

#[tokio::test]
async fn a_building_among_the_art_changes_folders() {
    let w = World::new().await;
    photo(&w.path("card/a.jpg"), 10);
    photo(&w.path("card/b.jpg"), 90);
    let homes = w.homes().await;
    let ids = w.import(&homes.art.clone().unwrap()).await;
    let chapel = w
        .work(
            "Ronchamp: the chapel?",
            "Le Corbusier",
            1955,
            Domain::Architecture,
        )
        .await;
    w.set(&ids[..1], Some(&chapel)).await;
    let mut one = Touched::default();
    let mut about = ChangeSet::default();
    about.add(EntityKind::Project, chapel.clone());
    one.add(&about);
    assert_eq!(homes.file(&w.store, &one).await.unwrap().moved, ids[..1]);
    let n = "Le Corbusier - Ronchamp - the chapel (1955)";
    assert_eq!(
        tree(&w.path("Architecture")),
        [format!("{n}/"), format!("{n}/{n}.jpg")]
    );
    assert_eq!(tree(&w.path("Art")).len(), 1);

    // Files from elsewhere are not touched.
    photo(&w.path("Art/mine.jpg"), 200);
    let art = homes.art.clone().unwrap();
    w.indexer
        .reconcile(&art.root, Scope::All, &JobControl::default(), |_, _| {})
        .await
        .unwrap();
    let mine = w
        .store
        .file_by_path(&art.root.id, "mine.jpg")
        .await
        .unwrap();
    w.set(&[mine.unwrap().asset_id.unwrap()], Some(&chapel))
        .await;
    let done = homes.file(&w.store, &Touched::everything()).await.unwrap();
    assert!(done.moved.is_empty() && done.stuck.is_empty());
    assert!(w.path("Art/mine.jpg").exists());

    // Neither is one the user has put somewhere else.
    std::fs::create_dir(w.path("Art/Best")).unwrap();
    std::fs::rename(w.path("Art/b.jpg"), w.path("Art/Best/b.jpg")).unwrap();
    w.indexer
        .reconcile(&art.root, Scope::All, &JobControl::default(), |_, _| {})
        .await
        .unwrap();
    w.set(&ids[1..], Some(&chapel)).await;
    let done = homes.file(&w.store, &Touched::everything()).await.unwrap();
    assert!(done.moved.is_empty() && done.stuck.is_empty());
    assert!(w.path("Art/Best/b.jpg").exists());
}

#[tokio::test]
async fn what_an_edit_reports_is_enough_to_find_its_files() {
    let w = World::new().await;
    photo(&w.path("card/a.jpg"), 10);
    let homes = w.homes().await;
    let ids = w.import(&homes.art.clone().unwrap()).await;
    let night = w.work("Night", "Ada", 1900, Domain::Art).await;
    let after = async |command: Command, there: &str| {
        let out = w.store.execute(&command).await.unwrap();
        let mut of = Touched::default();
        of.add(&out.changes);
        assert!(!of.everything);
        homes.file(&w.store, &of).await.unwrap();
        assert!(
            w.path("Art").join(there).exists(),
            "{there}: {:?}",
            tree(&w.path("Art"))
        );
        out
    };
    let set = Command::SetBuilding {
        asset_ids: ids.clone(),
        project_id: Some(night.clone()),
    };
    after(set, "Ada - Night (1900)/Ada - Night (1900).jpg").await;
    let people = w.store.people().await.unwrap();
    let rename = Command::UpdatePerson {
        person_id: people.iter().find(|p| p.name == "Ada").unwrap().id.clone(),
        input: PersonInput {
            name: "Ada Lee".into(),
            ..Default::default()
        },
    };
    after(rename, "Ada Lee - Night (1900)/Ada Lee - Night (1900).jpg").await;
    let gone = after(Command::DeleteProject { project_id: night }, "a.jpg").await;
    let back = w.store.undo(&gone.rows).await.unwrap();
    let mut of = Touched::default();
    of.add(&back);
    homes.file(&w.store, &of).await.unwrap();
    assert_eq!(tree(&w.path("Art")).len(), 2);
    assert!(!w.path("Art/a.jpg").exists());
}

#[tokio::test]
async fn a_name_that_is_taken_is_never_written_over() {
    let w = World::new().await;
    let homes = w.homes().await;
    let art = homes.art.clone().unwrap();
    std::fs::write(w.path("Art/DSC1.jpg"), "not Archilog's").unwrap();
    photo(&w.path("card/DSC1.jpg"), 10);
    let ids = w.import(&art).await;
    assert_eq!(tree(&w.path("Art")), ["DSC1 2.jpg", "DSC1.jpg"]);
    let night = w.work("Night", "Ada", 1900, Domain::Art).await;
    std::fs::create_dir_all(w.path("Art/Ada - Night (1900)")).unwrap();
    std::fs::write(
        w.path("Art/Ada - Night (1900)/Ada - Night (1900).txt"),
        "notes",
    )
    .unwrap();
    w.set(&ids, Some(&night)).await;
    homes.file(&w.store, &Touched::everything()).await.unwrap();
    assert!(
        w.path("Art/Ada - Night (1900)/Ada - Night (1900) 2.jpg")
            .exists()
    );
    let kept = std::fs::read_to_string(w.path("Art/DSC1.jpg")).unwrap();
    assert_eq!(kept, "not Archilog's");
}

#[tokio::test]
async fn a_photo_that_is_in_the_library_is_not_copied_again() {
    let w = World::new().await;
    photo(&w.path("card/a.jpg"), 10);
    std::fs::write(w.path("card/a.raf"), "raw").unwrap();
    std::fs::create_dir_all(w.path("Art")).unwrap();
    std::fs::copy(w.path("card/a.jpg"), w.path("Art/Work.jpg")).unwrap();
    let on_card = cards::contents(&w.path("card"), &["jpg".into()]).unwrap();
    let twins = [w.path("Art/Work.jpg").to_string_lossy().into_owned()];
    let (what, left) = bring_in(&on_card.photos[0], &twins, &w.path("Art"), true).unwrap();
    assert_eq!((what, left), (Brought::Known, true));
    assert_eq!(
        tree(&w.path("card")),
        ["a.raf"],
        "the library lacks the raw"
    );
    assert_eq!(tree(&w.path("Art")), ["Work.jpg"]);
}
