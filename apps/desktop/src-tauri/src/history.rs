//! Opt-in history of finished sessions. Text and word timings only, never audio or file paths.
use crate::{authorize_command, export_file, CommandWindow};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sttban_history_storage::{rusqlite, consent::StorageConsent, Changes, HistoryEntry, HistoryStore, OpenError, Transcript, MAX_PAGE_SIZE};
use std::{collections::BTreeMap, path::{Path, PathBuf}, sync::Mutex, time::{SystemTime, UNIX_EPOCH}};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

/// Stable codes the interface localizes. They carry no transcript text or file path.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HistoryError { Unauthorized, InvalidInput, TooLarge, Disabled, NotFound, UnsafeLocation, NewerVersion, Busy, SettingsFailed, StorageFailed }

const MAX_WORDS: usize = 100_000;
const MAX_TEXT: usize = 12 * 1024 * 1024;
const MAX_SUMMARY: usize = 1024 * 1024;
const MAX_TITLE_CHARS: usize = 200;
const MAX_QUERY_CHARS: usize = 200;
const MAX_WORD: usize = 16 * 1024;
const MAX_ID: usize = 256;
const MAX_SPEAKERS: usize = 100;
const MAX_SPEAKER_NAME_CHARS: usize = 60;
/// About eleven days; longer than any session the recognizer can hold.
const MAX_DURATION_MS: i64 = 1_000_000_000;

impl From<rusqlite::Error> for HistoryError {
    fn from(error: rusqlite::Error) -> Self {
        match error.sqlite_error_code() {
            Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked) => Self::Busy,
            _ => Self::StorageFailed,
        }
    }
}
impl From<OpenError> for HistoryError {
    fn from(error: OpenError) -> Self {
        match error {
            OpenError::Sqlite(error) => error.into(),
            OpenError::UnsupportedSchema { .. } => Self::NewerVersion,
            OpenError::UnexpectedDatabase => Self::UnsafeLocation,
            OpenError::Io(error) if matches!(error.kind(), std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::AlreadyExists) => Self::UnsafeLocation,
            OpenError::Io(_) => Self::StorageFailed,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Word { id: String, text: String, start_ms: f64, end_ms: f64, #[serde(default, skip_serializing_if = "Option::is_none")] join: Option<bool> }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Segment { id: String, start_ms: f64, end_ms: f64, words: Vec<Word>, #[serde(default, skip_serializing_if = "Option::is_none")] speaker_id: Option<String> }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Speaker { name: String, color: String }
type Speakers = BTreeMap<String, Speaker>;
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edit { source_ids: Vec<String>, text: String }
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Summary { text: String, truncated: bool }

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewSession { id: String, title: String, source: String, language: String, duration_ms: i64, segments: Vec<Segment>, speakers: Speakers }
/// `edited_text` is the text as shown in the editor; it is stored for searching and previews.
/// `segments` is sent when segments were split or changed speaker.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Revision { edits: Vec<Edit>, edited_text: String, summary: Option<Summary>, segments: Option<Vec<Segment>>, speakers: Speakers }

fn check(ok: bool, error: HistoryError) -> Result<(), HistoryError> { if ok { Ok(()) } else { Err(error) } }
fn check_id(id: &str) -> Result<(), HistoryError> {
    check((1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'), HistoryError::InvalidInput)
}
fn title(text: &str) -> Result<String, HistoryError> {
    let text = text.trim();
    check(text.chars().count() <= MAX_TITLE_CHARS && !text.chars().any(char::is_control), HistoryError::InvalidInput)?;
    Ok(text.into())
}
fn to_json(value: &impl Serialize) -> Result<String, HistoryError> {
    let text = serde_json::to_string(value).map_err(|_| HistoryError::InvalidInput)?;
    check(text.len() <= MAX_TEXT, HistoryError::TooLarge)?;
    Ok(text)
}

fn check_speakers(speakers: &Speakers) -> Result<(), HistoryError> {
    check(speakers.len() <= MAX_SPEAKERS, HistoryError::TooLarge)?;
    check(speakers.iter().all(|(id, Speaker { name, color })| {
        let number = id.strip_prefix("sp").unwrap_or_default();
        (1..=6).contains(&number.len()) && number.bytes().all(|b| b.is_ascii_digit()) && !number.starts_with('0')
            && !name.is_empty() && name.trim() == name && name.chars().count() <= MAX_SPEAKER_NAME_CHARS && !name.chars().any(char::is_control)
            && color.len() == 7 && color.starts_with('#') && color[1..].bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    }), HistoryError::InvalidInput)
}
fn stored_speakers(speakers: Speakers) -> Vec<sttban_history_storage::Speaker> {
    speakers.into_iter().map(|(id, Speaker { name, color })| sttban_history_storage::Speaker { id, name, color }).collect()
}
/// Checks the segments and returns their raw text.
fn check_segments(segments: &[Segment], speakers: &Speakers) -> Result<String, HistoryError> {
    check(!segments.is_empty(), HistoryError::InvalidInput)?;
    check(segments.iter().map(|segment| segment.words.len()).sum::<usize>() <= MAX_WORDS, HistoryError::TooLarge)?;
    let ordered = |start: f64, end: f64| start.is_finite() && end.is_finite() && start >= 0. && end >= start;
    let named = |id: &str| !id.is_empty() && id.len() <= MAX_ID;
    let mut raw_text = String::new();
    for segment in segments {
        check(named(&segment.id) && !segment.words.is_empty() && ordered(segment.start_ms, segment.end_ms), HistoryError::InvalidInput)?;
        check(segment.speaker_id.as_ref().is_none_or(|id| speakers.contains_key(id)), HistoryError::InvalidInput)?;
        if !raw_text.is_empty() { raw_text.push('\n'); }
        for (i, word) in segment.words.iter().enumerate() {
            check(named(&word.id) && !word.text.is_empty() && word.text.len() <= MAX_WORD && ordered(word.start_ms, word.end_ms), HistoryError::InvalidInput)?;
            if i > 0 && word.join != Some(true) { raw_text.push(' '); }
            raw_text.push_str(&word.text);
        }
    }
    Ok(raw_text)
}

impl NewSession {
    fn validate(self, now: i64) -> Result<Transcript, HistoryError> {
        check_id(&self.id)?;
        let known = ["live", "system", "meeting", "file"].contains(&self.source.as_str()) && ["", "auto", "fa", "en"].contains(&self.language.as_str());
        check(known && (0..=MAX_DURATION_MS).contains(&self.duration_ms), HistoryError::InvalidInput)?;
        check_speakers(&self.speakers)?;
        let raw_text = check_segments(&self.segments, &self.speakers)?;
        Ok(Transcript {
            title: Some(title(&self.title)?), words_json: Some(to_json(&self.segments)?), id: self.id, raw_text,
            source: Some(self.source), language: Some(self.language), duration_ms: Some(self.duration_ms),
            created_at_ms: Some(now), updated_at_ms: Some(now), speakers: stored_speakers(self.speakers), ..Default::default()
        })
    }
}
impl Revision {
    fn validate(self) -> Result<Changes, HistoryError> {
        let ids = self.edits.iter().map(|edit| edit.source_ids.len()).sum::<usize>();
        check(ids <= MAX_WORDS && self.edited_text.len() <= MAX_TEXT, HistoryError::TooLarge)?;
        for edit in &self.edits {
            check(!edit.source_ids.is_empty() && edit.source_ids.iter().all(|id| !id.is_empty() && id.len() <= MAX_ID), HistoryError::InvalidInput)?;
            check(!edit.text.trim().is_empty() && edit.text.len() <= MAX_WORD, HistoryError::InvalidInput)?;
        }
        check(self.summary.as_ref().is_none_or(|summary| summary.text.len() <= MAX_SUMMARY), HistoryError::TooLarge)?;
        check_speakers(&self.speakers)?;
        if let Some(segments) = &self.segments { check_segments(segments, &self.speakers)?; }
        Ok(Changes {
            edits_json: if self.edits.is_empty() { None } else { Some(to_json(&self.edits)?) },
            edited_text: Some(self.edited_text),
            summary: self.summary.map(|summary| (summary.text, summary.truncated)),
            words_json: self.segments.as_ref().map(to_json).transpose()?, speakers: stored_speakers(self.speakers),
        })
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Settings { enabled: bool }

/// The lock also serializes all database work: `HistoryStore::open_private` must not run twice at once.
#[derive(Default)]
pub struct HistoryState(Mutex<History>);
#[derive(Default)]
struct History { settings: Option<PathBuf>, folder: Option<PathBuf>, consent: StorageConsent }

impl HistoryState {
    /// An unreadable settings file leaves history off.
    pub fn open(&self, settings: PathBuf, folder: PathBuf) {
        let enabled = std::fs::read(&settings).ok().and_then(|bytes| serde_json::from_slice::<Settings>(&bytes).ok()).is_some_and(|saved| saved.enabled);
        if let Ok(mut history) = self.0.lock() {
            history.consent.set_enabled(enabled);
            history.settings = Some(settings);
            history.folder = Some(folder);
        }
    }
}

impl History {
    fn folder(&self) -> Result<&Path, HistoryError> { self.folder.as_deref().ok_or(HistoryError::StorageFailed) }
    /// None while nothing has ever been saved.
    fn existing(&self) -> Result<Option<HistoryStore>, HistoryError> { Ok(HistoryStore::open_private(self.folder()?, false)?) }
    /// New text is written only while the user's setting is on.
    fn writable(&self) -> Result<HistoryStore, HistoryError> {
        check(self.consent.permits_new_storage(), HistoryError::Disabled)?;
        HistoryStore::open_private(self.folder()?, true)?.ok_or(HistoryError::StorageFailed)
    }

    /// Turning history on opens the database first, so a problem shows at once. Turning it off deletes nothing.
    fn set_enabled(&mut self, enabled: bool) -> Result<(), HistoryError> {
        let path = self.settings.as_deref().ok_or(HistoryError::SettingsFailed)?;
        if enabled { HistoryStore::open_private(self.folder()?, true)?; }
        let bytes = serde_json::to_vec(&Settings { enabled }).map_err(|_| HistoryError::SettingsFailed)?;
        path.parent().map(std::fs::create_dir_all).transpose().and_then(|_| export_file::save(path, &bytes)).map_err(|_| HistoryError::SettingsFailed)?;
        self.consent.set_enabled(enabled);
        Ok(())
    }

    fn list(&self, query: &str, offset: usize, limit: usize) -> Result<Vec<Value>, HistoryError> {
        check(query.chars().count() <= MAX_QUERY_CHARS && (1..=MAX_PAGE_SIZE).contains(&limit), HistoryError::InvalidInput)?;
        let Some(store) = self.existing()? else { return Ok(Vec::new()) };
        Ok(store.list(query, offset, limit)?.into_iter().map(|HistoryEntry { id, title, source, language, created_at_ms, duration_ms, edited, summarized, excerpt }| json!({
            "id": id, "title": title.unwrap_or_default(), "source": source, "language": language, "createdAtMs": created_at_ms,
            "durationMs": duration_ms, "edited": edited, "summarized": summarized, "excerpt": excerpt,
        })).collect())
    }

    fn get(&self, id: &str) -> Result<Value, HistoryError> {
        check_id(id)?;
        let saved = self.existing()?.map(|store| store.get(id)).transpose()?.flatten().ok_or(HistoryError::NotFound)?;
        let parse = |text: Option<String>| text.map_or(Ok(json!([])), |text| serde_json::from_str::<Value>(&text)).map_err(|_| HistoryError::StorageFailed);
        Ok(json!({
            "id": saved.id, "title": saved.title.unwrap_or_default(), "source": saved.source, "language": saved.language,
            "segments": parse(saved.words_json)?, "edits": parse(saved.edits_json)?,
            "speakers": saved.speakers.into_iter().map(|speaker| (speaker.id, Speaker { name: speaker.name, color: speaker.color })).collect::<Speakers>(),
            "summary": saved.summary.map(|text| json!({"text": text, "truncated": saved.summary_truncated})),
        }))
    }

    fn save(&self, session: NewSession) -> Result<(), HistoryError> {
        let transcript = session.validate(now())?;
        Ok(self.writable()?.insert(&transcript)?)
    }
    fn update(&self, id: &str, revision: Revision) -> Result<(), HistoryError> {
        check_id(id)?;
        let segments = revision.segments.clone();
        let changes = revision.validate()?;
        let store = self.writable()?;
        if let Some(segments) = segments {
            // Segments may be split or change speaker, but the recognized words must stay as they were.
            let saved = store.get(id)?.ok_or(HistoryError::NotFound)?.words_json.unwrap_or_else(|| "[]".into());
            let saved: Vec<Segment> = serde_json::from_str(&saved).map_err(|_| HistoryError::StorageFailed)?;
            check(saved.iter().flat_map(|segment| &segment.words).eq(segments.iter().flat_map(|segment| &segment.words)), HistoryError::InvalidInput)?;
        }
        check(store.update(id, &changes, now())?, HistoryError::NotFound)
    }
    fn rename(&self, id: &str, name: &str) -> Result<(), HistoryError> {
        check_id(id)?;
        let name = title(name)?;
        check(!name.is_empty(), HistoryError::InvalidInput)?;
        let found = self.existing()?.map(|store| store.rename(id, &name, now())).transpose()?;
        check(found == Some(true), HistoryError::NotFound)
    }
    fn delete(&self, id: &str) -> Result<(), HistoryError> {
        check_id(id)?;
        let found = self.existing()?.map(|store| store.delete(id)).transpose()?;
        check(found == Some(true), HistoryError::NotFound)
    }
}

fn now() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as i64) }

/// Every command goes through here: main window only, and never on the interface thread.
async fn run<R: Runtime, T: Send + 'static>(window: &WebviewWindow<R>, app: &AppHandle<R>, work: impl FnOnce(&mut History) -> Result<T, HistoryError> + Send + 'static) -> Result<T, HistoryError> {
    authorize_command(window.label(), CommandWindow::Main).map_err(|_| HistoryError::Unauthorized)?;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<HistoryState>();
        let mut history = state.0.lock().map_err(|_| HistoryError::StorageFailed)?;
        work(&mut history)
    }).await.map_err(|_| HistoryError::StorageFailed)?
}

#[tauri::command]
pub async fn history_enabled<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>) -> Result<bool, HistoryError> {
    run(&window, &app, |history| Ok(history.consent.permits_new_storage())).await
}
#[tauri::command]
pub async fn history_set_enabled<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>, enabled: bool) -> Result<(), HistoryError> {
    run(&window, &app, move |history| history.set_enabled(enabled)).await
}
#[tauri::command]
pub async fn history_list<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>, query: String, offset: usize, limit: usize) -> Result<Vec<Value>, HistoryError> {
    run(&window, &app, move |history| history.list(&query, offset, limit)).await
}
#[tauri::command]
pub async fn history_get<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>, id: String) -> Result<Value, HistoryError> {
    run(&window, &app, move |history| history.get(&id)).await
}
#[tauri::command]
pub async fn history_save<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>, session: NewSession) -> Result<(), HistoryError> {
    run(&window, &app, move |history| history.save(session)).await
}
#[tauri::command]
pub async fn history_update<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>, id: String, revision: Revision) -> Result<(), HistoryError> {
    run(&window, &app, move |history| history.update(&id, revision)).await
}
#[tauri::command]
pub async fn history_rename<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>, id: String, title: String) -> Result<(), HistoryError> {
    run(&window, &app, move |history| history.rename(&id, &title)).await
}
#[tauri::command]
pub async fn history_delete<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>, id: String) -> Result<(), HistoryError> {
    run(&window, &app, move |history| history.delete(&id)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};

    fn opened(dir: &tempfile::TempDir) -> HistoryState {
        let state = HistoryState::default();
        state.open(dir.path().join("config/history.json"), dir.path().join("data/history"));
        state
    }
    fn word(id: &str, text: &str, join: Option<bool>) -> Word { Word { id: id.into(), text: text.into(), start_ms: 0., end_ms: 500.5, join } }
    fn session(id: &str) -> NewSession {
        let segment = |id: &str, words| Segment { id: id.into(), start_ms: 0., end_ms: 500.5, words, speaker_id: None };
        NewSession { id: id.into(), title: " meeting.m4a ".into(), source: "file".into(), language: "fa".into(), duration_ms: 900,
            segments: vec![segment("s1", vec![word("w1", "سلام", None), word("w2", "دنیا", Some(false)), word("w3", ".", Some(true))]), segment("s2", vec![word("w4", "hello", None)])], speakers: Speakers::new() }
    }
    fn speaker(name: &str) -> Speaker { Speaker { name: name.into(), color: "#7cc7ff".into() } }
    fn revision(text: &str, summary: Option<&str>) -> Revision {
        Revision { edits: vec![Edit { source_ids: vec!["w4".into()], text: text.into() }], edited_text: text.into(), summary: summary.map(|text| Summary { text: text.into(), truncated: true }), segments: None, speakers: Speakers::new() }
    }

    #[test]
    fn history_is_off_until_enabled_and_turning_it_off_keeps_the_data() {
        let dir = tempfile::tempdir().unwrap();
        let state = opened(&dir);
        let mut history = state.0.lock().unwrap();
        assert_eq!(history.save(session("a")), Err(HistoryError::Disabled));
        assert_eq!(history.list("", 0, 10), Ok(Vec::new()));
        assert!(!dir.path().join("data").exists());
        history.set_enabled(true).unwrap();
        history.save(session("a")).unwrap();
        assert_eq!(history.save(session("a")), Err(HistoryError::StorageFailed));
        history.set_enabled(false).unwrap();
        assert_eq!(history.save(session("b")), Err(HistoryError::Disabled));
        assert_eq!(history.update("a", revision("x", None)), Err(HistoryError::Disabled));
        // Reading, renaming and deleting stay possible.
        let reopened = opened(&dir);
        let history = reopened.0.lock().unwrap();
        assert!(!history.consent.permits_new_storage());
        assert_eq!(history.list("", 0, 10).unwrap().len(), 1);
        history.rename("a", " نام تازه ").unwrap();
        assert_eq!(history.get("a").unwrap()["title"], "نام تازه");
        history.delete("a").unwrap();
        assert_eq!(history.get("a"), Err(HistoryError::NotFound));
        assert_eq!(history.delete("a"), Err(HistoryError::NotFound));
    }

    #[test]
    fn a_session_round_trips_with_edits_and_summary() {
        let dir = tempfile::tempdir().unwrap();
        let state = opened(&dir);
        let mut history = state.0.lock().unwrap();
        history.set_enabled(true).unwrap();
        history.save(session("a")).unwrap();
        history.update("a", revision("goodbye", Some("## Summary"))).unwrap();
        history.update("a", revision("goodbye", None)).unwrap();
        let saved = history.get("a").unwrap();
        assert_eq!(saved["segments"], serde_json::to_value(session("a").segments).unwrap());
        assert_eq!(saved["segments"][0]["words"][0], json!({"id":"w1","text":"سلام","startMs":0.0,"endMs":500.5}));
        assert_eq!(saved["edits"], json!([{"sourceIds":["w4"],"text":"goodbye"}]));
        assert_eq!(saved["summary"], json!({"text":"## Summary","truncated":true}));
        for query in ["دنیا.", "hello", "goodbye", "summary", "meeting"] { assert_eq!(history.list(query, 0, 10).unwrap().len(), 1, "{query}"); }
        let entry = &history.list("", 0, 10).unwrap()[0];
        assert_eq!((&entry["title"], &entry["edited"], &entry["summarized"], &entry["excerpt"]), (&json!("meeting.m4a"), &json!(true), &json!(true), &json!("goodbye")));
        assert_eq!(history.update("missing", revision("x", None)), Err(HistoryError::NotFound));
    }

    #[test]
    fn speakers_are_saved_and_segments_may_split_but_never_change_words() {
        let dir = tempfile::tempdir().unwrap();
        let state = opened(&dir);
        let mut history = state.0.lock().unwrap();
        history.set_enabled(true).unwrap();
        let mut meeting = session("a");
        meeting.source = "meeting".into();
        meeting.speakers = Speakers::from([("sp1".into(), speaker("Me")), ("sp2".into(), speaker("Others"))]);
        meeting.segments[0].speaker_id = Some("sp1".into());
        meeting.segments[1].speaker_id = Some("sp2".into());
        history.save(meeting.clone()).unwrap();
        let saved = history.get("a").unwrap();
        assert_eq!((&saved["speakers"], &saved["segments"][1]["speakerId"]), (&json!({"sp1": {"name": "Me", "color": "#7cc7ff"}, "sp2": {"name": "Others", "color": "#7cc7ff"}}), &json!("sp2")));
        let change = |segments: Option<Vec<Segment>>, names: &[(&str, &str)]| Revision { segments, speakers: names.iter().map(|(id, name)| (id.to_string(), speaker(name))).collect(), ..revision("x", None) };
        history.update("a", change(None, &[("sp1", "سارا"), ("sp2", "Others")])).unwrap();
        assert_eq!(history.get("a").unwrap()["speakers"]["sp1"]["name"], "سارا");
        // Split the first segment and give everything to one speaker.
        let mut split = meeting.segments.clone();
        let tail = split[0].words.split_off(1);
        split.insert(1, Segment { id: "w2:split".into(), start_ms: 0., end_ms: 500.5, words: tail, speaker_id: None });
        for segment in &mut split { segment.speaker_id = Some("sp1".into()); }
        history.update("a", change(Some(split.clone()), &[("sp1", "سارا")])).unwrap();
        let saved = history.get("a").unwrap();
        assert_eq!((&saved["segments"], saved["speakers"].as_object().unwrap().len()), (&serde_json::to_value(&split).unwrap(), 1));
        let invalid = Err(HistoryError::InvalidInput);
        assert_eq!(history.update("a", change(Some(split.clone()), &[("sp2", "x")])), invalid, "unknown speaker");
        let mut reworded = split.clone();
        reworded[0].words[0].text = "other".into();
        assert_eq!(history.update("a", change(Some(reworded), &[("sp1", "x")])), invalid);
        assert_eq!(history.update("a", change(Some(split[1..].to_vec()), &[("sp1", "x")])), invalid);
        assert_eq!(history.update("missing", change(Some(split), &[("sp1", "x")])), Err(HistoryError::NotFound));
        for (id, name, color) in [("sp0", "a", "#7cc7ff"), ("x1", "a", "#7cc7ff"), ("sp1234567", "a", "#7cc7ff"), ("sp1", "", "#7cc7ff"), ("sp1", "a\nb", "#7cc7ff"), ("sp1", " a", "#7cc7ff"), ("sp1", &"a".repeat(61), "#7cc7ff"), ("sp1", "a", "red"), ("sp1", "a", "#7cc7fé")] {
            assert_eq!(check_speakers(&Speakers::from([(id.into(), Speaker { name: name.into(), color: color.into() })])), invalid, "{id} {name} {color}");
        }
        assert_eq!(check_speakers(&(1..=101).map(|i| (format!("sp{i}"), speaker("a"))).collect()), Err(HistoryError::TooLarge));
    }

    #[test]
    fn inputs_are_bounded() {
        let change = |edit: &dyn Fn(&mut NewSession)| { let mut s = session("a"); edit(&mut s); s.validate(1).err() };
        let invalid = Some(HistoryError::InvalidInput);
        assert_eq!(change(&|_| ()), None);
        for id in ["", "../x", &"a".repeat(65)] { assert_eq!(change(&|s| s.id = id.into()), invalid); }
        assert_eq!(change(&|s| s.title = "a".repeat(201)), invalid);
        assert_eq!(change(&|s| s.title = "a\nb".into()), invalid);
        assert_eq!(change(&|s| s.source = "other".into()), invalid);
        assert_eq!(change(&|s| s.language = "xx".into()), invalid);
        assert_eq!(change(&|s| s.duration_ms = -1), invalid);
        assert_eq!(change(&|s| s.segments.clear()), invalid);
        assert_eq!(change(&|s| s.segments[0].words.clear()), invalid);
        assert_eq!(change(&|s| s.segments[0].words[0].end_ms = -1.), invalid);
        assert_eq!(change(&|s| s.segments[0].words[0].text = "a".repeat(MAX_WORD + 1)), invalid);
        assert_eq!(change(&|s| s.segments[0].words = vec![word("w", "a", None); MAX_WORDS]), Some(HistoryError::TooLarge));
        assert_eq!(revision("x", Some(&"a".repeat(MAX_SUMMARY + 1))).validate().err(), Some(HistoryError::TooLarge));
        assert_eq!(revision(" ", None).validate().err(), invalid);
        let history = History::default();
        assert_eq!(history.list(&"a".repeat(201), 0, 1).err(), invalid);
        for limit in [0, 101] { assert_eq!(history.list("", 0, limit).err(), invalid); }
        assert_eq!(history.rename("a", "  ").err(), invalid);
    }

    #[test]
    fn unreadable_settings_leave_history_off_and_foreign_files_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("config")).unwrap();
        for text in ["", "{", "[]", r#"{"enabled":"yes"}"#] {
            std::fs::write(dir.path().join("config/history.json"), text).unwrap();
            assert!(!opened(&dir).0.lock().unwrap().consent.permits_new_storage());
        }
        let state = opened(&dir);
        let mut history = state.0.lock().unwrap();
        history.set_enabled(true).unwrap();
        history.set_enabled(false).unwrap();
        std::fs::write(dir.path().join("data/history/history.sqlite3"), b"not ours").unwrap();
        assert_eq!(history.set_enabled(true), Err(HistoryError::UnsafeLocation));
        assert!(!history.consent.permits_new_storage());
        assert_eq!(history.list("", 0, 1), Err(HistoryError::UnsafeLocation));
    }

    /// Sends real IPC messages from both windows through the registered commands.
    #[test]
    fn only_the_main_window_may_use_the_commands() {
        let dir = tempfile::tempdir().unwrap();
        let app = mock_builder().manage(opened(&dir))
            .invoke_handler(tauri::generate_handler![history_enabled, history_set_enabled, history_list, history_get, history_save, history_update, history_rename, history_delete])
            .build(mock_context(noop_assets())).unwrap();
        let window = |label: &str| tauri::WebviewWindowBuilder::new(&app, label, Default::default()).build().unwrap();
        let (main, captions) = (window("main"), window("captions"));
        let segments = serde_json::to_value(session("a").segments).unwrap();
        let calls = [
            ("history_enabled", json!({}), json!(false)),
            ("history_set_enabled", json!({"enabled": true}), json!(null)),
            ("history_save", json!({"session": {"id": "a", "title": "", "source": "live", "language": "", "durationMs": 1, "segments": segments, "speakers": {}}}), json!(null)),
            ("history_update", json!({"id": "a", "revision": {"edits": [], "editedText": "x", "summary": null, "segments": null, "speakers": {}}}), json!(null)),
            ("history_rename", json!({"id": "a", "title": "name"}), json!(null)),
            ("history_get", json!({"id": "a"}), json!({"id": "a", "title": "name", "source": "live", "language": "", "segments": segments, "edits": [], "speakers": {}, "summary": null})),
            ("history_delete", json!({"id": "a"}), json!(null)),
            ("history_list", json!({"query": "", "offset": 0, "limit": 10}), json!([])),
        ];
        for (command, body, expected) in calls {
            let request = || tauri::webview::InvokeRequest {
                cmd: command.into(), callback: tauri::ipc::CallbackFn(0), error: tauri::ipc::CallbackFn(1),
                url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }.parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(body.clone()), headers: Default::default(), invoke_key: INVOKE_KEY.into(),
            };
            assert_eq!(get_ipc_response(&captions, request()).map(|_| ()), Err(json!("unauthorized")), "{command}");
            assert_eq!(get_ipc_response(&main, request()).map(|body| body.deserialize::<Value>().unwrap()), Ok(expected), "{command}");
        }
    }
}
