//! System-wide dictation: a global shortcut records speech and the text goes to the focused input.
use crate::{authorize_command, export_file, live_pcm, CommandWindow, Controller, Source};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::{atomic::{AtomicBool, Ordering}, mpsc, Arc, Mutex}, thread, time::{Duration, Instant}};
use tauri::{ipc::{Channel, InvokeResponseBody}, menu::{Menu, MenuItem}, tray::TrayIconBuilder, AppHandle, Manager, WebviewWindow};
#[cfg(target_os = "macos")]
use tauri::window::EffectState;
#[cfg(any(target_os = "macos", target_os = "windows"))]
use tauri::window::{Effect, EffectsBuilder};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

mod insert;
use insert::{Outcome, Typist};

const INDICATOR: &str = "dictation";
/// Indicator size in logical pixels.
const WIDTH: f64 = 440.;
const HEIGHT: f64 = 64.;
const TRAY: &str = "dictation";
const MAX_RECORDING: Duration = Duration::from_secs(5 * 60);
/// How long the main window gets to apply Smart Text and the dictionary.
const MAX_FORMATTING: Duration = Duration::from_secs(3);
const MESSAGE_TIME: Duration = Duration::from_secs(5);
const MAX_TEXT: usize = 256 * 1024;
const MAX_PREVIEW: usize = 160;
#[cfg(target_os = "macos")]
const DEFAULT_SHORTCUT: &str = "Control+Shift+Space";
#[cfg(not(target_os = "macos"))]
const DEFAULT_SHORTCUT: &str = "Control+Alt+Space";

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Mode { Hold, Toggle }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings { enabled: bool, shortcut: String, mode: Mode, save_history: bool }
impl Default for Settings {
    fn default() -> Self { Self { enabled: false, shortcut: DEFAULT_SHORTCUT.into(), mode: Mode::Toggle, save_history: false } }
}

fn parse_shortcut(text: &str) -> Result<Shortcut, String> {
    let shortcut = (text.len() <= 64).then(|| text.parse::<Shortcut>().ok()).flatten().ok_or("invalid_shortcut")?;
    let function = matches!(shortcut.key, Code::F1 | Code::F2 | Code::F3 | Code::F4 | Code::F5 | Code::F6 | Code::F7 | Code::F8 | Code::F9 | Code::F10
        | Code::F11 | Code::F12 | Code::F13 | Code::F14 | Code::F15 | Code::F16 | Code::F17 | Code::F18 | Code::F19 | Code::F20);
    let paste = if cfg!(target_os = "macos") { Modifiers::SUPER } else { Modifiers::CONTROL };
    // A plain key would be taken away from every app, and the paste shortcut is used to insert the text.
    if !(function || shortcut.mods.intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER)) || (shortcut.key == Code::KeyV && shortcut.mods == paste) {
        return Err("invalid_shortcut".into());
    }
    Ok(shortcut)
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
enum Phase { #[default] Idle, Listening, Processing }
#[derive(Debug, Clone, Copy, PartialEq)]
enum Input { Pressed, Released, Tray }
#[derive(Debug, Clone, Copy, PartialEq)]
enum Action { Start, Stop }

/// Turns key and tray events into start and stop. `held` filters out key repeat.
#[derive(Debug, Default)]
struct Machine { phase: Phase, held: bool }
impl Machine {
    fn input(&mut self, input: Input, mode: Mode) -> Option<Action> {
        let toggled = match input {
            Input::Pressed => !std::mem::replace(&mut self.held, true),
            Input::Released => std::mem::replace(&mut self.held, false) && mode == Mode::Hold && self.phase == Phase::Listening,
            Input::Tray => true,
        };
        match (toggled, self.phase) {
            (true, Phase::Idle) => { self.phase = Phase::Listening; Some(Action::Start) }
            (true, Phase::Listening) => { self.phase = Phase::Processing; Some(Action::Stop) }
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Labels { open: String, toggle: String, quit: String }
impl Labels {
    fn valid(&self) -> bool { [&self.open, &self.toggle, &self.quit].iter().all(|text| (1..=200).contains(&text.len()) && !text.chars().any(char::is_control)) }
}

#[derive(Default)]
struct Inner {
    settings: Settings, path: Option<PathBuf>, machine: Machine, stop: Option<Arc<AtomicBool>>,
    main: Option<Channel<Value>>, indicator: Option<Channel<Value>>, labels: Option<Labels>, locale: String,
    /// What the indicator shows. `notice` tells a delayed hide whether something newer is on screen.
    shown: Value, notice: u64,
    request: u64, reply: Option<(u64, mpsc::SyncSender<String>)>,
    shortcut_ready: bool, tray: bool,
}
#[derive(Default)]
pub struct Dictation {
    inner: Mutex<Inner>,
    /// Serializes settings changes. Never held by the shortcut handler, which runs on the main thread.
    changing: Mutex<()>,
    system: Mutex<insert::System>,
}
impl Dictation {
    pub fn open(&self, path: PathBuf) {
        let settings = std::fs::read(&path).ok().filter(|bytes| bytes.len() <= 4096)
            .and_then(|bytes| serde_json::from_slice::<Settings>(&bytes).ok())
            .filter(|settings| parse_shortcut(&settings.shortcut).is_ok()).unwrap_or_default();
        let mut inner = self.lock();
        inner.settings = settings;
        inner.path = Some(path);
    }
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> { self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) }
    /// True when Bayan can be reached from the tray, so closing the main window may hide it.
    pub fn keeps_running(&self) -> bool { self.lock().tray }
    /// Asks the main window what closing should do. False when it cannot be asked.
    pub fn ask_close(&self) -> bool { self.lock().main.as_ref().is_some_and(|main| main.send(json!({"close": true})).is_ok()) }
    /// True while a dictation owns the active session.
    pub fn is_active(&self) -> bool { self.lock().stop.is_some() }
}

pub fn wayland() -> bool {
    cfg!(target_os = "linux") && (std::env::var_os("WAYLAND_DISPLAY").is_some() || std::env::var("XDG_SESSION_TYPE").is_ok_and(|kind| kind == "wayland"))
}

fn view(app: &AppHandle) -> Value {
    let state = app.state::<Dictation>();
    let inner = state.lock();
    let mut value = json!(inner.settings);
    value["shortcutReady"] = json!(inner.shortcut_ready);
    value["accessibility"] = json!(insert::accessibility(false));
    value["wayland"] = json!(wayland());
    value
}

// ---- Shortcut, tray and windows

pub fn on_shortcut(app: &AppHandle, _: &Shortcut, event: tauri_plugin_global_shortcut::ShortcutEvent) {
    input(app, if event.state == ShortcutState::Pressed { Input::Pressed } else { Input::Released });
}

fn input(app: &AppHandle, input: Input) {
    let state = app.state::<Dictation>();
    let mut inner = state.lock();
    let mode = inner.settings.mode;
    match inner.machine.input(input, mode) {
        Some(Action::Start) => match crate::begin(&app.state::<Controller>(), "auto") {
            Ok(stop) => {
                inner.stop = Some(stop.clone());
                let app = app.clone();
                thread::spawn(move || session(&app, &stop));
            }
            Err(_) => {
                inner.machine.phase = Phase::Idle;
                let app = app.clone();
                thread::spawn(move || message(&app, "busy"));
            }
        },
        Some(Action::Stop) => if let Some(stop) = &inner.stop { stop.store(true, Ordering::Relaxed) },
        None => (),
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") { let _ = window.show(); let _ = window.unminimize(); let _ = window.set_focus(); }
}

/// Makes the shortcut, the tray icon and the indicator window match the settings.
fn apply(app: &AppHandle) {
    let state = app.state::<Dictation>();
    let (settings, labels) = { let inner = state.lock(); (inner.settings.clone(), inner.labels.clone()) };
    let _ = app.global_shortcut().unregister_all();
    let shortcut = settings.enabled && parse_shortcut(&settings.shortcut).is_ok_and(|shortcut| app.global_shortcut().register(shortcut).is_ok());
    // The tray icon exists whenever its labels are known, so a closed window can always be reopened.
    let dictating = settings.enabled;
    let tray = match labels {
        Some(labels) => on_main(app, move |app| tray(app, &labels, dictating).is_ok()),
        None => { on_main(app, |app| { app.remove_tray_by_id(TRAY); true }); false }
    };
    if settings.enabled {
        if app.get_webview_window(INDICATOR).is_none() { let _ = build_indicator(app); }
    } else if let Some(window) = app.get_webview_window(INDICATOR) { let _ = window.destroy(); }
    let mut inner = state.lock();
    inner.shortcut_ready = shortcut;
    inner.tray = tray;
    // A key held while the shortcut changed never reports its release.
    inner.machine.held = false;
    if !settings.enabled { inner.indicator = None; if let Some(stop) = &inner.stop { stop.store(true, Ordering::Relaxed) } }
}
fn on_main(app: &AppHandle, work: impl FnOnce(&AppHandle) -> bool + Send + 'static) -> bool {
    let (sender, receiver) = mpsc::channel();
    let handle = app.clone();
    // The Linux tray library panics when it is not installed; dictation then works without a tray icon.
    let run = move || { let _ = sender.send(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(&handle))).unwrap_or(false)); };
    app.run_on_main_thread(run).is_ok() && receiver.recv_timeout(Duration::from_secs(10)).unwrap_or(false)
}
fn tray(app: &AppHandle, labels: &Labels, dictating: bool) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let (open, toggle, quit) = (item("open", &labels.open)?, item("toggle", &labels.toggle)?, item("quit", &labels.quit)?);
    let menu = if dictating { Menu::with_items(app, &[&open, &toggle, &quit])? } else { Menu::with_items(app, &[&open, &quit])? };
    if let Some(tray) = app.tray_by_id(TRAY) { return tray.set_menu(Some(menu)); }
    let mut builder = TrayIconBuilder::with_id(TRAY).menu(&menu).tooltip("Bayan").on_menu_event(|app, event| match event.id().as_ref() {
        "open" => show_main(app),
        "toggle" => input(app, Input::Tray),
        "quit" => app.exit(0),
        _ => (),
    });
    if let Some(icon) = app.default_window_icon() { builder = builder.icon(icon.clone()); }
    builder.build(app).map(drop)
}
fn build_indicator(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = tauri::WebviewWindowBuilder::new(app, INDICATOR, tauri::WebviewUrl::App("index.html".into()))
        .title("Bayan · Dictation").inner_size(WIDTH, HEIGHT).resizable(false).decorations(false).skip_taskbar(true)
        .always_on_top(true).visible_on_all_workspaces(true).focused(false).focusable(false).visible(false).theme(Some(tauri::Theme::Dark));
    // The system draws the glass behind the page. Linux has no common blur, so the page draws a solid background there.
    #[cfg(target_os = "macos")]
    let window = window.transparent(true).effects(EffectsBuilder::new().effect(Effect::HudWindow).state(EffectState::Active).radius(HEIGHT / 2.).build());
    #[cfg(target_os = "windows")]
    let window = window.transparent(true).effects(EffectsBuilder::new().effect(Effect::Acrylic).build());
    let window = window.build()?;
    // Clicks go to the window below, so the indicator cannot take focus from the target either.
    let _ = window.set_ignore_cursor_events(true);
    Ok(window)
}

/// Shows a state in the indicator and returns its number for `hide`.
fn show(app: &AppHandle, code: &str) -> u64 {
    let state = app.state::<Dictation>();
    let notice = {
        let mut inner = state.lock();
        inner.notice += 1;
        inner.shown = json!({"code": code, "locale": inner.locale, "os": std::env::consts::OS});
        if let Some(channel) = &inner.indicator { let _ = channel.send(inner.shown.clone()); }
        inner.notice
    };
    if let Some(window) = app.get_webview_window(INDICATOR) {
        let monitor = app.cursor_position().ok().and_then(|at| app.monitor_from_point(at.x, at.y).ok().flatten()).or_else(|| app.primary_monitor().ok().flatten());
        if let Some(monitor) = monitor {
            let (area, scale) = (monitor.work_area(), monitor.scale_factor());
            let x = area.position.x + (area.size.width as i32 - (WIDTH * scale) as i32) / 2;
            let y = area.position.y + area.size.height as i32 - ((HEIGHT + 40.) * scale) as i32;
            let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
        }
        let _ = window.show();
    }
    notice
}
/// Sends the sound level or the words being recognized. Unlike `show`, it keeps the state on screen.
fn update(app: &AppHandle, change: Value) {
    if let Some(channel) = &app.state::<Dictation>().lock().indicator { let _ = channel.send(change); }
}
/// Loudness from 0 (silence or room noise) to 1 (a loud voice).
fn level(samples: &[f32]) -> f32 {
    let power = samples.iter().filter(|sample| sample.is_finite()).map(|sample| sample * sample).sum::<f32>() / samples.len().max(1) as f32;
    ((10. * power.max(1e-9).log10() + 52.) / 36.).clamp(0., 1.)
}
/// The end of the words that may still change, for the indicator.
fn preview(event: &Value) -> String {
    let text = clean(&raw_text(&[event["open"].clone(), event["tail"].clone()]));
    let skip = text.chars().count().saturating_sub(MAX_PREVIEW);
    text.chars().skip(skip).collect()
}
fn hide(app: &AppHandle, notice: u64) {
    if app.state::<Dictation>().lock().notice != notice { return; }
    if let Some(window) = app.get_webview_window(INDICATOR) { let _ = window.hide(); }
}
/// Shows a message for a few seconds. Blocks, so it must not run on the main thread.
fn message(app: &AppHandle, code: &str) {
    let notice = show(app, code);
    thread::sleep(MESSAGE_TIME);
    hide(app, notice);
}

// ---- One dictation

/// Records until `stop`, passing each committed word group to `commits` at once. Returns all groups, with an error if it ended early.
fn record(app: &AppHandle, stop: &AtomicBool, commits: mpsc::Sender<Value>) -> (Vec<Value>, Result<(), String>) {
    let controller = app.state::<Controller>();
    let groups = Arc::new(Mutex::new(Vec::new()));
    let (collected, handle) = (groups.clone(), app.clone());
    // The same messages the live view receives, read here instead of being sent to a window.
    let channel = Channel::<Value>::new(move |body| {
        let InvokeResponseBody::Json(body) = body else { return Ok(()) };
        let mut message: Value = serde_json::from_str(&body)?;
        if message["payload"]["state"] == "recording" { show(&handle, "listening"); }
        if message["payload"]["type"] == "partial" { update(&handle, json!({"text": preview(&message["payload"])})); }
        if message["payload"]["type"] == "commit" {
            let words = message["payload"]["words"].take();
            let _ = commits.send(words.clone());
            if let Ok(mut groups) = collected.lock() { groups.push(words); }
        }
        Ok(())
    });
    let mut held = None;
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<(), String> {
        let worker = crate::start_worker(app, &controller.worker, "auto", 1, &mut held)?;
        if stop.load(Ordering::Relaxed) { return Ok(()); }
        let started = Instant::now();
        let consume = |samples: Vec<f32>| {
            update(app, json!({"level": level(&samples)}));
            if started.elapsed() >= MAX_RECORDING { stop.store(true, Ordering::Relaxed); }
            crate::push(worker, &channel, None, samples)
        };
        let mut pcm = live_pcm::LivePcm::default();
        let captured = crate::capture_live(Some(&channel), Source::Microphone, stop, |samples| pcm.feed(&samples, &consume));
        app.state::<Dictation>().lock().machine.phase = Phase::Processing;
        show(app, "processing");
        let tail = pcm.flush(consume);
        let finished = crate::finish(worker, &channel, None);
        captured.and(tail).and(finished)
    }));
    // After a panic the worker state is unknown, so it is dropped and the next session reloads.
    if let (Ok(_), Some(worker)) = (&result, held.take()) { crate::release(&controller.worker, worker); }
    let groups = groups.lock().map(|mut groups| std::mem::take(&mut *groups)).unwrap_or_default();
    (groups, result.unwrap_or_else(|_| Err("Recognition stopped unexpectedly".into())))
}

fn raw_text(groups: &[Value]) -> String {
    let mut text = String::new();
    for word in groups.iter().filter_map(Value::as_array).flatten() {
        if word["join"] != true { text.push(' '); }
        text.push_str(word["text"].as_str().unwrap_or_default());
    }
    text
}
/// Removes control characters, which a terminal could act on, and surrounding space.
fn clean(text: &str) -> String {
    text.chars().filter(|c| !c.is_control() || matches!(c, '\n' | '\t')).collect::<String>().trim().into()
}

/// Asks the main window to apply Smart Text and the dictionary, which live there. None when it does not answer.
fn formatted(app: &AppHandle, groups: &[Value], save_history: bool) -> Option<String> {
    let state = app.state::<Dictation>();
    let receiver = {
        let mut inner = state.lock();
        let (sender, receiver) = mpsc::sync_channel(1);
        inner.request += 1;
        let message = json!({"id": inner.request, "groups": groups, "saveHistory": save_history});
        inner.main.as_ref()?.send(message).ok()?;
        inner.reply = Some((inner.request, sender));
        receiver
    };
    let text = receiver.recv_timeout(MAX_FORMATTING).ok();
    state.lock().reply = None;
    text
}

/// Types each group as it arrives, until `Null`. Also tells whether all of it was formatted.
fn type_groups(app: &AppHandle, commits: mpsc::Receiver<Value>) -> (Typist, bool) {
    let state = app.state::<Dictation>();
    let system = || state.system.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let (mut typist, mut complete) = (Typist::new(&*system()), true);
    while let Ok(words @ Value::Array(_)) = commits.recv() {
        let (join, groups) = (words[0]["join"] == true, [words]);
        let text = complete.then(|| formatted(app, &groups, false)).flatten();
        // Unformatted text is offered in the clipboard instead of typed unseen.
        if text.is_none() { complete = false; typist.stop(); }
        let text = clean(&text.unwrap_or_else(|| raw_text(&groups)));
        if !text.is_empty() { typist.add(&mut *system(), &text, join); }
    }
    (typist, complete)
}

/// Returns the message to show, or None when all the text was inserted.
fn dictate(app: &AppHandle, stop: &AtomicBool) -> Option<&'static str> {
    show(app, "starting");
    let (sender, commits) = mpsc::channel();
    let ((groups, result), typed) = thread::scope(|scope| {
        let typing = scope.spawn(move || type_groups(app, commits));
        let recorded = record(app, stop, sender.clone());
        let _ = sender.send(Value::Null);
        (recorded, typing.join())
    });
    if let Err(error) = &result { eprintln!("Dictation failed: {error}"); }
    let Ok((typist, formatted_all)) = typed else { return Some("failed") };
    let state = app.state::<Dictation>();
    if !groups.is_empty() && formatted_all && state.lock().settings.save_history { formatted(app, &groups, true); }
    let rest = typist.rest.trim();
    if rest.is_empty() { return if result.is_err() { Some("failed") } else if typist.typed { None } else if state.lock().settings.mode == Mode::Hold { Some("nothing_hold") } else { Some("nothing") }; }
    // Text that is incomplete, unformatted or meant for another window is offered in the clipboard instead.
    let complete = result.is_ok() && formatted_all && !typist.typed;
    let mut system = state.system.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    match insert::insert(&mut *system, rest, complete) {
        Ok(Outcome::Pasted) => None,
        Ok(Outcome::Copied) if result.is_err() => Some("copied_partial"),
        Ok(Outcome::Copied) if !formatted_all => Some("copied_raw"),
        Ok(Outcome::Copied) if !insert::accessibility(false) => Some("copied_permission"),
        Ok(Outcome::Copied) if typist.typed => Some("copied_rest"),
        Ok(Outcome::Copied) => Some("copied"),
        Err(_) => Some("clipboard_failed"),
    }
}
fn session(app: &AppHandle, stop: &AtomicBool) {
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| dictate(app, stop))).unwrap_or(Some("failed"));
    let state = app.state::<Dictation>();
    let notice = {
        let mut inner = state.lock();
        inner.stop = None;
        inner.machine.phase = Phase::Idle;
        // Released last, so another session cannot start while this one still owns the clipboard.
        if let Ok(mut active) = app.state::<Controller>().active.lock() { *active = None; }
        inner.notice
    };
    match outcome { Some(code) => message(app, code), None => hide(app, notice) }
}

// ---- Commands

/// The main window registers for text to format and supplies the localized tray labels.
#[tauri::command]
pub async fn dictation_connect(window: WebviewWindow, app: AppHandle, locale: String, labels: Labels, channel: Channel<Value>) -> Result<Value, String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    if !["fa", "en"].contains(&locale.as_str()) || !labels.valid() { return Err("invalid_input".into()); }
    change(app, move |inner| { inner.main = Some(channel); inner.locale = locale; inner.labels = Some(labels); Ok(()) }).await
}
#[tauri::command]
pub async fn dictation_save(window: WebviewWindow, app: AppHandle, settings: Settings) -> Result<Value, String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    parse_shortcut(&settings.shortcut)?;
    change(app, move |inner| {
        let path = inner.path.as_ref().ok_or("settings_failed")?;
        let bytes = serde_json::to_vec_pretty(&settings).map_err(|_| "settings_failed")?;
        path.parent().map(std::fs::create_dir_all).transpose().and_then(|_| export_file::save(path, &bytes)).map_err(|_| "settings_failed")?;
        inner.settings = settings;
        Ok(())
    }).await
}
async fn change(app: AppHandle, edit: impl FnOnce(&mut Inner) -> Result<(), String> + Send + 'static) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Dictation>();
        let _changing = state.changing.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        edit(&mut state.lock())?;
        apply(&app);
        Ok(view(&app))
    }).await.map_err(|_| "settings_failed".to_string())?
}
#[tauri::command]
pub fn dictation_status(window: WebviewWindow, app: AppHandle) -> Result<Value, String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    Ok(view(&app))
}
/// Asks macOS to list Bayan under Accessibility and opens that settings page.
#[tauri::command]
pub fn dictation_request_accessibility(window: WebviewWindow) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    #[cfg(target_os = "macos")]
    if !insert::accessibility(true) {
        std::process::Command::new("/usr/bin/open").arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
            .status().map_err(|_| "settings_failed")?;
    }
    Ok(())
}
/// The formatted text for a dictation announced on the main window's channel.
#[tauri::command]
pub fn dictation_text(window: WebviewWindow, state: tauri::State<'_, Dictation>, id: u64, text: String) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Main)?;
    if text.len() > MAX_TEXT { return Err("too_large".into()); }
    let mut inner = state.lock();
    let (_, sender) = inner.reply.take_if(|(run, _)| *run == id).ok_or("expired")?;
    sender.try_send(text).map_err(|_| "expired".into())
}
#[tauri::command]
pub fn dictation_watch(window: WebviewWindow, state: tauri::State<'_, Dictation>, channel: Channel<Value>) -> Result<(), String> {
    authorize_command(window.label(), CommandWindow::Dictation)?;
    let mut inner = state.lock();
    if !inner.shown.is_null() { channel.send(inner.shown.clone()).map_err(|e| e.to_string())?; }
    inner.indicator = Some(channel);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn play(mode: Mode, inputs: &[Input]) -> (Vec<Option<Action>>, Machine) {
        let mut machine = Machine::default();
        (inputs.iter().map(|input| machine.input(*input, mode)).collect(), machine)
    }
    use Action::*;
    use Input::*;

    #[test]
    fn hold_records_while_the_key_is_down() {
        let (actions, machine) = play(Mode::Hold, &[Pressed, Pressed, Pressed, Released, Released]);
        assert_eq!(actions, [Some(Start), None, None, Some(Stop), None]);
        assert_eq!(machine.phase, Phase::Processing);
    }
    #[test]
    fn toggle_needs_a_second_press_and_ignores_repeat() {
        let (actions, _) = play(Mode::Toggle, &[Pressed, Pressed, Released, Pressed, Pressed, Released]);
        assert_eq!(actions, [Some(Start), None, None, Some(Stop), None, None]);
    }
    #[test]
    fn nothing_starts_while_text_is_processed() {
        for mode in [Mode::Hold, Mode::Toggle] {
            let mut machine = Machine { phase: Phase::Processing, held: false };
            assert_eq!([Pressed, Released, Tray].map(|input| machine.input(input, mode)), [None; 3]);
            machine.phase = Phase::Idle;
            assert_eq!(machine.input(Pressed, mode), Some(Start));
        }
    }
    #[test]
    fn a_key_held_from_before_does_not_restart() {
        // The time limit ended the recording while the key was still down.
        let mut machine = Machine { phase: Phase::Idle, held: true };
        assert_eq!(machine.input(Pressed, Mode::Hold), None);
        assert_eq!(machine.input(Released, Mode::Hold), None);
        assert_eq!(machine.input(Pressed, Mode::Hold), Some(Start));
    }
    #[test]
    fn the_tray_starts_and_stops_in_both_modes() {
        for mode in [Mode::Hold, Mode::Toggle] { assert_eq!(play(mode, &[Tray, Tray]).0, [Some(Start), Some(Stop)]); }
        assert_eq!(play(Mode::Hold, &[Tray, Pressed, Released]).0, [Some(Start), Some(Stop), None]);
    }

    #[test]
    fn shortcuts_need_a_modifier_or_function_key() {
        for good in [DEFAULT_SHORTCUT, "Control+Alt+Space", "Super+Shift+KeyD", "F9", "Shift+F5", "Alt+Digit1"] { assert!(parse_shortcut(good).is_ok(), "{good}"); }
        let paste = if cfg!(target_os = "macos") { "Super+KeyV" } else { "Control+KeyV" };
        for bad in ["", "KeyD", "Shift+KeyD", "Space", "Control", "Control+", "Control+Nope", paste, &"Control+".repeat(20)] { assert!(parse_shortcut(bad).is_err(), "{bad}"); }
    }

    #[test]
    fn settings_are_off_by_default_and_damaged_files_are_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dictation.json");
        for content in ["", "{", r#"{"enabled":true,"shortcut":"KeyA","mode":"hold","saveHistory":true}"#, r#"{"enabled":true,"shortcut":"F9","mode":"other","saveHistory":true}"#] {
            std::fs::write(&path, content).unwrap();
            let state = Dictation::default();
            state.open(path.clone());
            assert_eq!(state.lock().settings, Settings::default());
            assert!(!state.lock().settings.enabled && !state.lock().settings.save_history);
        }
        std::fs::write(&path, r#"{"enabled":true,"shortcut":"F9","mode":"toggle","saveHistory":true}"#).unwrap();
        let state = Dictation::default();
        state.open(path);
        assert_eq!(state.lock().settings, Settings { enabled: true, shortcut: "F9".into(), mode: Mode::Toggle, save_history: true });
    }

    #[test]
    fn raw_text_follows_joins_and_drops_control_characters() {
        let groups = [json!([{"text":"hel","join":false},{"text":"lo","join":true}]), json!([{"text":"دنیا\u{1b}\u{7}","join":false}])];
        assert_eq!(clean(&raw_text(&groups)), "hello دنیا");
        assert_eq!(clean(" a\r\n\tb\u{0} "), "a\n\tb");
        assert_eq!(clean(&raw_text(&[])), "");
    }

    #[test]
    fn level_ignores_room_noise_and_bad_samples() {
        assert_eq!([&[][..], &[0.; 1600], &[0.001; 1600], &[f32::NAN; 4]].map(level), [0.; 4]);
        let (quiet, loud) = (level(&[0.02; 1600]), level(&[0.2; 1600]));
        assert!(0. < quiet && quiet < loud && loud <= 1. && level(&[1.; 1600]) == 1.);
    }
    #[test]
    fn preview_keeps_the_newest_words() {
        let word = |text: &str| json!([{"text":text,"join":false}]);
        assert_eq!(preview(&json!({"open":word("سلام"),"tail":word("دنیا")})), "سلام دنیا");
        let long = preview(&json!({"open":word(&"آ".repeat(500)),"tail":word("end")}));
        assert!(long.chars().count() == MAX_PREVIEW && long.ends_with("آ end"));
        assert_eq!(preview(&json!({})), "");
    }

    #[test]
    fn tray_labels_are_bounded() {
        let labels = |open: &str| Labels { open: open.into(), toggle: "t".into(), quit: "q".into() };
        assert!(labels("باز کردن بیان").valid());
        for bad in ["", "a\nb", &"a".repeat(201)] { assert!(!labels(bad).valid()); }
    }

    #[test]
    fn every_command_checks_its_window() {
        let source = include_str!("dictation.rs").split("#[cfg(test)]").next().unwrap();
        let commands: Vec<_> = source.split("#[tauri::command]").skip(1).collect();
        assert_eq!(commands.len(), 6);
        for command in commands { assert!(command.lines().nth(2).unwrap().trim().starts_with("authorize_command(window.label(), "), "{command}"); }
    }
}
