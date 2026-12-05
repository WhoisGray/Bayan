// SPDX-License-Identifier: GPL-3.0-or-later
// Creates a standalone, disposable Tauri fixture. Never launches the real application.
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const temp = await mkdtemp(path.join(tmpdir(), 'sttban-caption-fixture-'));
try {
  await mkdir(path.join(temp, 'src'));
  await mkdir(path.join(temp, 'assets'));
  await mkdir(path.join(temp, 'icons'));
  await writeFile(path.join(temp, 'icons/icon.png'), await readFile(path.join(root, 'apps/desktop/src-tauri/icons/32x32.png')));
  const original = await readFile(path.join(root, 'apps/desktop/src-tauri/src/main.rs'), 'utf8');
  const start = original.indexOf('#[derive(Clone, Copy)]');
  const end = original.indexOf('#[derive(Serialize)]', start);
  if (start < 0 || end < 0) throw new Error('caption source markers changed; inspect before running');
  // Controller references SessionAudio; substitute only its unrelated audio field.
  const extracted = original.slice(start, end).replace('type Audio = Arc<Mutex<SessionAudio>>;', 'type Audio = Arc<Mutex<()>>;');
  if (extracted.includes('SessionAudio')) throw new Error('unexpected source shape');
  const rust = `use serde_json::{json, Value};
use std::{collections::HashMap, sync::{atomic::AtomicBool, Arc, Mutex}};
use tauri::{Manager, State, ipc::Channel};
${extracted}
#[derive(Default)] struct Fixture(Mutex<HashMap<String, bool>>);
#[tauri::command] fn fixture_sync(state: State<'_, Fixture>, key: String, value: bool) -> bool {
 let mut m=state.0.lock().unwrap(); if value { m.insert(key.clone(), true); } *m.get(&key).unwrap_or(&false)
}
#[tauri::command] fn fixture_finish(app: tauri::AppHandle, error: String) {
 if error.is_empty() { println!("CAPTION_FIXTURE_PASS"); app.exit(0); }
 else { eprintln!("CAPTION_FIXTURE_FAIL: {error}"); app.exit(1); }
}
fn main() { tauri::Builder::default().manage(Controller::default()).manage(Fixture::default())
 .setup(|app| { for label in ["main", "captions", "rogue"] {
 let role = if label == "captions" { "widget" } else { label };
 tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App(format!("index.html?role={role}").into())).title(format!("Caption fixture: {label}")).build()?;
 } Ok(()) })
 .invoke_handler(tauri::generate_handler![caption_register, caption_unregister, caption_publish, caption_use_original, fixture_sync, fixture_finish])
 .run(tauri::generate_context!()).expect("fixture failed"); }
`;
  await writeFile(path.join(temp, 'src/main.rs'), rust);
  await writeFile(path.join(temp, 'Cargo.toml'), '[package]\nname="caption-native-fixture"\nversion="0.1.0"\nedition="2021"\n[dependencies]\ntauri={version="2",features=[]}\nserde_json="1"\n[build-dependencies]\ntauri-build={version="2",features=[]}\n');
  await writeFile(path.join(temp, 'Cargo.lock'), await readFile(path.join(root, 'apps/desktop/src-tauri/Cargo.lock')));
  await writeFile(path.join(temp, 'build.rs'), 'fn main() { tauri_build::build() }\n');
  await writeFile(path.join(temp, 'tauri.conf.json'), JSON.stringify({ productName: 'Caption fixture', version: '0.1.0', identifier: 'org.sttban.caption-fixture', build: { frontendDist: 'assets' }, app: { withGlobalTauri: true, windows: [], security: { csp: "default-src 'self'; script-src 'self'; connect-src ipc: http://ipc.localhost" } }, bundle: { active: false } }));
  await writeFile(path.join(temp, 'assets/index.html'), '<!doctype html><title>Isolated caption fixture</title><script src="fixture.js" defer></script>');
  await writeFile(path.join(temp, 'assets/fixture.js'), await readFile(path.join(root, 'scripts/caption-native-qa/fixture.js')));
  // Isolate caches and platform data, even when the host has user configuration.
  const home = path.join(temp, 'home'); await mkdir(home);
  const env = { ...process.env, CARGO_TARGET_DIR: path.join(temp, 'target'), HOME: home, XDG_CONFIG_HOME: path.join(home, 'config'), XDG_DATA_HOME: path.join(home, 'data'), XDG_CACHE_HOME: path.join(home, 'cache') };
  // Preserve toolchain and registry locations while isolating all generated output.
  env.CARGO_HOME = process.env.CARGO_HOME || path.join(process.env.HOME, '.cargo');
  env.RUSTUP_HOME = process.env.RUSTUP_HOME || path.join(process.env.HOME, '.rustup');
  const result = spawnSync('cargo', ['run', '--offline', '--manifest-path', path.join(temp, 'Cargo.toml')], { env, stdio: 'inherit', timeout: 900000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`fixture exited ${result.status} (signal ${result.signal})`);
} finally {
  const expectedParent = path.resolve(tmpdir());
  if (path.dirname(temp) !== expectedParent || !path.basename(temp).startsWith('sttban-caption-fixture-')) throw new Error(`Refusing cleanup: ${temp}`);
  await rm(temp, { recursive: true, force: true });
}
