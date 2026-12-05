//! Local history storage foundation. This crate is not wired to the desktop app.
//!
//! The caller owns database location, access control, retention and off-UI-thread
//! execution. No audio or original source file paths are stored here. SQLite and
//! its journal may be unencrypted and created with environment-dependent file
//! permissions; integration must address confidentiality and access control. Deletion
//! is logical only: SQLite pages, journals, backups and storage media may retain data.

/// Pure consent decisions; not an enforcement or safe-opening mechanism.
pub mod consent;

/// Conservative metadata preflight; this is not a safe database opening API.
#[cfg(unix)]
pub mod private_preflight;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use std::path::Path;

const SCHEMA_VERSION: i64 = 2;
pub const MAX_PAGE_SIZE: usize = 100;
const APPLICATION_ID: i64 = 0x53545442; // STTB
const CREATE_TRANSCRIPTS: &str = "CREATE TABLE transcripts (
                    id TEXT PRIMARY KEY NOT NULL,
                    raw_text TEXT NOT NULL,
                    normalized_text TEXT,
                    edited_text TEXT
                )";

#[derive(Debug)]
pub enum OpenError {
    Sqlite(rusqlite::Error),
    UnsupportedSchema { found: i64, supported: i64 },
    UnexpectedDatabase,
}

impl std::fmt::Display for OpenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Sqlite(error) => write!(f, "history database error: {error}"),
            Self::UnexpectedDatabase => write!(f, "unexpected history database identity or schema"),
            Self::UnsupportedSchema { found, supported } => write!(
                f,
                "history schema version {found} is newer than supported version {supported}"
            ),
        }
    }
}

impl std::error::Error for OpenError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Sqlite(error) => Some(error),
            Self::UnsupportedSchema { .. } | Self::UnexpectedDatabase => None,
        }
    }
}

impl From<rusqlite::Error> for OpenError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sqlite(error)
    }
}

/// Timestamps are caller-supplied Unix milliseconds; None denotes unknown legacy data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Transcript {
    pub id: String,
    pub raw_text: String,
    pub normalized_text: Option<String>,
    pub edited_text: Option<String>,
    pub created_at_ms: Option<i64>,
    pub updated_at_ms: Option<i64>,
}

/// Listing deliberately excludes transcript contents. Cursor is the last ID returned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryEntry {
    pub id: String,
    pub created_at_ms: Option<i64>,
    pub updated_at_ms: Option<i64>,
}

pub struct HistoryStore {
    connection: Connection,
}

impl HistoryStore {
    /// Opens a caller-selected database and atomically initializes its schema.
    /// A newer schema is rejected without modification.
    pub fn open(path: impl AsRef<Path>) -> Result<Self, OpenError> {
        Self::from_connection(Connection::open(path)?)
    }

    fn from_connection(mut connection: Connection) -> Result<Self, OpenError> {
        // Acquiring the write lock before reading user_version avoids two openers
        // racing to migrate a newly created database.
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version: i64 =
            transaction.pragma_query_value(None, "user_version", |row| row.get(0))?;
        let application_id: i64 =
            transaction.pragma_query_value(None, "application_id", |row| row.get(0))?;
        if version == 0 && application_id == 0 {
            let objects: i64 = transaction.query_row(
                "SELECT count(*) FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'",
                [],
                |row| row.get(0),
            )?;
            if objects != 0 {
                return Err(OpenError::UnexpectedDatabase);
            }
            transaction.execute_batch(CREATE_TRANSCRIPTS)?;
            transaction.pragma_update(None, "application_id", APPLICATION_ID)?;
            transaction.execute_batch("ALTER TABLE transcripts ADD COLUMN created_at_ms INTEGER; ALTER TABLE transcripts ADD COLUMN updated_at_ms INTEGER;")?;
            transaction.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        } else {
            if application_id != APPLICATION_ID || version <= 0 {
                return Err(OpenError::UnexpectedDatabase);
            }
            if version > SCHEMA_VERSION {
                return Err(OpenError::UnsupportedSchema {
                    found: version,
                    supported: SCHEMA_VERSION,
                });
            }
            let mut statement = transaction.prepare("SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")?;
            let objects = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            let expected_sql = if version == 1 {
                CREATE_TRANSCRIPTS.to_string()
            } else {
                CREATE_TRANSCRIPTS.replace(
                    "\n                )",
                    "\n                , created_at_ms INTEGER, updated_at_ms INTEGER)",
                )
            };
            if objects
                != vec![(
                    "table".to_string(),
                    "transcripts".to_string(),
                    Some(expected_sql),
                )]
            {
                return Err(OpenError::UnexpectedDatabase);
            }
            if version == 1 {
                transaction.execute_batch("ALTER TABLE transcripts ADD COLUMN created_at_ms INTEGER; ALTER TABLE transcripts ADD COLUMN updated_at_ms INTEGER;")?;
                transaction.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            }
        }
        transaction.commit()?;
        Ok(Self { connection })
    }

    /// Inserts a new transcript. Existing IDs are never silently overwritten.
    pub fn insert(&self, transcript: &Transcript) -> rusqlite::Result<()> {
        self.connection.execute(
            "INSERT INTO transcripts (id, raw_text, normalized_text, edited_text, created_at_ms, updated_at_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![transcript.id, transcript.raw_text, transcript.normalized_text, transcript.edited_text, transcript.created_at_ms, transcript.updated_at_ms],
        )?;
        Ok(())
    }

    pub fn get(&self, id: &str) -> rusqlite::Result<Option<Transcript>> {
        self.connection
            .query_row(
                "SELECT id, raw_text, normalized_text, edited_text, created_at_ms, updated_at_ms FROM transcripts WHERE id = ?1",
                [id],
                |row| {
                    Ok(Transcript {
                        id: row.get(0)?,
                        raw_text: row.get(1)?,
                        normalized_text: row.get(2)?,
                        edited_text: row.get(3)?,
                        created_at_ms: row.get(4)?,
                        updated_at_ms: row.get(5)?,
                    })
                },
            )
            .optional()
    }

    /// Update projections without changing the immutable raw transcript or creation time.
    pub fn update_versions(
        &self,
        id: &str,
        normalized: Option<&str>,
        edited: Option<&str>,
        updated_at_ms: Option<i64>,
    ) -> rusqlite::Result<bool> {
        Ok(self.connection.execute("UPDATE transcripts SET normalized_text = ?2, edited_text = ?3, updated_at_ms = ?4 WHERE id = ?1", params![id, normalized, edited, updated_at_ms])? != 0)
    }

    /// Stable keyset pagination by ID, not a snapshot under concurrent changes.
    /// Zero or over-limit requests are rejected rather than allowing unbounded reads.
    pub fn list(
        &self,
        after_id: Option<&str>,
        limit: usize,
    ) -> rusqlite::Result<Vec<HistoryEntry>> {
        if limit == 0 || limit > MAX_PAGE_SIZE {
            return Err(rusqlite::Error::InvalidParameterName("limit".into()));
        }
        let mut statement = self.connection.prepare("SELECT id, created_at_ms, updated_at_ms FROM transcripts WHERE (?1 IS NULL OR id > ?1 COLLATE BINARY) ORDER BY id COLLATE BINARY LIMIT ?2")?;
        let rows = statement.query_map(params![after_id, limit as i64], |row| {
            Ok(HistoryEntry {
                id: row.get(0)?,
                created_at_ms: row.get(1)?,
                updated_at_ms: row.get(2)?,
            })
        })?;
        rows.collect()
    }

    /// Explicitly deletes records created strictly before `cutoff_ms` (Unix ms).
    /// Unknown or non-integer creation times are retained, including migrated legacy
    /// records and malformed values; updates do not extend a record's lifetime.
    /// Nothing runs automatically.
    /// This is logical deletion, not secure erasure from SQLite or backups.
    pub fn delete_created_before(&self, cutoff_ms: i64) -> rusqlite::Result<usize> {
        self.connection.execute(
            "DELETE FROM transcripts WHERE typeof(created_at_ms) = 'integer' AND created_at_ms < ?1",
            [cutoff_ms],
        )
    }

    /// Returns whether an existing record was deleted.
    pub fn delete(&self, id: &str) -> rusqlite::Result<bool> {
        Ok(self
            .connection
            .execute("DELETE FROM transcripts WHERE id = ?1", [id])?
            != 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct ConcurrentFixture(std::path::PathBuf);

    impl ConcurrentFixture {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!(
                "sttban-history-concurrency-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            std::fs::create_dir(&dir).unwrap();
            Self(dir)
        }

        fn path(&self) -> std::path::PathBuf {
            self.0.join("fixture.sqlite")
        }
    }

    impl Drop for ConcurrentFixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn concurrent_open_initializes_and_migrates_once() {
        use std::sync::{Arc, Barrier};
        for legacy in [false, true] {
            let fixture = ConcurrentFixture::new();
            let path = fixture.path();
            if legacy {
                let connection = Connection::open(&path).unwrap();
                connection.execute_batch(CREATE_TRANSCRIPTS).unwrap();
                connection.execute_batch("INSERT INTO transcripts VALUES ('legacy', 'synthetic raw', NULL, 'edit'); PRAGMA application_id=1398035522; PRAGMA user_version=1;").unwrap();
            }
            let barrier = Arc::new(Barrier::new(8));
            let handles: Vec<_> = (0..8)
                .map(|_| {
                    let path = path.clone();
                    let barrier = Arc::clone(&barrier);
                    std::thread::spawn(move || {
                        barrier.wait();
                        let store = HistoryStore::open(path).unwrap();
                        if legacy {
                            let item = store.get("legacy").unwrap().unwrap();
                            assert_eq!(item.raw_text, "synthetic raw");
                            assert_eq!((item.created_at_ms, item.updated_at_ms), (None, None));
                        }
                    })
                })
                .collect();
            for handle in handles {
                handle.join().unwrap();
            }
            let check = Connection::open(&path).unwrap();
            assert_eq!(
                check
                    .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                    .unwrap(),
                SCHEMA_VERSION
            );
            assert_eq!(
                check
                    .pragma_query_value(None, "integrity_check", |row| row.get::<_, String>(0))
                    .unwrap(),
                "ok"
            );
        }
    }

    #[test]
    fn locked_migration_returns_busy_without_changes_and_can_retry() {
        let fixture = ConcurrentFixture::new();
        let path = fixture.path();
        let lock = Connection::open(&path).unwrap();
        lock.execute_batch(CREATE_TRANSCRIPTS).unwrap();
        lock.execute_batch("INSERT INTO transcripts VALUES ('legacy', 'synthetic raw', NULL, 'edit'); PRAGMA application_id=1398035522; PRAGMA user_version=1; BEGIN IMMEDIATE;").unwrap();
        let contender = Connection::open(&path).unwrap();
        contender.busy_timeout(std::time::Duration::ZERO).unwrap();
        assert!(
            matches!(HistoryStore::from_connection(contender), Err(OpenError::Sqlite(rusqlite::Error::SqliteFailure(error, _))) if error.code == rusqlite::ErrorCode::DatabaseBusy)
        );
        assert_eq!(
            lock.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            lock.query_row(
                "SELECT raw_text FROM transcripts WHERE id='legacy'",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            "synthetic raw"
        );
        lock.execute_batch("ROLLBACK").unwrap();
        let store = HistoryStore::open(&path).unwrap();
        assert_eq!(
            store.get("legacy").unwrap().unwrap().raw_text,
            "synthetic raw"
        );
        assert_eq!(
            store
                .connection
                .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            SCHEMA_VERSION
        );
    }

    #[test]
    fn persists_separate_text_versions_and_deletes() {
        let path = std::env::temp_dir().join(format!(
            "sttban-history-{}-{}.sqlite",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let transcript = Transcript {
            id: "id-1".into(),
            raw_text: "سلام raw".into(),
            normalized_text: Some("سلام normalized".into()),
            edited_text: Some("سلام edited".into()),
            created_at_ms: Some(10),
            updated_at_ms: Some(11),
        };
        {
            let store = HistoryStore::open(&path).unwrap();
            store.insert(&transcript).unwrap();
            assert!(store.insert(&transcript).is_err());
            assert_eq!(store.get("id-1").unwrap(), Some(transcript.clone()));
        }
        {
            let store = HistoryStore::open(&path).unwrap();
            assert_eq!(store.get("id-1").unwrap(), Some(transcript));
            assert!(store.delete("id-1").unwrap());
            assert!(!store.delete("id-1").unwrap());
            assert_eq!(store.get("id-1").unwrap(), None);
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn nullable_versions_remain_distinct_from_empty_text() {
        let store = HistoryStore::from_connection(Connection::open_in_memory().unwrap()).unwrap();
        let transcript = Transcript {
            id: "2".into(),
            raw_text: String::new(),
            normalized_text: None,
            edited_text: Some(String::new()),
            created_at_ms: None,
            updated_at_ms: None,
        };
        store.insert(&transcript).unwrap();
        assert_eq!(store.get("2").unwrap(), Some(transcript));
    }

    #[test]
    fn rejects_foreign_and_unexpected_schemas_without_changes() {
        for (index, setup) in [
            "CREATE TABLE foreign_data (value TEXT); INSERT INTO foreign_data VALUES ('keep');",
            "PRAGMA user_version=1; CREATE TABLE foreign_data (value TEXT); INSERT INTO foreign_data VALUES ('keep');",
            "PRAGMA application_id=1398035522; PRAGMA user_version=-1; CREATE TABLE foreign_data (value TEXT); INSERT INTO foreign_data VALUES ('keep');",
            "PRAGMA application_id=1398035522; PRAGMA user_version=1; CREATE TABLE foreign_data (value TEXT); INSERT INTO foreign_data VALUES ('keep');",
        ].iter().enumerate() {
            let uri = format!("file:history_foreign_{index}?mode=memory&cache=shared");
            let keeper = Connection::open(&uri).unwrap();
            keeper.execute_batch(setup).unwrap();
            let before: (i64, i64) = (keeper.pragma_query_value(None, "application_id", |row| row.get(0)).unwrap(), keeper.pragma_query_value(None, "user_version", |row| row.get(0)).unwrap());
            assert!(matches!(HistoryStore::open(&uri), Err(OpenError::UnexpectedDatabase)));
            let after: (i64, i64) = (keeper.pragma_query_value(None, "application_id", |row| row.get(0)).unwrap(), keeper.pragma_query_value(None, "user_version", |row| row.get(0)).unwrap());
            assert_eq!(before, after);
            assert_eq!(keeper.query_row("SELECT value FROM foreign_data", [], |row| row.get::<_, String>(0)).unwrap(), "keep");
            assert_eq!(keeper.query_row("SELECT count(*) FROM sqlite_schema WHERE name='transcripts'", [], |row| row.get::<_, i64>(0)).unwrap(), 0);
        }
    }

    #[test]
    fn migrates_v1_without_fabricating_timestamps() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(CREATE_TRANSCRIPTS).unwrap();
        c.execute_batch("INSERT INTO transcripts VALUES ('legacy', 'raw', NULL, ''); PRAGMA application_id=1398035522; PRAGMA user_version=1;").unwrap();
        let store = HistoryStore::from_connection(c).unwrap();
        let item = store.get("legacy").unwrap().unwrap();
        assert_eq!(
            (
                item.raw_text.as_str(),
                item.normalized_text.as_deref(),
                item.edited_text.as_deref()
            ),
            ("raw", None, Some(""))
        );
        assert_eq!((item.created_at_ms, item.updated_at_ms), (None, None));
        assert_eq!(
            store
                .connection
                .pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                .unwrap(),
            2
        );
    }

    #[test]
    fn failed_second_migration_alter_rolls_back_on_disk() {
        // Isolate the fixture from real application data and remove it even on panic.
        struct FixtureDir(std::path::PathBuf);
        impl Drop for FixtureDir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let dir = FixtureDir(std::env::temp_dir().join(format!(
            "sttban-history-rollback-{}-{}",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        )));
        std::fs::create_dir(&dir.0).unwrap();
        let path = dir.0.join("fixture.sqlite");
        let connection = Connection::open(&path).unwrap();
        connection.execute_batch(CREATE_TRANSCRIPTS).unwrap();
        connection.execute_batch("INSERT INTO transcripts VALUES ('legacy', 'synthetic raw', NULL, 'edit'); PRAGMA application_id=1398035522; PRAGMA user_version=1;").unwrap();

        // The first ALTER adds a fifth column, while the second needs a sixth.
        // This is a real SQLite failure inside the migration transaction.
        unsafe {
            rusqlite::ffi::sqlite3_limit(
                connection.handle(),
                rusqlite::ffi::SQLITE_LIMIT_COLUMN,
                5,
            );
        }
        let error = match HistoryStore::from_connection(connection) {
            Err(OpenError::Sqlite(error)) => error,
            _ => panic!("expected SQLite column-limit failure"),
        };
        assert!(error.to_string().contains("too many columns"), "{error}");

        let check = Connection::open(&path).unwrap();
        assert_eq!(
            check
                .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            check
                .pragma_query_value(None, "application_id", |row| row.get::<_, i64>(0))
                .unwrap(),
            APPLICATION_ID
        );
        let sql: String = check
            .query_row(
                "SELECT sql FROM sqlite_schema WHERE name='transcripts'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(sql, CREATE_TRANSCRIPTS);
        let values: (String, Option<String>, String) = check
            .query_row(
                "SELECT raw_text, normalized_text, edited_text FROM transcripts WHERE id='legacy'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(values, ("synthetic raw".into(), None, "edit".into()));
        drop(check);

        // A subsequent ordinary opener can still migrate the same database.
        let store = HistoryStore::open(&path).unwrap();
        let item = store.get("legacy").unwrap().unwrap();
        assert_eq!(item.raw_text, "synthetic raw");
        assert_eq!((item.created_at_ms, item.updated_at_ms), (None, None));
    }

    #[test]
    fn bounded_pages_and_updates_preserve_raw() {
        let store = HistoryStore::from_connection(Connection::open_in_memory().unwrap()).unwrap();
        for id in ["b", "a", "c"] {
            store
                .insert(&Transcript {
                    id: id.into(),
                    raw_text: "private".into(),
                    normalized_text: None,
                    edited_text: None,
                    created_at_ms: Some(1),
                    updated_at_ms: None,
                })
                .unwrap();
        }
        assert!(store.list(None, 0).is_err());
        assert!(store.list(None, MAX_PAGE_SIZE + 1).is_err());
        let first = store.list(None, 2).unwrap();
        assert_eq!(
            first.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(),
            ["a", "b"]
        );
        assert_eq!(store.list(Some(&first[1].id), 2).unwrap()[0].id, "c");
        assert!(store.list(Some("c"), 2).unwrap().is_empty());
        assert!(!store.update_versions("missing", None, None, None).unwrap());
        assert!(store
            .update_versions("a", Some(""), Some("edited"), Some(2))
            .unwrap());
        let item = store.get("a").unwrap().unwrap();
        assert_eq!(
            (
                item.raw_text.as_str(),
                item.normalized_text.as_deref(),
                item.edited_text.as_deref(),
                item.created_at_ms,
                item.updated_at_ms
            ),
            ("private", Some(""), Some("edited"), Some(1), Some(2))
        );
        assert!(store.update_versions("a", None, None, None).unwrap());
        assert_eq!(store.get("a").unwrap().unwrap().edited_text, None);
    }

    #[test]
    fn explicit_retention_preserves_unknown_and_cutoff_boundary() {
        let store = HistoryStore::from_connection(Connection::open_in_memory().unwrap()).unwrap();
        for (id, created, updated) in [
            ("old", Some(99), Some(500)),
            ("boundary", Some(100), None),
            ("new", Some(101), None),
            ("unknown", None, Some(1)),
        ] {
            store
                .insert(&Transcript {
                    id: id.into(),
                    raw_text: "private".into(),
                    normalized_text: None,
                    edited_text: None,
                    created_at_ms: created,
                    updated_at_ms: updated,
                })
                .unwrap();
        }
        assert_eq!(store.delete_created_before(100).unwrap(), 1);
        assert_eq!(store.delete_created_before(100).unwrap(), 0);
        assert!(store.get("old").unwrap().is_none());
        for id in ["boundary", "new", "unknown"] {
            assert!(store.get(id).unwrap().is_some());
        }
    }

    #[test]
    fn retention_preserves_malformed_timestamp_storage_classes() {
        let store = HistoryStore::from_connection(Connection::open_in_memory().unwrap()).unwrap();
        store
            .connection
            .execute_batch(
                "INSERT INTO transcripts (id, raw_text, created_at_ms) VALUES
             ('old', 'old raw', 10),
             ('real', 'real raw', 9.5),
             ('text', 'text raw', 'invalid'),
             ('blob', 'blob raw', x'3130'),
             ('unknown', 'unknown raw', NULL);",
            )
            .unwrap();
        assert_eq!(store.delete_created_before(100).unwrap(), 1);
        let mut statement = store
            .connection
            .prepare("SELECT id, raw_text, typeof(created_at_ms) FROM transcripts ORDER BY id")
            .unwrap();
        let remaining = statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .unwrap()
            .collect::<rusqlite::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(
            remaining,
            vec![
                ("blob".into(), "blob raw".into(), "blob".into()),
                ("real".into(), "real raw".into(), "real".into()),
                ("text".into(), "text raw".into(), "text".into()),
                ("unknown".into(), "unknown raw".into(), "null".into()),
            ]
        );
    }

    #[test]
    fn migration_failure_rolls_back_and_future_version_is_untouched() {
        let broken_uri = "file:history_broken_test?mode=memory&cache=shared";
        let broken = Connection::open(broken_uri).unwrap();
        broken.execute_batch("CREATE TABLE transcripts (conflict TEXT); INSERT INTO transcripts VALUES ('keep');").unwrap();
        assert!(HistoryStore::open(broken_uri).is_err());
        assert_eq!(
            broken
                .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            broken
                .query_row("SELECT conflict FROM transcripts", [], |row| row
                    .get::<_, String>(0))
                .unwrap(),
            "keep"
        );
        // Hold the shared in-memory database open while another connection is rejected.
        let uri = "file:history_future_test?mode=memory&cache=shared";
        let keeper = Connection::open(uri).unwrap();
        keeper.execute_batch("PRAGMA application_id = 1398035522; PRAGMA user_version = 3; CREATE TABLE future (value TEXT); INSERT INTO future VALUES ('keep');").unwrap();
        assert!(matches!(
            HistoryStore::open(uri),
            Err(OpenError::UnsupportedSchema {
                found: 3,
                supported: 2
            })
        ));
        assert_eq!(
            keeper
                .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            3
        );
        assert_eq!(
            keeper
                .query_row("SELECT value FROM future", [], |row| row
                    .get::<_, String>(0))
                .unwrap(),
            "keep"
        );
    }
}
