# Feature parity

The table below was originally inspected against `vendor/tinyasr/web/index.html` at revision `e034289132667fa8e87dd8d474a4dc59d447b2dc`; it has not been comprehensively re-audited against the current pin. The focused file-import comparison below inspects current pinned revision `5144cc9dc6251fc6f451d59f3431e1664ab07fc3` (both the Git tree's submodule entry and the initialized checkout point there). Status is intentionally conservative: no desktop feature is counted complete without a corresponding passing test.

| Observed upstream web behavior | Desktop status | Required verification |
| --- | --- | --- |
| Start/stop microphone and display listening state | Not verified | Microphone lifecycle and permission test |
| Raw microphone capture fallback when silent, warning naming input | Not verified | Silent input and fallback test |
| Model and recognition language selectors; remembered variants | Not verified | Selection and restart tests |
| Auto language detection through separate tinylid WASM model, speech-only windows and confidence display | Not verified | LID fixture and fallback tests; distinct from TinyASR multi-language selection |
| Download model on first use, progress, gzip decompression, reuse loaded models | Not verified | Integrity, download error, offline and reuse tests |
| Partial open/tail display; append final commits; reset on LID replay; language status | Not verified | Streaming event sequence and replay tests |
| Full-context recognition for imported audio/video; file progress and RTF | Not verified | File fixture, accurate duration and progress tests |
| Browser file picker and drag-and-drop (first file) | Not verified | Import tests |
| Browser decode/downmix/resample to 16 kHz; supports browser codecs | Not verified | Format and resampling tests |
| Clear transcript, including during recording | Not verified | Clear-in-flight test |
| Multiple recording paragraphs, each associated with its own audio | Not verified | Multi-session playback test |
| Save last recording as 16 kHz PCM WAV | Not verified | WAV round-trip test |
| Audio/video player, click word to seek/play, playback highlight | Not verified | Timestamp synchronization test |
| Transcript scroll follows output until user scrolls away; automatic RTL per paragraph | Not verified | Scroll, Persian and mixed-direction tests |
| WASM worker, SIMD/relaxed-SIMD selection, multithreaded helper workers with single-thread fallback | Not verified | Backend parity and feature detection tests |
| Error/status messages and model/language identification display | Not verified | Worker and model failure tests |

The historical inspection noted beam width 1 for full-context passes (engine default 4), complete imported-file and recording-chunk buffering, and EOU events not displayed by the frontend. The requested desktop feature set is broader than this observed web UI; missing desktop items are tracked separately in TASKS.md.

## Current-pin focused comparison: imported files

This is a **source inspection, not a runtime or WASM test**, and does not close T09. Paths and line ranges identify the inspected checkout and working-tree code:

- **Upstream input and conversion:** [`web/index.html:674–689`](../vendor/tinyasr/web/index.html#L674-L689) reads the entire selected file with `arrayBuffer()`, decodes it with `AudioContext`, and renders one 16 kHz channel with `OfflineAudioContext`. Its file input and document drop handler select the first file ([lines 717–719](../vendor/tinyasr/web/index.html#L717-L719)). Browser codec support and exact memory usage are not established by this inspection.
- **Upstream recognition and metrics:** the page transfers the resulting PCM to its worker ([lines 710–715](../vendor/tinyasr/web/index.html#L710-L715)); the worker uses `tinyasr_file_new`/`tinyasr_file_next`, publishes progress and computes RTF ([lines 158–169](../vendor/tinyasr/web/index.html#L158-L169)), with beam 1 ([line 67](../vendor/tinyasr/web/index.html#L67)). Its UI displays percent progress and speed relative to real time ([lines 431–434](../vendor/tinyasr/web/index.html#L431-L434)).
- **Desktop path differs:** the native picker is invoked in [`main.rs:289–306`](../apps/desktop/src-tauri/src/main.rs#L289-L306). The decoder feeds a 256-block bounded channel while samples are recorded for playback, then the recognizer pushes each block and finishes ([lines 241–285](../apps/desktop/src-tauri/src/main.rs#L241-L285)). The worker constructs a streaming `Session`, calls `push` and `finish` ([`lib.rs:130–155`](../crates/asr-native/src/lib.rs#L130-L155)); its host requests beam 1 ([`main.rs:169–174`](../apps/desktop/src-tauri/src/main.rs#L169-L174)). This is a structural difference from upstream's file API, **not evidence of equivalent transcripts, timing, throughput, or bounded total application memory**.
- **Import UI:** [`FilesView.tsx:15–25`](../apps/desktop/src/views/FilesView.tsx#L15-L25) renders a picker button and cancellation; the inspected component has no drop handler. This is an observation about that component, not proof that no other native drag-and-drop path exists. The audio progress messages in the native decoder represent captured playable audio, not the upstream file API's fractional transcription progress. No RTF parity is established.

Next verification: compare both engines using the same licensed file, model, language and beam, recording commit text and timestamps; exercise picker/drop and progress in real browser and native windows. This inspection did not run these tests.

## Offline single-thread WASM smoke (2026-12-05)

The checked-in `vendor/tinyasr/web/tinyasr.wasm` artifact was instantiated with Node.js v24.21.0, using only the `env.now` import. Reproduce without network or rebuilding vendor with `node scripts/test-upstream-wasm-smoke.mjs`. The test allocates two synthetic four-byte invalid model buffers, calls `tinyasr_load`, checks for a null result and a NUL-terminated error, then frees the allocations. It passed with `not a tinyasr model file (TZF1/TZF2/TZF3/TZF4/TZF5/TZF6/TZF7)`.

That invalid-model test alone does not load a real model or process audio. A separate opt-in test, `TINYASR_WASM_REAL_MODEL=1 node scripts/test-upstream-wasm-real-model.mjs`, loaded the pinned models and pushed one second of synthetic silence; it reported one empty partial, no finish events, and 86,507,520 bytes of WASM linear memory. This is not total process RSS. Neither test establishes browser-worker behavior or parity.

## Limited offline synthetic-speech comparison (2026-12-05)

One local synthetic English AIFF, previously generated with macOS `say -v Samantha` for the sentence documented in [audio QA](audio-qa.md), was decoded once using local FFmpeg to mono 16 kHz f32le and fed identically to both streaming sessions. AIFF SHA-256 `a75652e06ae290c0e23041df0c3894ef1e8bdfbbd4ac38cf4bec6f6c5917ab24`; decoded PCM SHA-256 `ffc579cb83acf88b7301d0b4c656f8108a524004da0e978add832f69726ea01a`, 51,023 samples (3.189 s). The temporary fixture is not part of the repository. Upstream checkout was `5144cc9dc6251fc6f451d59f3431e1664ab07fc3`; the script verifies the pinned compressed ASR SHA-256 `026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411`, VAD `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13`, and WASM `5cb3bdbcdb5bda57c7cce99320875cfc8c263ba59690bb2f5dc3d30327153b9c`. Both used language `en`, beam 1, 8,000-sample pushes, and one thread. The WASM artifact ran in Node v24.21.0, while native used the actual pinned-model worker, engine version 7. This Apple Silicon host had 18 GiB memory; jobs ran sequentially, audio was capped at 30 seconds, inference at 180 seconds per child, and Cargo was offline. No downloads were attempted.

Reproduce with local FFmpeg, Node, Rust and cached locked dependencies: `PARITY_SPEECH=1 PARITY_AUDIO=/path/to/local-synthetic.aiff node scripts/parity-speech.mjs`. The script prints every raw event and checksum; the input may differ across synthesis/FFmpeg versions. The initial native build without an existing lockfile failed offline because `sha2` 0.11.2 is yanked; the successful rerun copies the repository's existing lockfile to the temporary manifest. Temporary data is removed on exit.

**Raw final commits** (both runs, times in seconds; native `join` was false for every word):

```text
Hello 0.08–0.28 | world, 0.44–0.48 | this 0.96–1.00 | is 1.20–1.32
 a 1.32–1.48 | test 1.48–1.72 | of 1.72–1.76 | speech 1.92–2.16 | recognition. 2.32–2.88
```

Both finish calls also emitted an empty partial. Raw partial text per push (each arrow separates consecutive events, empty brackets denote no event):

```text
push  WASM                                         native
0     empty → Hello, From.                         empty → Hello, From.
1     Hello world.                                 []
2     Hello world, this is                         []
3     Hello world, this is a Tesla.                Hello world, this is a test of speed.
      → Hello world, this is a test of sp
4     Hello world! This is a test of speech rate.  []
5     Hello world, this is a test of speech recognition. []
6     []                                           []
```

The partial events and their timestamps are not equivalent; the script prints full raw timestamps. Timing-dependent scheduling is a possible factor, not an established cause: both sessions use wall-clock callbacks and were run sequentially, not with a controlled shared clock. Final words and printed times matched in this run only. WASM linear memory was 86,507,520 bytes, not total RSS; no comparative performance measurement was made. This tests neither the upstream browser file API/worker nor actual desktop UI, physical or human speech, Persian, varied inputs, real-time pacing, SIMD variants or other platforms. It is not an accuracy, acceptance or general parity claim, and T09 remains open.

### Raw event log (successful rerun)

```text
fixture sha256: a75652e06ae290c0e23041df0c3894ef1e8bdfbbd4ac38cf4bec6f6c5917ab24
PCM sha256: ffc579cb83acf88b7301d0b4c656f8108a524004da0e978add832f69726ea01a samples: 51023 sample rate: 16000, chunks: 8000
WASM events:
push 0: [{"type":"partial","open":[],"tail":[]},{"type":"partial","open":[{"text":"Hello,","start":0,"end":0.04},{"text":"From.","start":0.04,"end":0.08}],"tail":[]}]
push 1: [{"type":"partial","open":[{"text":"Hello","start":0.08,"end":0.28},{"text":"world.","start":0.28,"end":0.32}],"tail":[]}]
push 2: [{"type":"partial","open":[{"text":"Hello","start":0.08,"end":0.28},{"text":"world,","start":0.44,"end":0.48},{"text":"this","start":0.92,"end":0.96},{"text":"is","start":0.96,"end":1}],"tail":[]}]
push 3: [{"type":"partial","open":[{"text":"Hello","start":0.08,"end":0.28},{"text":"world,","start":0.44,"end":0.48},{"text":"this","start":0.96,"end":1},{"text":"is","start":1.16,"end":1.24},{"text":"a","start":1.24,"end":1.28},{"text":"Tesla.","start":1.28,"end":1.32}],"tail":[]},{"type":"partial","open":[{"text":"Hello","start":0.08,"end":0.28},{"text":"world,","start":0.44,"end":0.48},{"text":"this","start":0.96,"end":1},{"text":"is","start":1.2,"end":1.32},{"text":"a","start":1.32,"end":1.48},{"text":"test","start":1.48,"end":1.6},{"text":"of","start":1.6,"end":1.64},{"text":"sp","start":1.64,"end":1.68}],"tail":[]}]
push 4: [{"type":"partial","open":[{"text":"Hello","start":0.08,"end":0.28},{"text":"world!","start":0.44,"end":0.48},{"text":"This","start":0.96,"end":1},{"text":"is","start":1.16,"end":1.28},{"text":"a","start":1.28,"end":1.32},{"text":"test","start":1.48,"end":1.56},{"text":"of","start":1.72,"end":1.88},{"text":"speech","start":1.88,"end":1.92},{"text":"rate.","start":1.92,"end":1.96}],"tail":[]}]
push 5: [{"type":"partial","open":[{"text":"Hello","start":0.08,"end":0.28},{"text":"world,","start":0.44,"end":0.48},{"text":"this","start":0.96,"end":1},{"text":"is","start":1.16,"end":1.32},{"text":"a","start":1.32,"end":1.48},{"text":"test","start":1.48,"end":1.56},{"text":"of","start":1.72,"end":1.88},{"text":"speech","start":1.88,"end":2.2},{"text":"recognition.","start":2.2,"end":2.24}],"tail":[]}]
push 6: []
finish: [{"type":"commit","words":[{"text":"Hello","start":0.08,"end":0.28},{"text":"world,","start":0.44,"end":0.48},{"text":"this","start":0.96,"end":1},{"text":"is","start":1.2,"end":1.32},{"text":"a","start":1.32,"end":1.48},{"text":"test","start":1.48,"end":1.72},{"text":"of","start":1.72,"end":1.76},{"text":"speech","start":1.92,"end":2.16},{"text":"recognition.","start":2.32,"end":2.88}]},{"type":"partial","open":[],"tail":[]}]
WASM linear memory bytes: 86507520
Native events:
ready: Ready { engine_version: 7, languages: ["en", "fa"], chunk_ms: 320, sample_rate: 16000, threads: 1 }
push 0: [Partial { open: [], tail: [] }, Partial { open: [Word { text: "Hello,", start: 0.0, end: 0.04, join: false }, Word { text: "From.", start: 0.04, end: 0.08, join: false }], tail: [] }]
push 1: []
push 2: []
push 3: [Partial { open: [Word { text: "Hello", start: 0.08, end: 0.28, join: false }, Word { text: "world,", start: 0.44, end: 0.48, join: false }, Word { text: "this", start: 0.96, end: 1.0, join: false }, Word { text: "is", start: 1.16, end: 1.32, join: false }, Word { text: "a", start: 1.32, end: 1.48, join: false }, Word { text: "test", start: 1.48, end: 1.64, join: false }, Word { text: "of", start: 1.64, end: 1.68, join: false }, Word { text: "speed.", start: 1.68, end: 1.72, join: false }], tail: [] }]
push 4: []
push 5: []
push 6: []
finish: [Commit([Word { text: "Hello", start: 0.08, end: 0.28, join: false }, Word { text: "world,", start: 0.44, end: 0.48, join: false }, Word { text: "this", start: 0.96, end: 1.0, join: false }, Word { text: "is", start: 1.2, end: 1.32, join: false }, Word { text: "a", start: 1.32, end: 1.48, join: false }, Word { text: "test", start: 1.48, end: 1.72, join: false }, Word { text: "of", start: 1.72, end: 1.76, join: false }, Word { text: "speech", start: 1.92, end: 2.16, join: false }, Word { text: "recognition.", start: 2.32, end: 2.88, join: false }]), Partial { open: [], tail: [] }]

```
