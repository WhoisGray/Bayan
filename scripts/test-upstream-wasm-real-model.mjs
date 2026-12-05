// Opt-in, offline, single-thread WASM silence smoke. See docs/FEATURE_PARITY.md for limits.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

if (process.env.TINYASR_WASM_REAL_MODEL !== '1') {
  console.log('SKIP: set TINYASR_WASM_REAL_MODEL=1 to run this resource-intensive offline test');
  process.exit(0);
}
const root = new URL('../vendor/tinyasr/', import.meta.url);
const models = [
  ['models/en-fa.tzf.gz', '026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411', 34619127],
  ['models/silero_vad.onnx.gz', '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13', 2204103],
];
const dir = await mkdtemp(join(tmpdir(), 'tinyasr-wasm-'));
try {
  const files = [];
  for (const [name, expected, size] of models) {
    const compressed = await readFile(new URL(name, root));
    assert.equal(createHash('sha256').update(compressed).digest('hex'), expected);
    const data = gunzipSync(compressed, { maxOutputLength: size });
    assert.equal(data.length, size);
    const file = join(dir, String(files.length));
    await writeFile(file, data, { mode: 0o600 });
    files.push(file);
  }
  const bytes = await readFile(new URL('web/tinyasr.wasm', root));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '5cb3bdbcdb5bda57c7cce99320875cfc8c263ba59690bb2f5dc3d30327153b9c');
  const { instance } = await WebAssembly.instantiate(bytes, { env: { now: () => performance.now() / 1000 } });
  const x = instance.exports;
  const alloc = n => { const p = x.tinyasr_alloc(n); assert.ok(p, 'allocation failed'); return p; };
  const put = b => { const p = alloc(b.length); new Uint8Array(x.memory.buffer, p, b.length).set(b); return p; };
  const str = p => { assert.ok(p, 'null string'); const b = new Uint8Array(x.memory.buffer); const end = b.indexOf(0, p); assert.ok(end >= p, 'unterminated string'); return new TextDecoder().decode(b.subarray(p, end)); };
  const a = await readFile(files[0]); const v = await readFile(files[1]);
  const ap = put(a), vp = put(v), err = alloc(256);
  new Uint8Array(x.memory.buffer, err, 256).fill(0);
  const model = x.tinyasr_load(ap, a.length, vp, v.length, err, 256);
  const error = str(err);
  x.tinyasr_dealloc(ap, a.length); x.tinyasr_dealloc(vp, v.length); x.tinyasr_dealloc(err, 256);
  assert.ok(model, `model load failed: ${error}`);
  let session = 0;
  try {
    const langs = new TextEncoder().encode('en\0'); const lp = put(langs);
    session = x.tinyasr_session_new(model, lp, 0, x.tinyasr_clock(), 1, 0);
    x.tinyasr_dealloc(lp, langs.length);
    assert.ok(session, 'session creation failed');
    const samples = 16000, pcm = alloc(samples * 4);
    new Uint8Array(x.memory.buffer, pcm, samples * 4).fill(0);
    let pushed;
    try { pushed = JSON.parse(str(x.tinyasr_session_push(session, pcm, samples))); }
    finally { x.tinyasr_dealloc(pcm, samples * 4); }
    const finished = JSON.parse(str(x.tinyasr_session_finish(session)));
    assert.ok(Array.isArray(pushed) && Array.isArray(finished));
    console.log(JSON.stringify({ result: 'PASS', samples, sampleRate: 16000, beam: 1, language: 'en', pushEvents: pushed, finishEvents: finished, wasmMemoryBytes: x.memory.buffer.byteLength }));
  } finally { if (session) x.tinyasr_session_free(session); x.tinyasr_free(model); }
} finally { await rm(dir, { recursive: true, force: true }); }
