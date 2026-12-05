// Offline opt-in comparison; only use an explicitly supplied local synthetic fixture.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
if (process.env.PARITY_SPEECH !== '1' || !process.env.PARITY_AUDIO) throw Error('Set PARITY_SPEECH=1 and PARITY_AUDIO to a local audio file');
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const tmp = await mkdtemp(join(tmpdir(), 'tinyasr-parity-'));
const hash = b => createHash('sha256').update(b).digest('hex');
const run = (cmd, args, opts = {}) => { const p = spawnSync(cmd, args, { encoding: 'utf8', timeout: 180000, maxBuffer: 16*1024*1024, ...opts }); if (p.error || p.status !== 0) throw Error(`${cmd} failed: ${p.error || p.stderr}`); return p.stdout; };
try {
  const fixture = resolve(process.env.PARITY_AUDIO);
  console.log('fixture sha256:', hash(await readFile(fixture)));
  const pcmFile = join(tmp, 'audio.f32');
  run('ffmpeg', ['-nostdin','-v','error','-i',fixture,'-ac','1','-ar','16000','-f','f32le',pcmFile]);
  const pcm = await readFile(pcmFile); assert.equal(pcm.length % 4, 0); assert.ok(pcm.length > 0 && pcm.length <= 16000*4*30);
  for (let i=0; i<pcm.length; i+=4) { const n = pcm.readFloatLE(i); assert.ok(Number.isFinite(n) && Math.abs(n)<=1); }
  console.log('PCM sha256:', hash(pcm), 'samples:', pcm.length/4, 'sample rate: 16000, chunks: 8000');
  const modelPaths = ['models/en-fa.tzf.gz','models/silero_vad.onnx.gz'];
  const hashes = ['026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411','4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13'];
  const sizes = [34619127,2204103];
  const decoded = [];
  for (let i=0;i<2;i++) { const b=await readFile(join(root,'vendor/tinyasr',modelPaths[i])); assert.equal(hash(b),hashes[i]); const d=gunzipSync(b,{maxOutputLength:sizes[i]}); assert.equal(d.length,sizes[i]); decoded.push(d); }
  const wasm = await readFile(join(root,'vendor/tinyasr/web/tinyasr.wasm'));
  assert.equal(hash(wasm),'5cb3bdbcdb5bda57c7cce99320875cfc8c263ba59690bb2f5dc3d30327153b9c');
  const {instance} = await WebAssembly.instantiate(wasm,{env:{now:()=>performance.now()/1000}}); const x=instance.exports;
  const alloc=n=>{const p=x.tinyasr_alloc(n);assert.ok(p);return p};
  const put=b=>{const p=alloc(b.length);new Uint8Array(x.memory.buffer,p,b.length).set(b);return p};
  const str=p=>{assert.ok(p);const b=new Uint8Array(x.memory.buffer);const end=b.indexOf(0,p);assert.ok(end>=p);return new TextDecoder().decode(b.subarray(p,end))};
  const ap=put(decoded[0]),vp=put(decoded[1]),err=alloc(256);new Uint8Array(x.memory.buffer,err,256).fill(0);
  const model=x.tinyasr_load(ap,decoded[0].length,vp,decoded[1].length,err,256);const error=str(err);x.tinyasr_dealloc(ap,decoded[0].length);x.tinyasr_dealloc(vp,decoded[1].length);x.tinyasr_dealloc(err,256);assert.ok(model,error);
  let session=0;
  try { const lang=Buffer.from('en\0'),lp=put(lang);session=x.tinyasr_session_new(model,lp,0,x.tinyasr_clock(),1,0);x.tinyasr_dealloc(lp,lang.length);assert.ok(session);
    console.log('WASM events:');
    for(let i=0;i<pcm.length;i+=32000){const part=pcm.subarray(i,i+32000),p=put(part);try{console.log(`push ${i/32000}: ${JSON.stringify(JSON.parse(str(x.tinyasr_session_push(session,p,part.length/4))))}`)}finally{x.tinyasr_dealloc(p,part.length)}}
    console.log(`finish: ${JSON.stringify(JSON.parse(str(x.tinyasr_session_finish(session))))}`);
    console.log('WASM linear memory bytes:',x.memory.buffer.byteLength);
  } finally {if(session)x.tinyasr_session_free(session);x.tinyasr_free(model)}
  const manifest=`[package]\nname = "parity-probe"\nversion = "0.0.0"\nedition = "2024"\n[dependencies]\nasr-native = { path = ${JSON.stringify(join(root,'crates/asr-native'))} }\n[[bin]]\nname = "parity-probe"\npath = ${JSON.stringify(join(root,'scripts/parity-native.rs'))}\n`;
  await writeFile(join(tmp,'Cargo.toml'),manifest);
  await writeFile(join(tmp,'Cargo.lock'), await readFile(join(root,'crates/asr-native/Cargo.lock')));
  console.log('Native events:');
  console.log(run('cargo',['run','--quiet','--offline','--manifest-path',join(tmp,'Cargo.toml'),'--',...modelPaths.map(p=>join(root,'vendor/tinyasr',p)),pcmFile],{env:{...process.env,CARGO_TARGET_DIR:join(root,'crates/asr-native/target'),CARGO_NET_OFFLINE:'true'}}));
} finally { await rm(tmp,{recursive:true,force:true}); }
