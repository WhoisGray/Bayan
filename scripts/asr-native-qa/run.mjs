// SPDX-License-Identifier: GPL-3.0-or-later
// Isolated Tauri channel fixture; never launches the production app.
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const temp = await mkdtemp(path.join(tmpdir(), 'sttban-asr-fixture-'));
try {
  for (const dir of ['src', 'assets', 'icons', 'home']) await mkdir(path.join(temp, dir));
  const source = await readFile(path.join(root, 'apps/desktop/src-tauri/src/main.rs'), 'utf8');
  const upstream = await readFile(path.join(root, 'vendor/tinyasr/src/lib.rs'), 'utf8');
  function extract(s, start, end) { const a=s.indexOf(start), b=s.indexOf(end,a+start.length); if(a<0||b<0) throw Error(`source markers changed: ${start}`); return s.slice(a,b); }
  const auth=extract(source,'#[derive(Clone, Copy)]','type Audio =');
  const emit=extract(source,'fn status(channel:', '\nfn model_paths(');
  const types=extract(upstream,'#[derive(Clone, Debug, PartialEq)]\npub struct Word', '\n/// The model files, as bytes.');
  const rust=`use serde_json::{json,Value}; use tauri::{State,ipc::Channel}; use std::{sync::Mutex,thread,time::Duration};
${auth}\n${types}\n${emit}
#[tauri::command] fn synthetic(window: tauri::WebviewWindow, channel: Channel<Value>) -> Result<(),String> {
 authorize_command(window.label(),CommandWindow::Main)?;
 thread::spawn(move || { let _=channel.send(json!({"type":"start","payload":{"kind":"live","name":null}})); status(&channel,"loading","loading_model","Loading the speech model");
 let w=|text: &str| Word {text:text.into(),start:1.0,end:2.0,join:false};
 emit_events(&channel,vec![Event::Partial{open:vec![w("draft")],tail:vec![w("tail")]},Event::Language("fa".into()),Event::Commit(vec![w("سلام")]),Event::Eou{at:2.0,p:0.5}]);
 status(&channel,"idle","done","Ready"); }); Ok(()) }
#[derive(Default)] struct Fixture(Mutex<usize>);
#[tauri::command] fn done(app:tauri::AppHandle,state:State<'_,Fixture>,error:String) { if !error.is_empty(){eprintln!("ASR_FIXTURE_FAIL: {error}");app.exit(1);return} let mut n=state.0.lock().unwrap(); *n+=1; if *n==3 {println!("ASR_FIXTURE_PASS");app.exit(0)} }
fn main(){tauri::Builder::default().manage(Fixture::default()).setup(|app| {for label in ["main","captions","rogue"] {tauri::WebviewWindowBuilder::new(app,label,tauri::WebviewUrl::App(format!("index.html?role={label}").into())).title(format!("ASR fixture: {label}")).build()?;} thread::spawn(||{thread::sleep(Duration::from_secs(30)); eprintln!("ASR_FIXTURE_TIMEOUT");std::process::exit(1)}); Ok(())}).invoke_handler(tauri::generate_handler![synthetic,done]).run(tauri::generate_context!()).expect("fixture failed");}`;
  await writeFile(path.join(temp,'src/main.rs'),rust);
  await writeFile(path.join(temp,'Cargo.toml'),'[package]\nname="asr-native-fixture"\nversion="0.1.0"\nedition="2021"\n[dependencies]\ntauri="2"\nserde_json="1"\n[build-dependencies]\ntauri-build="2"\n');
  for (const [dest,src] of [['Cargo.lock','apps/desktop/src-tauri/Cargo.lock'],['icons/icon.png','apps/desktop/src-tauri/icons/32x32.png'],['assets/fixture.js','scripts/asr-native-qa/fixture.js']]) await writeFile(path.join(temp,dest),await readFile(path.join(root,src)));
  await writeFile(path.join(temp,'build.rs'),'fn main() { tauri_build::build() }\n');
  await writeFile(path.join(temp,'tauri.conf.json'),JSON.stringify({productName:'ASR fixture',version:'0.1.0',identifier:'org.sttban.asr-fixture',build:{frontendDist:'assets'},app:{withGlobalTauri:true,windows:[],security:{csp:"default-src 'self'; script-src 'self'; connect-src ipc: http://ipc.localhost"}},bundle:{active:false}}));
  await writeFile(path.join(temp,'assets/index.html'),'<!doctype html><meta charset="utf-8"><title>Isolated ASR fixture</title><script src="fixture.js" defer></script>');
  const home=path.join(temp,'home'); const env={...process.env,HOME:home,XDG_CONFIG_HOME:path.join(home,'config'),XDG_DATA_HOME:path.join(home,'data'),XDG_CACHE_HOME:path.join(home,'cache'),CARGO_TARGET_DIR:path.join(temp,'target'),CARGO_HOME:process.env.CARGO_HOME||path.join(process.env.HOME,'.cargo'),RUSTUP_HOME:process.env.RUSTUP_HOME||path.join(process.env.HOME,'.rustup')};
  const result=spawnSync('cargo',['run','--offline','--manifest-path',path.join(temp,'Cargo.toml')],{env,stdio:'inherit',timeout:900000}); if(result.error) throw result.error; if(result.status!==0) throw Error(`fixture exited ${result.status} (${result.signal})`);
} finally { if(path.dirname(temp)!==path.resolve(tmpdir())||!path.basename(temp).startsWith('sttban-asr-fixture-')) throw Error(`Refusing cleanup: ${temp}`); await rm(temp,{recursive:true,force:true}); }
