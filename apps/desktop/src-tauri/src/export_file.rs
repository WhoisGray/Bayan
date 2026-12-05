use std::{io::{self, Write}, path::Path};

/// Create a private, unpredictable temporary file beside the destination, then
/// atomically replace the destination. Never follow a pre-existing temp symlink.
pub(crate) fn save(target: &Path, bytes: &[u8]) -> io::Result<()> {
    save_with(target, |temporary| temporary.write_all(bytes))
}

fn save_with(target: &Path, write: impl FnOnce(&mut tempfile::NamedTempFile) -> io::Result<()>) -> io::Result<()> {
    let directory = target.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let mut temporary = tempfile::NamedTempFile::new_in(directory)?;
    write(&mut temporary)?;
    temporary.persist(target).map_err(|error| error.error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_and_replaces_destination() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("export.txt");
        save(&target, b"first").unwrap();
        save(&target, b"second").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"second");
    }

    #[test]
    fn destination_is_unchanged_until_complete_write() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("export.txt");
        std::fs::write(&target, b"old").unwrap();
        save_with(&target, |file| {
            file.write_all(b"partial")?;
            assert_eq!(std::fs::read(&target)?, b"old");
            file.write_all(b" complete")
        }).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"partial complete");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn partial_write_failure_preserves_destination_and_cleans_up() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("export.txt");
        std::fs::write(&target, b"old").unwrap();
        let error = save_with(&target, |file| {
            file.write_all(b"partial")?;
            Err(io::Error::new(io::ErrorKind::WriteZero, "injected write failure"))
        }).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::WriteZero);
        assert_eq!(std::fs::read(&target).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn persist_failure_cleans_up_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("existing-directory");
        std::fs::create_dir(&target).unwrap();
        assert!(save(&target, b"new").is_err());
        assert!(target.is_dir());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn replaces_destination_symlink_without_writing_victim() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("export.txt");
        let victim = dir.path().join("victim.txt");
        std::fs::write(&victim, b"private").unwrap();
        symlink(&victim, &target).unwrap();
        save(&target, b"export").unwrap();
        assert_eq!(std::fs::read(&victim).unwrap(), b"private");
        assert_eq!(std::fs::read(&target).unwrap(), b"export");
        assert!(!std::fs::symlink_metadata(&target).unwrap().file_type().is_symlink());
    }

    #[cfg(unix)]
    #[test]
    fn does_not_follow_predictable_temporary_symlink() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("export.txt");
        let victim = dir.path().join("victim.txt");
        std::fs::write(&victim, b"private").unwrap();
        symlink(&victim, dir.path().join("export.txt.sttban-tmp")).unwrap();
        save(&target, b"export").unwrap();
        assert_eq!(std::fs::read(&victim).unwrap(), b"private");
        assert_eq!(std::fs::read(&target).unwrap(), b"export");
    }
}
