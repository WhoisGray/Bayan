//! Opens the history database without following links, adopting foreign files or
//! replacing anything. Processes running as the same user are outside this protection.

use crate::{HistoryStore, OpenError, APPLICATION_ID};
use rusqlite::{Connection, OpenFlags};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

const DATABASE: &str = "history.sqlite3";
const UNPUBLISHED: &str = "history.sqlite3.new-";

impl HistoryStore {
    /// Opens `history.sqlite3` in `dir`. Without `create`, a missing database is `None` and
    /// nothing is written; with it, the directory and database are created privately.
    ///
    /// The caller must not open the same database twice at once within one process: the
    /// identity check closes a file handle, which would drop SQLite's locks on it.
    pub fn open_private(dir: &Path, create: bool) -> Result<Option<Self>, OpenError> {
        let Some(dir) = private_directory(dir, create)? else { return Ok(None) };
        let database = dir.join(DATABASE);
        finish_publishing(&dir, &database)?;
        inspect(&dir)?;
        if !exists(&database)? {
            if !create {
                return Ok(None);
            }
            publish_new(&dir, &database)?;
            inspect(&dir)?;
        }
        check_identity(&database)?;
        Self::from_connection(connect(&database)?).map(Some)
    }
}

fn exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

/// Resolves links in the parent only, since SQLite refuses a path that contains any link.
/// The directory itself is checked by `inspect`.
fn private_directory(dir: &Path, create: bool) -> io::Result<Option<PathBuf>> {
    let (Some(parent), Some(name)) = (dir.parent(), dir.file_name()) else { return Err(io::ErrorKind::InvalidInput.into()) };
    if !exists(dir)? {
        if !create {
            return Ok(None);
        }
        fs::create_dir_all(parent)?;
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        match builder.create(dir) {
            Err(error) if error.kind() != io::ErrorKind::AlreadyExists => return Err(error),
            _ => {}
        }
    }
    Ok(Some(parent.canonicalize()?.join(name)))
}

#[cfg(unix)]
fn inspect(dir: &Path) -> io::Result<()> {
    // SAFETY: geteuid has no preconditions and cannot fail.
    crate::private_preflight::inspect_private_directory(dir, unsafe { libc::geteuid() })
}
/// Other systems rely on the permissions of the per-user data folder; only links, odd
/// file types and unexpected sidecars are refused here.
#[cfg(not(unix))]
fn inspect(dir: &Path) -> io::Result<()> {
    let refuse = || Err(io::Error::new(io::ErrorKind::PermissionDenied, "unexpected file in the history folder"));
    if !fs::symlink_metadata(dir)?.file_type().is_dir() {
        return refuse();
    }
    let database = dir.join(DATABASE);
    let journal = dir.join(format!("{DATABASE}-journal"));
    for path in [&database, &journal] {
        if exists(path)? && !fs::symlink_metadata(path)?.file_type().is_file() {
            return refuse();
        }
    }
    let orphan = exists(&journal)? && !exists(&database)?;
    if orphan || exists(&dir.join(format!("{DATABASE}-wal")))? || exists(&dir.join(format!("{DATABASE}-shm")))? {
        return refuse();
    }
    Ok(())
}

/// Checks the header before SQLite opens the file, because opening may already replay a
/// journal. An empty file is foreign too: ours never appear under the final name empty.
fn check_identity(database: &Path) -> Result<(), OpenError> {
    let mut header = [0; 100];
    match File::open(database)?.read_exact(&mut header) {
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => return Err(OpenError::UnexpectedDatabase),
        result => result?,
    }
    // Offsets from the SQLite file format: 18 and 19 are 1 for a rollback journal, 68 is application_id.
    let ours = header.starts_with(b"SQLite format 3\0")
        && header[18..20] == [1, 1]
        && header[68..72] == (APPLICATION_ID as u32).to_be_bytes();
    if ours { Ok(()) } else { Err(OpenError::UnexpectedDatabase) }
}

fn connect(database: &Path) -> rusqlite::Result<Connection> {
    Connection::open_with_flags(
        database,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
}

/// Builds the database under a temporary name, then links it into place. A link, unlike a
/// rename, fails if another process published one first.
fn publish_new(dir: &Path, database: &Path) -> Result<(), OpenError> {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_nanos());
    let temporary = dir.join(format!("{UNPUBLISHED}{}-{nanos}", std::process::id()));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    drop(options.open(&temporary)?);
    let built = connect(&temporary).map_err(OpenError::from).and_then(HistoryStore::from_connection).map(drop);
    let published = built.and_then(|()| match fs::hard_link(&temporary, database) {
        Err(error) if error.kind() != io::ErrorKind::AlreadyExists => Err(error.into()),
        _ => Ok(()),
    });
    let _ = fs::remove_file(&temporary);
    published
}

/// After a crash between the two steps above the database still has its temporary name as a
/// second link, which would look unsafe. Removes that name only if it is the same file.
fn finish_publishing(dir: &Path, database: &Path) -> io::Result<()> {
    #[cfg(unix)]
    if let Ok(published) = fs::symlink_metadata(database) {
        use std::os::unix::fs::MetadataExt;
        if published.file_type().is_file() && published.nlink() == 2 {
            for entry in fs::read_dir(dir)? {
                let entry = entry?;
                let other = entry.metadata()?;
                if entry.file_name().as_encoded_bytes().starts_with(UNPUBLISHED.as_bytes()) && (other.dev(), other.ino()) == (published.dev(), published.ino()) {
                    fs::remove_file(entry.path())?;
                }
            }
        }
    }
    let _ = (dir, database);
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::Transcript;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(0);
    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("sttban-open-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn history(&self) -> PathBuf { self.0.join("data/history") }
        fn database(&self) -> PathBuf { self.history().join(DATABASE) }
    }
    impl Drop for TestDir {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }
    fn mode(path: &Path) -> u32 { fs::metadata(path).unwrap().permissions().mode() & 0o777 }
    fn set_mode(path: &Path, mode: u32) { fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap() }
    fn item(id: &str) -> Transcript { Transcript { id: id.into(), raw_text: "synthetic".into(), ..Default::default() } }
    fn names(dir: &Path) -> Vec<String> { fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect() }

    #[test]
    fn creates_private_files_only_on_request_and_reopens_them() {
        let d = TestDir::new();
        assert!(HistoryStore::open_private(&d.history(), false).unwrap().is_none());
        assert!(!d.0.join("data").exists());
        HistoryStore::open_private(&d.history(), true).unwrap().unwrap().insert(&item("a")).unwrap();
        assert_eq!((mode(&d.history()), mode(&d.database())), (0o700, 0o600));
        assert_eq!(names(&d.history()), [DATABASE]);
        for create in [false, true] {
            assert!(HistoryStore::open_private(&d.history(), create).unwrap().unwrap().get("a").unwrap().is_some());
        }
    }

    #[test]
    fn refuses_foreign_files_and_leaves_them_unchanged() {
        let d = TestDir::new();
        HistoryStore::open_private(&d.history(), true).unwrap();
        let other = d.0.join("other.sqlite");
        Connection::open(&other).unwrap().execute_batch("CREATE TABLE notes (value TEXT)").unwrap();
        let wal = d.0.join("wal.sqlite");
        fs::copy(d.database(), &wal).unwrap();
        Connection::open(&wal).unwrap().pragma_update(None, "journal_mode", "WAL").unwrap();
        for content in [Vec::new(), b"plain text".to_vec(), vec![0; 4096], fs::read(&other).unwrap(), fs::read(&wal).unwrap()] {
            fs::write(d.database(), &content).unwrap();
            assert!(matches!(HistoryStore::open_private(&d.history(), true), Err(OpenError::UnexpectedDatabase)));
            assert_eq!(fs::read(d.database()).unwrap(), content);
            assert_eq!(names(&d.history()), [DATABASE]);
        }
    }

    #[test]
    fn refuses_links_and_loose_permissions() {
        let d = TestDir::new();
        HistoryStore::open_private(&d.history(), true).unwrap();
        let refused = || matches!(HistoryStore::open_private(&d.history(), true), Err(OpenError::Io(_)));
        set_mode(&d.database(), 0o644);
        assert!(refused());
        set_mode(&d.database(), 0o600);
        set_mode(&d.history(), 0o755);
        assert!(refused());
        set_mode(&d.history(), 0o700);
        let elsewhere = d.0.join("elsewhere");
        fs::rename(d.database(), &elsewhere).unwrap();
        symlink(&elsewhere, d.database()).unwrap();
        assert!(refused());
        fs::remove_file(d.database()).unwrap();
        // Any second name is refused unless it is our own unpublished file.
        fs::hard_link(&elsewhere, d.database()).unwrap();
        assert!(refused());
        fs::remove_file(&elsewhere).unwrap();
        assert!(!refused());
        let moved = d.0.join("moved");
        fs::rename(d.history(), &moved).unwrap();
        symlink(&moved, d.history()).unwrap();
        assert!(refused());
    }

    #[test]
    fn finishes_an_interrupted_creation() {
        let d = TestDir::new();
        HistoryStore::open_private(&d.history(), true).unwrap().unwrap().insert(&item("a")).unwrap();
        let leftover = d.history().join(format!("{UNPUBLISHED}1-1"));
        fs::hard_link(d.database(), &leftover).unwrap();
        assert!(HistoryStore::open_private(&d.history(), false).unwrap().unwrap().get("a").unwrap().is_some());
        assert!(!leftover.exists());
    }

    #[test]
    fn recovers_a_transaction_interrupted_by_a_crash() {
        let d = TestDir::new();
        HistoryStore::open_private(&d.history(), true).unwrap().unwrap().insert(&item("a")).unwrap();
        // Copying the files in the middle of a spilled transaction gives what a crash leaves behind.
        let journal = d.history().join(format!("{DATABASE}-journal"));
        let (database_copy, journal_copy) = (d.0.join("db"), d.0.join("journal"));
        {
            let connection = connect(&d.database().canonicalize().unwrap()).unwrap();
            connection.execute_batch("PRAGMA cache_size = 1; PRAGMA cache_spill = 1; BEGIN IMMEDIATE; UPDATE transcripts SET raw_text = 'half written';").unwrap();
            for id in 0..200 {
                connection.execute("INSERT INTO transcripts (id, raw_text) VALUES (?1, ?2)", (format!("x{id}"), "y".repeat(4096))).unwrap();
            }
            fs::copy(d.database(), &database_copy).unwrap();
            fs::copy(&journal, &journal_copy).unwrap();
        }
        fs::copy(&database_copy, d.database()).unwrap();
        fs::copy(&journal_copy, &journal).unwrap();
        for path in [d.database(), journal.clone()] { set_mode(&path, 0o600); }
        let store = HistoryStore::open_private(&d.history(), false).unwrap().unwrap();
        assert_eq!(store.get("a").unwrap().unwrap().raw_text, "synthetic");
        assert_eq!(store.list("", 0, 10).unwrap().len(), 1);
        assert!(!journal.exists());
    }

    #[test]
    fn deleted_text_is_overwritten_in_the_database_file() {
        let d = TestDir::new();
        let store = HistoryStore::open_private(&d.history(), true).unwrap().unwrap();
        store.insert(&Transcript { raw_text: "distinctive-secret ".repeat(1000), ..item("a") }).unwrap();
        let contains = || fs::read(d.database()).unwrap().windows(18).any(|bytes| bytes == b"distinctive-secret");
        assert!(contains());
        store.delete("a").unwrap();
        drop(store);
        assert!(!contains());
    }
}
