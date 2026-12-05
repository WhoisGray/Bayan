// Offline single-thread upstream WASM ABI smoke; no real model or inference.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const path = new URL('../vendor/tinyasr/web/tinyasr.wasm', import.meta.url);
const bytes = await readFile(path);
const { instance } = await WebAssembly.instantiate(bytes, { env: { now: () => performance.now() / 1000 } });
const x = instance.exports;
assert.ok(x.memory instanceof WebAssembly.Memory);
for (const name of ['tinyasr_alloc', 'tinyasr_dealloc', 'tinyasr_load', 'tinyasr_version']) {
  assert.equal(typeof x[name], 'function', `missing ${name}`);
}
const model = x.tinyasr_alloc(4);
const vad = x.tinyasr_alloc(4);
const error = x.tinyasr_alloc(256);
assert.ok(model && vad && error, 'allocation failed');
try {
  new Uint8Array(x.memory.buffer, model, 4).set([1, 2, 3, 4]);
  new Uint8Array(x.memory.buffer, vad, 4).set([5, 6, 7, 8]);
  new Uint8Array(x.memory.buffer, error, 256).fill(0);
  assert.equal(x.tinyasr_load(model, 4, vad, 4, error, 256), 0, 'invalid models must be rejected');
  const buffer = new Uint8Array(x.memory.buffer, error, 256);
  const end = buffer.indexOf(0);
  assert.ok(end > 0, 'missing NUL-terminated error');
  console.log(`PASS: single-thread WASM instantiated and rejected synthetic invalid models: ${new TextDecoder().decode(buffer.subarray(0, end))}`);
} finally {
  x.tinyasr_dealloc(model, 4);
  x.tinyasr_dealloc(vad, 4);
  x.tinyasr_dealloc(error, 256);
}
