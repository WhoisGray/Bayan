// SPDX-License-Identifier: GPL-3.0-or-later
// Disposable native IPC authorization fixture; never starts the production application.
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const temp = await mkdtemp(path.join(tmpdir(), 'sttban-ipc-fixture-'));
try {
  for (const dir of ['src', 'assets', 'icons', 'home']) await mkdir(path.join(temp, dir));
  await writeFile(path.join(temp, 'icons/icon.png'), await readFile(path.join(root, 'apps/desktop/src-tauri/icons/32x32.png')));
  const source = await readFile(path.join(root, 'apps/desktop/src-tauri/src/main.rs'), 'utf8');
  function extract(start, end) {
    const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
    if (a < 0 || b < 0) throw new Error(`source markers changed: ${start}`);
    return source.slice(a, b);
  }
  const auth = extract('#[derive(Clone, Copy)]', 'type Audio =');
  const runtimeType = extract('#[derive(Serialize)]', '#[derive(Serialize)]\n#[serde(rename_all = "camelCase")]\nstruct FfmpegStatus');
  const runtime = extract('#[tauri::command]\nfn runtime_info', '/// `code`');
  const stop = extract('#[tauri::command]\nfn stop_recording', 'fn main()');
  const rust = `use serde::Serialize; use std::{sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}, thread}; use tauri::State;
${auth}
#[derive(Default)] struct Controller { active: Arc<Mutex<Option<Arc<AtomicBool>>>> }
${runtimeType}\n${runtime}\n${stop}
#[derive(Default)] struct Fixture(Mutex<usize>);
#[tauri::command] fn done(app: tauri::AppHandle, state: State<'_, Fixture>, error: String) { if !error.is_empty() { eprintln!("IPC_FIXTURE_FAIL: {error}"); app.exit(1); return; } let mut n=state.0.lock().unwrap(); *n+=1; if *n==3 { println!("IPC_FIXTURE_PASS"); app.exit(0); } }
fn main() { tauri::Builder::default().manage(Controller::default()).manage(Fixture::default()).setup(|app| { for label in ["main", "captions", "rogue"] { tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App(format!("index.html?role={label}").into())).title(format!("IPC fixture: {label}")).build()?; } Ok(()) }).invoke_handler(tauri::generate_handler![runtime_info, stop_recording, done]).run(tauri::generate_context!()).expect("fixture failed"); }
`;
  await writeFile(path.join(temp, 'src/main.rs'), rust);
  await writeFile(path.join(temp, 'Cargo.toml'), '[package]\nname="ipc-native-fixture"\nversion="0.1.0"\nedition="2021"\n[dependencies]\ntauri="2"\nserde={version="1",features=["derive"]}\n[build-dependencies]\ntauri-build="2"\n');
  await writeFile(path.join(temp, 'Cargo.lock'), await readFile(path.join(root, 'apps/desktop/src-tauri/Cargo.lock')));
  await writeFile(path.join(temp, 'build.rs'), 'fn main() { tauri_build::build() }\n');
  await writeFile(path.join(temp, 'tauri.conf.json'), JSON.stringify({productName:'IPC fixture',version:'0.1.0',identifier:'org.sttban.ipc-fixture',build:{frontendDist:'assets'},app:{withGlobalTauri:true,windows:[],security:{csp:"default-src 'self'; script-src 'self'; connect-src ipc: http://ipc.localhost"}},bundle:{active:false}}));
  await writeFile(path.join(temp, 'assets/index.html'), '<!doctype html><title>Isolated IPC fixture</title><script src="fixture.js" defer></script>');
  await writeFile(path.join(temp, 'assets/fixture.js'), await readFile(path.join(root, 'scripts/ipc-native-qa/fixture.js')));
  const home = path.join(temp, 'home');
  const env = {...process.env, HOME:home, XDG_CONFIG_HOME:path.join(home,'config'), XDG_DATA_HOME:path.join(home,'data'), XDG_CACHE_HOME:path.join(home,'cache'), CARGO_TARGET_DIR:path.join(temp,'target'), CARGO_HOME:process.env.CARGO_HOME || path.join(process.env.HOME,'.cargo'), RUSTUP_HOME:process.env.RUSTUP_HOME || path.join(process.env.HOME,'.rustup')};
  const result = spawnSync('cargo',['run','--offline','--manifest-path',path.join(temp,'Cargo.toml')],{env,stdio:'inherit',timeout:900000});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`fixture exited ${result.status} (signal ${result.signal})`);
} finally {
  if (path.dirname(temp) !== path.resolve(tmpdir()) || !path.basename(temp).startsWith('sttban-ipc-fixture-')) throw new Error(`Refusing cleanup: ${temp}`);
  await rm(temp,{recursive:true,force:true});
}
