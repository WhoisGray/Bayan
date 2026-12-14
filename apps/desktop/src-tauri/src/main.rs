#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use asr_native::{parallel::{Piece, Splitter}, Command, Event, Response, Word, Worker};
use serde::Serialize;
use serde_json::{json, Value};
use std::{path::{Path, PathBuf}, sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, thread, time::Duration};
use tauri::{AppHandle, Manager, State, ipc::Channel};

mod ai;
mod captions;
mod dictation;
mod export_file;
mod history;
mod live_pcm;
mod meeting;
mod system_audio;
mod session_audio;
mod speakers;
use captions::translate_caption;
use session_audio::SessionAudio;

#[derive(Clone, Copy)]
enum CommandWindow { Main, Captions, Dictation }

fn authorize_command(label: &str, allowed: CommandWindow) -> Result<(), String> {
    let expected = match allowed { CommandWindow::Main => "main", CommandWindow::Captions => "captions", CommandWindow::Dictation => "dictation" };
    if label == expected { Ok(()) } else { Err("Command not authorized for this window".into()) }
}

type Audio = Arc<Mutex<SessionAudio>>;

/// Loaded model kept between sessions; a session takes it out and returns it with `release`.
type SharedWorker = Arc<Mutex<Option<Worker>>>;

#[derive(Default)]
struct Controller { active: Arc<Mutex<Option<Arc<AtomicBool>>>>, audio: Audio, captions: Mutex<CaptionBridge>, worker: SharedWorker,
    /// Noise reduction before recognition, for the sessions started after it changes.
    denoise: AtomicBool }

#[derive(Default)]
struct CaptionBridge { main: Option<(String, Channel<Value>)>, widget: Option<(String, Channel<Value>)>, last_revision: Option<u64>, epoch: u64 }

// JSON numbers must remain exactly representable by the JavaScript receiver.
const CAPTION_MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

impl CaptionBridge {
    fn register_main(&mut self, id: String, channel: Channel<Value>) -> Result<(), String> {
        let epoch = self.epoch.checked_add(1).filter(|epoch| *epoch <= CAPTION_MAX_SAFE_INTEGER)
            .ok_or("Caption epoch exhausted")?;
        self.epoch = epoch;
        self.main = Some((id, channel));
        self.last_revision = None;
        Ok(())
    }
}

fn valid_caption_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn validate_caption_snapshot(snapshot: &Value) -> Result<(), String> {
    if serde_json::to_vec(snapshot).map_err(|e| e.to_string())?.len() > 16384 {
        return Err("Caption snapshot too large".into());
    }
    Ok(())
}

#[tauri::command]
fn caption_register(window: tauri::WebviewWindow, state: State<'_, Controller>, id: String, channel: Channel<Value>) -> Result<(), String> {
    if !valid_caption_id(&id) { return Err("Invalid caption registration".into()); }
    let notify = {
        let mut bridge = state.captions.lock().map_err(|_| "Caption bridge unavailable")?;
        match window.label() {
            "main" => { bridge.register_main(id, channel)?; if bridge.widget.is_some() { bridge.main.as_ref().map(|(_, c)| c.clone()) } else { None } },
            "captions" => { bridge.widget = Some((id, channel)); bridge.main.as_ref().map(|(_, c)| c.clone()) },
            _ => return Err("Command not authorized for this window".into()),
        }
    };
    if let Some(channel) = notify { let _ = channel.send(json!({"type":"ready"})); }
    Ok(())
}

#[tauri::command]
fn caption_unregister(window: tauri::WebviewWindow, state: State<'_, Controller>, id: String) -> Result<(), String> {
    if !valid_caption_id(&id) { return Err("Invalid caption registration".into()); }
    let mut bridge = state.captions.lock().map_err(|_| "Caption bridge unavailable")?;
    let slot = match window.label() { "main" => &mut bridge.main, "captions" => &mut bridge.widget, _ => return Err("Command not authorized for this window".into()) };
    if slot.as_ref().is_some_and(|(current, _)| current == &id) { *slot = None; }
    Ok(())
}

fn caption_revision_is_newer(last: Option<u64>, revision: u64) -> bool {
    last.is_none_or(|last| revision > last)
}

#[tauri::command]
fn caption_publish(window: tauri::WebviewWindow, state: State<'_, Controller>, id: String, revision: u64, snapshot: Value) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    validate_caption_snapshot(&snapshot)?;
    caption_publish_to_bridge(&state.captions, &id, revision, snapshot)
}

// Kept separate so a controllably stalled Channel can exercise the real locking path.
fn caption_publish_to_bridge(captions: &Mutex<CaptionBridge>, id: &str, revision: u64, snapshot: Value) -> Result<(), String> {
    if revision > CAPTION_MAX_SAFE_INTEGER { return Err("Invalid caption revision".into()); }
    let mut bridge = captions.lock().map_err(|_| "Caption bridge unavailable")?;
    if !bridge.main.as_ref().is_some_and(|(current, _)| current == id) {
        return Err("Caption registration is no longer active".into());
    }
    if !caption_revision_is_newer(bridge.last_revision, revision) { return Ok(()); }
    // Keep the lock through send: checking under the lock and sending after releasing it
    // would still allow an older snapshot to overtake a newer one.
    if let Some((_, channel)) = bridge.widget.as_ref() {
        channel.send(json!({"type": "snapshot", "epoch": bridge.epoch, "revision": revision, "snapshot": snapshot})).map_err(|e| e.to_string())?;
    }
    bridge.last_revision = Some(revision);
    Ok(())
}

#[tauri::command]
fn caption_use_original(window: tauri::WebviewWindow, state: State<'_, Controller>) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Captions)?;
    let channel = state.captions.lock().map_err(|_| "Caption bridge unavailable")?.main.as_ref().map(|(_, c)| c.clone());
    if let Some(channel) = channel { channel.send(json!({"type":"use-original"})).map_err(|e| e.to_string())?; }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo { os: &'static str, architecture: &'static str, logical_cores: usize, engine_ready: bool }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FfmpegStatus { available: bool, version: Option<String> }

/// Reports whether the optional ffmpeg converter was found. The path is not sent to the webview.
#[tauri::command]
fn ffmpeg_status(window: tauri::WebviewWindow) -> Result<FfmpegStatus, String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    Ok(match sttban_file_audio::ffmpeg::probe() {
        Some(info) => FfmpegStatus { available: true, version: Some(info.version) },
        None => FfmpegStatus { available: false, version: None },
    })
}

/// Extensions offered by the file picker. Native decoding covers the first group; the
/// second group needs ffmpeg, as does Opus, and anything else ffmpeg can read.
const FILE_EXTENSIONS: &[&str] = &[
    "wav", "wave", "mp3", "mp2", "m4a", "m4b", "aac", "flac", "ogg", "oga", "mp4", "mov", "mkv", "mka", "caf", "aif", "aiff",
    "opus", "webm", "wma", "wmv", "amr", "awb", "ac3", "eac3", "dts", "ape", "wv", "mpc", "tta", "gsm", "3gp", "3g2", "avi", "flv", "m4v", "ts", "mts", "m2ts", "ra", "au", "snd", "spx", "weba",
];

/// Saves an export through a native save dialog. The webview supplies only a suggested file
/// name and the text; the destination is chosen by the user in the dialog.
#[tauri::command]
async fn save_export(window: tauri::WebviewWindow, name: String, content: String) -> Result<bool, String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    const MAX_BYTES: usize = 64 * 1024 * 1024;
    const FORMATS: &[&str] = &["txt", "srt", "vtt", "json", "csv", "tsv", "md"];
    if content.len() > MAX_BYTES { return Err("The export is too large".into()); }
    let suggested = Path::new(&name).file_name().and_then(|n| n.to_str()).ok_or("Invalid file name")?.to_string();
    let extension = Path::new(&suggested).extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    if !FORMATS.contains(&extension.as_str()) { return Err("Unsupported export format".into()); }
    tauri::async_runtime::spawn_blocking(move || -> Result<bool, String> {
        let Some(target) = rfd::FileDialog::new().set_file_name(&suggested).add_filter("Export", &[extension.as_str()]).save_file() else { return Ok(false) };
        // Spreadsheet applications need a byte-order mark to read Persian text as UTF-8.
        let bytes = if extension == "csv" || extension == "tsv" { format!("\u{feff}{content}") } else { content }.into_bytes();
        export_file::save(&target, &bytes).map_err(|e| format!("Could not save the file: {e}"))?;
        Ok(true)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn runtime_info(window: tauri::WebviewWindow) -> Result<RuntimeInfo, String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    Ok(RuntimeInfo { os: std::env::consts::OS, architecture: std::env::consts::ARCH,
        logical_cores: thread::available_parallelism().map(|n| n.get()).unwrap_or(1), engine_ready: true })
}

/// Hides the main window; Bayan stays reachable from the tray icon.
fn hide_main(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let _ = window.hide();
    // As when closing quits: no other recording goes on behind a hidden window.
    if !app.state::<dictation::Dictation>().is_active() {
        if let Some(stop) = app.state::<Controller>().active.lock().ok().and_then(|active| active.clone()) { stop.store(true, Ordering::Relaxed); }
    }
}
/// The answer to a close request: quit, or keep running behind the tray icon.
#[tauri::command]
fn close_main(window: tauri::WebviewWindow, app: AppHandle, quit: bool) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    if quit { app.exit(0) } else { hide_main(&app) }
    Ok(())
}
/// Opens the fixed release page in the system browser; the page itself never supplies a URL.
#[tauri::command]
fn open_releases(window: tauri::WebviewWindow) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    let opener = if cfg!(target_os = "macos") { "/usr/bin/open" } else if cfg!(windows) { "explorer" } else { "xdg-open" };
    std::process::Command::new(opener).arg("https://github.com/WhoisGray/Bayan/releases/latest").spawn().map(drop).map_err(|_| "open_failed".to_string())
}

/// `code` is a stable identifier the interface localizes; `message` is an English
/// fallback and carries the raw detail for errors.
fn status(channel: &Channel<Value>, state: &str, code: &str, message: &str) {
    let _ = channel.send(json!({"type":"status", "payload":{"state":state,"code":code,"message":message}}));
}
fn words(words: Vec<Word>) -> Vec<Value> {
    words.into_iter().map(|w| json!({"text":w.text,"start":w.start,"end":w.end,"join":w.join})).collect()
}
/// `speaker` is the stream's number when each stream is one person.
fn emit_events(channel: &Channel<Value>, events: Vec<Event>, speaker: Option<usize>) {
    for event in events {
        let event = match event {
            Event::Commit(w) => json!({"type":"commit","words":words(w)}),
            Event::Partial { open, tail } => json!({"type":"partial","open":words(open),"tail":words(tail)}),
            Event::Language(lang) => json!({"type":"language","lang":lang}),
            Event::Eou { at, p } => json!({"type":"eou","at":at,"p":p}),
        };
        let mut message = json!({"type":"event", "payload":event});
        if let Some(speaker) = speaker { message["speaker"] = speaker.into(); }
        let _ = channel.send(message);
    }
}
fn model_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let base = app.path().resource_dir().map_err(|e| e.to_string())?.join("models");
    let mut asr = base.join("en-fa.tzf.gz");
    let mut vad = base.join("silero_vad.onnx.gz");
    if cfg!(debug_assertions) && !asr.exists() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../vendor/tinyasr/models");
        asr = root.join("en-fa.tzf.gz"); vad = root.join("silero_vad.onnx.gz");
    }
    Ok((asr, vad))
}
fn response(worker: &Worker) -> Result<Response, String> {
    match worker.responses.recv() { Ok(Response::Error(e)) => Err(e), Ok(r) => Ok(r), Err(_) => Err("Recognition worker stopped unexpectedly".into()) }
}
fn load_worker(app: &AppHandle) -> Result<Worker, String> {
    let (asr, vad) = model_paths(app)?;
    let threads = thread::available_parallelism().map(|n| n.get().min(4)).unwrap_or(1);
    let worker = Worker::spawn_pinned(asr, vad, threads);
    if !matches!(response(&worker)?, Response::Ready { .. }) { return Err("Unexpected worker response while loading".into()); }
    Ok(worker)
}
/// Take the shared loaded worker (waiting for a background load in progress), or load one, and start one or two streams.
/// The worker is kept in `held` so the caller can return it with `release` whatever the outcome.
fn start_worker<'a>(app: &AppHandle, shared: &SharedWorker, language: &str, streams: usize, held: &'a mut Option<Worker>) -> Result<&'a Worker, String> {
    let pooled = shared.lock().map_err(|_| "Recognition worker unavailable")?.take();
    let worker = held.insert(match pooled { Some(worker) => worker, None => load_worker(app)? });
    worker.commands.send(Command::Denoise(app.state::<Controller>().denoise.load(Ordering::Relaxed))).map_err(|e| e.to_string())?;
    if !matches!(response(worker)?, Response::Selected) { return Err("Could not start recognition".into()); }
    for stream in 0..streams {
        select(worker, (streams > 1).then_some(stream))?;
        worker.commands.send(Command::Start { language: language.into(), beam: 1 }).map_err(|e| e.to_string())?;
        if !matches!(response(worker)?, Response::Started) { return Err("Could not start recognition".into()); }
    }
    Ok(worker)
}
/// Discard any open stream and keep the worker for the next session; drop it if it no longer answers.
fn release(shared: &SharedWorker, worker: Worker) {
    let reset = worker.commands.send(Command::Cancel).is_ok()
        && matches!(worker.responses.recv_timeout(Duration::from_secs(10)), Ok(Response::Cancelled));
    if reset { if let Ok(mut slot) = shared.lock() { *slot = Some(worker); } }
}
fn select(worker: &Worker, speaker: Option<usize>) -> Result<(), String> {
    let Some(stream) = speaker else { return Ok(()) };
    worker.commands.send(Command::Stream(stream)).map_err(|e| e.to_string())?;
    match response(worker)? { Response::Selected => Ok(()), _ => Err("Unexpected recognition response".into()) }
}
fn push(worker: &Worker, channel: &Channel<Value>, speaker: Option<usize>, samples: Vec<f32>) -> Result<(), String> {
    select(worker, speaker)?;
    worker.commands.send(Command::Push(samples)).map_err(|e| e.to_string())?;
    match response(worker)? { Response::Events(events) => { emit_events(channel, events, speaker); Ok(()) }, _ => Err("Unexpected recognition response".into()) }
}
fn finish(worker: &Worker, channel: &Channel<Value>, speaker: Option<usize>) -> Result<(), String> {
    select(worker, speaker)?;
    worker.commands.send(Command::Finish).map_err(|e| e.to_string())?;
    match response(worker)? { Response::Finished(events) => emit_events(channel, events, speaker), _ => return Err("Could not finalize recognition".into()) }
    Ok(())
}
fn finish_both(worker: &Worker, channel: &Channel<Value>) -> Result<(), String> {
    finish(worker, channel, Some(0))?;
    finish(worker, channel, Some(1))
}
fn begin(state: &Controller, language: &str) -> Result<Arc<AtomicBool>, String> {
    if !["auto", "en", "fa"].contains(&language) { return Err("Unsupported language".into()); }
    let mut active = state.active.lock().map_err(|_| "Controller unavailable")?;
    if active.is_some() { return Err("A transcription is already active".into()); }
    let stop = Arc::new(AtomicBool::new(false)); *active = Some(stop.clone()); Ok(stop)
}
#[derive(Clone, Copy, PartialEq)]
enum Source { File { channels: bool }, Microphone, System, Meeting }

fn audio_progress(audio: &SessionAudio, growing: bool) -> Value {
    json!({
        "seconds":audio.seconds(), "truncated":audio.truncated(),
        "peaks":audio.peaks(1200), "growing":growing && !audio.truncated()
    })
}

/// Reports its progress to `channel`, if given.
fn capture_live(channel: Option<&Channel<Value>>, source: Source, stop: &AtomicBool, mut consume: impl FnMut(Vec<f32>) -> Result<(), String>) -> Result<(), String> {
    let status = |state, code, message| if let Some(channel) = channel { status(channel, state, code, message) };
    status("loading", if source == Source::System { "starting_system" } else { "starting_microphone" }, "Opening audio capture");
    #[cfg(any(target_os="macos", target_os="linux"))]
    if source == Source::System {
        let mut first = true;
        return system_audio::capture(stop, |samples| {
            if first { status("recording", "system_audio", "Listening to system audio"); first = false; }
            consume(samples)
        });
    }
    #[cfg(target_os="windows")]
    let capture = if source == Source::System { audio_processing::Capture::system_output()? } else { audio_processing::Capture::start(None)? };
    #[cfg(not(target_os="windows"))]
    let capture = audio_processing::Capture::start(None)?;
    status("recording", if source == Source::System { "system_audio" } else { "recording" }, "Recording");
    while !stop.load(Ordering::Relaxed) {
        match capture.events.recv_timeout(Duration::from_millis(100)) {
            Ok(audio_processing::CaptureEvent::Samples(samples)) => consume(samples)?,
            Ok(audio_processing::CaptureEvent::Error(e)) => return Err(e),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => (),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                capture.join()?;
                return Err("Audio capture ended unexpectedly".into());
            }
        }
    }
    capture.request_stop();
    for event in &capture.events {
        match event {
            audio_processing::CaptureEvent::Samples(samples) => consume(samples)?,
            audio_processing::CaptureEvent::Error(e) => return Err(e),
        }
    }
    capture.join()
}

/// Keeps decoded samples for playback and reports how much of the file is ready.
fn keep_audio<'a>(channel: &'a Channel<Value>, audio: &'a Audio, stop: &'a AtomicBool) -> impl FnMut(&[f32]) -> Result<(), String> + 'a {
    let mut last_update = None;
    move |samples| {
        if stop.load(Ordering::Relaxed) { return Err("Transcription cancelled".into()); }
        let progress = {
            let mut audio = audio.lock().map_err(|_| "Audio unavailable")?;
            audio.push(samples);
            if last_update.is_none_or(|last: std::time::Instant| last.elapsed() >= Duration::from_millis(350)) {
                last_update = Some(std::time::Instant::now());
                Some(audio_progress(&audio, true))
            } else { None }
        };
        if let Some(progress) = progress { let _ = channel.send(json!({"type":"audio", "payload":progress})); }
        Ok(())
    }
}
fn file_status(channel: &Channel<Value>, ffmpeg: bool) {
    let code = if ffmpeg { "transcribing_ffmpeg" } else { "transcribing_file" };
    status(channel, "processing", code, "Transcribing file");
}

fn transcribe_path(app: &AppHandle, channel: &Channel<Value>, path: &Path, language: &str, audio: &Audio, stop: &AtomicBool, shared: &SharedWorker, held: &mut Option<Worker>, channels: bool) -> Result<(), String> {
    let split = channels && sttban_file_audio::separate_channels(path, || !stop.load(Ordering::Relaxed))?;
    if channels && !split { let _ = channel.send(json!({"type":"notice", "payload":"channels_joined"})); }
    // Start the decoder before model loading. Bounded read-ahead makes the first audio immediately playable.
    let (sender, receiver) = std::sync::mpsc::sync_channel::<(Option<usize>, Vec<f32>)>(256);
    let converted = AtomicBool::new(false);
    thread::scope(|scope| {
        let converted = &converted;
        let decoder = scope.spawn(move || {
            let on_backend = |backend| converted.store(backend == sttban_file_audio::Backend::Ffmpeg, Ordering::Relaxed);
            let mut keep = keep_audio(channel, audio, stop);
            let send = |speaker, samples: &[f32]| sender.send((speaker, samples.to_vec())).map_err(|_| "Transcription cancelled".to_string());
            if split {
                sttban_file_audio::decode_split(path, on_backend, |left, right| {
                    // Playback uses the same mix as without this option.
                    keep(&left.iter().zip(right).map(|(l, r)| (l + r) / 2.).collect::<Vec<_>>())?;
                    send(Some(0), left)?;
                    send(Some(1), right)
                })
            } else {
                sttban_file_audio::decode_auto(path, on_backend, |samples| { keep(samples)?; send(None, samples) })
            }
        });
        let recognition: Result<(), String> = (|| {
            let worker = start_worker(app, shared, language, if split { 2 } else { 1 }, held)?;
            let mut reported = None;
            for (speaker, samples) in &receiver {
                if stop.load(Ordering::Relaxed) { return Err("Transcription cancelled".into()); }
                let ffmpeg = converted.load(Ordering::Relaxed);
                if reported != Some(ffmpeg) {
                    file_status(channel, ffmpeg);
                    reported = Some(ffmpeg);
                }
                push(worker, channel, speaker, samples)?;
            }
            Ok(())
        })();
        drop(receiver);
        let decoded = decoder.join().map_err(|_| "Audio decoder stopped unexpectedly")?;
        recognition?;
        decoded?;
        status(channel, "processing", "finalizing", "Finalizing transcript");
        let worker = held.as_ref().ok_or("Recognition worker unavailable")?;
        if split { finish_both(worker, channel) } else { finish(worker, channel, None) }
    })
}

/// Recognizes pieces of the file as they are decoded, on `workers` threads; see `asr_native::parallel`.
fn transcribe_path_parallel(app: &AppHandle, channel: &Channel<Value>, path: &Path, language: &str, audio: &Audio, stop: &AtomicBool, shared: &SharedWorker, held: &mut Option<Worker>, workers: usize) -> Result<(), String> {
    // One queued piece per worker bounds the memory held for read-ahead.
    let (sender, receiver) = std::sync::mpsc::sync_channel::<Piece>(workers);
    let denoise = app.state::<Controller>().denoise.load(Ordering::Relaxed);
    let converted = AtomicBool::new(false);
    thread::scope(|scope| {
        let converted = &converted;
        let decoder = scope.spawn(move || {
            let closed = |_| "Transcription cancelled".to_string();
            let mut splitter = Splitter::default();
            // No stream is opened in Fast mode, so the sound is cleaned here; the kept audio stays as recorded.
            let mut denoiser = denoise.then(asr_native::Denoiser::default);
            let mut keep = keep_audio(channel, audio, stop);
            let on_backend = |backend| converted.store(backend == sttban_file_audio::Backend::Ffmpeg, Ordering::Relaxed);
            sttban_file_audio::decode_auto(path, on_backend, |samples| {
                keep(samples)?;
                let cleaned = denoiser.as_mut().map(|denoiser| denoiser.process(samples));
                splitter.push(cleaned.as_deref().unwrap_or(samples)).into_iter().try_for_each(|piece| sender.send(piece).map_err(closed))
            })?;
            if let Some(denoiser) = denoiser { splitter.push(&denoiser.finish()).into_iter().try_for_each(|piece| sender.send(piece).map_err(closed))?; }
            splitter.finish().into_iter().try_for_each(|piece| sender.send(piece).map_err(closed))
        });
        let recognition: Result<(), String> = (|| {
            // No stream is opened: only the worker's loaded models are used.
            let models = start_worker(app, shared, language, 0, held)?.models.get().ok_or("Recognition worker unavailable")?;
            file_status(channel, converted.load(Ordering::Relaxed));
            // `transcribe` owns the receiver, so a failure also releases the decoder.
            asr_native::parallel::transcribe(models, language, workers, receiver, stop, |event| emit_events(channel, vec![event], None))
        })();
        let decoded = decoder.join().map_err(|_| "Audio decoder stopped unexpectedly")?;
        recognition?;
        decoded
    })
}

fn launch(app: AppHandle, channel: Channel<Value>, active: Arc<Mutex<Option<Arc<AtomicBool>>>>, audio: Audio, shared: SharedWorker, stop: Arc<AtomicBool>, language: String, source: Source, workers: usize) {
    thread::spawn(move || {
        let mut began = false;
        let mut held = None;
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<(), String> {
            let path = if matches!(source, Source::File { .. }) {
                status(&channel, "loading", "choose_file", "Choose an audio or video file");
                match rfd::FileDialog::new().add_filter("Audio and video", FILE_EXTENSIONS).pick_file() {
                    Some(path) => Some(path), None => return Ok(())
                }
            } else { None };
            if stop.load(Ordering::Relaxed) { return Ok(()); }
            began = true;
            audio.lock().map_err(|_| "Audio unavailable")?.clear();
            let name = path.as_ref().and_then(|p| p.file_name()).map(|n| n.to_string_lossy());
            let kind = match source { Source::File { .. } => "file", Source::System => "system", Source::Microphone => "live", Source::Meeting => "meeting" };
            let _ = channel.send(json!({"type":"start", "payload":{"kind":kind, "name":name}}));
            status(&channel, "loading", "loading_model", "Loading the speech model");
            if let Some(path) = path {
                let channels = source == Source::File { channels: true };
                let started = std::time::Instant::now();
                // Separate channels need two live streams, so Fast mode does not apply to them.
                if channels || workers == 0 {
                    return transcribe_path(&app, &channel, &path, &language, &audio, &stop, &shared, &mut held, channels);
                }
                let result = transcribe_path_parallel(&app, &channel, &path, &language, &audio, &stop, &shared, &mut held, workers);
                if result.is_ok() {
                    // Wall time from the file choice to the last word, model loading and decoding included.
                    let (audio_seconds, truncated) = audio.lock().map(|a| (a.seconds(), a.truncated())).unwrap_or((0.0, true));
                    let _ = channel.send(json!({"type":"stats", "payload":{
                        "workers":workers, "seconds":started.elapsed().as_secs_f64(),
                        "audioSeconds":audio_seconds, "audioComplete":!truncated}}));
                }
                return result;
            }
            if source == Source::Meeting {
                let worker = start_worker(&app, &shared, &language, 2, &mut held)?;
                let recorded = meeting::record(&stop, |speaker, sink| {
                    // The microphone reports the progress for both.
                    if speaker == 0 { capture_live(Some(&channel), Source::Microphone, &stop, sink) } else { capture_live(None, Source::System, &stop, sink) }
                }, |speaker, start, samples| {
                    audio.lock().map_err(|_| "Audio unavailable")?.mix(start, &samples);
                    push(worker, &channel, Some(speaker), samples)
                });
                status(&channel, "processing", "finalizing", "Finalizing transcript");
                return recorded.and(finish_both(worker, &channel));
            }
            let worker = start_worker(&app, &shared, &language, 1, &mut held)?;
            if stop.load(Ordering::Relaxed) { return finish(worker, &channel, None); }
            let consume = |samples: Vec<f32>| {
                if source == Source::Microphone { audio.lock().map_err(|_| "Audio unavailable")?.push(&samples); }
                push(&worker, &channel, None, samples)
            };
            let mut pcm = live_pcm::LivePcm::default();
            let captured = capture_live(Some(&channel), source, &stop, |samples| pcm.feed(&samples, &consume));
            status(&channel, "processing", "finalizing", "Finalizing transcript");
            let tail = pcm.flush(consume);
            let finalized = finish(worker, &channel, None);
            captured.and(tail).and(finalized)
        }));
        if began && source != Source::System {
            let progress = audio.lock().ok().map(|audio| audio_progress(&audio, false));
            if let Some(progress) = progress { let _ = channel.send(json!({"type":"audio", "payload":progress})); }
        }
        if source == Source::System {
            if let Some(widget) = app.get_webview_window("captions") { let _ = widget.destroy(); }
        }
        // After a panic the worker state is unknown, so it is dropped and the next session reloads.
        if let (Ok(_), Some(worker)) = (&result, held.take()) { release(&shared, worker); }
        *active.lock().unwrap() = None;
        match result {
            Ok(Ok(())) => status(&channel, "idle", "done", "Ready"),
            Ok(Err(e)) if e == "Transcription cancelled" => status(&channel, "idle", "cancelled", "Cancelled"),
            Ok(Err(e)) => status(&channel, "error", "error", &e),
            Err(_) => status(&channel, "error", "stopped_unexpectedly", "Recognition stopped unexpectedly"),
        }

    });
}
#[tauri::command]
fn set_noise_reduction(window: tauri::WebviewWindow, state: State<'_, Controller>, enabled: bool) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    state.denoise.store(enabled, Ordering::Relaxed);
    Ok(())
}
#[tauri::command]
fn start_recording(window: tauri::WebviewWindow, app: AppHandle, state: State<'_, Controller>, language: String, channel: Channel<Value>) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    let stop = begin(&state, &language)?; launch(app, channel, state.active.clone(), state.audio.clone(), state.worker.clone(), stop, language, Source::Microphone, 0); Ok(())
}
#[tauri::command]
fn start_meeting(window: tauri::WebviewWindow, app: AppHandle, state: State<'_, Controller>, language: String, channel: Channel<Value>) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    let stop = begin(&state, &language)?; launch(app, channel, state.active.clone(), state.audio.clone(), state.worker.clone(), stop, language, Source::Meeting, 0); Ok(())
}
#[tauri::command]
async fn start_system(window: tauri::WebviewWindow, app: AppHandle, state: State<'_, Controller>, language: String, channel: Channel<Value>) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    let stop = begin(&state, &language)?;
    let mut builder = tauri::WebviewWindowBuilder::new(&app, "captions", tauri::WebviewUrl::App("index.html".into()))
        .title("Bayan · Live captions").inner_size(500., 150.).min_inner_size(320., 100.)
        .always_on_top(true).visible_on_all_workspaces(true).resizable(true).focused(false);
    if let Some(monitor) = app.get_webview_window("main").and_then(|w| w.current_monitor().ok().flatten()) {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let x = (area.position.x as f64 + (area.size.width as f64 - 500. * scale).max(0.) / 2.) / scale;
        let y = (area.position.y as f64 + (area.size.height as f64 - 218. * scale).max(0.)) / scale;
        builder = builder.position(x, y);
    }
    let widget = match builder.build() {
        Ok(widget) => widget,
        Err(e) => { *state.active.lock().unwrap() = None; return Err(e.to_string()); }
    };
    let cancel = stop.clone();
    let app_for_cleanup = app.clone();
    widget.on_window_event(move |e| if matches!(e, tauri::WindowEvent::Destroyed) {
        cancel.store(true, Ordering::Relaxed);
        if let Ok(mut bridge) = app_for_cleanup.state::<Controller>().captions.lock() { bridge.widget = None; }
    });
    launch(app, channel, state.active.clone(), state.audio.clone(), state.worker.clone(), stop, language, Source::System, 0);
    Ok(())
}
#[tauri::command]
fn transcribe_file(window: tauri::WebviewWindow, app: AppHandle, state: State<'_, Controller>, language: String, channels: bool, workers: usize, channel: Channel<Value>) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    // 0 turns Fast mode off. More than one per logical core only adds memory use and contention.
    let workers = workers.min(thread::available_parallelism().map(|n| n.get()).unwrap_or(1));
    let stop = begin(&state, &language)?; launch(app, channel, state.active.clone(), state.audio.clone(), state.worker.clone(), stop, language, Source::File { channels }, workers); Ok(())
}
#[tauri::command]
fn session_audio(window: tauri::WebviewWindow, state: State<'_, Controller>, start: usize) -> Result<tauri::ipc::Response, String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    Ok(tauri::ipc::Response::new(state.audio.lock().map_err(|_| "Audio unavailable")?.pcm(start)))
}
#[tauri::command]
fn stop_recording(window: tauri::WebviewWindow, state: State<'_, Controller>) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    let active = state.active.lock().map_err(|_| "Controller unavailable")?;
    if let Some(stop) = active.as_ref() { stop.store(true, Ordering::Relaxed); Ok(()) } else { Err("No active transcription".into()) }
}
fn main() {
    tauri::Builder::default().manage(Controller::default()).manage(ai::AiState::default()).manage(history::HistoryState::default()).manage(dictation::Dictation::default()).manage(speakers::SpeakersState::default())
        .setup(|app| {
            if let Ok(dir) = app.path().app_config_dir() { app.state::<ai::AiState>().open(dir.join("ai.json")); }
            if let (Ok(config), Ok(data)) = (app.path().app_config_dir(), app.path().app_data_dir()) {
                app.state::<history::HistoryState>().open(config.join("history.json"), data.join("history"));
            }
            if let Ok(dir) = app.path().app_config_dir() { app.state::<dictation::Dictation>().open(dir.join("dictation.json")); }
            let handle = app.handle().clone();
            let shared = app.state::<Controller>().worker.clone();
            // Preload under the lock so an early session waits instead of loading a second copy.
            // A failure is ignored here; the next session retries and reports it.
            thread::spawn(move || if let Ok(mut slot) = shared.lock() { if slot.is_none() { *slot = load_worker(&handle).ok(); } });
            Ok(())
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(dictation::on_shortcut).build())
        .on_window_event(|window, event| {
            if let ("main", tauri::WindowEvent::CloseRequested { api, .. }) = (window.label(), event) {
                let state = window.state::<dictation::Dictation>();
                if state.keeps_running() {
                    api.prevent_close();
                    // The page asks the user, or applies the saved choice, and answers with `close_main`.
                    // shortcut: a page that stopped answering only hides; Quit is in the tray menu.
                    if !state.ask_close() { hide_main(window.app_handle()); }
                }
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(overlay) = window.get_webview_window("captions") { let _ = overlay.destroy(); }
            }
        })
        .invoke_handler(tauri::generate_handler![runtime_info, close_main, open_releases, ffmpeg_status, save_export, session_audio, caption_register, caption_unregister, caption_publish, caption_use_original, start_system, translate_caption, start_recording, start_meeting, stop_recording, transcribe_file, set_noise_reduction,
            ai::ai_settings, ai::ai_save_provider, ai::ai_save_key, ai::ai_confirm_provider, ai::ai_list_models, ai::ai_test_connection, ai::ai_summarize, ai::ai_cancel,
            history::history_enabled, history::history_set_enabled, history::history_list, history::history_get, history::history_save, history::history_update, history::history_rename, history::history_delete,
            dictation::dictation_connect, dictation::dictation_save, dictation::dictation_status, dictation::dictation_request_accessibility, dictation::dictation_text, dictation::dictation_watch,
            speakers::speakers_model, speakers::speakers_download, speakers::speakers_detect])
        .build(tauri::generate_context!()).expect("failed to start Bayan")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if matches!(_event, tauri::RunEvent::Reopen { .. }) { dictation::show_main(_app); }
        });
}

#[cfg(test)]
mod authorization_tests {
    use super::*;

    #[test]
    fn window_commands_check_their_window() {
        let source = include_str!("main.rs");
        for name in ["fn close_main(", "fn open_releases("] {
            let body = source.split(name).nth(1).unwrap();
            assert!(body.lines().nth(1).unwrap().trim().starts_with("authorize_command(window.label(), CommandWindow::Main)"), "{name}");
        }
    }

    fn fake_worker(alive: bool) -> Worker {
        let (commands, command_rx) = std::sync::mpsc::sync_channel(8);
        let (response_tx, responses) = std::sync::mpsc::sync_channel(8);
        let thread = thread::spawn(move || {
            if !alive { return; }
            while let Ok(command) = command_rx.recv() {
                if matches!(command, Command::Cancel) { let _ = response_tx.send(Response::Cancelled); }
            }
        });
        Worker { commands, responses, thread, models: Default::default() }
    }

    #[test]
    fn release_keeps_a_responsive_worker_and_drops_a_dead_one() {
        let shared = SharedWorker::default();
        release(&shared, fake_worker(true));
        assert!(shared.lock().unwrap().is_some());
        let dead = fake_worker(false);
        while !dead.thread.is_finished() { thread::yield_now(); }
        *shared.lock().unwrap() = None;
        release(&shared, dead);
        assert!(shared.lock().unwrap().is_none());
    }

    #[test]
    fn caption_revision_ordering() {
        assert!(caption_revision_is_newer(None, 1));
        assert!(!caption_revision_is_newer(Some(5), 4));
        assert!(!caption_revision_is_newer(Some(5), 5));
        assert!(caption_revision_is_newer(Some(5), 6));
    }

    #[test]
    fn caption_envelope_epochs_revisions_and_limits() {
        use std::sync::mpsc;
        let (tx, rx) = mpsc::channel();
        let widget = Channel::<Value>::new(move |message| {
            let tauri::ipc::InvokeResponseBody::Json(message) = message else { panic!("expected JSON") };
            tx.send(serde_json::from_str::<Value>(&message).unwrap()).unwrap();
            Ok(())
        });
        let main = || Channel::<Value>::new(|_| Ok(()));
        let bridge = Mutex::new(CaptionBridge::default());
        {
            let mut b = bridge.lock().unwrap();
            b.widget = Some(("widget".into(), widget));
            b.register_main("old".into(), main()).unwrap();
        }
        caption_publish_to_bridge(&bridge, "old", 5, json!({"text":"first"})).unwrap();
        caption_publish_to_bridge(&bridge, "old", 5, json!({"text":"duplicate"})).unwrap();
        caption_publish_to_bridge(&bridge, "old", 4, json!({"text":"stale"})).unwrap();
        assert_eq!(rx.try_recv().unwrap(), json!({"type":"snapshot", "epoch":1, "revision":5, "snapshot":{"text":"first"}}));
        assert!(rx.try_recv().is_err());
        bridge.lock().unwrap().register_main("new".into(), main()).unwrap();
        assert!(caption_publish_to_bridge(&bridge, "old", 6, json!({})).is_err());
        caption_publish_to_bridge(&bridge, "new", 1, json!({})).unwrap();
        assert_eq!(rx.try_recv().unwrap(), json!({"type":"snapshot", "epoch":2, "revision":1, "snapshot":{}}));
        caption_publish_to_bridge(&bridge, "new", CAPTION_MAX_SAFE_INTEGER, json!({})).unwrap();
        assert_eq!(rx.try_recv().unwrap()["revision"], CAPTION_MAX_SAFE_INTEGER);
        assert!(caption_publish_to_bridge(&bridge, "new", CAPTION_MAX_SAFE_INTEGER + 1, json!({})).is_err());
        let mut b = bridge.lock().unwrap();
        b.epoch = CAPTION_MAX_SAFE_INTEGER - 1;
        b.register_main("last".into(), main()).unwrap();
        assert_eq!(b.epoch, CAPTION_MAX_SAFE_INTEGER);
        assert!(b.register_main("overflow".into(), main()).is_err());
        assert_eq!(b.main.as_ref().unwrap().0, "last");
    }

    #[test]
    fn stalled_caption_send_holds_bridge_until_send_returns() {
        use std::sync::mpsc;
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let release_rx = Mutex::new(release_rx);
        let widget = Channel::<Value>::new(move |_| {
            entered_tx.send(()).unwrap();
            release_rx.lock().unwrap().recv().unwrap();
            Ok(())
        });
        let main = Channel::<Value>::new(|_| Ok(()));
        let bridge = Arc::new(Mutex::new(CaptionBridge {
            main: Some(("main".into(), main)),
            widget: Some(("widget".into(), widget)),
            last_revision: None,
            epoch: 1,
        }));
        let publisher_bridge = Arc::clone(&bridge);
        let publisher = thread::spawn(move || caption_publish_to_bridge(&publisher_bridge, "main", 1, json!({"text":"test"})));
        entered_rx.recv_timeout(Duration::from_secs(5)).expect("send was not entered");
        // A registration, unregistration, use-original lookup or another publish cannot
        // acquire this same lock while the channel callback is stalled.
        assert!(matches!(bridge.try_lock(), Err(std::sync::TryLockError::WouldBlock)));
        release_tx.send(()).unwrap();
        publisher.join().unwrap().unwrap();
        assert_eq!(bridge.lock().unwrap().last_revision, Some(1));
    }

    #[test]
    fn caption_input_limits() {
        assert!(valid_caption_id("123e4567-e89b-12d3-a456-426614174000"));
        assert!(!valid_caption_id(""));
        assert!(!valid_caption_id(&"a".repeat(65)));
        assert!(!valid_caption_id("bad/id"));
        assert!(validate_caption_snapshot(&json!({"text": "a".repeat(100)})).is_ok());
        assert!(validate_caption_snapshot(&json!({"text": "a".repeat(16384)})).is_err());
    }

    #[test]
    fn command_window_matrix_denies_other_labels() {
        for label in ["main", "captions", "dictation", "other", "", "Main"] {
            assert_eq!(authorize_command(label, CommandWindow::Main).is_ok(), label == "main");
            assert_eq!(authorize_command(label, CommandWindow::Captions).is_ok(), label == "captions");
            assert_eq!(authorize_command(label, CommandWindow::Dictation).is_ok(), label == "dictation");
        }
    }
}
