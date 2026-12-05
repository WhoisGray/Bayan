# History integration plan (design only)

This document is a proposed integration contract, not an implementation. History
storage is not registered as a desktop command and is not connected to the UI.

## Trust boundaries and execution

- Resolve the application data directory through the native Tauri host, never a
  webview-supplied path. Use a single fixed database basename, `history.sqlite3`.
  A fixed path is not itself evidence that opening the file is safe.
- Every history command must check the actual calling window with the existing
  native authorization helper for the main window before dispatching work. Do not
  accept a caller-provided window label as proof. Actual two-window IPC isolation
  and event confidentiality remain unverified.
- Run directory and database work on a blocking worker, not the UI thread. Bound
  input sizes and concurrent work; do not hold UI-thread locks during SQLite I/O.
  Return generic errors without transcript contents or local filesystem paths.
- Retention and deletion require explicit user action or consent. Deletion is
  logical only; SQLite pages, sidecars, backups and storage may retain data.

## Safety gate before implementation

`HistoryStore::open` accepts a pathname and opens or creates it. A fixed pathname
alone does not prevent symlink or hard-link substitution, race conditions, or
accidental adoption of an unrelated empty file. SQLite may also create journal,
WAL and shared-memory sidecars. Before enabling history, design and review a
platform-appropriate private-directory and SQLite opening strategy, including
existing files, sidecars, concurrent access, permissions and failure recovery.
Never silently replace, repair, migrate or delete an unverified existing file.
History and sidecars are not encrypted; no secure erasure is promised. SQLite may recover a hot journal before application schema checks, so validating application_id after opening is not a provenance guarantee. Same-user hostile processes are not excluded by ordinary private-directory permissions. Opt-in should default off; disabling storage must not silently delete data, and deletion or retention requires a separate explicit action.

## Integration and verification still required

Add `sttban-history-storage = { path = "../../../crates/history-storage" }` to
the desktop Cargo.toml when integrating, register the module and commands, and
connect the UI in separate reviewed changes. Test authorization with real main
and captions windows, blocking behavior, bounded inputs, contention, failures,
foreign files and race/sidecar defenses using isolated temporary directories, not
real user data. Verify supported platforms and document unresolved limitations;
these checks are not yet performed.
