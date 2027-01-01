//! Photos from a memory card (D-173): the commands that show a card and bring photos in, the job
//! that does it, and the moment when imported files follow their work. `plinth_index::homes`
//! and `filing` hold the rules for the files themselves.

use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use plinth_core::command::{ChangeSet, EntityKind};
use plinth_core::model::Domain;
use plinth_core::naming::{self, NameFacts};
use plinth_core::paths::{below, key};
use plinth_index::cards::{self, CardPhoto};
use plinth_index::homes::{Brought, Filed, Home, Homes, Pattern, bring_in};
use plinth_index::jobs::JobControl;
use plinth_index::{Scope, filing};
use plinth_media::pipeline::Encoded;
use plinth_store::Store;
use plinth_store::imported::Touched;
use plinth_store::index_db::RootInfo;
use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, Manager, State};
use tokio::sync::Semaphore;

use crate::error::{AppError, AppResult};
use crate::files::{file_types_of, svc};
use crate::indexing::{IndexService, IntakeApply};
use crate::premium::{Feature, Premium};
use crate::settings::AppSettings;
use crate::state::AppState;

/// Photos in one turn of the lane. Between turns, a scan or the user's own edits get theirs.
const AT_ONCE: usize = 8;
/// How long edits must pause before files follow them. A name typed in two steps is one move.
const PAUSE: Duration = Duration::from_millis(1200);
/// FAT, the usual format of a card, keeps times in steps of two seconds.
const FAT_STEP_MS: i64 = 2_000;
/// FAT keeps local time, so the same photo reads one hour off after the clocks change.
const HOUR_MS: i64 = 3_600_000;
const CARD_THUMB: u8 = 80;

/// What the import screen shows now. Only these photos can be asked for by id, so the page can
/// never reach another file.
pub struct CardDesk {
    listed: Mutex<HashMap<String, Arc<CardPhoto>>>,
    /// A card reads one thing at a time: more requests at once would each be slower.
    readers: Semaphore,
}

impl Default for CardDesk {
    fn default() -> Self {
        Self {
            listed: Mutex::default(),
            readers: Semaphore::new(3),
        }
    }
}

impl CardDesk {
    /// A small picture of a listed photo. None when it isn't listed, or not any more.
    pub async fn thumb(&self, id: &str, size: u32) -> Option<Result<Encoded, String>> {
        let photo = self.listed.lock().get(id).cloned()?;
        let _turn = self.readers.acquire().await.ok()?;
        // The list may have changed while this one waited: a card was scrolled past or taken out.
        if !self.listed.lock().contains_key(id) {
            return None;
        }
        let made = tokio::task::spawn_blocking(move || {
            let path = &photo.group.photo;
            let ext = path.extension().unwrap_or_default().to_string_lossy();
            let bytes = plinth_index::source::read_all(path, false).map_err(|e| e.to_string())?;
            plinth_media::render_resized(&bytes, &ext.to_lowercase(), size, CARD_THUMB)
                .map_err(|e| e.to_string())
        });
        Some(made.await.unwrap_or_else(|e| Err(e.to_string())))
    }
}

fn id_of(p: &CardPhoto) -> String {
    let mut h = std::hash::DefaultHasher::new();
    (&p.group.photo, p.stat.size, p.stat.mtime_ms).hash(&mut h);
    format!("{:016x}", h.finish())
}

/// The library holds a file of this size: is it the same photo, by its date?
fn is_known(times: &[i64], mtime_ms: i64) -> bool {
    times.iter().any(|t| {
        let apart = (t - mtime_ms).abs();
        apart <= FAT_STEP_MS || (apart - HOUR_MS).abs() <= FAT_STEP_MS
    })
}

/// Whether a file is in a library folder already. It is never brought in, and never taken away.
async fn is_in_library(store: &Store, roots: &[RootInfo], path: &Path) -> bool {
    let path = path.to_string_lossy();
    for r in roots {
        let Some(rel) = below(&r.path, &path).filter(|rel| !rel.is_empty()) else {
            continue;
        };
        if r.picks.is_none() || matches!(store.file_by_path(&r.id, &key(&rel)).await, Ok(Some(_))) {
            return true;
        }
    }
    false
}

// ---- the folders -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportFolders {
    pub art: String,
    pub architecture: String,
}

/// The import folders: what the user chose, or Art and Architecture in Documents.
///
/// On a Mac they are in Pictures: iCloud Drive often takes over Documents there, and would upload
/// every photo that is imported and then clear it from the disk.
pub fn folders(app: &AppHandle, s: &AppSettings) -> ImportFolders {
    let (usual, name) = if cfg!(target_os = "macos") {
        (app.path().picture_dir(), "Pictures")
    } else {
        (app.path().document_dir(), "Documents")
    };
    let usual = usual.or_else(|_| Ok::<_, tauri::Error>(app.path().home_dir()?.join(name)));
    let or_usual = |chosen: &Option<String>, name: &str| {
        // A library from the other system brings a path that is no path here.
        let here = chosen.clone().filter(|c| Path::new(c).is_absolute());
        here.unwrap_or_else(|| {
            let folder = usual.as_ref().map(|d| d.join(name)).unwrap_or_default();
            folder.to_string_lossy().into_owned()
        })
    };
    ImportFolders {
        art: or_usual(&s.art_folder, "Art"),
        architecture: or_usual(&s.architecture_folder, "Architecture"),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn import_folders(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<ImportFolders> {
    Ok(folders(&app, &crate::settings::load(&state.store).await))
}

// ---- what is on a card -----------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CardInfo {
    pub path: String,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CardPhotoInfo {
    pub id: String,
    pub name: String,
    /// Milliseconds since 1970: the date of the file, which a camera sets when it takes the photo.
    pub taken: i64,
    /// With what comes along.
    pub size: i64,
    /// How many files come along: a raw file, a sidecar.
    pub beside: u32,
    /// The library has it.
    pub known: bool,
}

#[derive(Debug, Clone, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CardPhotos {
    /// The newest first.
    pub photos: Vec<CardPhotoInfo>,
    /// Films, and raw files without a photo beside them.
    pub other: u32,
}

/// The cards in this computer now.
#[tauri::command]
#[specta::specta]
pub async fn list_cards() -> AppResult<Vec<CardInfo>> {
    // A reader that is asleep takes a moment to answer.
    let found = tokio::task::spawn_blocking(cards::cards).await;
    Ok(found
        .unwrap_or_default()
        .into_iter()
        .map(|c| CardInfo {
            path: c.path.to_string_lossy().into_owned(),
            label: c.label,
        })
        .collect())
}

/// The photos on a card, or in any other folder. Nothing is opened yet, only listed.
#[tauri::command]
#[specta::specta]
pub async fn card_photos(state: State<'_, AppState>, path: String) -> AppResult<CardPhotos> {
    state.dev_delay().await;
    let types = file_types_of(&crate::settings::load(&state.store).await);
    let place = PathBuf::from(path);
    let found = tokio::task::spawn_blocking(move || cards::contents(&place, &types))
        .await
        .map_err(|e| AppError::Internal {
            message: e.to_string(),
        })??;
    let stamps = state.store.file_stamps().await?;
    let roots = state.store.roots().await?;
    let mut out = CardPhotos {
        other: found.other,
        ..Default::default()
    };
    let mut listed = HashMap::new();
    for p in found.photos {
        let id = id_of(&p);
        let times = stamps.get(&(p.stat.size as i64));
        let known = times.is_some_and(|t| is_known(t, p.stat.mtime_ms))
            || is_in_library(&state.store, &roots, &p.group.photo).await;
        out.photos.push(CardPhotoInfo {
            id: id.clone(),
            name: p.name.clone(),
            taken: p.stat.mtime_ms,
            size: p.size as i64,
            beside: p.group.beside.len() as u32,
            known,
        });
        listed.insert(id, Arc::new(p));
    }
    *state.cards.listed.lock() = listed;
    Ok(out)
}

// ---- the job ---------------------------------------------------------------------------------

struct Import {
    /// The oldest first, so their numbers go by when they were taken.
    photos: Vec<Arc<CardPhoto>>,
    dir: PathBuf,
    domain: Domain,
    take_off: bool,
    file_types: Vec<String>,
}

#[derive(Debug, Default)]
struct Tally {
    new: u32,
    known: u32,
    left_behind: u32,
    failed: u32,
    /// Why the first one failed.
    why: Option<String>,
}

fn photos(n: u32) -> String {
    if n == 1 {
        "1 photo".into()
    } else {
        format!("{n} photos")
    }
}

impl Tally {
    /// What to tell at the end, the good first.
    fn message(&self) -> String {
        let mut said = Vec::new();
        if self.new > 0 {
            said.push(format!("{} imported", photos(self.new)));
        }
        if self.known > 0 {
            said.push(format!("{} already in the library", self.known));
        }
        if self.left_behind > 0 {
            let n = self.left_behind;
            said.push(format!("{n} could not be taken off the card"));
        }
        if self.failed > 0 {
            let why = self.why.as_deref().unwrap_or("unknown");
            said.push(format!("{} not imported: {why}", self.failed));
        }
        if said.is_empty() {
            return "Nothing was imported".into();
        }
        said.join(". ")
    }
}

/// Copy photos into the import folder, or move them there. Returns the id of the job.
#[tauri::command]
#[specta::specta]
pub async fn import_photos(
    app: AppHandle,
    state: State<'_, AppState>,
    premium: State<'_, Premium>,
    ids: Vec<String>,
    domain: Domain,
    take_off: bool,
) -> AppResult<String> {
    premium.require(Feature::CardImport)?;
    let settings = crate::settings::load(&state.store).await;
    let mut chosen: Vec<Arc<CardPhoto>> = {
        let listed = state.cards.listed.lock();
        ids.iter()
            .filter_map(|id| listed.get(id).cloned())
            .collect()
    };
    if chosen.is_empty() {
        return Err(AppError::Invalid {
            message: "These photos are not on the card any more".into(),
        });
    }
    chosen.sort_by(|a, b| (a.stat.mtime_ms, &a.name).cmp(&(b.stat.mtime_ms, &b.name)));
    let folders = folders(&app, &settings);
    let (dir, name) = match domain {
        Domain::Art => (folders.art, "Art"),
        Domain::Architecture => (folders.architecture, "Architecture"),
    };
    let what = Import {
        dir: dir.into(),
        domain,
        take_off,
        file_types: file_types_of(&settings),
        photos: chosen,
    };
    let s = svc(&state)?;
    let label = format!("Importing {} to {name}", photos(what.photos.len() as u32));
    let failed = AppError::Internal {
        message: "The import could not start".into(),
    };
    let (id, control) = s.begin_job("import", label, None).await.ok_or(failed)?;
    let job = id.clone();
    tauri::async_runtime::spawn(async move { s.import(&job, &control, what).await });
    Ok(id)
}

impl IndexService {
    async fn import(self: &Arc<Self>, id: &str, control: &JobControl, what: Import) {
        self.run_job(id).await;
        self.set_progress(id, |p| p.total = what.photos.len() as u32);
        let mut tally = Tally::default();
        let mut added = Vec::new();
        let done = self
            .bring_all(id, control, &what, &mut tally, &mut added)
            .await;
        // All at once, so a large import is one question about its cost and not twenty.
        if !added.is_empty() {
            let mut cs = ChangeSet::default();
            for a in &added {
                cs.add(EntityKind::Asset, a.clone());
            }
            self.follow(&cs);
            self.arrived(added);
        }
        let (status, message) = match done {
            Ok(()) if control.is_cancelled() => ("cancelled", tally.message()),
            Ok(()) => ("done", tally.message()),
            Err(e) => {
                tracing::warn!("import stopped: {e}");
                ("failed", format!("{}. {e}", tally.message()))
            }
        };
        self.end_job(id, status, Some(message)).await;
    }

    async fn bring_all(
        self: &Arc<Self>,
        id: &str,
        control: &JobControl,
        what: &Import,
        tally: &mut Tally,
        added: &mut Vec<String>,
    ) -> Result<(), String> {
        let text = |e: &dyn std::fmt::Display| e.to_string();
        let (home, new_root) = {
            // Another import may be making the same folder, or a copy in it.
            let _lane = self.lane.lock().await;
            let made = Home::make(&self.store, &what.dir, what.domain, &what.file_types)
                .await
                .map_err(|e| text(&e))?;
            filing::sweep(&made.0.dir());
            made
        };
        if let Some(root) = &new_root {
            let cs = self.take_over(root).await;
            self.push_changes(cs);
            self.flush_changes(true);
        }
        let roots = self.store.roots().await.map_err(|e| text(&e))?;
        for batch in what.photos.chunks(AT_ONCE) {
            if !control.checkpoint().await {
                return Ok(());
            }
            let _lane = self.lane.lock().await;
            let mut new = Vec::new();
            let mut full = None;
            for photo in batch {
                let got = if is_in_library(&self.store, &roots, &photo.group.photo).await {
                    Ok((Brought::Known, false))
                } else {
                    let size = photo.stat.size as i64;
                    let twins = self.store.files_of_size(size).await.unwrap_or_default();
                    let (photo, dir, take_off) = (photo.clone(), home.dir(), what.take_off);
                    tokio::task::spawn_blocking(move || bring_in(&photo, &twins, &dir, take_off))
                        .await
                        .unwrap_or_else(|e| Err(std::io::Error::other(e)))
                };
                match got {
                    Ok((brought, left_behind)) => {
                        tally.left_behind += u32::from(left_behind);
                        match brought {
                            Brought::New { path } => {
                                tally.new += 1;
                                new.push((path, photo.name.clone()));
                            }
                            Brought::Known => tally.known += 1,
                        }
                    }
                    Err(e) => {
                        tracing::warn!(photo = %photo.name, "not imported: {e}");
                        tally.failed += 1;
                        tally.why.get_or_insert_with(|| e.to_string());
                        if e.kind() == std::io::ErrorKind::StorageFull {
                            full = Some(format!("No space left in {}", what.dir.display()));
                            break;
                        }
                    }
                }
                self.set_progress(id, |p| {
                    p.done += 1;
                    p.errors = tally.failed;
                });
                self.emit_jobs(false);
            }
            added.extend(self.take_in(&home, &new, what.domain).await);
            self.flush_changes(true);
            if let Some(e) = full {
                return Err(e);
            }
        }
        Ok(())
    }

    /// Index photos that were just copied, and remember that they are Plinth's to rename.
    async fn take_in(&self, home: &Home, new: &[(PathBuf, String)], domain: Domain) -> Vec<String> {
        if new.is_empty() {
            return vec![];
        }
        let top = Path::new(&home.root.path);
        let paths: Vec<PathBuf> = new.iter().map(|n| n.0.clone()).collect();
        let named: Vec<(String, String)> = new
            .iter()
            .map(|(path, name)| (plinth_core::paths::relative(top, path), name.clone()))
            .collect();
        let lower: Vec<String> = named.iter().map(|n| key(&n.0)).collect();
        // A photo removed from the library may have had this name.
        let _ = self.store.clear_exclusions(&home.root.id, &lower).await;
        let report = self
            .indexer
            .reconcile(
                &home.root,
                Scope::Paths(paths.clone()),
                &JobControl::default(),
                |_, cs| self.push_changes(cs),
            )
            .await;
        let marked = self
            .store
            .mark_imported(&home.root.id, &home.base, &named)
            .await;
        if let Err(e) = marked {
            tracing::error!("imported files could not be marked: {e}");
        }
        let apply = IntakeApply {
            domain: Some(domain),
            ..Default::default()
        };
        self.apply_intake(&home.root, &paths, &apply).await;
        match report {
            Ok(r) => {
                // The scan has looked at what it added to a folder of art.
                if home.root.domain != Domain::Art {
                    self.frame_new(&r.added).await;
                }
                r.added
            }
            Err(e) => {
                tracing::error!("imported photos could not be read: {e}");
                vec![]
            }
        }
    }
}

// ---- files follow their work ----------------------------------------------------------------

/// What changed since files were last filed.
#[derive(Default)]
pub struct Follower {
    changed: Mutex<Touched>,
    /// Whether a look at them is on its way.
    waiting: std::sync::atomic::AtomicBool,
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FiledCount {
    pub moved: u32,
    /// Open in another program, or in a folder that can't be written.
    pub stuck: u32,
}

impl IndexService {
    /// Something about images, works or people changed: their imported files get the name and
    /// the folder they have now, once the edits pause.
    pub fn follow(self: &Arc<Self>, changes: &ChangeSet) {
        use std::sync::atomic::Ordering::SeqCst;
        {
            let mut changed = self.follower.changed.lock();
            changed.add(changes);
            if changed.is_empty() || self.follower.waiting.swap(true, SeqCst) {
                return;
            }
        }
        let s = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(PAUSE).await;
            let of = {
                let mut changed = s.follower.changed.lock();
                s.follower.waiting.store(false, SeqCst);
                std::mem::take(&mut *changed)
            };
            let settings = crate::settings::load(&s.store).await;
            if settings.file_by_work {
                let done = s.file(&settings, &of).await;
                // Tried again with the next change.
                s.follower.changed.lock().assets.extend(done.stuck);
            }
        });
    }

    async fn file(&self, settings: &AppSettings, of: &Touched) -> Filed {
        let folders = folders(&self.app, settings);
        let home = async |dir: &str| Home::find(&self.store, Path::new(dir)).await.ok().flatten();
        let homes = Homes {
            art: home(&folders.art).await,
            architecture: home(&folders.architecture).await,
            art_names: Pattern {
                folder: settings.art_folder_pattern.clone(),
                file: settings.art_file_pattern.clone(),
            },
            architecture_names: Pattern {
                folder: settings.architecture_folder_pattern.clone(),
                file: settings.architecture_file_pattern.clone(),
            },
        };
        let done = {
            let _lane = self.lane.lock().await;
            homes.file(&self.store, of).await.unwrap_or_else(|e| {
                tracing::error!("imported files could not be looked at: {e}");
                Filed::default()
            })
        };
        if !done.moved.is_empty() {
            let mut cs = ChangeSet::default();
            for id in &done.moved {
                cs.add(EntityKind::File, id.clone());
            }
            self.push_changes(cs);
            self.flush_changes(true);
        }
        done
    }
}

/// Give every imported file the name and folder that the settings say now.
#[tauri::command]
#[specta::specta]
pub async fn file_imported(
    state: State<'_, AppState>,
    premium: State<'_, Premium>,
) -> AppResult<FiledCount> {
    premium.require(Feature::CardImport)?;
    let settings = crate::settings::load(&state.store).await;
    let done = svc(&state)?.file(&settings, &Touched::everything()).await;
    Ok(FiledCount {
        moved: done.moved.len() as u32,
        stuck: done.stuck.len() as u32,
    })
}

// ---- names -----------------------------------------------------------------------------------

/// How a pattern comes out, or why it can't be used.
#[derive(Debug, Clone, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NameExample {
    pub folder: Option<String>,
    pub folder_problem: Option<String>,
    /// The first two photos of the work.
    pub files: Vec<String>,
    pub file_problem: Option<String>,
}

fn sample(domain: Domain) -> NameFacts {
    let text = |t: &str| Some(t.to_owned());
    let (title, maker, year) = match domain {
        Domain::Art => ("The Starry Night", "Vincent van Gogh", 1889),
        Domain::Architecture => ("Salk Institute", "Louis Kahn", 1965),
    };
    let mut facts = NameFacts {
        title: title.into(),
        makers: vec![maker.into()],
        year: Some(year),
        date: text("2026-05-14"),
        original: "DSCF0231".into(),
        country: text("United States"),
        ..Default::default()
    };
    match domain {
        Domain::Art => {
            facts.kind = text("painting");
            facts.medium = text("Oil on canvas");
            facts.museum = text("Museum of Modern Art");
            facts.city = text("New York");
        }
        Domain::Architecture => facts.city = text("San Diego"),
    }
    facts
}

/// Show what these patterns make of a well-known work.
#[tauri::command]
#[specta::specta]
pub fn name_example(domain: Domain, folder: String, file: String) -> NameExample {
    let facts = sample(domain);
    let mut out = NameExample::default();
    match naming::folder_for(&folder, &facts) {
        Ok(f) => out.folder = Some(f),
        Err(e) => out.folder_problem = Some(e),
    }
    for n in 1..=2 {
        match naming::stem_for(&file, &facts, n) {
            Ok(f) => out.files.push(format!("{f}.jpg")),
            Err(e) => out.file_problem = Some(e),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_photo_is_known_by_its_date() {
        let noon = 1_780_000_000_000;
        assert!(is_known(&[5, noon], noon + 1_500));
        assert!(is_known(&[noon], noon - HOUR_MS), "the clocks changed");
        assert!(!is_known(&[noon], noon + 60_000));
        assert!(!is_known(&[], noon));
    }

    #[test]
    fn the_end_of_an_import_says_what_did_not_go() {
        assert_eq!(Tally::default().message(), "Nothing was imported");
        let t = Tally {
            new: 1,
            known: 2,
            left_behind: 1,
            failed: 3,
            why: Some("the card is gone".into()),
        };
        assert_eq!(
            t.message(),
            "1 photo imported. 2 already in the library. 1 could not be taken off the card. \
             3 not imported: the card is gone"
        );
    }

    #[test]
    fn an_example_for_each_side() {
        let e = name_example(
            Domain::Art,
            "{museum}/{artist}".into(),
            crate::settings::DEFAULT_PATTERN.into(),
        );
        assert_eq!(e.folder.unwrap(), "Museum of Modern Art\\Vincent van Gogh");
        assert_eq!(
            e.files[1],
            "Vincent van Gogh - The Starry Night (1889) 2.jpg"
        );
        let e = name_example(Domain::Architecture, "{n}".into(), "{city}".into());
        assert!(e.folder_problem.is_some() && e.file_problem.is_some());
        assert!(e.folder.is_none() && e.files.is_empty());
    }
}
