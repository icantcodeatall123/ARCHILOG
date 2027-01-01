//! Where the user's API key is kept (D-171): Windows Credential Manager or the macOS Keychain,
//! which encrypt it for their account on this computer. It is never in the library, its backups,
//! the settings or the logs.

#[cfg(windows)]
mod store {
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    use windows::Win32::Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree,
        CredReadW, CredWriteW,
    };
    use windows::core::{HSTRING, PCWSTR, PWSTR};

    pub fn read(name: &str) -> std::io::Result<Option<String>> {
        let target = HSTRING::from(name);
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: `target` outlives the call; on success Windows sets `found` to a credential we
        // own until CredFree, and its blob is `CredentialBlobSize` bytes long.
        unsafe {
            if let Err(e) = CredReadW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None, &mut found)
            {
                return if e.code() == ERROR_NOT_FOUND.to_hresult() {
                    Ok(None)
                } else {
                    Err(e.into())
                };
            }
            let c = &*found;
            let blob = if c.CredentialBlobSize == 0 {
                Vec::new()
            } else {
                std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec()
            };
            CredFree(found.cast());
            Ok(String::from_utf8(blob).ok().filter(|s| !s.is_empty()))
        }
    }

    pub fn save(name: &str, secret: &str) -> std::io::Result<()> {
        let target = HSTRING::from(name);
        let user = HSTRING::from("API key");
        let mut blob = secret.as_bytes().to_vec();
        let c = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_ptr().cast_mut()),
            UserName: PWSTR(user.as_ptr().cast_mut()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: every pointer in `c` points into a value that outlives the call, and Windows
        // only reads them.
        unsafe { CredWriteW(&c, 0) }.map_err(Into::into)
    }

    pub fn delete(name: &str) -> std::io::Result<()> {
        let target = HSTRING::from(name);
        // SAFETY: `target` outlives the call.
        match unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) } {
            Err(e) if e.code() != ERROR_NOT_FOUND.to_hresult() => Err(e.into()),
            _ => Ok(()),
        }
    }
}

#[cfg(target_os = "macos")]
mod store {
    use security_framework::base::Error;
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    /// `errSecItemNotFound` of SecBase.h.
    const NOT_FOUND: i32 = -25300;

    pub fn read(name: &str) -> std::io::Result<Option<String>> {
        match get_generic_password(name, plinth_core::APP_NAME) {
            Ok(secret) => Ok(String::from_utf8(secret).ok().filter(|s| !s.is_empty())),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(failed(e)),
        }
    }

    pub fn save(name: &str, secret: &str) -> std::io::Result<()> {
        set_generic_password(name, plinth_core::APP_NAME, secret.as_bytes()).map_err(failed)
    }

    pub fn delete(name: &str) -> std::io::Result<()> {
        match delete_generic_password(name, plinth_core::APP_NAME) {
            Err(e) if e.code() != NOT_FOUND => Err(failed(e)),
            _ => Ok(()),
        }
    }

    fn failed(e: Error) -> std::io::Error {
        std::io::Error::other(e.to_string())
    }
}

/// Development on other systems: a file only this user can read, in Plinth's data folder.
#[cfg(not(any(windows, target_os = "macos")))]
mod store {
    use std::path::PathBuf;

    fn file(name: &str) -> std::io::Result<PathBuf> {
        let dir = std::env::var_os("PLINTH_DATA_DIR").ok_or(std::io::ErrorKind::Unsupported)?;
        Ok(PathBuf::from(dir).join(format!("{name}.key")))
    }

    pub fn read(name: &str) -> std::io::Result<Option<String>> {
        match file(name).and_then(std::fs::read_to_string) {
            Ok(s) => Ok(Some(s)),
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::NotFound | std::io::ErrorKind::Unsupported
                ) =>
            {
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }

    pub fn save(name: &str, secret: &str) -> std::io::Result<()> {
        crate::paths::write_private(&file(name)?, secret.as_bytes())
    }

    pub fn delete(name: &str) -> std::io::Result<()> {
        crate::paths::remove_own(&file(name)?)
    }
}

/// The name Credential Manager and Keychain Access show.
const CLAUDE: &str = "Plinth Claude API key";

pub fn claude_key() -> Option<String> {
    store::read(CLAUDE)
        .inspect_err(|e| tracing::warn!("could not read the Claude key: {e}"))
        .ok()
        .flatten()
}

pub fn save_claude_key(key: &str) -> std::io::Result<()> {
    store::save(CLAUDE, key)
}

pub fn delete_claude_key() -> std::io::Result<()> {
    store::delete(CLAUDE)
}

/// A key saved under the app's first name (D-182).
pub fn adopt_old_key() {
    adopt(
        &CLAUDE.replace(plinth_core::APP_NAME, plinth_core::OLD_NAME),
        CLAUDE,
    );
}

/// The old entry goes only once the new one is saved, and never replaces a newer key.
fn adopt(old: &str, new: &str) {
    if let (Ok(None), Ok(Some(key))) = (store::read(new), store::read(old))
        && store::save(new, &key).is_ok()
    {
        let _ = store::delete(old);
    }
}

/// This computer's link to the member's account, and what it was last told about it (D-181).
const PREMIUM: &str = "Plinth premium";

pub fn premium() -> Option<String> {
    store::read(PREMIUM)
        .inspect_err(|e| tracing::warn!("could not read the premium link: {e}"))
        .ok()
        .flatten()
}

pub fn save_premium(link: &str) -> std::io::Result<()> {
    store::save(PREMIUM, link)
}

pub fn delete_premium() -> std::io::Result<()> {
    store::delete(PREMIUM)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// Names of its own: the real ones may hold the key of whoever runs this.
    #[test]
    fn a_key_moves_to_its_new_name_and_never_replaces_one() {
        let (old, new) = ("Plinth test, old", "Plinth test, new");
        store::save(old, "first").unwrap();
        adopt(old, new);
        assert_eq!(store::read(new).unwrap().as_deref(), Some("first"));
        assert_eq!(store::read(old).unwrap(), None);

        store::save(old, "second").unwrap();
        adopt(old, new);
        assert_eq!(store::read(new).unwrap().as_deref(), Some("first"));
        store::delete(old).unwrap();
        store::delete(new).unwrap();
    }
}
