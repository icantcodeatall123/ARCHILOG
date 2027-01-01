//! Memory cards and what is on them (D-173). Only looks: `filing` copies and moves.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::filing::{self, Group};
use crate::source::{self, Stat};
use crate::walk::DEFAULT_SKIP_DIRS;

/// Where cameras put photos.
const DCIM: &str = "DCIM";
/// Deeper than any camera goes, and an end to a folder that holds itself.
const DEEPEST: u32 = 12;
/// For development: a folder that stands for a card.
const STAND_IN: &str = "ARCHILOG_CARD_DIR";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Card {
    pub path: PathBuf,
    /// The name of the card, or None when it has none.
    pub label: Option<String>,
}

#[derive(Debug, Clone)]
pub struct CardPhoto {
    pub group: Group,
    pub name: String,
    pub stat: Stat,
    /// The size with everything that comes along.
    pub size: u64,
}

#[derive(Debug, Clone, Default)]
pub struct Contents {
    /// The newest first.
    pub photos: Vec<CardPhoto>,
    /// Films, and raw files without a photo beside them: Archilog can't show those.
    pub other: u32,
}

/// The cards that are in this computer now.
pub fn cards() -> Vec<Card> {
    let stand_in = std::env::var_os(STAND_IN).map(|d| Card {
        path: d.into(),
        label: None,
    });
    stand_in.into_iter().chain(platform::cards()).collect()
}

/// The photos on a card, or in any folder. A card is looked at where cameras put photos.
pub fn contents(place: &Path, file_types: &[String]) -> std::io::Result<Contents> {
    let types: HashSet<String> = file_types
        .iter()
        .map(|t| t.trim_start_matches('.').to_lowercase())
        .collect();
    let dcim = place.join(DCIM);
    let start = if source::stat(&dcim).is_ok_and(|s| s.is_dir) {
        dcim
    } else {
        place.to_owned()
    };
    let mut out = Contents::default();
    let mut folders = vec![(start.clone(), 0)];
    while let Some((folder, depth)) = folders.pop() {
        let entries = match source::list_dir(&folder) {
            Ok(e) => e,
            Err(e) if folder == start => return Err(e),
            Err(_) => continue,
        };
        // By lowercase name without extension: what comes with a photo of that name.
        let mut beside: HashMap<String, Vec<(PathBuf, u64)>> = HashMap::new();
        let mut photos = Vec::new();
        for e in entries {
            if e.name.starts_with('.') || e.stat.is_hidden_or_system() {
                continue;
            }
            if e.stat.is_dir {
                let lower = e.name.to_lowercase();
                if depth < DEEPEST && !DEFAULT_SKIP_DIRS.contains(&lower.as_str()) {
                    folders.push((e.path, depth + 1));
                }
                continue;
            }
            let ext = e.name.rsplit_once('.').map(|(_, x)| x.to_lowercase());
            if ext.is_some_and(|x| types.contains(&x)) {
                photos.push(e);
            } else if filing::is_beside(&e.name) {
                beside
                    .entry(filing::stem_of(&e.path).to_lowercase())
                    .or_default()
                    .push((e.path, e.stat.size));
            }
        }
        for e in photos {
            let with = beside
                .remove(&filing::stem_of(&e.path).to_lowercase())
                .unwrap_or_default();
            out.photos.push(CardPhoto {
                size: e.stat.size + with.iter().map(|w| w.1).sum::<u64>(),
                name: e.name,
                stat: e.stat,
                group: Group {
                    photo: e.path,
                    beside: with.into_iter().map(|w| w.0).collect(),
                },
            });
        }
        out.other += beside.len() as u32;
    }
    out.photos
        .sort_by(|a, b| (b.stat.mtime_ms, &b.name).cmp(&(a.stat.mtime_ms, &a.name)));
    Ok(out)
}

#[cfg(windows)]
mod platform {
    use windows::Win32::Storage::FileSystem::{
        GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW,
    };
    use windows::Win32::System::Diagnostics::Debug::{
        SEM_FAILCRITICALERRORS, SetThreadErrorMode, THREAD_ERROR_MODE,
    };
    use windows::core::PCWSTR;

    use super::{Card, DCIM};
    use crate::source;

    const DRIVE_REMOVABLE: u32 = 2;
    const DRIVE_FIXED: u32 = 3;

    pub fn cards() -> Vec<Card> {
        let mut before = THREAD_ERROR_MODE(0);
        // SAFETY: plain calls. Without this mode Windows shows "There is no disk in the drive"
        // for a reader with no card in it.
        let quiet = unsafe { SetThreadErrorMode(SEM_FAILCRITICALERRORS, Some(&mut before)) };
        // SAFETY: takes nothing and returns a bit for each letter.
        let drives = unsafe { GetLogicalDrives() };
        let found = (0..26u8)
            .filter(|n| drives & (1 << n) != 0)
            .filter_map(|n| card(char::from(b'A' + n)))
            .collect();
        if quiet.is_ok() {
            // SAFETY: puts back what was there.
            let _ = unsafe { SetThreadErrorMode(before, None) };
        }
        found
    }

    fn card(letter: char) -> Option<Card> {
        let path = format!("{letter}:\\");
        let wide: Vec<u16> = path.encode_utf16().chain([0]).collect();
        let root = PCWSTR(wide.as_ptr());
        // SAFETY: the string ends with NUL and outlives the calls; the buffer is passed with its
        // length.
        let kind = unsafe { GetDriveTypeW(root) };
        // Some readers call themselves a fixed disk. The photo folder gives them away.
        let has_photos = || source::stat(&std::path::Path::new(&path).join(DCIM)).is_ok();
        if !(kind == DRIVE_REMOVABLE || (kind == DRIVE_FIXED && has_photos())) {
            return None;
        }
        let mut name = [0u16; 64];
        // SAFETY: as above. It fails when there is no card in the reader.
        unsafe { GetVolumeInformationW(root, Some(&mut name), None, None, None, None) }.ok()?;
        let end = name.iter().position(|&c| c == 0).unwrap_or(name.len());
        let label = String::from_utf16_lossy(&name[..end]);
        Some(Card {
            path: path.into(),
            label: (!label.is_empty()).then_some(label),
        })
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::path::Path;

    use objc2_core_foundation::{CFBoolean, CFDictionary, CFRetained, CFString, CFType, CFURL};
    use objc2_disk_arbitration::{
        DADisk, DASession, kDADiskDescriptionDeviceProtocolKey,
        kDADiskDescriptionMediaRemovableKey, kDADiskDescriptionVolumeNameKey,
        kDADiskDescriptionVolumeNetworkKey,
    };

    use super::{Card, DCIM};
    use crate::source;

    /// Where macOS puts every volume but the one it started from, which is a link here.
    const VOLUMES: &str = "/Volumes";
    /// What a disk image (an app that was downloaded) is connected with.
    const DISK_IMAGE: &str = "Virtual Interface";

    pub fn cards() -> Vec<Card> {
        // SAFETY: a new session, with the default allocator.
        let Some(session) = (unsafe { DASession::new(None) }) else {
            return vec![];
        };
        source::list_dir(Path::new(VOLUMES))
            .unwrap_or_default()
            .into_iter()
            .filter(|e| e.stat.is_dir && !e.stat.is_hidden_or_system())
            .filter_map(|e| card(&session, &e.path))
            .collect()
    }

    fn card(session: &DASession, path: &Path) -> Option<Card> {
        let url = CFURL::from_directory_path(path)?;
        // SAFETY: valid objects, and Disk Arbitration documents the keys as strings and the values
        // as Core Foundation types.
        let about = unsafe {
            CFRetained::cast_unchecked::<CFDictionary<CFString, CFType>>(
                DADisk::from_volume_path(None, session, &url)?.description()?,
            )
        };
        let yes = |key: &CFString| {
            about
                .get(key)
                .and_then(|v| v.downcast_ref::<CFBoolean>().map(CFBoolean::as_bool))
                .unwrap_or(false)
        };
        let text = |key: &CFString| {
            about
                .get(key)
                .and_then(|v| v.downcast_ref::<CFString>().map(ToString::to_string))
        };
        // SAFETY: constants of the framework.
        let (network, removable, protocol, name) = unsafe {
            (
                yes(kDADiskDescriptionVolumeNetworkKey),
                yes(kDADiskDescriptionMediaRemovableKey),
                text(kDADiskDescriptionDeviceProtocolKey),
                text(kDADiskDescriptionVolumeNameKey),
            )
        };
        if network || protocol.as_deref() == Some(DISK_IMAGE) {
            return None;
        }
        // Some readers call themselves a fixed disk. The photo folder gives them away.
        if !removable && source::stat(&path.join(DCIM)).is_err() {
            return None;
        }
        Some(Card {
            path: path.to_owned(),
            label: name.filter(|n| !n.is_empty()),
        })
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    use super::Card;

    pub fn cards() -> Vec<Card> {
        vec![]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_card_is_listed_by_photo() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().join("DCIM/100_FUJI");
        std::fs::create_dir_all(&d).unwrap();
        for (i, n) in [
            "DSCF1.JPG",
            "DSCF1.RAF",
            "DSCF2.JPG",
            "DSCF3.RAF",
            "DSCF4.MOV",
            "._DSCF1.JPG",
        ]
        .iter()
        .enumerate()
        {
            let f = std::fs::File::create(d.join(n)).unwrap();
            f.set_len(10).unwrap();
            let t = std::time::SystemTime::UNIX_EPOCH
                + std::time::Duration::from_secs(1_700_000_000 + i as u64);
            f.set_modified(t).unwrap();
        }
        std::fs::write(dir.path().join("elsewhere.jpg"), "x").unwrap();
        let c = contents(dir.path(), &["jpg".into()]).unwrap();
        let names: Vec<&str> = c.photos.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(names, ["DSCF2.JPG", "DSCF1.JPG"], "newest first");
        assert_eq!(c.photos[1].group.beside, [d.join("DSCF1.RAF")]);
        assert_eq!(c.photos[1].size, 20);
        assert_eq!(c.other, 2);
        assert!(contents(&dir.path().join("gone"), &[]).is_err());
    }
}
