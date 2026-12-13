//! Finds speakers in the audio of the current session. The model files are downloaded only by
//! `speakers_download`, which the interface calls after the user agrees to the host and size shown.
use crate::{authorize_command, export_file, CommandWindow, Controller};
use diarization::{Diarizer, Model, Polyvoice, Turn, MODELS};
use reqwest::{redirect::Policy, Client, StatusCode, Url};
use serde::Serialize;
use std::{path::{Path, PathBuf}, sync::atomic::{AtomicBool, Ordering}, time::Duration};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SpeakersError { Unauthorized, Busy, NoAudio, ModelsMissing, Offline, TimedOut, DownloadFailed, WrongFile, StorageFailed, DetectionFailed }

/// One download or detection at a time.
#[derive(Default)]
pub struct SpeakersState(AtomicBool);
struct Running<'a>(&'a AtomicBool);
impl SpeakersState {
    fn begin(&self) -> Result<Running<'_>, SpeakersError> {
        if self.0.swap(true, Ordering::AcqRel) { Err(SpeakersError::Busy) } else { Ok(Running(&self.0)) }
    }
}
impl Drop for Running<'_> { fn drop(&mut self) { self.0.store(false, Ordering::Release); } }

#[derive(Debug, Serialize)]
pub struct ModelInfo { ready: bool, host: String, bytes: u64 }
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeakerTurn { start_ms: u64, end_ms: u64, speaker: usize }
impl From<Turn> for SpeakerTurn {
    fn from(turn: Turn) -> Self { Self { start_ms: (turn.start * 1000.).round() as u64, end_ms: (turn.end * 1000.).round() as u64, speaker: turn.speaker } }
}

fn main_only<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), SpeakersError> {
    authorize_command(window.label(), CommandWindow::Main).map_err(|_| SpeakersError::Unauthorized)
}
fn folder<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, SpeakersError> {
    Ok(app.path().app_data_dir().map_err(|_| SpeakersError::StorageFailed)?.join("models"))
}
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, SpeakersError> + Send + 'static) -> Result<T, SpeakersError> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|_| SpeakersError::DetectionFailed)?
}
fn ready(folder: &Path) -> bool { MODELS.iter().all(|model| model.present(folder)) }

/// GitHub answers release downloads with a redirect to its own file host.
fn trusted(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|host| host == "github.com" || host.ends_with(".githubusercontent.com"))
}
fn client() -> Result<Client, SpeakersError> {
    // See ai/client.rs for the choice of provider.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    Client::builder().https_only(true)
        .redirect(Policy::custom(|attempt| if attempt.previous().len() <= 5 && trusted(attempt.url()) { attempt.follow() } else { attempt.error("unexpected redirect") }))
        .connect_timeout(Duration::from_secs(10)).read_timeout(Duration::from_secs(30)).timeout(Duration::from_secs(600))
        .user_agent(concat!("Bayan/", env!("CARGO_PKG_VERSION")))
        .build().map_err(|_| SpeakersError::DownloadFailed)
}
fn transport(error: reqwest::Error) -> SpeakersError {
    if error.is_redirect() { SpeakersError::DownloadFailed }
    else if error.is_timeout() { SpeakersError::TimedOut }
    else if error.is_connect() || error.is_request() { SpeakersError::Offline }
    else { SpeakersError::DownloadFailed }
}
/// Reads at most the expected size and returns the file only when its SHA-256 is the pinned one.
async fn fetch(client: &Client, model: &Model, url: &str) -> Result<Vec<u8>, SpeakersError> {
    let mut response = client.get(url).send().await.map_err(transport)?;
    if response.status() != StatusCode::OK { return Err(SpeakersError::DownloadFailed); }
    let mut bytes = Vec::with_capacity(model.size as usize);
    while let Some(chunk) = response.chunk().await.map_err(transport)? {
        if bytes.len() + chunk.len() > model.size as usize { return Err(SpeakersError::WrongFile); }
        bytes.extend_from_slice(&chunk);
    }
    if model.matches(&bytes) { Ok(bytes) } else { Err(SpeakersError::WrongFile) }
}

#[tauri::command]
pub async fn speakers_model<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>) -> Result<ModelInfo, SpeakersError> {
    main_only(&window)?;
    let folder = folder(&app)?;
    let host = Url::parse(MODELS[0].url).ok().and_then(|url| url.host_str().map(str::to_owned)).ok_or(SpeakersError::DownloadFailed)?;
    let ready = blocking(move || Ok(ready(&folder))).await?;
    Ok(ModelInfo { ready, host, bytes: MODELS.iter().map(|model| model.size).sum() })
}

#[tauri::command]
pub async fn speakers_download<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>) -> Result<(), SpeakersError> {
    main_only(&window)?;
    let state = app.state::<SpeakersState>();
    let _running = state.begin()?;
    let (folder, client) = (folder(&app)?, client()?);
    std::fs::create_dir_all(&folder).map_err(|_| SpeakersError::StorageFailed)?;
    for model in &MODELS {
        if model.present(&folder) { continue; }
        let bytes = fetch(&client, model, model.url).await?;
        export_file::save(&folder.join(model.name), &bytes).map_err(|_| SpeakersError::StorageFailed)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn speakers_detect<R: Runtime>(window: WebviewWindow<R>, app: AppHandle<R>) -> Result<Vec<SpeakerTurn>, SpeakersError> {
    main_only(&window)?;
    let folder = folder(&app)?;
    blocking(move || {
        let state = app.state::<SpeakersState>();
        let _running = state.begin()?;
        let controller = app.state::<Controller>();
        if controller.active.lock().map_err(|_| SpeakersError::DetectionFailed)?.is_some() { return Err(SpeakersError::Busy); }
        let samples = controller.audio.lock().map_err(|_| SpeakersError::NoAudio)?.whole().ok_or(SpeakersError::NoAudio)?;
        if !ready(&folder) { return Err(SpeakersError::ModelsMissing); }
        let turns = Polyvoice::load(&folder).and_then(|diarizer| diarizer.diarize(&samples)).map_err(|_| SpeakersError::DetectionFailed)?;
        Ok(turns.into_iter().map(SpeakerTurn::from).collect())
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::client::tests::{http, serve};
    use serde_json::json;
    use tauri::test::{mock_builder, mock_context, noop_assets};

    const ABC: Model = Model { name: "m", url: "", size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" };

    #[tokio::test]
    async fn only_the_pinned_bytes_are_accepted() {
        let (url, _requests) = serve(vec![http("200 OK", "x/y", "abc"), http("200 OK", "x/y", "abd"), http("200 OK", "x/y", "abcd"), http("200 OK", "x/y", "ab"), http("404 Not Found", "x/y", "abc")]);
        client().unwrap(); // installs the TLS provider
        let plain = Client::builder().no_proxy().build().unwrap();
        assert_eq!(fetch(&plain, &ABC, url.as_str()).await, Ok(b"abc".to_vec()));
        for expected in [SpeakersError::WrongFile, SpeakersError::WrongFile, SpeakersError::WrongFile, SpeakersError::DownloadFailed] {
            assert_eq!(fetch(&plain, &ABC, url.as_str()).await, Err(expected));
        }
        // The real client never uses plain http.
        assert!(fetch(&client().unwrap(), &ABC, url.as_str()).await.is_err());
    }

    #[test]
    fn downloads_stay_on_github() {
        let check = |url: &str| trusted(&Url::parse(url).unwrap());
        assert!(MODELS.iter().all(|model| check(model.url)));
        assert!(check("https://release-assets.githubusercontent.com/x"));
        for url in ["http://github.com/x", "https://github.com.example.org/x", "https://githubusercontent.com.evil.test/", "https://evilgithubusercontent.com/", "https://127.0.0.1/"] { assert!(!check(url), "{url}"); }
    }

    #[test]
    fn one_task_at_a_time_and_turns_use_milliseconds() {
        let state = SpeakersState::default();
        let running = state.begin().unwrap();
        assert_eq!(state.begin().err(), Some(SpeakersError::Busy));
        drop(running);
        assert!(state.begin().is_ok());
        assert_eq!(serde_json::to_value(SpeakerTurn::from(Turn { start: 0.31, end: 4.8904, speaker: 1 })).unwrap(), json!({"startMs": 310, "endMs": 4890, "speaker": 1}));
    }

    #[test]
    fn only_the_main_window_may_use_the_commands() {
        let app = mock_builder().manage(SpeakersState::default()).manage(Controller::default())
            .invoke_handler(tauri::generate_handler![speakers_model, speakers_download, speakers_detect]).build(mock_context(noop_assets())).unwrap();
        let window = |label: &str| tauri::WebviewWindowBuilder::new(&app, label, Default::default()).build().unwrap();
        let (main, captions) = (window("main"), window("captions"));
        let ask = |window: &WebviewWindow<tauri::test::MockRuntime>, command: &str| tauri::test::get_ipc_response(window, tauri::webview::InvokeRequest {
            cmd: command.into(), callback: tauri::ipc::CallbackFn(0), error: tauri::ipc::CallbackFn(1), url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }.parse().unwrap(),
            body: Default::default(), headers: Default::default(), invoke_key: tauri::test::INVOKE_KEY.into(),
        }).map(|body| body.deserialize::<serde_json::Value>().unwrap());
        for command in ["speakers_model", "speakers_download", "speakers_detect"] { assert_eq!(ask(&captions, command), Err(json!("unauthorized")), "{command}"); }
        let info = ask(&main, "speakers_model").unwrap();
        assert_eq!((&info["host"], &info["bytes"]), (&json!("github.com"), &json!(8_414_314)));
        assert_eq!(ask(&main, "speakers_detect"), Err(json!("no_audio")));
    }
}
