//! Where imported photos live (D-172): one folder for art and one for architecture. A photo waits
//! in it under the name it had on the card, and moves to its work's folder, under its work's name,
//! once the work is known. When the work changes, or is taken back, the file follows.

use std::io;
use std::path::{Path, PathBuf};

use archilog_core::model::Domain;
use archilog_core::naming::{folder_for, stem_for};
use archilog_store::imported::{ImportedFile, Touched};
use archilog_store::index_db::{RootInfo, normalize_root};
use archilog_store::{Store, StoreResult};

use crate::cards::CardPhoto;
use crate::filing;
use crate::roots::{self, AddedRoot, RootError};
use crate::source;

/// An import folder and the library folder it is in, or is.
#[derive(Debug, Clone, PartialEq)]
pub struct Home {
    pub root: RootInfo,
    /// Relative to the root. '' is the root itself.
    pub base: String,
}

/// Folder and file name of a work, as the user writes them (`archilog_core::naming`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pattern {
    pub folder: String,
    pub file: String,
}

/// Both import folders as they are set now. A folder that isn't in the library yet is None.
#[derive(Debug, Clone)]
pub struct Homes {
    pub art: Option<Home>,
    pub architecture: Option<Home>,
    pub art_names: Pattern,
    pub architecture_names: Pattern,
}

fn join(a: &str, b: &str) -> String {
    match (a, b) {
        ("", x) | (x, "") => x.to_owned(),
        _ => format!("{a}\\{b}"),
    }
}

impl Home {
    pub fn dir(&self) -> PathBuf {
        PathBuf::from(archilog_store::read::join_path(&self.root.path, &self.base))
    }

    /// The library folder that covers this one.
    pub async fn find(store: &Store, dir: &Path) -> StoreResult<Option<Self>> {
        let written = dir.to_string_lossy().replace('/', "\\");
        let written = written
            .strip_prefix(r"\\?\")
            .unwrap_or(&written)
            .trim_end_matches('\\');
        let lower = normalize_root(written);
        Ok(store.roots().await?.into_iter().find_map(|root| {
            let r = normalize_root(&root.path);
            let inside = lower == r || lower.starts_with(&format!("{r}\\"));
            // By level and not by length: some letters are longer in lowercase.
            let below = written.split('\\').skip(r.split('\\').count());
            (root.picks.is_none() && inside).then(|| Self {
                base: below.collect::<Vec<_>>().join("\\"),
                root,
            })
        }))
    }

    /// Make the folder when it isn't there, and add it to the library when it isn't in it. The
    /// second part tells what adding it did.
    pub async fn make(
        store: &Store,
        dir: &Path,
        domain: Domain,
        file_types: &[String],
    ) -> Result<(Self, Option<AddedRoot>), RootError> {
        filing::make_folder(dir, dir).map_err(|e| RootError::NotAFolder(e.to_string()))?;
        if let Some(home) = Self::find(store, dir).await? {
            return Ok((home, None));
        }
        let added = roots::add_folder(store, dir, file_types).await?;
        store.set_root_domain(&added.id, domain).await?;
        let home = Self {
            root: store.root(&added.id).await?,
            base: String::new(),
        };
        Ok((home, Some(added)))
    }
}

/// What became of a photo on a card.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Brought {
    New {
        path: PathBuf,
    },
    /// The library has this very photo.
    Known,
}

/// Bring one photo in, with what belongs to it. `twins` are files that may be the same photo.
/// With `take_off` it leaves the card once its copy is checked. Also returns whether something
/// that should have left could not: the card is locked, or the photo is protected.
pub fn bring_in(
    photo: &CardPhoto,
    twins: &[String],
    home: &Path,
    take_off: bool,
) -> io::Result<(Brought, bool)> {
    let clear = |checked: Vec<filing::Checked>| {
        take_off
            && checked
                .into_iter()
                .map(|c| c.remove_original().is_err())
                .fold(false, |a, b| a | b)
    };
    for twin in twins.iter().map(Path::new) {
        if let Ok(Some(same)) = filing::same(&photo.group.photo, twin) {
            // What came with the photo leaves only if the library has that too.
            let stem = filing::stem_of(twin);
            let there = photo.group.renamed(twin.parent().unwrap_or(twin), &stem);
            let rest: Vec<_> = there[1..]
                .iter()
                .map(|(from, to)| filing::same(from, to).ok().flatten())
                .collect();
            let missing = take_off && rest.iter().any(Option::is_none);
            let mut checked: Vec<_> = rest.into_iter().flatten().collect();
            checked.push(same);
            return Ok((Brought::Known, clear(checked) || missing));
        }
    }
    let name = filing::stem_of(&photo.group.photo);
    let taken = filing::taken(home);
    let stem = (1..)
        .map(|n| numbered(&name, n))
        .find(|s| !taken.contains(&s.to_lowercase()))
        .unwrap_or_default();
    let copies = photo.group.renamed(home, &stem);
    let left = clear(filing::copy_group(&copies)?);
    let path = copies[0].1.clone();
    Ok((Brought::New { path }, left))
}

fn numbered(name: &str, n: usize) -> String {
    if n <= 1 {
        name.to_owned()
    } else {
        format!("{name} {n}")
    }
}

/// The numbers that are written in a name. One of them may tell which file of its work it is.
fn numbers(name: &str) -> impl Iterator<Item = usize> {
    name.split(|c: char| !c.is_ascii_digit())
        .filter_map(|d| d.parse().ok())
}

/// What filing did, by image.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Filed {
    pub moved: Vec<String>,
    /// Another program has the file open, or the folder can't be written.
    pub stuck: Vec<String>,
}

impl Homes {
    fn of(&self, d: Domain) -> (&Option<Home>, &Pattern) {
        match d {
            Domain::Art => (&self.art, &self.art_names),
            Domain::Architecture => (&self.architecture, &self.architecture_names),
        }
    }

    /// Give each of these imported files the name and the folder its work has now. Call it while
    /// no scan runs: a scan in the middle would see the file gone.
    pub async fn file(&self, store: &Store, of: &Touched) -> StoreResult<Filed> {
        let mut out = Filed::default();
        for f in store.imported_files(of).await? {
            match self.place(store, &f).await {
                Ok(true) => out.moved.push(f.asset_id),
                Ok(false) => {}
                Err(e) => {
                    tracing::warn!(file = %f.rel_path, "could not file it: {e}");
                    out.stuck.push(f.asset_id);
                }
            }
        }
        Ok(out)
    }

    async fn place(&self, store: &Store, f: &ImportedFile) -> io::Result<bool> {
        let (now, name) = f.rel_path.rsplit_once('\\').unwrap_or(("", &f.rel_path));
        let (home, names) = self.of(f.domain);
        let is_home = |h: &Home| h.root.id == f.root_id && h.base.eq_ignore_ascii_case(&f.base);
        // It changes sides only between the folders that are set now. One left behind when the
        // user picked another folder stays there.
        let set = [&self.art, &self.architecture]
            .into_iter()
            .flatten()
            .any(is_home);
        let (root_id, root_path, base) = match home {
            Some(h) if set => (&h.root.id, &h.root.path, &h.base),
            _ => (&f.root_id, &f.root_path, &f.base),
        };
        let stays = *root_id == f.root_id && base.eq_ignore_ascii_case(&f.base);

        let invalid = |e: String| io::Error::new(io::ErrorKind::InvalidInput, e);
        let folder = match &f.facts {
            Some(facts) => folder_for(&names.folder, facts).map_err(invalid)?,
            None => String::new(),
        };
        let stem = |n: usize| match &f.facts {
            Some(facts) => stem_for(&names.file, facts, n as u32),
            None => Ok(numbered(&filing::stem_of(Path::new(&f.name)), n)),
        };
        let there = PathBuf::from(archilog_store::read::join_path(
            root_path,
            &join(base, &folder),
        ));
        let own = filing::stem_of(Path::new(name));
        // Windows takes names that differ in capitals for one, so the file is in its own way there.
        let in_place = stays && join(base, &folder).to_lowercase() == now.to_lowercase();
        if in_place {
            // Whatever its number is, it keeps it: the others don't move up when one leaves.
            for n in std::iter::once(1).chain(numbers(&own)) {
                if join(base, &folder) == now && stem(n).map_err(invalid)? == own {
                    return Ok(false);
                }
            }
        }
        let mut taken = filing::taken(&there);
        if in_place {
            taken.retain(|t| *t != own.to_lowercase());
        }

        let ext = name.get(own.len()..).unwrap_or_default();
        let mut n = 0;
        let (stem, rel) = loop {
            n += 1;
            let s = stem(n).map_err(invalid)?;
            let rel = join(&join(base, &folder), &format!("{s}{ext}"));
            // A file that is missing right now keeps its name for when it is back.
            let held = store
                .file_by_path(root_id, &rel.to_lowercase())
                .await
                .map_err(io::Error::other)?
                .is_some_and(|r| r.id != f.id);
            if !held && !taken.contains(&s.to_lowercase()) {
                break (s, rel);
            }
        };

        let from = source::here(Path::new(&archilog_store::read::join_path(
            &f.root_path,
            &f.rel_path,
        )));
        let top = PathBuf::from(archilog_store::read::join_path(&f.root_path, &f.base));
        let new_top = PathBuf::from(archilog_store::read::join_path(root_path, base));
        let new = there.clone();
        let (moves, identity) = tokio::task::spawn_blocking(move || {
            let moves = filing::group_of(&from)?.renamed(&new, &stem);
            filing::make_folder(&new, &new_top)?;
            if let Err(e) = filing::move_group(&moves) {
                filing::drop_empty(&new, &top);
                return Err(e);
            }
            let id = source::identity(&moves[0].1).ok();
            if let Some(left) = from.parent() {
                filing::drop_empty(left, &top);
            }
            Ok((moves, id))
        })
        .await
        .map_err(io::Error::other)??;
        let disk = identity.map(|i| (i.volume_serial, i.file_id));
        if let Err(e) = store.file_moved(&f.id, root_id, base, &rel, disk).await {
            // The library would look for it in the old place, so back it goes.
            for (from, to) in &moves {
                if let Some(folder) = from.parent() {
                    let _ = filing::make_folder(folder, folder);
                }
                let _ = filing::rename(to, from);
            }
            return Err(io::Error::other(e));
        }
        Ok(true)
    }
}
