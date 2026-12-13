//! Unix metadata checks only: NOT a safe SQLite opener or authorization boundary.
//!
//! These checks are snapshots and cannot prevent replacement between inspection and
//! SQLite's pathname-based open, including sidecar creation. They do not inspect
//! parent directories, ACLs, mount behavior, or hostile processes under the same UID.
//! An absent database is accepted; `safe_open` separately checks whose file it is.
//! A rollback journal is accepted under the same rules as the database, because
//! refusing it would lock the user out of their history after a crash.

use std::os::unix::fs::MetadataExt;
use std::{fs, io, path::Path};

/// Inspect an already-created directory and its fixed SQLite names without modifying
/// them. `expected_uid` must come from a trusted native source, not a webview.
/// Success is only a necessary precondition, not permission to open the database.
pub fn inspect_private_directory(dir: &Path, expected_uid: u32) -> io::Result<()> {
    // A trailing slash or `/.` makes lstat follow the final symlink on Unix.
    // Normalize those syntactic components before inspecting the final entry.
    // Parent components remain unresolved; parent-directory trust is out of scope.
    let normalized: std::path::PathBuf = dir.components().collect();
    let dir = normalized.as_path();
    let metadata = fs::symlink_metadata(dir)?;
    if !metadata.file_type().is_dir()
        || metadata.uid() != expected_uid
        || metadata.mode() & 0o077 != 0
    {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "directory is not private",
        ));
    }
    let private_file = |name: &str| match fs::symlink_metadata(dir.join(name)) {
        Ok(metadata)
            if metadata.file_type().is_file()
                && metadata.uid() == expected_uid
                && metadata.mode() & 0o077 == 0
                && metadata.nlink() == 1 =>
        {
            Ok(true)
        }
        Ok(_) => Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "database metadata is unsafe",
        )),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    };
    let database = private_file("history.sqlite3")?;
    let journal = private_file("history.sqlite3-journal")?;
    // The database never uses WAL, and a journal without its database is not ours.
    let foreign = (journal && !database)
        || ["history.sqlite3-wal", "history.sqlite3-shm"]
            .iter()
            .any(|name| fs::symlink_metadata(dir.join(name)).is_ok());
    if foreign {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "database sidecar requires review",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, DirBuilderExt, PermissionsExt};
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(0);
    struct TestDir(std::path::PathBuf);
    impl TestDir {
        fn new() -> Self {
            loop {
                let path = std::env::temp_dir().join(format!(
                    "sttban-preflight-{}-{}",
                    std::process::id(),
                    NEXT.fetch_add(1, Ordering::Relaxed)
                ));
                match std::fs::DirBuilder::new().mode(0o700).create(&path) {
                    Ok(()) => {
                        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
                        return Self(path);
                    }
                    Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                    Err(e) => panic!("test directory: {e}"),
                }
            }
        }
        fn uid(&self) -> u32 {
            fs::metadata(&self.0).unwrap().uid()
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn rejects_symlink_directory_with_trailing_slash_or_dot() {
        let d = TestDir::new();
        let link = d.0.join("dirlink");
        symlink(&d.0, &link).unwrap();
        for suffix in ["/", "/."] {
            let mut path = link.as_os_str().to_os_string();
            path.push(suffix);
            assert_eq!(
                inspect_private_directory(Path::new(&path), d.uid())
                    .unwrap_err()
                    .kind(),
                io::ErrorKind::PermissionDenied
            );
        }
    }

    #[test]
    fn preflight_is_a_snapshot_not_a_safe_open() {
        let d = TestDir::new();
        let db = d.0.join("history.sqlite3");
        let target = d.0.join("target");
        fs::write(&target, b"original").unwrap();
        assert!(inspect_private_directory(&d.0, d.uid()).is_ok());
        // Deterministic replacement after the check, not a timing-dependent race.
        symlink(&target, &db).unwrap();
        fs::write(&db, b"changed").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"changed");
        assert_eq!(
            inspect_private_directory(&d.0, d.uid()).unwrap_err().kind(),
            io::ErrorKind::PermissionDenied
        );
    }

    #[test]
    fn rejects_each_sidecar_without_a_database_and_does_not_touch_it() {
        let d = TestDir::new();
        for suffix in ["-journal", "-wal", "-shm"] {
            let sidecar = d.0.join(format!("history.sqlite3{suffix}"));
            fs::write(&sidecar, b"untouched").unwrap();
            fs::set_permissions(&sidecar, fs::Permissions::from_mode(0o600)).unwrap();
            assert_eq!(
                inspect_private_directory(&d.0, d.uid()).unwrap_err().kind(),
                io::ErrorKind::AlreadyExists
            );
            assert_eq!(fs::read(&sidecar).unwrap(), b"untouched");
            fs::remove_file(sidecar).unwrap();
        }
    }

    #[test]
    fn checks_permissions_links_owner_and_sidecars_without_changes() {
        let d = TestDir::new();
        let uid = d.uid();
        assert!(inspect_private_directory(&d.0, uid).is_ok());
        assert!(inspect_private_directory(&d.0, uid.wrapping_add(1)).is_err());
        fs::set_permissions(&d.0, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(inspect_private_directory(&d.0, uid).is_err());
        fs::set_permissions(&d.0, fs::Permissions::from_mode(0o700)).unwrap();
        let db = d.0.join("history.sqlite3");
        fs::write(&db, b"fixture").unwrap();
        fs::set_permissions(&db, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(inspect_private_directory(&d.0, uid).is_ok());
        fs::set_permissions(&db, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(inspect_private_directory(&d.0, uid).is_err());
        fs::set_permissions(&db, fs::Permissions::from_mode(0o600)).unwrap();
        let hardlink = d.0.join("hardlink");
        fs::hard_link(&db, &hardlink).unwrap();
        assert!(inspect_private_directory(&d.0, uid).is_err());
        fs::remove_file(hardlink).unwrap();
        for suffix in ["-journal", "-wal", "-shm"] {
            let sidecar = d.0.join(format!("history.sqlite3{suffix}"));
            symlink("missing", &sidecar).unwrap();
            assert!(inspect_private_directory(&d.0, uid).is_err());
            fs::remove_file(sidecar).unwrap();
        }
        let journal = d.0.join("history.sqlite3-journal");
        fs::write(&journal, b"hot").unwrap();
        fs::set_permissions(&journal, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(inspect_private_directory(&d.0, uid).is_err());
        fs::set_permissions(&journal, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(inspect_private_directory(&d.0, uid).is_ok());
        fs::remove_file(journal).unwrap();
        assert_eq!(fs::read(&db).unwrap(), b"fixture");
        fs::remove_file(&db).unwrap();
        symlink("missing", &db).unwrap();
        assert!(inspect_private_directory(&d.0, uid).is_err());
        let dirlink = d.0.join("dirlink");
        symlink(&d.0, &dirlink).unwrap();
        assert!(inspect_private_directory(&dirlink, uid).is_err());
    }
}
