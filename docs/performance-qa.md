# Transcript and bundle performance QA

Status: **not accepted for production performance**. The measurements below include Node server-render, store and search-helper measurements and a limited isolated headless Chromium search input-to-DOM/frame proxy, not native WebKit or live playback measurements. Actual React render counts, playback frame costs, native input-to-paint latency, scrolling, memory after native window closure and device energy use remain not tested.

## Environment and method

- Apple M3 Pro, 18 GiB RAM; macOS 27.2 (26B123), arm64; Node 24.21.0.
- Command: `npm run build` then `node --expose-gc scripts/benchmark-transcript.mjs`.
- Each case creates N ordered segments with one alternating Persian/English word each. Editor output is rendered by React's `renderToStaticMarkup`; this does not create a DOM or run effects. Samples are one run, not statistically stable benchmarks. Initial cases include warmup/JIT effects and are not directly comparable as a cold-start series.
- The edit measurements assign one or ten correction entries, then time evaluation of the cached transcript. The cached-read column times 1,000 consecutive reads. Heap figures are Node heap deltas following explicit GC; they include Vite/React overhead and do not measure WKWebView or native PCM memory. In the pre-fix run shown below, clear was followed by a read of `transcript.value` to invalidate the retained cache before GC. The current script measures clear without that extra read.

## One observed run before coordinator fixes

| Segments | Initial editor SSR | Markup bytes | 1,000 cached reads | One edit derivation | Ten edit derivation | Full SSR after edits | Heap Δ after render | Heap Δ after clear |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 134.80 ms | 323,267 | 0.37 ms | 1.80 ms | 2.76 ms | 29.94 ms | 1.80 MiB | 0.95 MiB |
| 5,000 | 139.79 ms | 1,606,869 | 0.16 ms | 8.13 ms | 13.52 ms | 186.82 ms | 5.43 MiB | 0.75 MiB |
| 10,000 | 282.29 ms | 3,224,373 | 0.17 ms | 16.91 ms | 28.05 ms | 204.92 ms | 10.42 MiB | 1.15 MiB |
| 20,000 | 539.31 ms | 6,469,373 | 0.15 ms | 37.77 ms | 56.49 ms | 511.77 ms | 20.60 MiB | 2.10 MiB |

These are not interactive responsiveness or leak measurements. The output grows substantially with segment count. Before this run, the editor validated and exported the entire transcript during each parent render, while the parent subscribed to all store updates including playback time. The coordinator subsequently memoized the validation and count, and clears the cached transcript on session clear. The edited transcript derivation still loops over edits and calls a function that traverses/copies the segments for each edit. These are scaling risks to investigate with a browser profiler and representative multiword recordings, not a measured frame-rate claim. Memoized segment components use selected snapshots, but the actual number of React renders per playback tick has not been instrumented here.

The cache uses segment-array identity and length plus edits-object identity. Normal commit append and editor replacement of `edits.value` invalidate it; same-length in-place mutation of a committed word or in-place mutation of the edits object is not represented in the cache key. The clear-memory reading above forces a transcript read; it does not measure the coordinator's subsequent explicit cache reset.

A single post-fix rerun without rebuilding the bundle showed 20,000-segment initial SSR 826.30 ms, one-edit derivation 37.93 ms, ten-edit derivation 144.72 ms, and post-edit SSR 516.05 ms. This noisy single rerun does not establish a regression or speedup; SSR does not retain React hook memoization across renders. It confirms only that the benchmark still executes with the fixes.

After changing the benchmark to call clear without a subsequent transcript read, another run measured at 20,000 segments 552.04 ms initial SSR, 39.50 ms one-edit derivation, 62.46 ms ten-edit derivation and a 2.10 MiB Node heap delta after clear and explicit GC. This still cannot establish the absence of a leak or native WebView memory retention.

## Production JavaScript bundle

Measured from `dist/assets` after the existing production build. Values are bytes; gzip and Brotli use Node's default compression settings. Total is the sum of compressed independent files, not a network trace.

The table records the pre-fix build. A later build observed during the final rerun totaled **499,653 raw / 155,521 gzip / 134,693 Brotli** bytes. Its main chunk was 472,677 / 144,683 / 124,967 bytes; adding its Home chunk gives **476,172 / 146,049 / 126,183** bytes for those two files. Other route sizes remained within tens of bytes of the table values.

| Chunk | Raw | Gzip | Brotli |
| --- | ---: | ---: | ---: |
| main index | 472,468 | 144,595 | 124,777 |
| Home | 3,495 | 1,365 | 1,219 |
| Settings | 2,208 | 782 | 675 |
| Live | 3,626 | 1,143 | 1,010 |
| Files | 3,007 | 1,270 | 1,143 |
| TranscriptPanel | 3,830 | 1,744 | 1,566 |
| AudioPlayer | 5,518 | 2,391 | 2,192 |
| Editor | 5,229 | 2,120 | 1,904 |
| **All JavaScript** | **499,381** | **155,410** | **134,486** |

The HTML references the main chunk; Home is lazy-loaded on the initial route. Their sum is 475,963 raw / 145,960 gzip / 125,996 Brotli bytes, excluding HTML, CSS, fonts and artwork. Live and File additionally load the shared TranscriptPanel and AudioPlayer chunks; Editor additionally loads AudioPlayer. The earlier 411.42 KB and 130.65 KB figures were individual chunks, not a recorded total or measured initial request set; adding them gives 542.07 KB, but does not establish the former total or route payload. This checkout's full current JS total and initial request set therefore cannot be reliably compared with an unrecorded previous total.

## Native ARM64 pinned-worker lifecycle: measured 2026-12-04

This is a **debug test-process measurement**, not a measurement of the Tauri app, speech recognition throughput, interactive latency, or production readiness. On Apple M3 Pro, 18 GiB RAM, macOS 27.2 (26B123), arm64, Rust 1.97.1, the existing `live_qa` test loaded the pinned compressed models with two worker threads, exercised error recovery and sequential English/Persian sessions, pushed one second of silence per session, cancelled one and finished the other, then shut down. All three runs passed. Startup, model verification/decompression/loading, test harness, silence processing and shutdown are included; there is no real-time pacing. Silence does not represent speech inference workload.

The TinyASR checkout was `5144cc9dc6251fc6f451d59f3431e1664ab07fc3`; SHA-256 of `vendor/tinyasr/models/en-fa.tzf.gz` was `026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411` and of `vendor/tinyasr/models/silero_vad.onnx.gz` was `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13`.

| Run | Wall s | User CPU s | System CPU s | Mean CPU, one core = 100% | Maximum RSS bytes | Peak footprint bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5.94 | 7.33 | 0.09 | 124.9% | 134,070,272 | 131,400,208 |
| 2 | 5.67 | 7.03 | 0.08 | 125.4% | 133,496,832 | 130,843,176 |
| 3 | 5.69 | 7.03 | 0.08 | 125.0% | 134,201,344 | 131,547,688 |

CPU percentage is calculated from the printed, rounded values `(user + system) / wall × 100`; it is process CPU averaged across the entire run, not peak or system-wide CPU. Memory fields are the macOS `/usr/bin/time -l` process maxima, not retained memory, a leak check, or total application/WebKit memory. Three samples are insufficient for stable performance conclusions; the machine was not isolated from other work.

Reproduce from the repository root on macOS, with the pinned submodule and models present. Compile separately so the compiler is excluded; replace the executable with the exact path printed by Cargo, since its hash may differ:

```sh
cargo test --manifest-path crates/asr-native/Cargo.toml --test live_qa --no-run
export TINYASR_TEST_ASR="$PWD/vendor/tinyasr/models/en-fa.tzf.gz"
export TINYASR_TEST_VAD="$PWD/vendor/tinyasr/models/silero_vad.onnx.gz"
/usr/bin/time -l crates/asr-native/target/debug/deps/live_qa-d538c85c3bb81714 \
  --ignored --exact pinned_worker_recovers_and_accepts_sequential_language_sessions --nocapture
```

Verify the test reports one passed, not zero selected, and check the model hashes and source revision before comparing. T06's native application responsiveness, speech workload, long-running memory and energy remain open.

## Editor search helper: synthetic Node measurement, 2026-12-04

On Apple M3 Pro, macOS arm64, Node 24.21.0, run `node scripts/benchmark-editor-search.mjs`. The script calls the actual Editor `searchProjection` helper on already constructed projections, alternating one Persian or English text unit per segment. For each size and query it performs five warmups then 30 timed calls, checks result counts outside the timed section, and reports the middle sorted sample and nearest-rank p95 (29th sample). One observed run, milliseconds:

| Segments | Persian match median / p95 (half match) | Missing median / p95 (none match) |
| ---: | ---: | ---: |
| 1,000 | 0.130 / 0.203 | 0.111 / 0.206 |
| 5,000 | 0.601 / 0.850 | 0.561 / 0.734 |
| 10,000 | 1.191 / 1.460 | 1.066 / 1.251 |
| 20,000 | 2.298 / 2.740 | 2.150 / 2.453 |
| 50,000 | 6.046 / 6.675 | 5.521 / 5.822 |

These are warm synchronous helper times on one machine, not input-to-paint latency. Projection construction, multiword/longer segments, React reconciliation, DOM layout, navigation/scrolling, memory, browser JavaScript engines and native WKWebView are excluded. The Editor renders all segments; the helper result alone does not establish a responsive 50k-segment UI. Machine load, garbage collection and JIT affect results; repeat on representative data and native hardware. No search optimization is claimed from this measurement.

## Editor search: isolated Chromium input-to-DOM and frame proxy, 2026-12-04

On Apple M3 Pro, 18 GiB RAM, macOS arm64, Node 24.21.0 and headless Google Chrome 158.0.8127.108, `node scripts/benchmark-editor-browser.mjs 1000 5000` built the actual `EditorView` and store with Vite production mode, served a local temporary fixture, and used a fresh temporary Chrome profile. The synthetic one-word segments alternate `سلام synthetic text` and `ordinary synthetic text` (each text is one word object); no real transcript or application profile was used. The fixture has no application stylesheet or Tauri host. After all expected segment articles mounted and two animation frames elapsed, CDP `Input.insertText` replaced the selected search text, alternating Persian half-match and missing queries. Each case had two warmups and 10 recorded samples; counts/status were asserted. The first attempted run timed out due to an incorrect expected English status string; it was corrected before the reported run.

DOM time is from the actual input event handler to a MutationObserver seeing the expected result status, including React processing, not keystroke hardware or CDP transport. Frame proxy is from that input event to the second `requestAnimationFrame` after the status mutation. It allows a rendering opportunity but is **not proof of actual presentation or paint completion**; headless frame scheduling and missing CSS limit its interpretation. The median is the upper middle sample, p95 the nearest rank (maximum of 10). Times are milliseconds:

| Segments | Query | Input → status DOM median / p95 | Input → double-rAF median / p95 |
| ---: | --- | ---: | ---: |
| 1,000 | Persian, 500 match | 7.4 / 8.3 | 26.0 / 34.8 |
| 1,000 | Missing | 4.8 / 8.5 | 17.9 / 27.4 |
| 5,000 | Persian, 2,500 match | 12.6 / 13.5 | 24.8 / 34.2 |
| 5,000 | Missing | 12.3 / 13.6 | 27.7 / 29.9 |

This is one non-isolated machine run, with few samples and potential JIT, GC and scheduling effects; it is not a percentile guarantee. Insertion replaces a whole string, rather than typing each character or exercising IME. Navigation, scrolling, initial mounting, actual pixels, production styles, app shell, native WKWebView and realistic long multiword transcript structure are excluded. No 50k browser case was attempted; the script explicitly caps cases at 10k pending safety review. The script terminates its Chrome process, closes its server and removes its temporary profile and artifacts in `finally`. These observations do not establish native or production responsiveness.

## Remaining measurements

Use a production Tauri WebKit build with real audio and 1k/5k/10k/20k representative segments. Record React Profiler commits and actual segment render counts while seeking and playing; capture interaction delay, scroll frame times, editing latency, process memory before/after clear and window close, and repeat each measurement. Measure search input-to-paint, navigation and scrolling in the implemented Editor, including multiword segments and 50k segments where feasible. Physical-device and native-window results are not inferred from the Node measurements.

## Persistent worker and speech benchmark: measured 2026-12-12

The desktop app now keeps one loaded worker for all sessions (see `docs/ARCHITECTURE.md`), so the load time below is paid once at app start instead of once per session. This section measures the worker in isolation. It does **not** measure the Tauri app, capture, playback, or how long the app waits at startup.

- Machine: Apple M5 (Virtual) — a macOS VM with 4 vCPUs and 8 GiB RAM, macOS 15.7.7 (24G720), arm64. Not the M3 Pro used above, so these numbers aren't comparable with that table, and VM scheduling adds noise.
- Toolchain: rustc/cargo 1.100.1, `--release`; cargo's target directory was off the shared volume (on the shared volume the build fails with an mmap error).
- TinyASR `5144cc9dc6251fc6f451d59f3431e1664ab07fc3`; models `en-fa.tzf.gz` (`026ec5da…6411`) and `silero_vad.onnx.gz` (`4f4fd094…bc13`), both hash-checked by the worker.
- Audio: 29.784 s of synthetic English speech made with macOS `say` (16 kHz mono 16-bit WAV, SHA-256 `0808986e7f562474f374fc949c602ac8f90081481078ca4b1103b0fb66997b39`). Not real speech; no Persian audio was measured.
- Command: `TINYASR_TEST_ASR=… TINYASR_TEST_VAD=… cargo run --release --example bench -- speech-en.wav en`.
- Method: per thread count, load time = spawn → `Ready` (SHA-256 check + gunzip + model load). Wall = `Start` through `Finished`, pushing 100 ms blocks with no real-time pacing. RTF = wall ÷ audio seconds (below 1 = faster than real time). Each run decoded 83 committed words. Two runs, one after another.

| Threads | Load s (run 1 / 2) | Audio s | Wall s (run 1 / 2) | RTF (run 1 / 2) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 0.334 / 0.418 | 29.784 | 12.388 / 12.534 | 0.416 / 0.421 |
| 2 | 0.400 / 0.278 | 29.784 | 11.899 / 8.111 | 0.400 / 0.272 |
| 4 | 0.706 / 0.291 | 29.784 | 10.874 / 7.383 | 0.365 / 0.248 |
| 8 | 0.444 / 0.331 | 29.784 | 12.875 / 8.376 | 0.432 / 0.281 |

What this shows: on this machine, a release-mode load takes about 0.3–0.7 s, which is what the persistent worker saves on each session after the first. Multithreading helped in run 2 (4 threads fastest), but the two runs vary by up to 50%, so treat these as two noisy samples, not a speedup curve. 8 threads oversubscribes the 4 vCPUs. The app uses `min(cores, 4)` threads. Not measured: load time in a debug build or the bundled app, memory held by the resident model, real or Persian speech, and other machines.

## Fast mode for files: measured 2026-12-13

Sequential path (one live session, as in the normal mode) against `asr_native::parallel` with N workers.

- Machine: Apple M5 (Virtual), 4 vCPUs, 8 GiB RAM, macOS 15.7.7. **The machine was busy** (load average 14 to 50, including an unrelated process using about two cores), so the times are rough. Runs were one after another, one sample each.
- Engine and models: as in the section above, release build, thread pool of 4 in both paths.
- Audio: 208.0 s of synthetic English (macOS `say`, voice Samantha, 16 kHz mono), 699 words in the source text, read three times over. Not real speech.
- Command: `cargo run --release --example parallel_bench -- <audio> <language> <reference.txt> [workers...]`. Decoding and model loading are excluded. The English rows are separate processes under `/usr/bin/time -l`, each with its own sequential run.
- "Edits" is the word edit distance after removing punctuation and case. "Start difference" compares words that are equal in both texts.

| Language setting | N | Sequential | Fast mode | Speedup | Edits against sequential | Edits against source (sequential / fast) | Start difference, median / p95 / max | Peak resident memory |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| English | sequential only | 124.7 s | | | | 18 / | | 213 MB |
| English | 1 | 125.3 s | 14.5 s | 8.6x | 6 of 698 | 17 / 19 | 10 / 30 / 50 ms | 305 MB |
| English | 2 | 131.8 s | 17.5 s | 7.5x | 6 of 698 | 17 / 19 | 10 / 40 / 50 ms | 358 MB |
| English | 4 | 129.0 s | 8.8 s | 14.7x | 8 of 697 | 19 / 19 | 10 / 30 / 50 ms | 418 MB |
| Persian and English | 1 | 219.9 s | 15.8 s | 13.9x | 9 of 698 | 22 / 19 | 10 / 40 / 70 ms | not measured |
| Persian and English | 2 | same run | 12.1 s | 18.2x | 9 of 698 | 22 / 19 | 10 / 40 / 70 ms | not measured |
| Persian and English | 4 | same run | 10.6 s | 20.7x | 9 of 698 | 22 / 19 | 10 / 40 / 70 ms | not measured |

Most of the gain comes from the offline pass, not from parallel work: N = 4 was 1.5 to 1.7 times as fast as N = 1, and N = 2 was slower than N = 1 in the English run, which shows the noise. The resident-memory figure includes the whole recording held by the benchmark and the sequential run before it. The normal mode itself varies by a word or so between runs, because the live session adapts to the clock.

### Persian

Real recorded speech, not synthetic: the 50 sample clips of [ManaTTS](https://github.com/MahtaFetrat/ManaTTS-Persian-Speech-Dataset) at commit `5ee92110143b01cdf46ee27e0df1cb7ebb39a7f0` (`sample_data/data.zip`, CC0 1.0 according to its README), joined in the order of `metadata.csv`. One speaker, clean recording, 44.1 kHz mono. The clips were joined once with 0.6 s of digital silence after each, and once with nothing added. The audio is not in this repository. Same machine, still busy (load average 15 to 39); one run each.

| Audio | Language setting | N | Sequential | Fast mode | Speedup | Edits against sequential | Edits against reference (sequential / fast) | Start difference, median / p95 / max |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 268.1 s, silence added | Persian | 1 | 167.7 s | 29.1 s | 5.8x | 18 of 551 (3.3%) | 109 / 108 of 518 | 10 / 30 / 470 ms |
| | | 2 | same run | 22.7 s | 7.4x | 18 of 551 | 109 / 108 | 10 / 30 / 470 ms |
| | | 4 | same run | 21.8 s | 7.7x | 18 of 551 | 109 / 108 | 10 / 30 / 470 ms |
| 238.1 s, nothing added | Persian | 1 | 148.2 s | 25.1 s | 5.9x | 5 of 535 (0.9%) | 88 / 89 of 518 | 10 / 40 / 70 ms |
| | | 2 | same run | 21.3 s | 7.0x | 5 of 535 | 88 / 89 | 10 / 40 / 70 ms |
| | | 4 | same run | 19.9 s | 7.4x | 5 of 535 | 88 / 89 | 10 / 40 / 70 ms |
| First 100 s, nothing added | Persian and English | 1 | 56.6 s | 10.0 s | 5.7x | 4 of 231 (1.7%) | not measured | 10 / 40 / 40 ms |
| | (Persian was detected) | 4 | same run | 8.8 s | 6.5x | 4 of 231 | not measured | 10 / 40 / 40 ms |

The reference counts are not an accuracy figure: some clips are rated MIDDLE or REJECT by the dataset, and spacing differences count as errors. They show only that Fast mode was no worse than the normal mode here.

**Decision:** Fast mode ships as experimental and, by the project owner's decision, on by default. It passes the 1.5x and small-difference test on synthetic English and on clean single-speaker Persian. Known risks: noisy or conversational recordings are unmeasured with this splitter (an earlier version differed from the normal mode on about one word in eight of a Persian interview, pull request 1), and "Persian and English", the default language setting, uses one language for a whole mixed file. Also not measured: files longer than 268 s with this splitter, the desktop app end to end, and other machines.

## Lost sentence endings: blank penalty (2026-12-13)

Six macOS English voices, clean audio, language fixed to English, beam 1 unless stated, on engine `5144cc9` in a temporary harness outside this repository. "Plain" is 36 sentences with two lengths of leading silence (432 recordings, 5,688 words). "Openers" is 8 sentences that start with a short phrase, with eight lengths of leading silence (384 recordings, 5,184 words). "Endings" counts recordings that lost two or more words at the end.

| Variant | Plain: word errors / missing words / endings | Openers: word errors / missing words / endings |
| --- | ---: | ---: |
| Upstream | 1.65% / 84 / 1 | 4.34% / 223 / 6 |
| Beam 2 | 1.92% / 54 / 0 | 1.87% / 70 / 0 |
| Beam 4 | 1.04% / 51 / 0 | 0.79% / 41 / 0 |
| Blank penalty 0.5 | 0.86% / 44 / 0 | 0.77% / 40 / 0 |
| **Blank penalty 1** | **0.76% / 41 / 0** | **0.56% / 29 / 0** |
| Blank penalty 2 | 1.60% / 45 / 0 | 2.22% / 26 / 0 |

Penalty 1 improved 84 recordings and made 2 worse. At 2, errors rise again. No variant wrote a word for 20 clips of silence, noise, tones and clicks. The speed comparison was inconclusive: identical runs differed by up to five times on this machine.

Fast mode uses the same pass. With `parallel_bench` on 42 of these sentences joined in one 199 s file (voice Daniel, English, one worker, two runs each), edits against the 555-word reference fell from 45 to 3 in Fast mode and from 15 or 16 to 2 in the normal mode.

### Persian, and a retry only when stuck (2026-12-14)

The figures above are for a penalty that always applies. On real Persian speech (the 50 ManaTTS clips described above, with 2.5 s of silence after each) that version added words nobody said, and with "Persian and English" it wrote part of one clip in English. The patch therefore keeps the normal result and takes the one with the penalty only if it has at least 4 more tokens. Word edits against the reference, normal mode / Fast mode, one run each with `parallel_bench`:

| Audio | Language setting | Upstream | Penalty 1 always | Penalty 0.5 always | Penalty 1 only when stuck |
| --- | --- | ---: | ---: | ---: | ---: |
| Persian, 520 words | Persian | 119 / 118 | 127 / 125 | 122 / 121 | **119 / 122** |
| Persian, 520 words | Persian and English | 120 / 118 | 146 / 125 | 125 / 121 | **121 / 122** |
| English openers, six voices, 648 words | English | 19 / 123 | 4 / 10 | 6 / 28 | **7 / 11** |
| English openers, six voices, 648 words | Persian and English | 23 / 123 | 9 / 10 | 8 / 28 | **10 / 11** |

The Persian counts include spacing differences, so they are not an accuracy figure. The threshold of 4 was the only one measured. Conversations, microphone speech and noise were not measured, and neither was the cost of decoding twice (the encoder still runs once).
