//! AI provider settings, API keys and the commands that use them.
//! The settings file never holds a key; keys live in the OS keychain only.
use crate::{authorize_command, export_file, CommandWindow};
use client::{is_local, parse_base_url, valid_model, Client, Reply};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeMap, io::Read, path::PathBuf, sync::{Arc, Mutex, MutexGuard}, time::Duration};
use tauri::{ipc::Channel, AppHandle, Manager, WebviewWindow};
use tokio::sync::Notify;

pub(crate) mod client;
mod summary;

/// Stable codes the interface localizes. They carry no server text, URL or key.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AiError {
    Unauthorized, InvalidInput, InvalidUrl, NotConfigured, ConsentRequired, KeychainFailed, SettingsFailed,
    Offline, BadKey, NoCredit, RateLimited, ModelMissing, TimedOut, TextTooLong, ResponseTooLarge, EmptyReply, Cancelled, RequestFailed,
}

const PRESETS: [(&str, &str); 5] = [
    ("ollama", "http://127.0.0.1:11434/v1"),
    ("lmstudio", "http://127.0.0.1:1234/v1"),
    ("openrouter", "https://openrouter.ai/api/v1"),
    ("openai", "https://api.openai.com/v1"),
    ("custom", ""),
];
const KEY_SERVICE: &str = "com.whoisgray.sttban.ai";
const MAX_TRANSCRIPT_BYTES: usize = 2 * 1024 * 1024;
const MAX_SETTINGS_BYTES: u64 = 64 * 1024;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Provider {
    /// Used by "custom" only; presets have a fixed address.
    base_url: String,
    model: String,
    /// Origin the saved key belongs to. A key is never sent to another origin.
    key_origin: Option<String>,
    /// Origin the user agreed to send transcript text to.
    confirmed_origin: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Settings { active: String, providers: BTreeMap<String, Provider> }
impl Default for Settings { fn default() -> Self { Self { active: "ollama".into(), providers: BTreeMap::new() } } }

fn origin(url: &Url) -> String { url.origin().ascii_serialization() }

fn preset(id: &str) -> Result<&'static str, AiError> {
    PRESETS.iter().find(|(name, _)| *name == id).map(|(_, url)| *url).ok_or(AiError::InvalidInput)
}

impl Settings {
    fn provider(&self, id: &str) -> Provider { self.providers.get(id).cloned().unwrap_or_default() }

    fn url(&self, id: &str) -> Result<Url, AiError> {
        let fixed = preset(id)?;
        let custom = self.provider(id).base_url;
        if fixed.is_empty() && custom.is_empty() { return Err(AiError::NotConfigured); }
        parse_base_url(if fixed.is_empty() { &custom } else { fixed })
    }

    /// Selects a provider and stores its address and model.
    fn select(&mut self, id: &str, base_url: &str, model: &str) -> Result<(), AiError> {
        let fixed = preset(id)?;
        if !model.is_empty() && !valid_model(model) { return Err(AiError::InvalidInput); }
        let mut provider = self.provider(id);
        if fixed.is_empty() && !base_url.trim().is_empty() {
            let url = parse_base_url(base_url)?;
            provider.base_url = url.to_string();
            if provider.confirmed_origin.as_ref().is_some_and(|o| *o != origin(&url)) { provider.confirmed_origin = None; }
        }
        provider.model = model.trim().into();
        self.providers.insert(id.into(), provider);
        self.active = id.into();
        Ok(())
    }

    /// What the webview may know: whether a key exists, never the key.
    fn view(&self) -> Value {
        let providers: Vec<Value> = PRESETS.iter().map(|(id, _)| {
            let provider = self.provider(id);
            let url = self.url(id).ok();
            let here = url.as_ref().map(origin);
            json!({
                "id": id, "baseUrl": url.as_ref().map(Url::as_str).unwrap_or_default(), "model": provider.model,
                "origin": here, "local": url.as_ref().is_some_and(is_local),
                "keySaved": here.is_some() && provider.key_origin == here,
                "confirmed": here.is_some() && provider.confirmed_origin == here,
            })
        }).collect();
        json!({"active": self.active, "providers": providers})
    }
}

#[derive(Default)]
pub struct AiState { path: Mutex<Option<PathBuf>>, settings: Mutex<Settings>, running: Mutex<Option<(String, Arc<Notify>)>> }

impl AiState {
    /// Loads saved settings; an unreadable file falls back to defaults, which need consent again.
    pub fn open(&self, path: PathBuf) {
        let mut text = String::new();
        let read = std::fs::File::open(&path).and_then(|file| file.take(MAX_SETTINGS_BYTES).read_to_string(&mut text));
        if let Some(settings) = read.ok().and_then(|_| serde_json::from_str::<Settings>(&text).ok()).filter(|s| preset(&s.active).is_ok()) {
            if let Ok(mut current) = self.settings.lock() { *current = settings; }
        }
        if let Ok(mut current) = self.path.lock() { *current = Some(path); }
    }

    fn settings(&self) -> Result<MutexGuard<'_, Settings>, AiError> { self.settings.lock().map_err(|_| AiError::SettingsFailed) }

    /// Changes are visible only after they are on disk.
    fn store(&self, current: &mut Settings, next: Settings) -> Result<(), AiError> {
        let path = self.path.lock().ok().and_then(|p| p.clone()).ok_or(AiError::SettingsFailed)?;
        let bytes = serde_json::to_vec_pretty(&next).map_err(|_| AiError::SettingsFailed)?;
        path.parent().map(std::fs::create_dir_all).transpose().and_then(|_| export_file::save(&path, &bytes)).map_err(|_| AiError::SettingsFailed)?;
        *current = next;
        Ok(())
    }

    fn save_provider(&self, id: &str, base_url: &str, model: &str, forget_key: impl FnOnce(&str, &str) -> Result<(), AiError>) -> Result<Value, AiError> {
        let mut current = self.settings()?;
        let mut next = current.clone();
        next.select(id, base_url, model)?;
        // The old server's key must neither follow to the new address nor stay behind unseen.
        let stale = next.provider(id).key_origin.filter(|saved| next.url(id).is_ok_and(|url| origin(&url) != *saved));
        if let Some(stale) = stale {
            forget_key(id, &stale)?;
            if let Some(provider) = next.providers.get_mut(id) { provider.key_origin = None; }
        }
        self.store(&mut current, next)?;
        Ok(current.view())
    }

    fn save_key(&self, id: &str, key: &str, write: impl FnOnce(&str, &str, &str) -> Result<(), AiError>) -> Result<Value, AiError> {
        // Printable ASCII only, because the key becomes an HTTP header; 1024 stays below Windows' credential limit.
        if key.len() > 1024 || !key.bytes().all(|b| b.is_ascii_graphic()) { return Err(AiError::InvalidInput); }
        let mut current = self.settings()?;
        let origin = origin(&current.url(id)?);
        let mut next = current.clone();
        write(id, &origin, key)?;
        next.providers.entry(id.into()).or_default().key_origin = (!key.is_empty()).then_some(origin);
        self.store(&mut current, next)?;
        Ok(current.view())
    }

    /// `expected` is the origin shown in the notice, so a concurrent change cannot redirect the consent.
    fn confirm(&self, id: &str, expected: &str) -> Result<Value, AiError> {
        let mut current = self.settings()?;
        if origin(&current.url(id)?) != expected { return Err(AiError::InvalidInput); }
        let mut next = current.clone();
        next.providers.entry(id.into()).or_default().confirmed_origin = Some(expected.into());
        self.store(&mut current, next)?;
        Ok(current.view())
    }

    /// Builds a client for the active provider. `sends_text` requires a chosen model and, for remote hosts, consent.
    fn client(&self, sends_text: bool, timeout: Duration, read_key: impl FnOnce(&str, &str) -> Result<String, AiError>) -> Result<Client, AiError> {
        let (id, url, provider) = { let settings = self.settings()?; (settings.active.clone(), settings.url(&settings.active)?, settings.provider(&settings.active)) };
        let here = origin(&url);
        if sends_text {
            if !is_local(&url) && provider.confirmed_origin.as_ref() != Some(&here) { return Err(AiError::ConsentRequired); }
            if provider.model.is_empty() { return Err(AiError::NotConfigured); }
        }
        let key = if provider.key_origin.as_ref() == Some(&here) { Some(read_key(&id, &here)?) } else { None };
        Client::new(url, key, provider.model, timeout)
    }

    fn start(&self, id: String) -> Result<Arc<Notify>, AiError> {
        let stop = Arc::new(Notify::new());
        // A newer request replaces one whose page is gone, for example after a reload.
        let previous = self.running.lock().map_err(|_| AiError::RequestFailed)?.replace((id, stop.clone()));
        if let Some((_, previous)) = previous { previous.notify_one(); }
        Ok(stop)
    }
    fn finish(&self, stop: &Arc<Notify>) {
        if let Ok(mut running) = self.running.lock() { if running.as_ref().is_some_and(|(_, s)| Arc::ptr_eq(s, stop)) { *running = None; } }
    }
    fn cancel(&self, id: &str) {
        if let Ok(running) = self.running.lock() { if let Some((_, stop)) = running.as_ref().filter(|(current, _)| current == id) { stop.notify_one(); } }
    }
}

fn keychain(id: &str, origin: &str) -> Result<keyring::v1::Entry, AiError> {
    keyring::v1::Entry::new(KEY_SERVICE, &format!("{id}|{origin}")).map_err(|_| AiError::KeychainFailed)
}
fn read_key(id: &str, origin: &str) -> Result<String, AiError> { keychain(id, origin)?.get_password().map_err(|_| AiError::KeychainFailed) }
fn write_key(id: &str, origin: &str, key: &str) -> Result<(), AiError> {
    if key.is_empty() { forget_key(id, origin) } else { keychain(id, origin)?.set_password(key).map_err(|_| AiError::KeychainFailed) }
}
fn forget_key(id: &str, origin: &str) -> Result<(), AiError> {
    match keychain(id, origin)?.delete_credential() { Ok(()) | Err(keyring::v1::Error::NoEntry) => Ok(()), Err(_) => Err(AiError::KeychainFailed) }
}

fn main_only(window: &WebviewWindow) -> Result<(), AiError> {
    authorize_command(window.label(), CommandWindow::Main).map_err(|_| AiError::Unauthorized)
}

/// Keychain and file access can block, for example on a system permission prompt.
async fn blocking<T: Send + 'static>(app: &AppHandle, work: impl FnOnce(&AiState) -> Result<T, AiError> + Send + 'static) -> Result<T, AiError> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || work(&app.state::<AiState>())).await.map_err(|_| AiError::RequestFailed)?
}
async fn active_client(app: &AppHandle, sends_text: bool, timeout: u64) -> Result<Client, AiError> {
    blocking(app, move |state| state.client(sends_text, Duration::from_secs(timeout), read_key)).await
}

#[tauri::command]
pub async fn ai_settings(window: WebviewWindow, app: AppHandle) -> Result<Value, AiError> {
    main_only(&window)?;
    blocking(&app, |state| Ok(state.settings()?.view())).await
}

#[tauri::command]
pub async fn ai_save_provider(window: WebviewWindow, app: AppHandle, provider: String, base_url: String, model: String) -> Result<Value, AiError> {
    main_only(&window)?;
    blocking(&app, move |state| state.save_provider(&provider, &base_url, &model, forget_key)).await
}

/// Saves a key in the OS keychain; an empty key deletes the saved one.
#[tauri::command]
pub async fn ai_save_key(window: WebviewWindow, app: AppHandle, provider: String, key: String) -> Result<Value, AiError> {
    main_only(&window)?;
    blocking(&app, move |state| state.save_key(&provider, &key, write_key)).await
}

#[tauri::command]
pub async fn ai_confirm_provider(window: WebviewWindow, app: AppHandle, provider: String, origin: String) -> Result<Value, AiError> {
    main_only(&window)?;
    blocking(&app, move |state| state.confirm(&provider, &origin)).await
}

#[tauri::command]
pub async fn ai_list_models(window: WebviewWindow, app: AppHandle) -> Result<Vec<String>, AiError> {
    main_only(&window)?;
    active_client(&app, false, 20).await?.models().await
}

/// Sends a fixed two-word prompt, because some providers list models without checking the key. No transcript text is sent.
#[tauri::command]
pub async fn ai_test_connection(window: WebviewWindow, app: AppHandle) -> Result<(), AiError> {
    main_only(&window)?;
    let configured = blocking(&app, |state| { let settings = state.settings()?; Ok(!settings.provider(&settings.active).model.is_empty()) }).await?;
    let client = active_client(&app, false, 60).await?;
    if !configured { client.models().await?; return Err(AiError::NotConfigured); }
    match client.chat("Reply with OK.", "Say OK", false).await { Ok(_) | Err(AiError::EmptyReply) => Ok(()), Err(error) => Err(error) }
}

#[tauri::command]
pub async fn ai_summarize(window: WebviewWindow, app: AppHandle, id: String, text: String, template: String, language: String, channel: Channel<Value>) -> Result<Value, AiError> {
    main_only(&window)?;
    if id.is_empty() || id.len() > 64 || text.trim().is_empty() { return Err(AiError::InvalidInput); }
    if text.len() > MAX_TRANSCRIPT_BYTES { return Err(AiError::TextTooLong); }
    let state = app.state::<AiState>();
    let stop = state.start(id)?;
    let work = async {
        let client = active_client(&app, true, 600).await?;
        summary::summarize(&client, &text, &template, &language, &mut |progress| { let _ = channel.send(json!(progress)); }).await
    };
    // Dropping the request closes its connection, which also stops generation on the server.
    let result = tokio::select! { result = work => result, _ = stop.notified() => Err(AiError::Cancelled) };
    state.finish(&stop);
    result.map(|Reply { text, truncated }| json!({"text": text, "truncated": truncated}))
}

#[tauri::command]
pub fn ai_cancel(window: WebviewWindow, state: tauri::State<'_, AiState>, id: String) -> Result<(), AiError> {
    main_only(&window)?;
    state.cancel(&id);
    Ok(())
}

pub async fn translate(app: &AppHandle, system: &str, text: &str) -> Result<String, AiError> {
    Ok(active_client(app, true, 60).await?.chat(system, text, true).await?.text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opened(dir: &tempfile::TempDir) -> AiState {
        let state = AiState::default();
        state.open(dir.path().join("nested/ai.json"));
        state
    }
    fn no_key(_: &str, _: &str) -> Result<String, AiError> { panic!("the keychain must not be read") }
    fn keep(_: &str, _: &str) -> Result<(), AiError> { panic!("no key should be deleted") }
    fn error(result: Result<Client, AiError>) -> Option<AiError> { result.err() }
    const T: Duration = Duration::from_secs(1);

    #[test]
    fn settings_survive_a_restart_and_never_contain_the_key() {
        let dir = tempfile::tempdir().unwrap();
        let state = opened(&dir);
        state.save_provider("openai", "https://ignored.example", "gpt-test", keep).unwrap();
        let view = state.save_key("openai", "sk-secret", |id, origin, key| { assert_eq!((id, origin, key), ("openai", "https://api.openai.com", "sk-secret")); Ok(()) }).unwrap();
        assert!(!view.to_string().contains("sk-secret"));
        assert!(!std::fs::read_to_string(dir.path().join("nested/ai.json")).unwrap().contains("sk-secret"));
        let view = opened(&dir).settings().unwrap().view();
        assert_eq!(view["active"], "openai");
        assert_eq!(view["providers"][3], json!({"id":"openai","baseUrl":"https://api.openai.com/v1","model":"gpt-test","origin":"https://api.openai.com","local":false,"keySaved":true,"confirmed":false}));
        assert_eq!(state.save_key("openai", "", |_, _, _| Ok(())).unwrap()["providers"][3]["keySaved"], false);
        for bad in ["a b", "a\nb", "کلید", &"a".repeat(1025)] { assert_eq!(state.save_key("openai", bad, |_, _, _| panic!()), Err(AiError::InvalidInput)); }
    }

    #[test]
    fn unreadable_settings_fall_back_to_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ai.json");
        for text in ["{", r#"{"active":"unknown"}"#, "[]"] {
            std::fs::write(&path, text).unwrap();
            let state = AiState::default();
            state.open(path.clone());
            assert_eq!(*state.settings().unwrap(), Settings::default());
        }
        assert_eq!(AiState::default().save_provider("ollama", "", "m", keep), Err(AiError::SettingsFailed));
    }

    #[test]
    fn text_needs_a_model_and_remote_text_needs_consent() {
        let dir = tempfile::tempdir().unwrap();
        let state = opened(&dir);
        assert_eq!(error(state.client(true, T, no_key)), Some(AiError::NotConfigured));
        assert_eq!(error(state.client(false, T, no_key)), None);
        state.save_provider("ollama", "", "gemma", keep).unwrap();
        assert_eq!(error(state.client(true, T, no_key)), None);
        state.save_provider("openrouter", "", "some/model", keep).unwrap();
        assert_eq!(error(state.client(true, T, no_key)), Some(AiError::ConsentRequired));
        assert_eq!(state.confirm("openrouter", "https://elsewhere.example"), Err(AiError::InvalidInput));
        state.confirm("openrouter", "https://openrouter.ai").unwrap();
        assert_eq!(error(state.client(true, T, no_key)), None);
        // One confirmation covers one provider only.
        state.save_provider("openai", "", "gpt", keep).unwrap();
        assert_eq!(error(state.client(true, T, no_key)), Some(AiError::ConsentRequired));
    }

    #[test]
    fn a_new_custom_host_loses_the_old_key_and_consent() {
        let dir = tempfile::tempdir().unwrap();
        let state = opened(&dir);
        assert_eq!(state.save_provider("custom", "http://example.com/v1", "m", keep), Err(AiError::InvalidUrl));
        state.save_provider("custom", "", "", keep).unwrap();
        assert_eq!(error(state.client(false, T, no_key)), Some(AiError::NotConfigured));
        state.save_provider("custom", "https://one.example/v1", "m", keep).unwrap();
        state.save_key("custom", "k", |_, _, _| Ok(())).unwrap();
        state.confirm("custom", "https://one.example").unwrap();
        assert_eq!(error(state.client(true, T, |id, origin| { assert_eq!((id, origin), ("custom", "https://one.example")); Ok("k".into()) })), None);
        // Same server, other path: both stay.
        state.save_provider("custom", "https://one.example/api", "m", keep).unwrap();
        // If the old key cannot be deleted nothing changes.
        assert_eq!(state.save_provider("custom", "https://two.example/v1", "m", |_, _| Err(AiError::KeychainFailed)), Err(AiError::KeychainFailed));
        assert_eq!(state.settings().unwrap().url("custom").unwrap().as_str(), "https://one.example/api");
        let mut deleted = None;
        state.save_provider("custom", "https://two.example/v1", "m", |_, origin| { deleted = Some(origin.to_owned()); Ok(()) }).unwrap();
        assert_eq!(deleted.as_deref(), Some("https://one.example"));
        assert_eq!(error(state.client(true, T, no_key)), Some(AiError::ConsentRequired));
        assert_eq!(error(state.client(false, T, no_key)), None);
    }

    #[tokio::test]
    async fn cancel_matches_the_running_request_only() {
        let state = AiState::default();
        let first = state.start("one".into()).unwrap();
        state.cancel("other");
        assert!(tokio::time::timeout(Duration::from_millis(20), first.notified()).await.is_err());
        state.cancel("one");
        first.notified().await;
        let second = state.start("two".into()).unwrap();
        let third = state.start("three".into()).unwrap();
        second.notified().await;
        state.finish(&second);
        assert!(state.running.lock().unwrap().is_some());
        state.finish(&third);
        assert!(state.running.lock().unwrap().is_none());
    }

    /// Touches the real OS keychain with a throwaway entry, so it runs only on request.
    #[test]
    #[ignore]
    fn os_keychain_round_trip() {
        let (id, origin) = ("test", format!("https://test-{}.invalid", std::process::id()));
        write_key(id, &origin, "throwaway").unwrap();
        assert_eq!(read_key(id, &origin).unwrap(), "throwaway");
        write_key(id, &origin, "").unwrap();
        assert_eq!(read_key(id, &origin), Err(AiError::KeychainFailed));
        forget_key(id, &origin).unwrap();
    }
}
