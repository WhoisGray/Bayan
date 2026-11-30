#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use asr_native::{Command, Event, Response, Word, Worker};
use serde::Serialize;
use serde_json::{json, Value};
use std::{path::{Path, PathBuf}, sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, thread, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};

mod session_audio;
use session_audio::SessionAudio;

type Audio = Arc<Mutex<SessionAudio>>;

#[derive(Default)]
struct Controller { active: Arc<Mutex<Option<Arc<AtomicBool>>>>, audio: Audio }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo { os: &'static str, architecture: &'static str, logical_cores: usize, engine_ready: bool }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FfmpegStatus { available: bool, version: Option<String> }

/// Reports whether the optional ffmpeg converter was found. The path is not sent to the webview.
#[tauri::command]
fn ffmpeg_status() -> FfmpegStatus {
    match sttban_file_audio::ffmpeg::probe() {
        Some(info) => FfmpegStatus { available: true, version: Some(info.version) },
        None => FfmpegStatus { available: false, version: None },
    }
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
async fn save_export(name: String, content: String) -> Result<bool, String> {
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
        let mut temporary = target.clone().into_os_string();
        temporary.push(".sttban-tmp");
        let temporary = PathBuf::from(temporary);
        std::fs::write(&temporary, bytes).map_err(|e| format!("Could not write the file: {e}"))?;
        std::fs::rename(&temporary, &target).map_err(|e| { let _ = std::fs::remove_file(&temporary); format!("Could not save the file: {e}") })?;
        Ok(true)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn runtime_info() -> RuntimeInfo {
    RuntimeInfo { os: std::env::consts::OS, architecture: std::env::consts::ARCH,
        logical_cores: thread::available_parallelism().map(|n| n.get()).unwrap_or(1), engine_ready: true }
}

/// `code` is a stable identifier the interface localizes; `message` is an English
/// fallback and carries the raw detail for errors.
fn status(app: &AppHandle, state: &str, code: &str, message: &str) {
    let _ = app.emit("asr-status", json!({"state":state,"code":code,"message":message}));
}
fn words(words: Vec<Word>) -> Vec<Value> {
    words.into_iter().map(|w| json!({"text":w.text,"start":w.start,"end":w.end,"join":w.join})).collect()
}
fn emit_events(app: &AppHandle, events: Vec<Event>) {
    for event in events {
        let event = match event {
            Event::Commit(w) => json!({"type":"commit","words":words(w)}),
            Event::Partial { open, tail } => json!({"type":"partial","open":words(open),"tail":words(tail)}),
            Event::Language(lang) => json!({"type":"language","lang":lang}),
            Event::Eou { at, p } => json!({"type":"eou","at":at,"p":p}),
        };
        let _ = app.emit("asr-event", event);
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
fn start_worker(app: &AppHandle, language: &str) -> Result<Worker, String> {
    let (asr, vad) = model_paths(app)?;
    let threads = thread::available_parallelism().map(|n| n.get().min(4)).unwrap_or(1);
    let worker = Worker::spawn_pinned(asr, vad, threads);
    if !matches!(response(&worker)?, Response::Ready { .. }) { return Err("Unexpected worker response while loading".into()); }
    worker.commands.send(Command::Start { language: language.into(), beam: 1 }).map_err(|e| e.to_string())?;
    if !matches!(response(&worker)?, Response::Started) { return Err("Could not start recognition".into()); }
    Ok(worker)
}
fn push(worker: &Worker, app: &AppHandle, audio: &Audio, samples: Vec<f32>) -> Result<(), String> {
    if let Ok(mut audio) = audio.lock() { audio.push(&samples); }
    worker.commands.send(Command::Push(samples)).map_err(|e| e.to_string())?;
    match response(worker)? { Response::Events(events) => { emit_events(app, events); Ok(()) }, _ => Err("Unexpected recognition response".into()) }
}
fn finish(worker: Worker, app: &AppHandle) -> Result<(), String> {
    worker.commands.send(Command::Finish).map_err(|e| e.to_string())?;
    match response(&worker)? { Response::Finished(events) => emit_events(app, events), _ => return Err("Could not finalize recognition".into()) }
    let _ = worker.commands.send(Command::Shutdown);
    worker.thread.join().map_err(|_| "Recognition worker panicked".to_string())?;
    Ok(())
}
fn begin(state: &Controller, language: &str) -> Result<Arc<AtomicBool>, String> {
    if !["auto", "en", "fa"].contains(&language) { return Err("Unsupported language".into()); }
    let mut active = state.active.lock().map_err(|_| "Controller unavailable")?;
    if active.is_some() { return Err("A transcription is already active".into()); }
    let stop = Arc::new(AtomicBool::new(false)); *active = Some(stop.clone()); Ok(stop)
}
fn launch(app: AppHandle, active: Arc<Mutex<Option<Arc<AtomicBool>>>>, audio: Audio, stop: Arc<AtomicBool>, language: String, file: bool) {
    thread::spawn(move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<(), String> {
            let path = if file {
                status(&app, "loading", "choose_file", "Choose an audio or video file");
                match rfd::FileDialog::new().add_filter("Audio and video", FILE_EXTENSIONS).pick_file() {
                    Some(path) => Some(path), None => return Ok(())
                }
            } else { None };
            if stop.load(Ordering::Relaxed) { return Ok(()); }
            if let Ok(mut audio) = audio.lock() { audio.clear(); }
            let _ = app.emit("asr-audio", json!({"seconds":0.0,"truncated":false}));
            status(&app, "loading", "loading_model", "Loading the speech model");
            let worker = start_worker(&app, &language)?;
            if let Some(path) = path {
                status(&app, "processing", "transcribing_file", "Transcribing file");
                // Decoding (or ffmpeg conversion) runs on its own thread and streams into a
                // small bounded queue, so it overlaps with recognition and applies backpressure.
                let (sender, receiver) = std::sync::mpsc::sync_channel::<Vec<f32>>(16);
                let decoder = {
                    let (app, stop) = (app.clone(), stop.clone());
                    thread::spawn(move || sttban_file_audio::decode_auto(&path,
                        |backend| if backend == sttban_file_audio::Backend::Ffmpeg {
                            status(&app, "processing", "transcribing_ffmpeg", "Converting with ffmpeg and transcribing");
                        },
                        |samples| {
                            if stop.load(Ordering::Relaxed) { return Err("Transcription cancelled".into()); }
                            sender.send(samples.to_vec()).map_err(|_| "Transcription cancelled".to_string())
                        }))
                };
                let mut failure = None;
                for samples in receiver.iter() {
                    if stop.load(Ordering::Relaxed) { failure = Some("Transcription cancelled".to_string()); break; }
                    if let Err(e) = push(&worker, &app, &audio, samples) { failure = Some(e); break; }
                }
                drop(receiver);
                let decoded = decoder.join().map_err(|_| "Audio decoder stopped unexpectedly".to_string())?;
                if let Some(e) = failure { return Err(e); }
                decoded?;
            } else {
                status(&app, "loading", "starting_microphone", "Starting microphone");
                let capture = audio_processing::Capture::start(None)?;
                status(&app, "recording", "recording", "Recording");
                while !stop.load(Ordering::Relaxed) {
                    match capture.events.recv_timeout(Duration::from_millis(100)) {
                        Ok(audio_processing::CaptureEvent::Samples(samples)) => push(&worker, &app, &audio, samples)?,
                        Ok(audio_processing::CaptureEvent::Error(e)) => return Err(e),
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => (),
                        Err(_) => return Err("Microphone capture ended unexpectedly".into()),
                    }
                }
                capture.request_stop();
                while let Ok(event) = capture.events.recv() {
                    match event {
                        audio_processing::CaptureEvent::Samples(samples) => push(&worker, &app, &audio, samples)?,
                        audio_processing::CaptureEvent::Error(e) => return Err(e),
                    }
                }
                capture.join()?;
            }
            status(&app, "processing", "finalizing", "Finalizing transcript");
            finish(worker, &app)
        }));
        if let Ok(mut guard) = active.lock() { *guard = None; }
        if let Ok(audio) = audio.lock() {
            if !audio.is_empty() { let _ = app.emit("asr-audio", json!({"seconds":audio.seconds(),"truncated":audio.truncated()})); }
        }
        match result {
            Ok(Ok(())) => status(&app, "idle", "done", "Ready"),
            Ok(Err(e)) if e == "Transcription cancelled" => status(&app, "idle", "cancelled", "Cancelled"),
            Ok(Err(e)) => status(&app, "error", "error", &e),
            Err(_) => status(&app, "error", "stopped_unexpectedly", "Recognition stopped unexpectedly"),
        }
    });
}
#[tauri::command]
fn start_recording(app: AppHandle, state: State<'_, Controller>, language: String) -> Result<(), String> {
    let stop = begin(&state, &language)?; launch(app, state.active.clone(), state.audio.clone(), stop, language, false); Ok(())
}
#[tauri::command]
fn transcribe_file(app: AppHandle, state: State<'_, Controller>, language: String) -> Result<(), String> {
    let stop = begin(&state, &language)?; launch(app, state.active.clone(), state.audio.clone(), stop, language, true); Ok(())
}
/// The audio of the last session as a WAV file, for playback in the webview.
#[tauri::command]
fn session_audio(state: State<'_, Controller>) -> Result<tauri::ipc::Response, String> {
    if state.active.lock().map_err(|_| "Controller unavailable")?.is_some() { return Err("A transcription is still running".into()); }
    let audio = state.audio.lock().map_err(|_| "Audio unavailable")?;
    if audio.is_empty() { return Err("No audio recorded".into()); }
    Ok(tauri::ipc::Response::new(audio.wav()))
}
/// Peak levels for drawing the waveform of the last session.
#[tauri::command]
fn session_peaks(state: State<'_, Controller>, count: usize) -> Result<Vec<f32>, String> {
    Ok(state.audio.lock().map_err(|_| "Audio unavailable")?.peaks(count))
}
#[tauri::command]
fn stop_recording(state: State<'_, Controller>) -> Result<(), String> {
    let active = state.active.lock().map_err(|_| "Controller unavailable")?;
    if let Some(stop) = active.as_ref() { stop.store(true, Ordering::Relaxed); Ok(()) } else { Err("No active transcription".into()) }
}
fn main() {
    tauri::Builder::default().manage(Controller::default())
        .invoke_handler(tauri::generate_handler![runtime_info, ffmpeg_status, save_export, session_audio, session_peaks, start_recording, stop_recording, transcribe_file])
        .run(tauri::generate_context!()).expect("failed to start SttBan");
}
