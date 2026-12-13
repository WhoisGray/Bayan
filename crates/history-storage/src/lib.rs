//! Local history storage.
//!
//! The caller owns database location, access control, retention and off-UI-thread
//! execution. No audio or original source file paths are stored here. The database and
//! its journal are not encrypted. Deletion asks SQLite to overwrite the content, but
//! backups and storage media may retain data.

/// Pure consent decisions; not an enforcement or safe-opening mechanism.
pub mod consent;

/// Conservative metadata preflight; `safe_open` adds the remaining checks.
#[cfg(unix)]
pub mod private_preflight;

mod safe_open;
mod search;

pub use rusqlite;
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};

pub const MAX_PAGE_SIZE: usize = 100;
const APPLICATION_ID: i64 = 0x53545442; // STTB

/// One entry per schema version. Append only: a released entry must never change.
/// New tables such as `reports` go into a new entry and should refer to
/// `transcripts(id) ON DELETE CASCADE`, as `speakers` does; foreign keys are enforced.
const MIGRATIONS: [&str; 4] = [
    "CREATE TABLE transcripts (
                    id TEXT PRIMARY KEY NOT NULL,
                    raw_text TEXT NOT NULL,
                    normalized_text TEXT,
                    edited_text TEXT
                )",
    "ALTER TABLE transcripts ADD COLUMN created_at_ms INTEGER;
     ALTER TABLE transcripts ADD COLUMN updated_at_ms INTEGER;",
    // The word timings come last so that listing and searching never read them.
    "ALTER TABLE transcripts ADD COLUMN title TEXT;
     ALTER TABLE transcripts ADD COLUMN source TEXT;
     ALTER TABLE transcripts ADD COLUMN language TEXT;
     ALTER TABLE transcripts ADD COLUMN duration_ms INTEGER;
     ALTER TABLE transcripts ADD COLUMN summary TEXT;
     ALTER TABLE transcripts ADD COLUMN summary_truncated INTEGER;
     ALTER TABLE transcripts ADD COLUMN edits_json TEXT;
     ALTER TABLE transcripts ADD COLUMN words_json TEXT;
     CREATE INDEX transcripts_by_date ON transcripts (created_at_ms DESC, id);",
    "CREATE TABLE speakers (
                    transcript_id TEXT NOT NULL REFERENCES transcripts(id) ON DELETE CASCADE,
                    id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    color TEXT NOT NULL,
                    PRIMARY KEY (transcript_id, id)
                ) WITHOUT ROWID",
];
const SCHEMA_VERSION: i64 = MIGRATIONS.len() as i64;

#[derive(Debug)]
pub enum OpenError {
    Sqlite(rusqlite::Error),
    Io(std::io::Error),
    UnsupportedSchema { found: i64, supported: i64 },
    UnexpectedDatabase,
}

impl std::fmt::Display for OpenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Sqlite(error) => write!(f, "history database error: {error}"),
            Self::Io(error) => write!(f, "history location error: {error}"),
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
            Self::Io(error) => Some(error),
            Self::UnsupportedSchema { .. } | Self::UnexpectedDatabase => None,
        }
    }
}

impl From<rusqlite::Error> for OpenError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sqlite(error)
    }
}

impl From<std::io::Error> for OpenError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

/// Timestamps are caller-supplied Unix milliseconds; None denotes unknown legacy data.
/// The raw text never changes after insertion. `words_json` may be replaced when segments
/// are split or change speaker; the caller makes sure that the words stay the same.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Transcript {
    pub id: String,
    pub raw_text: String,
    pub normalized_text: Option<String>,
    pub edited_text: Option<String>,
    pub created_at_ms: Option<i64>,
    pub updated_at_ms: Option<i64>,
    pub title: Option<String>,
    pub source: Option<String>,
    pub language: Option<String>,
    pub duration_ms: Option<i64>,
    pub summary: Option<String>,
    pub summary_truncated: bool,
    pub edits_json: Option<String>,
    pub words_json: Option<String>,
    pub speakers: Vec<Speaker>,
}

/// `words_json` refers to a speaker by `id`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Speaker {
    pub id: String,
    pub name: String,
    pub color: String,
}

/// A list row. `excerpt` is a short piece of the text, around the match when searching.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryEntry {
    pub id: String,
    pub title: Option<String>,
    pub source: Option<String>,
    pub language: Option<String>,
    pub created_at_ms: Option<i64>,
    pub duration_ms: Option<i64>,
    pub edited: bool,
    pub summarized: bool,
    pub excerpt: String,
}

/// The parts of a session that may change after it was saved. `summary: None` keeps the saved one.
/// With `words_json`, `speakers` replaces all saved speakers. Without it the saved segments
/// still refer to the saved speakers, so only those are updated and none is added or removed.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Changes {
    pub edited_text: Option<String>,
    pub edits_json: Option<String>,
    pub summary: Option<(String, bool)>,
    pub words_json: Option<String>,
    pub speakers: Vec<Speaker>,
}

#[derive(Debug)]
pub struct HistoryStore {
    connection: Connection,
}

type SchemaObject = (String, String, Option<String>);
fn schema_objects(connection: &Connection) -> rusqlite::Result<Vec<SchemaObject>> {
    connection
        .prepare("SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect()
}

impl HistoryStore {
    #[cfg(test)]
    fn open(path: impl AsRef<std::path::Path>) -> Result<Self, OpenError> {
        Self::from_connection(Connection::open(path)?)
    }

    /// Atomically initializes or migrates the schema. A foreign or newer database is
    /// rejected without modification.
    fn from_connection(mut connection: Connection) -> Result<Self, OpenError> {
        // Sorting must not spill transcript text into temporary files outside the private
        // directory, and deleted text is overwritten instead of left in free pages.
        connection.execute_batch("PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY; PRAGMA trusted_schema = OFF;")?;
        connection.query_row("PRAGMA secure_delete = ON", [], |_| Ok(()))?;
        // Acquiring the write lock before reading user_version avoids two openers
        // racing to migrate a newly created database.
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version: i64 =
            transaction.pragma_query_value(None, "user_version", |row| row.get(0))?;
        let application_id: i64 =
            transaction.pragma_query_value(None, "application_id", |row| row.get(0))?;
        let fresh = version == 0 && application_id == 0;
        if !fresh && (application_id != APPLICATION_ID || version <= 0) {
            return Err(OpenError::UnexpectedDatabase);
        }
        if version > SCHEMA_VERSION {
            return Err(OpenError::UnsupportedSchema {
                found: version,
                supported: SCHEMA_VERSION,
            });
        }
        let (applied, missing) = MIGRATIONS.split_at(version as usize);
        let expected = Connection::open_in_memory()?;
        for migration in applied {
            expected.execute_batch(migration)?;
        }
        if schema_objects(&transaction)? != schema_objects(&expected)? {
            return Err(OpenError::UnexpectedDatabase);
        }
        for migration in missing {
            transaction.execute_batch(migration)?;
        }
        if !missing.is_empty() {
            transaction.pragma_update(None, "application_id", APPLICATION_ID)?;
            transaction.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        }
        transaction.commit()?;
        Ok(Self { connection })
    }

    /// Inserts a new transcript. Existing IDs are never silently overwritten.
    pub fn insert(&self, transcript: &Transcript) -> rusqlite::Result<()> {
        let transaction = self.connection.unchecked_transaction()?;
        transaction.execute(
            "INSERT INTO transcripts (id, raw_text, normalized_text, edited_text, created_at_ms, updated_at_ms,
                title, source, language, duration_ms, summary, summary_truncated, edits_json, words_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![transcript.id, transcript.raw_text, transcript.normalized_text, transcript.edited_text, transcript.created_at_ms, transcript.updated_at_ms,
                transcript.title, transcript.source, transcript.language, transcript.duration_ms, transcript.summary, transcript.summary_truncated, transcript.edits_json, transcript.words_json],
        )?;
        insert_speakers(&transaction, &transcript.id, &transcript.speakers)?;
        transaction.commit()
    }

    pub fn get(&self, id: &str) -> rusqlite::Result<Option<Transcript>> {
        let transcript = self.connection
            .query_row(
                "SELECT id, raw_text, normalized_text, edited_text, created_at_ms, updated_at_ms, title, source, language,
                    duration_ms, summary, coalesce(summary_truncated, 0), edits_json, words_json FROM transcripts WHERE id = ?1",
                [id],
                |row| {
                    Ok(Transcript {
                        id: row.get(0)?,
                        raw_text: row.get(1)?,
                        normalized_text: row.get(2)?,
                        edited_text: row.get(3)?,
                        created_at_ms: row.get(4)?,
                        updated_at_ms: row.get(5)?,
                        title: row.get(6)?,
                        source: row.get(7)?,
                        language: row.get(8)?,
                        duration_ms: row.get(9)?,
                        summary: row.get(10)?,
                        summary_truncated: row.get(11)?,
                        edits_json: row.get(12)?,
                        words_json: row.get(13)?,
                        speakers: Vec::new(),
                    })
                },
            )
            .optional()?;
        let Some(mut transcript) = transcript else { return Ok(None) };
        transcript.speakers = self.connection
            .prepare("SELECT id, name, color FROM speakers WHERE transcript_id = ?1 ORDER BY id")?
            .query_map([id], |row| Ok(Speaker { id: row.get(0)?, name: row.get(1)?, color: row.get(2)? }))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Some(transcript))
    }

    /// Saves edits, speakers and, if given, a summary and segments. Returns whether the record exists.
    pub fn update(&self, id: &str, changes: &Changes, updated_at_ms: i64) -> rusqlite::Result<bool> {
        let (summary, truncated) = match &changes.summary {
            Some((text, truncated)) => (Some(text), Some(truncated)),
            None => (None, None),
        };
        let transaction = self.connection.unchecked_transaction()?;
        let found = transaction.execute(
            "UPDATE transcripts SET edited_text = ?2, edits_json = ?3, updated_at_ms = ?4,
                summary = coalesce(?5, summary), summary_truncated = coalesce(?6, summary_truncated),
                words_json = coalesce(?7, words_json) WHERE id = ?1",
            params![id, changes.edited_text, changes.edits_json, updated_at_ms, summary, truncated, changes.words_json],
        )? != 0;
        if found && changes.words_json.is_some() {
            transaction.execute("DELETE FROM speakers WHERE transcript_id = ?1", [id])?;
            insert_speakers(&transaction, id, &changes.speakers)?;
        } else if found {
            let mut statement = transaction.prepare("UPDATE speakers SET name = ?3, color = ?4 WHERE transcript_id = ?1 AND id = ?2")?;
            for speaker in &changes.speakers {
                statement.execute(params![id, speaker.id, speaker.name, speaker.color])?;
            }
        }
        transaction.commit()?;
        Ok(found)
    }

    pub fn rename(&self, id: &str, title: &str, updated_at_ms: i64) -> rusqlite::Result<bool> {
        Ok(self.connection.execute(
            "UPDATE transcripts SET title = ?2, updated_at_ms = ?3 WHERE id = ?1",
            params![id, title, updated_at_ms],
        )? != 0)
    }

    /// Newest first. Every word of `query` must occur in the name, text, edited text or
    /// summary; an empty query lists everything. Limits outside 1..=MAX_PAGE_SIZE are rejected.
    ///
    /// shortcut: a search reads and folds every transcript, which is fine for thousands of
    /// sessions; add an FTS5 table in a new migration if searching becomes slow.
    pub fn list(&self, query: &str, offset: usize, limit: usize) -> rusqlite::Result<Vec<HistoryEntry>> {
        if limit == 0 || limit > MAX_PAGE_SIZE {
            return Err(rusqlite::Error::InvalidParameterName("limit".into()));
        }
        let terms = search::terms(query);
        // Walking the index yields rows in order without copying every transcript into a sorter.
        let mut statement = self.connection.prepare(
            "SELECT id, title, source, language, created_at_ms, duration_ms, edits_json IS NOT NULL, summary, edited_text, raw_text
             FROM transcripts INDEXED BY transcripts_by_date ORDER BY created_at_ms DESC, id",
        )?;
        let mut rows = statement.query([])?;
        let (mut entries, mut skipped) = (Vec::new(), 0);
        while let Some(row) = rows.next()? {
            let Some(excerpt) = excerpt(row, &terms)? else { continue };
            if skipped < offset {
                skipped += 1;
                continue;
            }
            entries.push(HistoryEntry {
                id: row.get(0)?,
                title: row.get(1)?,
                source: row.get(2)?,
                language: row.get(3)?,
                created_at_ms: row.get(4)?,
                duration_ms: row.get(5)?,
                edited: row.get(6)?,
                summarized: row.get_ref(7)?.as_str_or_null()?.is_some(),
                excerpt,
            });
            if entries.len() == limit {
                break;
            }
        }
        Ok(entries)
    }

    /// Explicitly deletes records created strictly before `cutoff_ms` (Unix ms).
    /// Unknown or non-integer creation times are retained, including migrated legacy
    /// records and malformed values; updates do not extend a record's lifetime.
    /// Nothing runs automatically.
    /// Backups and storage media may retain the data.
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

fn insert_speakers(connection: &Connection, transcript_id: &str, speakers: &[Speaker]) -> rusqlite::Result<()> {
    let mut statement = connection.prepare("INSERT INTO speakers (transcript_id, id, name, color) VALUES (?1, ?2, ?3, ?4)")?;
    for speaker in speakers {
        statement.execute(params![transcript_id, speaker.id, speaker.name, speaker.color])?;
    }
    Ok(())
}

/// The text to show for a matching row, or None if a search word is missing from it.
fn excerpt(row: &Row<'_>, terms: &[String]) -> rusqlite::Result<Option<String>> {
    let text = |index| row.get_ref(index)?.as_str_or_null().map_err(rusqlite::Error::from);
    let (title, summary, edited, raw) = (text(1)?, text(7)?, text(8)?, text(9)?);
    let body = edited.or(raw).unwrap_or_default();
    Ok(search::excerpt(&[title, edited, raw, summary].map(Option::unwrap_or_default), body, terms))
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
                connection.execute_batch(MIGRATIONS[0]).unwrap();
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
        lock.execute_batch(MIGRATIONS[0]).unwrap();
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
            ..Default::default()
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
            ..Default::default()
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
        c.execute_batch(MIGRATIONS[0]).unwrap();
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
            SCHEMA_VERSION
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
        connection.execute_batch(MIGRATIONS[0]).unwrap();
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
        assert_eq!(sql, MIGRATIONS[0]);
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

    fn memory() -> HistoryStore {
        HistoryStore::from_connection(Connection::open_in_memory().unwrap()).unwrap()
    }

    #[test]
    fn migrates_v2_and_keeps_its_rows_listed_and_searchable() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(MIGRATIONS[0]).unwrap();
        c.execute_batch(MIGRATIONS[1]).unwrap();
        c.execute_batch("INSERT INTO transcripts VALUES ('old', 'legacy words', NULL, 'edit', 5, 6); PRAGMA application_id=1398035522; PRAGMA user_version=2;").unwrap();
        let store = HistoryStore::from_connection(c).unwrap();
        let expected = Transcript {
            id: "old".into(),
            raw_text: "legacy words".into(),
            edited_text: Some("edit".into()),
            created_at_ms: Some(5),
            updated_at_ms: Some(6),
            ..Default::default()
        };
        assert_eq!(store.get("old").unwrap(), Some(expected));
        assert_eq!(store.list("legacy", 0, 1).unwrap()[0].id, "old");
        // A migrated database must be accepted again, not only a freshly created one.
        assert!(HistoryStore::from_connection(store.connection).is_ok());
    }

    #[test]
    fn speakers_follow_their_transcript() {
        let store = memory();
        let speaker = |id: &str, name: &str| Speaker { id: id.into(), name: name.into(), color: "#7cc7ff".into() };
        let saved = |id: &str| store.get(id).unwrap().unwrap().speakers;
        for id in ["a", "b"] {
            store.insert(&Transcript { id: id.into(), words_json: Some("[1]".into()), speakers: vec![speaker("sp1", "One"), speaker("sp2", "Two")], ..Default::default() }).unwrap();
        }
        // A rename alone changes names only, because the saved segments still refer to both speakers.
        let rename = Changes { speakers: vec![speaker("sp1", "Sara"), speaker("sp9", "Nobody")], ..Default::default() };
        assert!(store.update("a", &rename, 1).unwrap());
        assert_eq!(saved("a"), [speaker("sp1", "Sara"), speaker("sp2", "Two")]);
        assert_eq!(store.get("a").unwrap().unwrap().words_json.as_deref(), Some("[1]"));
        let merge = Changes { words_json: Some("[2]".into()), speakers: vec![speaker("sp1", "Sara")], ..Default::default() };
        assert!(store.update("a", &merge, 2).unwrap());
        assert!(!store.update("none", &merge, 2).unwrap());
        assert_eq!((saved("a"), store.get("a").unwrap().unwrap().words_json.as_deref()), (vec![speaker("sp1", "Sara")], Some("[2]")));
        assert_eq!(saved("b").len(), 2);
        // A failed save leaves nothing behind.
        let twice = Transcript { id: "c".into(), speakers: vec![speaker("sp1", "x"), speaker("sp1", "y")], ..Default::default() };
        assert!(store.insert(&twice).is_err());
        assert_eq!(store.get("c").unwrap(), None);
        let broken = Changes { words_json: Some("[3]".into()), speakers: twice.speakers, ..Default::default() };
        assert!(store.update("a", &broken, 3).is_err());
        assert_eq!((saved("a"), store.get("a").unwrap().unwrap().words_json.as_deref()), (vec![speaker("sp1", "Sara")], Some("[2]")));
        assert!(store.delete("a").unwrap());
        assert_eq!(store.connection.query_row("SELECT count(*) FROM speakers", [], |row| row.get::<_, i64>(0)).unwrap(), 2);
    }

    #[test]
    fn migrates_v3_and_keeps_its_sessions() {
        let c = Connection::open_in_memory().unwrap();
        for migration in &MIGRATIONS[..3] { c.execute_batch(migration).unwrap(); }
        c.execute_batch("INSERT INTO transcripts (id, raw_text, title, words_json) VALUES ('old', 'words', 'Name', '[]'); PRAGMA application_id=1398035522; PRAGMA user_version=3;").unwrap();
        let store = HistoryStore::from_connection(c).unwrap();
        let expected = Transcript { id: "old".into(), raw_text: "words".into(), title: Some("Name".into()), words_json: Some("[]".into()), ..Default::default() };
        assert_eq!(store.get("old").unwrap(), Some(expected));
        assert!(HistoryStore::from_connection(store.connection).is_ok());
    }

    #[test]
    fn lists_newest_first_in_bounded_pages_and_filters() {
        let store = memory();
        for (id, created, title, raw, edited, summary) in [
            ("a", Some(1), "Weekly call", "سلام دنیا", None, None),
            ("b", Some(3), "", "hello world", Some("hello there"), None),
            ("c", Some(2), "Notes", "hello", None, Some("decisions made")),
            ("d", None, "", "undated", None, None),
        ] {
            let text = |value: Option<&str>| value.map(String::from);
            store.insert(&Transcript { id: id.into(), title: text(Some(title)), raw_text: raw.into(), edited_text: text(edited), created_at_ms: created, summary: text(summary), edits_json: text(edited), ..Default::default() }).unwrap();
        }
        let ids = |query, offset, limit| store.list(query, offset, limit).unwrap().into_iter().map(|entry| entry.id).collect::<String>();
        assert_eq!(ids("", 0, 10), "bcad");
        assert_eq!((ids("", 0, 2), ids("", 2, 2), ids("", 4, 2)), ("bc".into(), "ad".into(), String::new()));
        assert_eq!((ids("hello", 0, 1), ids("hello", 1, 5)), ("b".into(), "c".into()));
        // Original words stay searchable after an edit replaced them.
        assert_eq!((ids("world", 0, 5), ids("there", 0, 5)), ("b".into(), "b".into()));
        assert_eq!((ids("notes decisions", 0, 5), ids("weekly دنيا", 0, 5), ids("nothing", 0, 5)), ("c".into(), "a".into(), String::new()));
        let first = &store.list("", 0, 1).unwrap()[0];
        assert_eq!((first.edited, first.summarized, first.excerpt.as_str()), (true, false, "hello there"));
        assert!(store.list("", 0, 0).is_err());
        assert!(store.list("", 0, MAX_PAGE_SIZE + 1).is_err());
    }

    #[test]
    fn updates_and_renames_preserve_raw_words_and_the_saved_summary() {
        let store = memory();
        let saved = Transcript { id: "a".into(), raw_text: "private".into(), words_json: Some("[]".into()), created_at_ms: Some(1), ..Default::default() };
        store.insert(&saved).unwrap();
        let mut changes = Changes { edited_text: Some("edited".into()), edits_json: Some("[1]".into()), summary: Some(("sum".into(), true)), ..Default::default() };
        assert!(!store.update("missing", &changes, 2).unwrap());
        assert!(store.update("a", &changes, 2).unwrap());
        changes = Changes::default();
        assert!(store.update("a", &changes, 3).unwrap());
        assert!(!store.rename("missing", "x", 4).unwrap());
        assert!(store.rename("a", "Name", 4).unwrap());
        assert_eq!(store.get("a").unwrap(), Some(Transcript { title: Some("Name".into()), summary: Some("sum".into()), summary_truncated: true, updated_at_ms: Some(4), ..saved }));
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
                    ..Default::default()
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
        keeper.execute_batch("PRAGMA application_id = 1398035522; PRAGMA user_version = 5; CREATE TABLE future (value TEXT); INSERT INTO future VALUES ('keep');").unwrap();
        assert!(matches!(
            HistoryStore::open(uri),
            Err(OpenError::UnsupportedSchema {
                found: 5,
                supported: SCHEMA_VERSION
            })
        ));
        assert_eq!(
            keeper
                .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            5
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
