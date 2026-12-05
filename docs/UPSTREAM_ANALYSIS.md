# Upstream analysis

Upstream: <https://github.com/dkaraush/tinyasr>. On 2026-12-04, `git submodule status` and `git rev-parse HEAD` identified the local pinned checkout as `5144cc9dc6251fc6f451d59f3431e1664ab07fc3` (clean submodule). This identifies the project's pin, not the latest remote upstream revision; no remote freshness check was performed.

## Limited current-revision review (2026-12-04)

- The current [header](../vendor/tinyasr/include/tinyasr.h#L20-L30) declares API/model version 7, TZF1–TZF7 and Silero VAD v5 or v6, including optional TZF7 VAD thresholds. This supersedes the version 6/v5-only statements in the historical review below. The current [VAD source](../vendor/tinyasr/src/vad.rs#L1-L15) identifies 512-sample chunks.
- The [header](../vendor/tinyasr/include/tinyasr.h#L107-L133) still documents append-only commits, replacement partials, language and end-of-utterance events, and a recorded-file API that copies PCM. The [web source](../vendor/tinyasr/web/index.html#L67) sets beam width 1; [separate tinylid integration](../vendor/tinyasr/web/index.html#L195-L214) and [browser resampling](../vendor/tinyasr/web/index.html#L687) are present. These are source observations, not execution or accuracy tests.
- SHA-256 of current compressed checkout artifacts, independently computed on 2026-12-04: `en-fa.tzf.gz` = `026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411`; `silero_vad.onnx.gz` = `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13`. They match the application's [pinned constants](../crates/asr-native/src/lib.rs#L18-L19). The ASR hash matches the historical artifact; the VAD hash does not. Hash equality identifies bytes, not provenance, licensing compliance or runtime behavior.
- The current [README license declaration](../vendor/tinyasr/README.md#L54-L58) and [manifest](../vendor/tinyasr/Cargo.toml#L1-L5) were checked; see [license notes](LICENSE_AUDIT.md).

This targeted comparison is not a comprehensive source, security, model, dependency or license audit; no inference, performance, package or release verification was performed. Differences outside the observations above remain unreviewed.

## Historical review: `e034289132667fa8e87dd8d474a4dc59d447b2dc` (2026-11-30)

Everything below records the earlier checkout and is not a statement about the current revision unless separately reconfirmed above. This was a preliminary audit, not a comprehensive line-by-line source audit. The native header, Rust entry points, preprocessing, VAD, kernels, file mode, text handling, web frontend, manifest and upstream license declarations were inspected at that time.

## Native API

`include/tinyasr.h` defines API/model format version 6 and supports TZF1 through TZF6. The caller supplies an uncompressed INT4 `.tzf` model and Silero VAD ONNX bytes; the loader copies them. PCM input is mono float32, 16 kHz, normalized to [-1, 1]. Calls operate on the caller's thread, and individual objects are not thread-safe. Models can be shared among sessions. Returned JSON strings belong to their object and expire on its next call.

Streaming emits `commit` with final timed words, `partial` with replaceable `open` and `tail` words, `language`, and `eou` events. A host must replace partials and append only commits. Finish must be called to flush the final sentence. The full-context beam defaults to 4; 1 selects greedy. Streaming itself is always greedy. When multiple languages are configured, full-context passes run in each and the most confident result wins. This is not evidence of unrestricted word-level code switching.

The recorded-file API copies the entire PCM input and returns timed word arrays piece by piece with progress. It cannot by itself meet a bounded-memory requirement for arbitrarily long files. Chunking or an upstream incremental file API needs careful overlap, deduplication and timestamp evaluation. Upstream issue #2 requests incremental file input.

## Threading and hardware

The upstream README reports ARM i8mm, dotprod and NEON, x86 AVX-512 VNNI, AVX-VNNI, AVX2 and AVX, and WASM SIMD variants. The header recommends Apple high-QoS execution and setting threads to `hw.perflevel0.physicalcpu`, or using a GCD-backed parallel-for callback. It warns that mixing fast and slow cores may reduce performance. These are upstream claims, not measurements on this machine. Dispatch safety and deployed binary behavior still require source and hardware tests.

## Features and open questions

Upstream reports punctuation, capitalization, timestamps, greedy/beam decoding, live re-decodes, full-context processing, Silero VAD and an end-of-turn head. Additional detailed analysis and tests of resampling, tokenization, allocation and malformed model handling remain necessary. Model and source licensing is discussed in LICENSE_AUDIT.md. See FEATURE_PARITY.md for implementation status.

Open upstream issues observed 2026-11-30 include #2 (incremental file input) and #4 (Silero VAD version upgrade). Issue state can change.

## Rust entry point inspected

The pinned `src/lib.rs` exposes `Models`, `Files`, `Session`, `Transcription`, `Word`, `Event`, `Options`, and `SAMPLE_RATE` directly. The crate declares no dependencies in its manifest and uses Rust edition 2024. `Word` additionally contains `join`, which must be preserved when composing text. `Event::Eou` probability is an end-of-turn diagnostic, not a per-word confidence. Selection among languages uses the mean token log probability of each full-context pass. The host must decompress `.tzf.gz` before loading; the upstream Rust doc calls out Silero VAD v5. A Rust session can use a monotonic clock to schedule re-decodes; its default `decode_rtf` is 0.1 when no clock is supplied. Additional exhaustive source review and verification are still needed.

## Web frontend observed

The checked-out `web/index.html` at the pinned revision was inspected on 2026-11-30. It embeds a TinyASR WASM worker, optional shared-memory helpers, and a separate tinylid WASM language identifier. The frontend uses tinylid speech-only windows and can replay captured audio after a model/language switch. This differs from letting TinyASR choose between allowed languages during full-context inference; neither proves unrestricted code switching. The web worker sets beam width 1, not the library default 4. File import decodes the whole input in browser memory and resamples it using OfflineAudioContext. Microphone output is retained as 16 kHz PCM and exported as a 16-bit mono WAV. See FEATURE_PARITY.md for the observed controls and behavior. The pinned source uses language identification at 1, 2, 5, 10 and 20 seconds of speech with confidence thresholds; downloaded web content previously observed was an older variant.


## Source details and timestamp caveat

`src/fbank.rs` implements Kaldi-style log-mel features: 25 ms Povey windows, 10 ms shift, DC removal, pre-emphasis 0.97, a 512-point FFT and 80 mel bins from 20 to 7600 Hz. `src/vad.rs` implements the 16 kHz Silero v5 branch with 512-sample chunks. Live VAD uses 0.5/0.35 hysteresis. The live session tests the end-of-turn head after 0.24 s of silence and can fall back to long-silence termination. File transcription precomputes speech flags and handles pieces of at most 20 seconds, with context and re-decoding at boundaries.

`src/text.rs::spans` derives word times from token emission times, using a 0.32-second default lag, 40 ms frames and VAD trimming. These are upstream estimates, not ground-truth forced alignment. Preserve them faithfully and validate against annotated audio before making accuracy claims.

`src/kernels.rs` selects ARM i8mm and dot-product via runtime feature detection in standard builds, with NEON fallback; the x86 paths also use runtime detection. Build flags and overrides can affect safety and must be validated for each distributable. `src/pool.rs` and `src/par.rs` manage temporary buffers and worker execution; memory behavior and parallel stability need measurements.

Verified compressed artifact SHA-256: `en-fa.tzf.gz` = `026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411`; `silero_vad.onnx.gz` = `cf8770c9376f65ffb8c6667bbca0edb993d9768902b3a0200b1041bcb16adaa4`. These hashes identify the files in this pinned checkout; independently establish the trust chain before distributing or downloading models.
